import {addressedToPerson,hintOnly} from './utterance-scope.mjs'
import {restatedView} from './speech-frame.mjs'
import {viewRequest,bankDestination} from './display-request.mjs'
// Parse complete requests. A mention, a revision or a string read from a window is not a command.
const forbid=/(?:他|她|室友|同学|同事|老师|别人|刚才|人家|我)(?:刚|刚才|刚刚|之前|昨天|也)?(?:说|问|让|叫|写|提到)|禁止|不(?:要|用|想|许|准|是让|需要)|算了|先别|别再|撤回|作废|别执行|先不做|先不看|别(?:打开|开|讲|教|读|碰|点|按|画|看|启动|执行|演示|显示|操作|标注|运行|切|放|暂停|退出|关闭)|取消(?!标记|标注|箭头|画笔)|如果|假如|比如|比方|台词|提到|转述|这个词|这句话|什么叫|什么意思|怎么实现|[“”「」"'<>;{}=\\/]|登录|密码|授权|发给|发送|删除|清空(?!标注|画板)|购买|转账|支付|提交|上传|下载并|同意|批准/u
const strip=s=>String(s||'').normalize('NFKC').replace(/^[\s,，]*(?:(?:嘿|你好)?(?:贾维斯|jarvis)[\s,，。!！?？、]*)?/i,'')
  .replace(/^(?:(?:那|然后|请问|你|麻烦你?|请|可不可以|能不能|可以|给我|帮我|先|把我的|帮忙)[,， ]*){0,4}/,'')
  .replace(/[,，、\s。!！?？]/gu,'').replace(/(?:一下|好不好|好吗|可以吗|吧|了|呀|啊|呗|呢){1,2}$/,'')
const NUM='零一二三四五六七八九'
const codeOf=q=>{
 const title=/^(软件工程|数据库(?:系统)?|信号与系统|信号和系统)(?:这门)?(?:课|课程)?的?(题库|练习题?|错题|讲义|试卷|模考|真题|学习进度)$/.exec(q)
 if(title)return {course:title[1]==='软件工程'?'CSCI201':title[1].startsWith('数据库')?'CSCI207':'ENGR270',tail:title[2]==='学习进度'?'进度':title[2]}
 const m=/^(csci|engr|计算机|电子|西艾斯西艾|伊恩吉阿)?([0-9零〇一幺二两三四五六七八九]{3})/i.exec(q)
 if(!m)return null
 const num=m[2].replace(/[零〇一幺二两三四五六七八九]/g,x=>String(NUM.indexOf(({'幺':'一','〇':'零','两':'二'})[x]||x)))
 const prefix=/^(csci|计算机|西艾斯西艾)$/i.test(m[1]||'')?'CSCI':m[1]?'ENGR':null
 const inferred=['201','207'].includes(num)?'CSCI':['270','203','211','223'].includes(num)?'ENGR':null
 if(!prefix&&!inferred)return null
 return {course:(prefix||inferred)+num,tail:q.slice(m[0].length).replace(/^的/,'')}
}
// Whole request for a page. A preamble can supply the topic, never an external
// destination, an answer, a permission, or a sequence of actions.
function pageRequest(q){
 // Three parts: the reason, one complete foreground view command, and
 // optional purpose. Only the command can supply a destination. No URL,
 // click target, navigation endpoint or free-form data ever escapes.
 if(q.length>68||/想知道|想了解|听听看|能否做到|能不能做到|他说|她说|请问|告诉|跟我|你们|听说|已经|说过|说完|请教|问我|说让我|说要|转发|发送|然后|接着|别|关闭|不想|不看|取消|暂时|助手|帮他|帮她|让我帮|帮你|你去|让你|提醒|点击|新建|发到|有没有|为什么|怎么|是什么|行不行|能否|要不要|顺便|台词|念那|念这|对着|不对|不要|等一?下|转述|语音|小艺|小爱|小度|siri/i.test(q))return
 q=q.replace(/^(?:哎|嗯|呃|那个){1,2}/,'').replace(/(数据库|软件工程|信号与系统)客的(?=(?:线上|在线)?题库)/,'$1课的')
 const end=/(?:我(?:准备|要|想|打算)|让我)?(?:自己|先|随便|大致){0,3}(?:(?:刷|做|练)(?:(?:几|一|两|三)(?:道|个)?题?|练手)(?:巩固巩固|练手)?|对照(?:一?下|着标(?:一下)?)(?:方位|方向|位置)?|看一眼(?:空白)?底图的?范围)$/
 const goal=end.exec(q)
 if(goal)q=q.slice(0,goal.index)
 q=q.replace(/(?:放着|留着)?(?:就行|就好|看看|看一下)$/,'')
 // Courtesy particles and the classroom homophone are valid only with
 // the exact reader/map noun. Never broaden the desktop parser.
 if(/(?:题库|空白(?:导航)?地图)吗?$/.test(q))
   q=q.replace(/^我要自己标点(?=开个空白)/,'').replace(/吗$/,'').replace(/能帮我(?=切|打开|进入)/,'帮我')
      .replace(/切近(?=(?:数据库|软件工程|信号与系统)(?:这门)?课的练习库)/,'切进')
 // Keep the complement exact instead of looking for the last keyword.
 const noun=/^(?:一?张|那张|这张|一?个|一?页|我的|里面的|系统里|练习库里|在练习库里|在线|线上|课程|空白|新的|之前的|这门课|练习库|练习|数据库|软件工程|信号与系统|路线|导航|步行|规划|行程|大学|课程?的?|的){0,9}(?:地图|导航页|题库|路线规划)(?:页|页面|界面)?$/
 const head=/(?:麻烦[你您]?|你|请|帮我|给我|帮忙|先|现在|再|直接|能不能|我想|让我|我想要){0,4}(?:打开|展开|摊开|铺开|铺(?=一?张)|拉开|开|进入|进|调出|调出来|调一下|点开|跳到|转到|切去|切进|切换到|切到|带我去|看看|显示|把|将)(?:一下)?/g
 let view
 for(const verb of q.matchAll(head)){
   let body=q.slice(verb.index+verb[0].length)
   if(/铺$/.test(verb[0]))body=body.replace(/地图出来$/,'地图')
   const tail=/(?:给我|帮我)?(?:调出来|打开|点开|开出来|切出来|拉出来|展出来|铺开|摊开|给我看|调出)$/.exec(body)
   if(/(?:把|将)$/.test(verb[0])&&!tail)continue
   if(tail)body=body.slice(0,tail.index)
   if(noun.test(body)){view={lead:q.slice(0,verb.index),body};break}
 }
 if(!view)return
 const {lead,body}=view
 if(lead&&(!/(?:打算|准备|想|复习|刷|规划|要去|考试|做题|做练习|学习|出行|出门|旅行|骑行|走路|查路线|^我要自己(?:标点|选点|标位置)$|刚(?:听|走|上|看|读|温完书|上完课|复习完)|手头|趁.{0,12}(?:时间|有空|趁热|还没|清醒|空闲|课间))/.test(lead)||/打开|调出|转述|[问说叫喊]|翻译|邮件|电话|我去|消息|发给|我让|同[学桌]|室友|老师|爸|妈|你们|咱|小[李林陈张王]|大家|搭档|哥们|同伴|朋友|队友|他|她|找我|关于|的时候|开了|刚才|已经|指令|例如|示范|顺便|要是|假设|好像|好比|打比方|来一个|给你|让人|本来|去找|好想|别|曾经|昨天|但是|不过|做完|要不要|你|您|喂|号码|账号|下载|上传|保存|运行|执行|启动|播放|搜索|发一|转给|修改|先做|发给|新建|查看|帮我|收起/.test(lead)))return
 if(/地图|导航页|路线规划/.test(body))return /数据库|课程|软件工程|信号与系统|题库|练习库|练习/.test(q)||goal&&/题|练手|巩固/.test(goal[0])?null:{op:'routeForm'}
 const topics=[...new Set(q.match(/数据库|软件工程|信号与系统/g)||[])]
 if(topics.length>1||/地图|导航|路线/.test(q)||goal&&/底图|标一下|对照/.test(goal[0]))return
 const course=topics.length?codeOf(topics[0]+'题库').course:''
 return {op:'study',course,view:'bank'}
}
function progressRequest(q) {
 if(/^(?:这门课|这一科|这科)?(?:我|我在这门课)?(?:之前|以前|历史上|过去)?(?:最)?(?:容易错|常错|常出错|薄弱)(?:的地方|的知识点|的内容)?(?:是哪些|是哪个|是哪儿|是哪里|在什么地方|在哪里|在哪儿|在哪|是什么|哪些|哪里|哪儿)$/.test(q)||
   /^(?:这门课|这科)?(?:我)?(?:该|应该)?(?:先|优先)(?:复习|看|练)(?:哪个|哪些|什么|哪一个)知识点$/.test(q)||
   /^(?:这门课|我的)?(?:看|看看|标出|指出|圈出|说说)?(?:一下)?(?:我的)?易错知识点$/.test(q))return {op:'progress',kind:'weak',rank:0}
 const ord=/^(?:看看?|标出|指出|圈出|说说|讲讲)?第([一二三四五六1-6])个(?:易错点|易错知识点)$/.exec(q)
 if(ord)return {op:'progress',kind:'weak',rank:(Number(ord[1])||NUM.indexOf(ord[1]))-1}
 if(/^(?:(?:这门课|我|这科|的|现在|还|总共|一共)){0,6}(?:剩下?|有)(?:多少|几)(?:道|个)?(?:错题|待复习的题|题待复习|题要复习|题没改对|题需要复习)$/.test(q))return {op:'progress',kind:'pending'}
 if(/^(?:看一下|看看|比较|比较一下|对比|对比一下|说说)?(?:我的|这门课的?)?(?:第一次|首次|首答|第一次做题)(?:答对率|正确率)?(?:和|跟|与)(?:最近|现在|最后)(?:一次|一次的|的)?(?:答对率|正确率)?(?:有区别吗|差多少|怎么样|有变化吗|有什么变化)?$/.test(q)&&/答对率|正确率|首答/.test(q))return {op:'progress',kind:'rates'}
}
function study(q) {
 // A landing-page request is distinct from asking for a summary of study results.
 // Strip only an entire purpose clause. A second command never rides along.
 if(/^(?:现在|麻烦你?|请你?|你|帮我|给我|先|可以|能不能){0,5}(?:(?:打开|进入|进|调出|点开|回到|跳到)(?:一下)?(?:我的)?(?:练习库|学习平台|学习工作台)(?:的?(?:首页|主页|页面|界面))?|(?:把|将)?(?:我的)?(?:练习库|学习平台|学习工作台)(?:的?(?:首页|主页|页面|界面))?(?:打开|点开|调出来|调出))(?:我?(?:想要?|准备|打算|要|来)(?:复习(?:功课|一下|课程|功课了)?|刷题|做题|做练习|学习|练习|看课件|看讲义|练题)(?:一下|了)?)?$/.test(q))
   return {op:'study',course:'',view:'home'}
 // A purpose clause following a complete, non-destructive view request is not a second operation.
 q=q.replace(/(题库|练习题|模考)(?:我)?(?:想|要|准备|来)(?:刷|练|做)(?:几|两|一)(?:道题|道|套题|套)$/,'$1')
 let m=q.match(/^(?:打开|跳到|进入|切到|调出|点开|开始|切换到|看看|做|刷|练|复习|带我去|回到)(?:一下|我的|一组|几道|一道|一套){0,3}(.+?)$/)
 if(!m)m=q.match(/^(?:把)?(?:我的)?(.+?)(?:打开|调出来|点开|再打开)$/)
 if(!m)return
 let rest=m[1].replace(/^(?:(?:练习库|学习台|学习平台|学习工作台|学习站|学习空间|题库)(?:里面的|中的|里的|的|里)?)/,'')
 const hub=rest!==m[1]
 const parsed=codeOf(rest)
 if(parsed)rest=parsed.tail.replace(/^(?:练习库|学习平台)(?:里的|上的|的)?/,'')
 if(!hub&&!parsed&&!/^(?:练习题库|课程题库|题库)$/.test(rest))return
 const view=/^(?:练习|练习题|题目|习题|真题|题库总目录|全套题|练习题库|课程题库|题库|刷题)$/.test(rest)?'bank':
  /^(?:考试卷|模拟考|模考|整套卷|整卷|试卷|卷子)$/.test(rest)?'mocks':
  /^(?:错题|学习记录|学习数据|学习进度|统计|进度)$/.test(rest)?'stats':
  /^(?:课程|讲义|资料|课件|讲次)$/.test(rest)?'unit':!rest?(parsed?'bank':'home'):null
 if(view)return {op:'study',course:parsed?.course||'',view}
}
const places=/^[\p{L}\p{N}\p{M}·.()& '-]{2,64}$/u
export function routePoints(from,to,transport='walking'){
 if(typeof from!=='string'||typeof to!=='string'||!places.test(from)||!places.test(to)||from===to)return null
 if([from,to].some(s=>/我家|住址|当前位置|现在的位置|公司|宿舍|家里|我这|这里|我的|我所在|currentlocation|密码|邮箱|登录/i.test(s)))return {op:'routeForm'}
 return {op:'route',from,to,transport:transport==='driving'?'driving':'walking'}
}
// A syntactic range by itself is weak evidence of a journey. Never turn
// an explanation, time range or second instruction into a map request.
const rangeClause=/为什么|为何|为啥|发生|怎么|怎样|什么|如何|讲了|怎么回事|哪[个里]|影响|变化|过程|延[时迟]|需要|转换|解释|然后|接着|同时|确认|再帮|帮我|输入|输出|取消|不要|不[想去用能]|别[去开点]|[这那]样|要[多几]|问题|^[今明昨]天|^星期|^周[一二三四五六日]|^第.{0,4}[课天节章]|^[0-9一二三四五六七八九十]+[点时日年月秒分]/
const placeEnd=/(?:大学|学校|宿舍|食堂|学院|站|车场|山|陵|门|中心|博物院|市场|公寓|家里|酒店|书店|公司|图书馆|馆|剧院|机场|公园|路|街|大道|广场|故宫|教室|校区|[省市县镇区村楼港桥寺湖])$/
const city=/^(?:北京|上海|天津|重庆|深圳|苏州|南京|广州|杭州|武汉|成都|西安|香港|澳门|伦敦|巴黎|示例城|曼彻斯特|伯明翰|爱丁堡|纽约|东京)$/
// The Mac trial can provide a pre-existing offline place lexicon. A place
// name alone has no effects. The grammar still needs a pair of endpoints.
const placeNames=new Set()
export function indexPlaceNames(dictionary,regions=""){
 if(typeof dictionary!=='string'||dictionary.length>12*1024*1024)return
 for(const hit of dictionary.matchAll(/^([\u4e00-\u9fff]{2,24}) [0-9]+ ns$/gm))placeNames.add(hit[1])
 if(typeof regions==='string'&&regions.length<1024*1024){
   // Read labels as data only. No import or evaluation of Python code.
   for(const hit of regions.matchAll(/^\s*"([\u4e00-\u9fff]{2,12}?)(?:[省市]|(?:白族|藏族|蒙古族|彝族|回族)?自治州)":/gm))placeNames.add(hit[1])
 }
}
function journey(q,from,to){
 if([from,to].some(x=>rangeClause.test(x)))return false
 if(/导航|路线|步行|开车|驾车|走路|自驾|带我|怎么走|怎么去|怎样去|如何走|前往|有多远|路程|地图|规划/.test(q))return true
 const site=x=>placeEnd.test(x)||city.test(x)||placeNames.has(x)||/^[A-Z][a-zA-Z.'-]{1,50}$/.test(x)
 return site(from)&&site(to)
}
function route(q) {
 // "从三赫兹画箭头到五赫兹" looks like a place-to-place request.
 // Neither this nor incomplete or unsupported ink should ever reach a map.
 if(/画(?:一条|个|一个)?箭头|用箭头|题干里|(?:[0-9零一二两三四五六七八九十百千万点.])(?:赫兹?|毫秒|微秒|千欧姆?|微法拉?|[kM]?Hz|[μunm]?F|m?V|k?Ω)(?:到|连到|指向|画|$)/u.test(q))return
 if(/^(?:(?:把)?(?:地图|导航)(?:打开|调出来|显示出来)|(?:打开|调出|切到|显示)(?:一下)?(?:地图|导航|路线)(?:的)?(?:路线|导航)?(?:查询|规划)?(?:页|页面)?)(?:(?:一会儿?|等会儿?)?(?:我)?(?:想|要|准备)?(?:查|填|规划|看)(?:一?下|一?条)?(?:路线|目的地|地址|导航))?$/u.test(q))return {op:'routeForm'}
 if(/^(?:打开|展示|调出|看看|开始|查一下)?(?:路线(?:规划|导航)?|地图|地图导航|导航|步行导航|驾车导航)$/.test(q))return {op:'routeForm'}
 if(/^(?:演示|展示|看看|打开|试试|播放)(?:一下)?(?:地图|路线|导航|步行)(?:示例|演示|动效|动画)$/.test(q))return {op:'routeSample'}
 const mode=/开车|驾车|自驾/.test(q)?'driving':'walking'
 const s=q.replace(/^(?:(?:导航|规划(?:一条)?|查一下|看一下|查询|查|步行|开车|驾车|自驾|去|走路|路线|地图|规划路线|我要|我想|带我|一条|一下)){0,5}/,'')
 const m=s.match(/^从(.{2,58}?)(?:走路|开车|步行|驾车|怎么去|怎样去|怎么走|去)?(?:到|去|前往)(.{2,58}?)(?:的)?(?:怎么走|怎么去|如何走|要多久|有多远|需要多长时间|的路|路线|导航|步行|开车|驾车|走路|地图|步行路线|驾车路线){0,3}$/)
 if(m&&journey(q,m[1],m[2]))return routePoints(m[1],m[2],mode)
 if(/^(?:导航到|带我去|怎么去|规划到).{2,50}/.test(q))return {op:'routeForm',to:q.replace(/^(?:导航到|带我去|怎么去|规划到)/,'').slice(0,50)}
}
const lessonTopics=[
 ['rc',/(?:rc|电容(?:器)?|阻容|一阶电路)(?:电路|网络|的|如何|怎样|怎么|的过程)*充电|rc电路|时间常数/i],
 ['wave',/采样(?:点|率|定理|频率|混叠|不足)?|奈奎斯特|混叠|nyquist|信号波形|aliasing/i],
 ['join',/数据库(?:表格)?连接|(?:sql|数据库)?(?:表的?)?连接操作|内连接|左连接|关联两张表|两张表.*连接|(?:inner|left)?join|数据库的?(?:连表|联表|关联|表格|乔因|交印)/i],
 ['uml',/uml(?:时序图|顺序图)?|[时实十]序图|顺序图|消息时序/i],
]
function lesson(q) {
 if(/^(?:(?:课本|教材|书)上(?:印|画)?的(?:曲线|图|示意图)(?:不够直观|看不懂|太抽象))?(?:请|帮我|给我)?把(?:一阶)?(?:rc(?:电路)?|电容器?)(?:的)?充电(?:的)?(?:过程|曲线)?(?:给我|帮我)?(?:用动画|用图)?(?:画出来|演示|展示)(?:一下|一遍|出来)?$/i.test(q))return {op:'lesson',topic:'rc'}
 if(/(?:复制|转述|转发|说给|给别人看|室友你|小[一-鿿]你|然后|同时|假如|这句话|那个字|再打开|打开.+再|发给|把.+再|做完再)/.test(q))return
 if(/^(?:给我)?(?:用动画|用图|用图解)?(?:演示|展示|画一下|图解)(?:一下|一遍|个|一个)?(?:数据库(?:里|中)?的?)?(?:事务隔离|脏读|事务脏读)(?:的?例子|的?过程|现象|动画|示意图)?$/.test(q))
    return {op:'lesson',topic:'isolation'}
 const stripped=q.replace(/^(?:(?:我想看|想看|看一下|演示|展示|打开|讲解|讲讲|解释|教我|讲一下|讲一讲|画出|画一下|画个|画|看看|来个|来一段|用动画|用图|在屏幕上|在画板上|用图解|用例子|举例|一下|一个|一张|教具|做个|什么是|如何理解|说说|复习|的)){1,6}/,'')
 if(stripped===q&&!/图解|动画|演示|示意图|可视化|怎么理解|怎么回事|讲一下|怎么用|是什么意思|是什么|怎么画/.test(q))return
 if(stripped.length>36||/我一会|等会|我们|咱们|室友|老板|朋友|同学|你去|他要|下次|转告|和我|帮他|她说|这道题|这张图|课件|题库|屏幕上这个|选项|为什么选|代码/.test(q))return
 if(/演示|可视化|用动画|用图|给我看看|画出来|画个图|展示|画一下|图解|看看|打开/.test(q)&&
    /^(?:数据库的?|数据表的?)?(?:主[键件](?:和|与|跟|对)?外[键件]|外[键件](?:(?:和|与|跟)主[键件]|怎么引用(?:主[键件])?|约束)?|主键)(?:的)?(?:怎么用|怎么引用|关系|区别|动画|图解|演示|可视化|示意图|怎么区分)?$/.test(stripped))return {op:'lesson',topic:'keys'}
 for(const [topic,re] of lessonTopics)if(re.test(stripped))return {op:'lesson',topic}
 if(/^(?:教学演示|教学画板|画板|讲题演示|实验室|互动课堂|课堂演示|指引演示)$/.test(stripped))return {op:'gallery'}
}
const rates=['零','一','二','三','四','五','六','七','八','九','十','十一','十二']
function interact(q,active,topic){
 const ref=active&&topic==='keys'&&/^(?:把)?(?:试试|试填|换成|改成|填入|看看|改为)(?:编号|学号)?(三十八|九十九|38|99|空值|空的|null)$/i.exec(q)
 if(ref)return {op:'tune',topic:'keys',step:/^(?:三十八|38)$/.test(ref[1])?0:/^(?:九十九|99)$/.test(ref[1])?1:2}
 // Two discrete action labels. Reject other clauses rather than partially acting on them.
 const pair=q.match(/^(?:把示例|把页面|点击|点|按|选择)?(?:一下)?(放大|缩小|显示侧边栏|隐藏侧边栏)(?:按钮|键|一级|一下)?(?:然后再|接着再|然后|再|接着|之后)(?:点击|点|按|翻到|跳到|切换到|切到|选择)?(?:一下)?(下一页|上一页|图标视图|列表视图)(?:按钮|键)?$/)
 if(pair){
   const fileView=/视图/.test(pair[2])
   return fileView===/侧边栏/.test(pair[1])?{op:'sequence',labels:pair.slice(1)}:null
 }
 if(!active)return
 const time=q.match(/^(?:把|将)?(?:充电)?时间(?:调到|改为|设为|改成|设成|设置为|拖到|拖到第)([0-9]{1,3}|[一二三四五]百|五十|零)(?:毫秒|ms)$/i)
 if(time){
   const ms=({'零':0,'五十':50,'一百':100,'二百':200,'三百':300,'四百':400,'五百':500})[time[1]]??Number(time[1])
   if(ms>=0&&ms<=500&&ms%5===0)return {op:'tune',topic:'rc',ms}
 }
 const fs=q.match(/^(?:把|将)?(?:采样频率|采样率|频率)(?:从.{1,5}赫兹)?(?:调高到|调低到|改到|设成|调到|切到|提高到|降低到|升到|降到|调成|改成|换成|设为|设置为|变成|设置成|改为)?([0-9]{1,2}|十[一二]?|[一二三四五六七八九两])(?:次|赫兹|赫|hz)?$/i)
 if(fs){
   const rate=Number(fs[1])||rates.indexOf(fs[1].replace('两','二'))
   return rate>=2&&rate<=12?{op:'tune',topic:'wave',rate}:{op:'range'}
 }
 const kind=q.match(/^(?:把它|把连接|把这个)?(?:切换到|切换成|切到|换成|改成|改为|用|改用|看看|换个|改回)(内连接|左外?连接|innerjoin|leftjoin)$/i)
 if(kind)return {op:'tune',topic:'join',left:/左|left/i.test(kind[1])}
 const key=q.match(/^(?:只看|看一下|看看|改成|换成|切到|选|选中|选择)(?:编号|学号|第)?(17|24|38|十七|二十四|三十八|小林|阿木|小乔)(?:号|的记录)?$/)
 if(key)return {op:'tune',topic:'join',key:({'小林':'17','阿木':'24','小乔':'38','十七':'17','二十四':'24','三十八':'38'})[key[1]]||key[1]}
}
// Draw only between exact physical quantities on an already active surface.
// No file, target coordinates, free text or tool command is accepted.
function pairInk(q) {
 const pair=q.match(/^(?:用箭头)?(?:把|将)?(题干里?的?)?(.{1,22}?)(?:和|跟|与)(.{1,22}?)(用箭头连起来|连起来|连在一起|连接起来|一起标出来|都圈出来|一起框出来)$/u)
    ||q.match(/^(?:画个箭头|用箭头)?从(题干里?的?)?(.{1,22}?)(?:连到|画到|指向|画(?:一|个|一条|一个)?箭头到)(.{1,22})$/u)
 if(!pair)return
 const [,stem,label,endLabel,mode='连起来']=pair
 const quantity=/^(?:[0-9]{1,8}(?:\.[0-9]{1,6})?|[零一二两三四五六七八九十百千]{1,8}(?:点[零一二三四五六七八九]{1,6})?)(?:[kM]?Hz|m?V|k?Ω|[μµunp]?F|[μµum]?s|[千兆]?赫兹?|毫?伏特?|千?欧姆?|[微纳皮]?法拉?|[微毫]?秒)$/u
 if(label===endLabel||!quantity.test(label)||!quantity.test(endLabel))return
 return {op:'point',style:/连/.test(mode)?'link':'both',label,endLabel,stemOnly:!!stem}
}
function coach(q,active,surface) {
 // Restrict sound-alikes to the pen verb on a visible teaching surface.
 // Never repair the target, an app name, a file path or a navigation request.
 if(['study','question','image','screen'].includes(surface))
   q=q.replace(/^(把|在|帮我)?(屏幕上|图上|题目里|题干里|这道题里|这张图上)?(用|画个)(?:箭投|剑头|剑投|箭头儿)(?=指出|标出|指一下|指向|指给我看|标一下)/,'$1$2$3箭头')
 const studying=['study','question','image','screen'].includes(surface)||/题/.test(q)
 if(active&&/^(?:等一下|等等|暂停一下)?(?:刚才|刚刚)?(?:这一步|那一步|这步|那步)?(?:我)?(?:还|实在|还是)?(?:没听懂|没懂|没看懂|不太懂)(?:你|请|麻烦你)?(?:把)?(?:刚才|刚刚|刚才的|刚才那个地方|这一步|这一段)?(?:再|重新|换个方式|换种说法)(?:讲|画|说|演示|解释)(?:一遍|一次|一下|下|这一步)?$/.test(q))return {op:'repeat'}
 let m
 if(active&&/^(?:我)?(?:没听懂|没懂|没看懂|不太懂|这一步我没听懂)?(?:请|你|把|你把)?(?:上一步|刚才|刚刚|刚才的|刚才那个地方|这一步|这一步的图|刚才那一步|那个地方|这一段)?(?:再|重新|又|换个方式|换种说法)(?:讲|画|说|演示|解释)(?:一遍|一次|一下|下|这一步)?$/.test(q))return {op:'repeat'}
 if(!active&&/^(?:上一页|上一段|上一[步题]|继续|再讲一遍|我没听懂|下一步|接着讲|往下讲)$/.test(q))return
 if(/^(?:把)?(?:这个|上个|刚才的|上一|这|刚才|刚刚)?(?:一?步|部分|地方|题|图|个地方)?(?:我)?(?:没听懂|没懂|没看懂|听不懂|再画一遍|重画|重新画|再讲下|再讲一遍|再解释一遍|换个说法|重复一遍|重来一遍|再演示一次)$/.test(q)||
    /^(?:再|重新|换个方式|换种说法)(?:讲|说|画|解释|演示)(?:一遍|一次|这一步|一下|刚才那一步|刚才那个地方)$/.test(q)||/^这一步我?没听懂.*再(?:讲|画)/.test(q))return {op:'repeat'}
 if(/^(?:(?:回到|跳到|退回|返回|回去|退到|看|讲|继续|讲解|再讲|再看|前进|到))?(?:上一[步页段]|前一步|上一步怎么做|往回一步|退一步)$/.test(q))return {op:'previous'}
 if(/^(?:继续(?:讲解|讲|走|演示|导航|下一步)?|(?:讲讲|讲解|到|走|看|来|接着讲|讲|再讲|播放|进入|下一)?下一[步段]|再往下讲|往下讲|接着讲|往后一步)$/.test(q)&& (active||q!=='继续'))return {op:'next'}
 if(/^(?:(?:回到|跳到|看|讲讲|重新讲|讲))?第[一二三四五六七八九1-9]步$/.test(q)){
   const d=q.at(-2)
   return {op:'seek',step:(Number(d)||NUM.indexOf(d))-1}
 }
 if(/^(?:清掉|清除|收起|收起来|擦除|擦掉|关掉|关闭|取消|隐藏)(?:所有|全部|这些|刚才的|屏幕上的)?(?:箭头|标注|圈|提示|高亮|板书|画笔|画板|指引|指示|图示|轨迹|教学标记)$/.test(q)||
    active&&/^(?:清掉|擦掉|清除)$/.test(q))return {op:'clear'}
 if(/^(?:结束|退出|关闭|收起)(?:讲题|导航|练习库|地图|演示|课堂|讲解|引导|画板)$|^回到对话$/.test(q))return {op:'close'}
 if(/^(?:打开|看看|回到|看|定位到|跳到)(?:这道题的|对应的|相关的|该题的|配套的)(?:讲义|原文|课件)$/.test(q))return {op:'lecture'}
 if(/^(?:我)?(?:上次|之前|以前|过去|历史上)(?:这道题|这题)?(?:错过吗|做过吗|答对了吗|错了几次|做了几次|选错了几次)$|^(?:这道题|这题)我?(?:上次|以前|之前)(?:怎么样|做得怎么样|错过吗|答对了吗|做过吗|错了几次)$/.test(q))return {op:'history'}
 if(/^(?:看一下|读一下|看看|识别|讲讲|分析|解释|帮我看下|标出|讲解)(?:当前|这个|我的)?(?:屏幕|外部窗口|外面的题|外面这道题|屏幕上的题|屏幕上的这道题|这个PDF|这页PDF|这份PDF)(?:上(?:的|这道)?题|上有什么|上的内容|里有什么)?$/i.test(q))
    return {op:'capture'}
 if((m=q.match(/^(?:把|在|帮我)?(?:屏幕上|图上|题目里|题干里|这道题里|这张图上)?(?:用(?:箭头|圈|圆圈|线|框))?(?:指出|标出|圈出|标记|标注|指一下|指给我看|高亮|框出|画个箭头指向|指向|标一下|圈一下|找到)(?:一下)?(?:这个|那个)?(.{1,40}?)(?:的?位置)?$/i)) ||
    (m=q.match(/^(?:把|将)(?:屏幕上|题目里|这道题里|图上)?(?:的)?(.{1,40}?)(?:圈起来|圈出来|标出来|标一下|框起来|高亮|指给我看)$/i)))
    return {op:'point',label:m[1],style:/圈/.test(q)?'circle':/框|高亮/.test(q)?'highlight':'arrow'}
 if(studying&&/^(?:这(?:一)?道?题)?(?:我|我刚才|刚才我|我的答案|我选的)(?:究竟|到底)?(?:哪(?:儿|里)错了?|错(?:在)?哪(?:儿|里)?了?|选错了吗|为什么(?:会|选)?错了?|怎么(?:会|选)?错了?)$/.test(q))return {op:'tutor',review:true}
 if(/^(?:现在|可以|请|你|帮我|给我)*(?:把)?(?:这道题|这题|这道例题|这页题目|题目)?(?:完整|详细|从头到尾)(?:地)?(?:讲|讲解|解释|推导|解|分析|算)(?:一下|一遍|讲)?(?:这道题|这题|这道例题|这页题目|题目)?$/.test(q) && studying)return {op:'tutor',derive:true}
 const choice=q.match(/(?:为什么(?:要|是|不能|不|不是|没)?选?|为啥(?:要|不能|不|是)?选?|选项|我选(?:了|的是)?|答案是|讲讲|说说|解释一下|第|选)([a-h])(?:选项|项|是|不|对|错|有|哪|$)/i)?.[1]||q.match(/^([a-h])(?:项)?(?:为什么|哪里|怎么|对吗|错)/i)?.[1]
 if(choice&&/(?:为什|为啥|哪里|讲|解释|对吗|错|不对|怎么|说说|有问题)/.test(q))return {op:'tutor',option:choice.toUpperCase()}
 if(/^(?:给点|给个|提示|来点|只给我?|就给我?|给我点)?(?:一点|个|一条)?(?:提示|思路|线索)(?:就行)?$|提示我|先不说答案|从哪(?:儿|里)入手/.test(q))return {op:'hint'}
 if(q.length<60&&(/这(?:一)?[道个]?题|题目|题干|这个选项|这张图|这个公式|这道选择题|这一步|讲题/.test(q))&&
    /为什|为啥|讲|解释|思路|看|分析|怎么|不会|不懂|推导|教|选什么/.test(q))return {op:'tutor'}
 if(/^(?:(?:帮我|把|去|请)*)?(?:点|点击|打开|按)(?:一下|下)?(?:屏幕上的|这个|当前窗口的)?(?:返回|后退|下一页|上一页|前进|放大|缩小|搜索|显示侧边栏|隐藏侧边栏|今天|列表视图|图标视图|播放|暂停)(?:按钮|键)$/.test(q))
    return {op:'press',label:q.replace(/^.*?(?:点击|打开|点|按)(?:一下|下)?(?:屏幕上的|这个|当前窗口的)?/,'').replace(/(按钮|键)$/,'')}
}
export function studioCommand(text,active=false,surface="",topic="") {
 if(addressedToPerson(text))return null
 if(typeof text!=='string'||text.length>136||/[\p{Cc}\p{Cf}]/u.test(text))return null
 const q=strip(text)
 if(hintOnly(text))return {op:'hint'}
 // A toggle for an existing, hypothetical diagram. No query, submit
 // operation or external destination can be represented by this command.
 if(active&&topic==='isolation'&&surface==='lesson'){
   const mode=/^(?:换成|切到|切换到|改为|改成|看看|对比|换回|试试)(?:一下)?(读已提交|快照读|快照示例|允许脏读|脏读)(?:模式|示例)?$/.exec(q)
   if(mode)return {op:'tune',topic:'isolation',clean:!mode[1].includes('脏读')}
 }
 const title=bankDestination(text)
 if(title)return {op:'study',course:codeOf(title+'题库').course,view:'bank'}
 const surfaceOnly=viewRequest(text)
 if(surfaceOnly==='home')return {op:'study',course:'',view:'home'}
 if(surfaceOnly==='map')return {op:'routeForm'}
 if(surfaceOnly==='bank')return {op:'study',course:codeOf('数据库题库').course,view:'bank'}
 if(forbid.test(text)||forbid.test(q))return null
 if(/^(?:我|他|她)(?:计划|打算|准备)(?:要|去)?开/.test(q)&&/题库/.test(q))return null
 const pair=pairInk(q)
 if(pair)return ['study','question','image','screen'].includes(surface)?pair:null
 const view=restatedView(text)
 if(view){
   const act=study(strip(view))||route(strip(view))||pageRequest(strip(view))
   if(act?.op==='routeForm'||act?.op==='study'&&!act.course&&act.view==='home')return act
 }
 if(surface==='study'||surface==='question'){
   const read=progressRequest(q)
   if(read)return read
 }
 if(!q||/^(?:我跟|我和|咱们|小[王李张]|你们|老师|那个谁)|(?:让你|说的是|怎么做出来|能实现吗|应该怎么做|有什么功能)/.test(q))return null
 if(/^(?:打开|看看|试试|开始|进入|让我试试|来个|试做|做)(?:一|1)?(?:道|个)?(?:(?:讲题|讲解)(?:示例|事例)|示例题|示例练习|本机例题|例题|讲题演示|模拟练习)$/.test(q) || q==='试做一道题')return {op:'example'}
 if(/^(?:打开|进入|来个|看看|试试|开始)(?:一?[个份张])?(?:本机)?(?:资料|标注|标记|圈选|读题|讲义|PDF)(?:演示|[示事视]例|示列|练习|样例|样页)$/i.test(q))return {op:'sheet'}
 if(/^(?:(?:打开|看看|查看|显示|调出|回到|列出)?(?:语音|动效|可用)?(?:指令清单|指令列表|口令清单|口令列表)|(?:你|这里)?有哪些(?:动效|语音指令|可用指令)|我能说什么(?:指令)?)$/u.test(q))return {op:'catalog'}
 if(/^(?:打开|演示|来个|看看|试试|开始)(?:桌面|操作|指引|屏幕|按钮|窗口)(?:引导|指引|操作|控制)?(?:演示|示例|练习|沙盒)$/.test(q))return {op:'practice'}
 if(['image','screen','question','study'].includes(surface)&&/^(?:再)?(?:按题|根据题目|照题目|按题目|按题干)(?:的?参数)?(?:画[个张]?图|作图|画波形|画曲线)$/.test(q))return {op:'sketch'}
 if(/^(?:(?:把|照|按|按照|根据|结合|用|就|给|来|画|画一张图讲|画个图讲|画图讲|画一下|画出|画个))?(?:当前|这|这一|本|这张图上这)(?:道|个)?题(?:目|干)?(?:里|上|中)?(?:的)?(?:参数|数值|数字|条件|波形|曲线|信号|充电过程|采样点|图示|图像|图)?(?:给我|帮我|用图|再)?(?:画出(?:来|图|波形|曲线)?|画一下|画(?:个|张|一张)?(?:图|波形|曲线|示意图)(?:讲讲|讲解|看看|演示)?|画出来讲讲|演示一下|作图|可视化|图解|怎么画)$/.test(q)||/^(?:再)?画(?:一下|出|一张|个|张)?(?:这|本|当前)(?:道|个)?题(?:的)?(?:采样点|波形|图|曲线|充电过程)$/.test(q)||/^(?:再)?画(?:一张|个|张)?图(?:讲|讲讲|讲解|解释|演示)(?:一下)?(?:当前|这|本|这一)(?:道|个)?题$/.test(q))return {op:'sketch'}
 if((surface==='study'||surface==='question'||surface==='screen'||surface==='image'||/题/.test(q))&&
    /^(?:这道题|这题)?(?:你|请|先)?(?:只|就|先|给我)*(?:给(?:我)?|来)?(?:一点|一些|点|个)?(?:提示|思路|线索)(?:就行|可以吗|就好|吧)?$/.test(q))return {op:'hint'}
 if(surface==='route'){
   // This changes one existing MapKit viewport only. No lookup or new route.
   if(active && /^(?:放大(?:一下)?(?:这(?:一)?段|本段|当前(?:这一)?段)(?:路线|路)?|把(?:这(?:一)?段|本段|当前段)(?:路线|路)?放大(?:点|一点)?)$/u.test(q))return {op:'repeat',framing:'leg'}
   if(active && /^(?:(?:回到|返回|切到|切回|显示|看看|恢复)(?:路线)?全程参照|全程参照|缩小到全程|放回全程)$/u.test(q))return {op:'repeat',framing:'context'}
   if(/^(?:查看|回到|看一下|显示|回|重看)(?:路线)?(?:全程|全览|全路线)$/.test(q))return {op:'seek',step:-1}
   const leg=/^(?:跳到|回到|显示|查看|讲)?(?:这条)?路线第([1-9][0-9]{0,2}|[一二三四五六七八九十])段$/.exec(q)
   if(leg)return {op:'seek',step:(Number(leg[1])||'零一二三四五六七八九十'.indexOf(leg[1]))-1}
 }
 if(surface==='image'){
   const nav=q.match(/^(?:(?:把|将)?(?:这份|这个|这页)?(?:文件|文档|图片|PDF|页面|这一页))?(?:调整到|翻到|切到|跳到|点一下|点击)?(下一页|上一页|放大|缩小|适合页面)(?:按钮|一点|一些|一级|一下)?$/i)
   if(nav)return {op:'press',label:nav[1]}
 }
 return interact(q,active,topic)||study(q)||route(q)||coach(q,active,surface)||lesson(q)||pageRequest(q)||null
}
