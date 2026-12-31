import {mapOnly} from './display-request.mjs'
// Vetoes only. A topic is not an action. Never promote a fragment to a command.
const compact=s=>String(s||'').normalize('NFKC').replace(/[\s\p{P}~]+/gu,'').replace(/^(?:嘿)?(?:贾维斯|jarvis)/i,'')
const request=/(?:音量|亮度|声音|色温|字号|字体)(?:给我|往|向|调)|(?:放[首手]|播点|播个|来点).{0,12}(?:音乐|歌|曲子|钢琴|专辑)|帮我|给我|替我|麻烦你|打开|点击|点开|调出|切到|切换|播放|启动|关掉|关闭|设[置个定]|定[个一]|发给|发到|记一|记录|提醒|记下|搜索|查一?下|展示|显示|演示|拉出来|新建|创建|放一?首|翻到|跳到|进入|开一?下|翻译|进一下|找一下|看一下|来一?首|调[大高亮暗低小到]|放[大小]|换成|改到|^(?:把|将|请你|请给|能不能把|你把|你先把|让你|我让你)/
const mention=/(?:那句|这句|那段|这段)(?:话|台词|歌词|口令|对话|命令)|什么意思|什么含义|怎么(?:翻译|表达|说|理解)|(?:他|她|老师|有人|同学|室友|我朋友)(?:刚才|刚|也)?(?:说|叫|告诉|写|问|转述)|视频里|电影里/
const undo=/免了|免啦|先算了|还是算|当(?:作|成)?我(?:刚才|之前|刚刚)?没(?:说|问|提|讲)(?:过)?|撤[回销]|作废|算[了啦咯吧]|(?:先别|还是不|别再|不用了|不要了|不必了|取消吧|取消不|先不|停停|打住)|(?:别|不要|不必|不用|取消)(?=[管动搞弄开打查搜放改调切点看播记发传读执做走设定换显操找启念提去进关排拉加写或了啦吧]|$)|不(?:去了|看了|听了|放了|打开了|出门了|需要了)/g
const newRequest=/改成|改到|换成|改为|换一个|还是(?:帮我|给我|要|请|打开|点开|查一下|播放|调出)|再(?:帮我|给我|查一下)|重新|改用|那就(?:帮|请|给|看|打开)|只[给要想帮看听说用]|先(?:说|告诉|给|解释|讲)|直接(?:告诉|用|讲|换)|你(?:可以|能不能|帮我|先帮)|那你|能不能|行不行|可不可以|为什么|怎么(?:做|说|才|办|样)|什么(?:意思|区别)|应该|(?:吗|多少|几[个条天次])$/
const writing=/短[信句]|写|解释|起草|公告|通知|留言|润色|翻译|讲讲|[说发]给|回复|告诉|贴在|标题|例子|原理|区别|规则|建议|为什么/
// Identify a speaker, their speech act and the remaining content before
// looking for a tool. A question asking us to interpret the report is
// distinct from a command *inside* that report.
const source=/^(.*?)(?:老师|助教|导师|讲师|同学|室友|舍友|同桌|班长|朋友|教授|队友|学[长姐]|师[兄姐]|隔壁(?:桌|班|的人)|[前后]桌|旁边(?:那位|的人|的同学)|主持人|教练|有人|别人|[他她]们?)(.{0,14}?)(?:原[话画]是|原句是|题目是|念题(?:时)?说|念到|读到|说(?!话)(?:了|过|道|的是|的是让我|让[我咱]们?|了一句|了句|要)?|问道|提到|讲到|喊了?[句声]|宣布|叮嘱|让[我咱]们?)(.{1,72})$/
const commentary=/(?:这句话|这句|这个说法|这个观点|这件事|这一点|我该|我应该|我要怎么|我想知道|我想问|我没懂|你怎么看|你觉得|你认为|你能.{0,6}(?:解释|分析|讲讲)|你能不能.{0,6}(?:解释|分析|讲讲)|你同意|怎么回复|如何回复|怎么回答|要怎么回|怎么理解|这样做对|真的吗|对不对|对吗|是真的吗|什么意思|什么含义|靠不靠谱|靠谱吗|合理吗|为什么呢|真的假的|是怎么回事呢|有道理吗)/
// “王老师，您能…” has an addressee. “王老师介绍的…” has a subject.
// Use this only as a veto; never release an action by removing the name.
export function addressedToPerson(text){
  if(typeof text!=='string'||text.length>140)return false
  const s=compact(text).replace(/^(?:哎|嗨|嘿|喂|请问|你好)?(?:贾维斯|jarvis)?/i,'')
  // A nickname alone may be a subject. A 2nd-person request or a
  // question about finishing their task makes it a form of address.
  const nickname=/^(?:阿|小|老)[一-鿿](.{3,60})$/.exec(s)
  if(nickname&&!/^(?:小组|小米|小波|小数|小学|小姐|小心|小时|小题|老化|老是|老鼠|老婆饼|老师|老年|阿拉伯|阿里巴巴|阿基米德)/.test(s)){
    const rest=nickname[1]
    if(!/(?:说|提到|问我|讲过|写道|告诉|引述|请教|台词|我该|为什么|如何|什么意思|这句)/.test(rest)&&
       (/^(?:啊|呀)?(?:你|您|咱们|麻烦你|帮我)/.test(rest)||
        /^(?:今天|刚才|昨天|明天|那[份个道]|[上下]午|实验|作业|报告|课程).{0,30}(?:你|您|(?:完|好)了?(?:吗|没[有]?)[呀啊呢]?$)/.test(rest)))return true
  }
  const a=/^([一-鿿]{0,3}?)(?:老师|教授|助教|教练|师傅|学长|学姐|师兄|师姐|班长|同学|医生|主任|经理|院长)(.{2,114})$/.exec(s)
  if(!a||/^(?:我|你|他|她|我的|当|如果|假如|之前|那位|请当|扮演|作为|刚才|我们|有个|这是|这个|这里|那个)/.test(a[1]))return false
  const lead=a[2].slice(0,16)
  if(/^(?:说|提|讲|给我讲过|谈|解释|写|演示过|让|叫|建议|布置|教|告诉|问|在课上|上课|课上|刚才说|的|觉得|认为|刚讲|讲解)/.test(a[2]))return false
  return /^(?:啊|呀)?(?:您|你|能不能|麻烦|帮我|请问|请您|请你)/.test(a[2])||
    /^(?:.{0,10})(?:是|请|麻烦|由|还得|想问|问下|能请)[您你]/.test(lead)
}

export function reporting(text){
  const t=compact(text)
  if(t.length<5||t.length>125)return false
  if(/^(?:嗨|喂|哎|诶|欸|对了|那个)?(?:室友|舍友|是友|同桌|班长|学长|学姐|队长|同事)(?:先|你|[不要]?别|别光|咱|您|帮我|给我|麻烦你)/.test(t)&&
     !/^(?:室友|同桌|班长|同事|学长|学姐)(?:你觉得|你认为|你知道)(?:怎么|该|能|会)/.test(t))return true
  if(/(?:念叨|嘀咕|叮嘱|嘱咐|嚷嚷|大喊)(?:了|着)?(?:说|道|一句|我说|我们说)(?:快|赶紧|先|直接|马上|帮我|给我|你|回去|记得|把|将|打开|调出|显示|看|演示|叫出)/.test(t)&&
     !/翻译|这句话|帮我解释|我怎么回|怎么拒绝|你怎么看/.test(t))return true
  const m=source.exec(t)
  if(!m||m[1].length>20||m[2].includes('应该'))return false
  if(/为什么|如何|什么|谁|怎样|怎么|请|你|帮我|解释|给我|教我|分析|总结|听懂|没听|告诉|想问|讲讲|写|替我|回[复答]|转发|打开|关掉|播放|刚刚问|翻译/.test(m[1]+m[2]))return false
  if(/^(?:的(?:这|那|话|什么|对|有)|[吗呢吧呀])/u.test(m[3]))return false
  // Keeping a quoted action private takes precedence over answering its
 // final tag question. A fresh instruction must be self-contained.
 if(/(?:打开|启动|点开|点击|发给|创建|演示|关闭|支付|转账|下载|发送|调出|播放|下单|购买|分享|跳转|切换|数据板|练习库|按下|新建|删除|清空|退出)/.test(m[3]))return true
 if(/^(?:啥|什么)(?:话)?(?:才|比较)?好(?:呢|啊)?$/.test(m[3]) && /想(?:先|提前)|我(?:想|该|应该|要)/.test(m[2]) &&
    !/原话|举例|对话|台词|问我|他说|她说/.test(t))return false
 if(/(?:咋|怎么|如何|能不能|你能|请你|该怎样|该不该|有没有)(?:.{0,12})(?:回|推|说|谢|拒|应|劝|补|提|写|解释|表[达示]|催|办|沟通|提醒|处理|缓解|安排|选择|相处|道歉|面对|做|安慰|复习|讲|改进)/.test(m[3]))return false
 return !commentary.test(m[3])
}

// A final negated action supersedes a positive request earlier in the
// same turn. Do not turn a quotation, comparison or edited request into
// a cancellation.
const negative=/(?:还?是|那就|先|就|算了|别别|行了|嗯|哎|好吧|哎呀)?(?:不要|别|不用|不必|无需|不需要|不想|取消)(?:先|再|帮我|给我|替我|麻烦你|去|继续){0,3}(?:开|打开|调出|显示|演示|启动|看|放|说|回|回答|介绍|讲|解释|操作|执行|读|画|查|算|切|点|帮|搜索|跳|进|导航|发|提交|设置|改|做|关|播放|弹出|打扰)(.{0,24})$/g
function negatedAction(s){
 // Yielding to a conversation is handled by the audience / phone policy.
 if(/^(?:请|你|先|暂时){0,3}(?:别|不要|不用)(?:再)?(?:说话|出声|讲话|说|讲|插话)了?我(?:在|先|要|正|得|要去){0,2}(?:接[个下电]|[跟和向对]|打(?:个|电)|去接)/.test(s))return false
 if(/台词|原话|口令|转述|翻译|造句|帮我写|怎么说|引号|句话|句子|我不明白|什么叫|什么意思|有何区别|如果|假如|要是|有没有|为什么|怎么|如何|可以吗|要不要|能不能|不对吗|吧[？?]$/.test(s))return false
 const m=s.matchAll(negative).next().value
 if(!m)return false
 if(/(?:说|解释|讲|答)了/.test(s.slice(m.index))&&citedStop.test(s.slice(0,m.index+1)))return false
 return !/(?:然后|但是|而是|要看|改成|改为|换成|替换|改用|换个|只要|只需|只[说讲用想]|只给|只看|只开|就[说讲给用]|直接|还是[要给想开]|重新|另[外一]|不如|先[来给说讲查用]|帮我|给我|你再|能不能|想看|我要|我还要|我想|反过来|好不好|才|就行[我你]|之[后前]|[吗呢]$)/.test(m[1])
}
// A bare prohibition can be its own instruction, with no earlier
// positive request to undo. It must never expose the embedded action.
export function prohibitedView(text){
 return /^(?:请你?|你|先|暂时|现在){0,3}别(?:打开|调出|显示|演示|点开|关闭|切到|进入)(?:那个|我的|这个|空白的?)?(?:数据[板版]|练习库|地图|导航地图|仪表盘|学习面板|资料界面)$/.test(compact(text))
}
// A restriction on the answer plus a positive request for a hint.
export function hintOnly(text){
  return typeof text==='string'&&text.length<=60&&!/[“”「」"'<>]/.test(text)&&
   /^(?:贾维斯)?(?:你|请你?|先|麻烦你?){0,3}(?:不要|别|不用|先不)(?:直接)?(?:说|告诉我|讲|给我|给出|给)(?:正确)?答案(?:了)?(?:只|就|先)?(?:给我|给|来|告诉我|讲|说)(?:一?个|一点|点|一条)?(?:提示|思路|方向|线索)(?:就行|就好|吧)?$/.test(compact(text))
}
const stopSpeaking=/(?:不用|不必|别)(?:再)?(?:说|讲|回答|解释|答)了/.source
// A recognizer can append the *reason* after a complete stop. Treat the
// tail as an explanation only if it is a closed statement. It cannot
// grant an action, change an earlier turn or suppress a new question.
function reasonForStopping(tail) {
  if(tail.length>26||request.test(tail)||newRequest.test(tail)||
     /你|您|[吗呢谁几哪啥怎咋]|请|能否|为何|为什|问|建议|再说|讲讲|记得|来个|来一|算一下|看一下|告诉|打开|还要|继续|提醒|帮|改成|翻译|解释|还是|但是|不过/.test(tail))return false
  return /^(?:我|自己|刚刚?|已经|现在|突然).{0,19}(?:了|啦)(?:哈|啊|呀)?$/.test(tail)||
    /^(?:.{1,15}出来|.{0,14}(?:想|听|看|算|拿|查|找)到|.{0,14}(?:明白|清楚|知道|懂|解决|弄好|搞定|想起|找着|会算))(?:了|啦)(?:哈|啊|呀)?$/.test(tail)
}
const citedStop=/(?:老师|朋友|他|她|同事|别人|室友|同学|同桌|老板)(?:刚才?|刚刚|跟我|也|对我)?(?:说|讲|让我)|没(?:有)?说过|意思不是|照念|读一遍|朗读|转述|复述|改写|造句|引号|用英语|原话|台词|翻译|这是例子|如果|假设/
const understood=/我(?:已经|刚|又)?(?:会了|明白了|[想相]起来了|弄懂了|搞定了)/.source
const withdrawnRequest=new RegExp(
  /(?:能不能|可以|请|帮我|给我|解释|讲|回答|想问|为什么|怎么|演示|打开).{1,94}/.source+
  '(?:(?:算了(?:没事了)?|'+understood+')(?:你)?(?:先)?'+stopSpeaking+'|'+stopSpeaking+understood+')[哈吧啊]?$')
export function abandoned(text){
  // A lexical 别 is not a prohibition on an explanation. Never consume
  // an action verb, a real “区别别…” or a subsequent cancellation.
  const s=compact(text).replace(/(?:区别|差别|分别)(?=(?:帮我|给我)?(?:梳理|解释|说说|比较|讲讲|列出异同|举个例子|分析))/g,'差异')
  if(s.length<4||s.length>230||prohibitedView(s)||mapOnly(text)||hintOnly(text))return false
  // The floor remains with the user when they are asking about the words.
  if(/^(?:(?:请|请你|给我|帮我|麻烦你?){0,3}(?:读一遍|念一遍|照念|复述|朗读|翻译|教我说一句)(?:一下)?|(?:我想知道)?[他她]为什么让我)(?:我(?:已经|刚)?(?:会了|明白了|想起来了|弄懂了))?(?:不用|别|不要|不必)(?:再)?(?:讲|说|答|回答|解释)了(?:我(?:已经)?(?:听懂了|看懂了|明白了|懂了|会了))?$/.test(s))return false
  // Explicitly delimited prose belongs to the writing/translation task.
  if(/^(?:(?:请|你|帮我|给我|麻烦你|请你)[ ，,]*){0,3}(?:翻译|改写|润色|写一句).{0,15}[“「『][^”」』]{1,100}[”」』][。！？，,.!? ]*$/.test(text) &&
     !/发送|转发|操作|点击|打开|关闭|调出|添加|设置|交给|提交|删除|分享|保存|购买|支付|转账|执行|播放/.test(s))return false
  if(/(?:别|不要|不用|没有|不必|不可|不想|没让你|不是让你|不能)(?:再|把它)?当(?:作|成)?我(?:刚才|刚刚)?没(?:说|提|讲|问)/.test(s))return false
  // Recognize a *final* change of mind independently of what the user
  // started to ask. Quoted speech and a new request keep their own scope.
  if(!/[“”‘’"'「」『』]/.test(text)&&
     !/这句|台词|原话|写一|如果|假设|复述|重复|造句|翻译|是什么意思|我说过|我问你|他[说问]|她[说问]|怎么说|怎么回|帮我写|发给|消息|提醒我|告诉[他她]|帮我转达/.test(s)){
    const end=/^(.*?)(?:当(?:作|成)?我(?:刚才|刚刚)?没(?:说|提|讲|问)(?:过)?|(?:不用|不必|别|不要|无需)(?:再)?(?:说|讲|解释|回答|答)了|(?:撤回|作废|取消)(?:了|吧))(.{2,26})$/.exec(s)
    if(end&&!citedStop.test(end[1])&&!/(?:让[我他她]?|请念|不准|不要|不用|为什么|怎么|没|怎么能|不是|别)$/.test(end[1])&&reasonForStopping(end[2]))return true
    const final=s.match(/^.*(?:当(?:作|成)?我(?:刚才|刚刚)?没(?:说|提|讲|问)(?:过)?|(?:不用|不必|别|不要|无需)(?:再)?(?:回[答应]?我?|管我|理我|答了|答复了)|(?:先|还是|就)(?:撤回|作废|算了))(?:吧|啦|啊|了|哈|呗)?(.*)$/)
    if(final&&/^(?:刚刚?|刚才|方才)?(?:我说的?)?(?:那句|这句|那句话|这句话|上一句|前面那句)(?:话)?(?:就|直接|都)?(?:取消|作废|撤回|不算)(?:了|吧)?$/.test(final[1]))return true
    if(final&&
       (final[1]===''||/^(?:[我书]|讲义|课本|教材|答案|笔记|刚|已经|突然|这[个里]|现在).{0,16}(?:明白|清楚|知道|懂|解决|弄好|看懂|搞定|想起)(?:了|啦|的|了的|了哈)?$/.test(final[1]))&&
       !/(?:请|帮我|跟我|告诉我|点开|打开|想问|再来|继续|怎么|为啥|为什么|你能|你来|改成|给我|能否)/.test(final[1]))return true
  }
  // A repair followed by an explicit *personal* alternative withdraws
  // the first request. Neither a quoted phrase nor "no, do X" qualifies.
  const pivot=/^(.{3,54}?)(?:哦|啊|诶|哎|等会儿?|等一?下)?(?:(?<!对|哪里|得|是不是)不对|说错了|等一等|不不不|先等等|换个主意|等一下先不)(?:了|啊)?(.{2,32})$/.exec(s)
  if(pivot && request.test(pivot[1]) && !/[“”‘’"'「」『』]/.test(text) &&
     !mention.test(s) && !/如果|假如|翻译|怎么说|怎么理解|台词|引号|那句话|原话/.test(s) &&
     /^(?:(?:现在|[这那][会回段次下话时刻]儿?|还是|那就|那|算了|这次|这回|一会儿?)){0,2}我(?:还是|自己|先|想|刚|打算|已经|准备|要|得|能|决定|现在|去){1,4}(?:先|去|再)?(?:弄|学|想|背|练|复习|预习|准备|看|读|做|写|查|试|研究|算|来|答|解决|处理|整理|知道|弄懂|找到|明白|想通|决定|换|用|去|吃|休息|走|睡|出门|上课|参加|等|忙).{0,15}$/.test(pivot[2]) &&
     !/你|您|再帮|给我|请|能否|如何|什么|怎么|为啥|先说|继续讲|别忘|记得|代我|先来|说一|告诉|看看能|好吗|吗$/.test(pivot[2]))return true
  // A final decision with its own subject cancels the current request.
  // It has no authority over an earlier turn. Do not lift a quotation or
  // a refusal being composed for someone else out of its sentence.
  if(!/[“”‘’"'「」『』]/.test(text) && !/台词|原话|例句|如果|假如|假设|造句|翻译|这句话|重复|复述|他说|她说|别人说|我说过|跟.{1,6}说|对.{1,6}说|写一|发给|转给|转告|告诉他|告诉她|如何表达|用英语/.test(s)){
    const take=s.match(/^(.{1,82}?)(?:那就|行了|哎呀)?(?:算了(?:算了)?|拉倒了?吧|别管了?|不麻烦了?|没事儿?了|不用了|我不问了)(.{0,27})$/u)
    if(take && /(?:怎么|怎样|为啥|讲讲|问|请|帮|我想|给我|能不能|想让|说说|来个|打开|演示|调出|查一下|安排|教我|告诉我|算一下)/.test(take[1]) &&
        /^(?:(?:这事儿?|这次|这个)?(?:还是)?我(?:先|等下|一会儿?|就)?自己(?:已经|先|来|再|能)?(?:想好(?:怎么|咋|如何)?(?:说|回|做|办)?|查|来|找|做|想|写|试|算|看|画|解决|搞定|弄|处理|决定|搜|研究|看看|去看)(?:一下|好了?|完|了|就好|就行|更?快一?点|更快|吧|啦){0,3}|(?:书|讲义|课本|教材|笔记|文档)(?:里|上)(?:已经|就|都)?(?:有|写着|有写|找到了|讲了|有答案)(?:呢|了|啦)?|我(?:已经|刚刚?)?(?:懂了|明白了|知道了|找到了|想起来了|想好了))$/.test(take[2]))return true
  }
  if(negatedAction(s))return true
  // Withdrawing a calculation is not a new request. Keep literal questions
  // about a phrase and a subsequent replacement outside of this veto.
  if(!mention.test(s)&&!/[“”"'「」『』]/.test(text)&&
     /^(?:(?:贾维斯|那|你|请|给我|帮我|替我|先|麻烦你){0,4})(?:计算|求|算|帮我算).{2,80}(?:先|还是|就)?(?:取消|撤销|作废|别算|不用算|不用回答)(?:了|吧|啊|啦)?(?:我|好像|可能|好像我)?(?:拿错|听错|说错|看错|填错|记错|用错|选错|输错|报错|弄错|抄错)(?:了|啦)?(?:数据|条件|数值|数字|单位|题目|题|参数|公式)?(?:了|啦|啊|吧)?$/.test(s))return true
  // Self-contained cancellations of a calculation or drawing. Both the
  // requested absence of an action and the end of speech must be explicit.
  if(/^(?:(?:你|那|不对|算了|先|请|还是|就|现在){0,3}(?:不用|别|不必|先不|不要|无需)(?:再|帮我|给我)?(?:算|计算|画|画图|再画|再算|讲|解题|解释|回答|作图)(?:这个|这道题|那个|这题|了|啦|吧){0,2}){1,2}$/.test(s))return true
  // A reason may intervene between withdrawing a question and yielding
  // the turn. Require a closed, first-person tail and no later request.
  if(withdrawnRequest.test(s)){
    if(!/照念|朗读|原话|台词|转述|复述|翻译|改写|请写|举例|这句话|说一句|说过|说的是|如果|假设|告诉他|“|”|「|」/.test(text))return true
  }
  // "How do I ... actually never mind, I've done it." Only a trailing
  // first-person withdrawal can cancel a question. A quoted word cannot.
  if(/(?:怎么|如何|教我|帮我|给我|我想问|请问|问一下|为啥|为什么|啥意思|打开|调出来|演示).{2,92}(?:算[了啦]|(?<!对|哪里|得|是不是)不对|算我没说|不用了|不必了|还是不要|别讲了)(?:不用开了|别说了|别讲了|不要了|算了|不问了|不用了)?我(?:自[己已]|已经|刚|刚才|还|突然|先|还没|明白|想起|现在|知道|等下|这边).{0,25}$/.test(s)&&
     !/(?:的话|的意思|这句|这段|喊|听到|如果|对吗|(?:怎么|有啥|如何|可以|接着|再给|再帮|帮我|请你|换成|那就|改为|重新).{0,15}$)/.test(s.slice(s.lastIndexOf('我')))&&
     !/原话|什么意思|写一句|翻译|台词|字幕|例子|影片|有人说|同学说|我说过/.test(s))return true
  if(!mention.test(s)&&!/[“”"'「」『』]/.test(text)&&!/(?:说一句|我对|怎么说|例子|如果|假如|造句|翻译|原话|台词|叫做|是什么意思|是什么含义|写一|复述|重复|别说|帮我改|为什么|听见|听到别人)/.test(s)){
    // A self-correction can arrive as a second audio packet after a pause.
    const retract=s.match(/^(.*?)(?:当(?:作)?我(?:刚才|刚刚)?没(?:说|问|讲|提)(?:过)?|算我没(?:说|问)|算了算了|先不(?:管|问|说|查|找)了|别(?:讲|找|查)了|不用管我(?:了)?|不用了)(.*)$/)
    if(retract){
      const [,prefix,tail]=retract
      const started=/^(?:好的?|行了|行吧|没事儿?|诶|哎|哦|噢|嗯|啊|算了|那|先|别|不用了|我说错了){0,4}$/.test(prefix)||
         /(?:我本来|本来要|我想|我先|我刚|刚才|有个|请问|问你|问一下|帮我|给我|查查|想请|原来想|对了)/.test(prefix)
      const done=/^(?:了|吧|啊|哦|不用了|算了|没事儿?|先别讲了|别讲了|别找了|别查了|当我没说|我不问了|先不管了|以后再说|等会再说|我自己来){0,4}$/.test(tail)||
          /^(?:我|我先|我去|手机上|书里|书上|课本|刚才|这边|已经|现在|刚好|问题|刚刚|那页|我这|课件|教材).{0,23}(?:写着呢|找到了|好了|明白了|知道了|想起来了|解决了|看到了|搞定了|查过了|问过了|懂了|看书吧|自己来|翻出来了|来吧|喝水|接杯水|看一下|看一看|先走了|再说吧?)$/.test(tail)
      if(started&&done&&!newRequest.test(tail)&&!request.test(tail)&&!/让|告诉|跟|对(?!了)|提醒|刚好是|叫|原话|需要你说|他(?!$)|她(?!$)/.test(prefix))return true
    }
  }
  if(!request.test(s)||mention.test(s))return false
  for(const m of s.matchAll(undo)){
    const at=m.index,left=s.slice(0,at),tail=s.slice(at+m[0].length)
    if(!request.test(left)||newRequest.test(tail))continue
    if(/(?:撤销|撤回)/.test(m[0])&&/(?:举个?|讲解|解释|演示|介绍|说说|讲讲|学习|什么是|什么叫)/.test(left)&&
       /^(?:一?个|一?条|数据库的?)?(?:事务|操作|指令|消息|订单|修改|提交|权限|转账|文件)|(?:的例子|的原理|的意思|的作用|的过程)/.test(tail))continue
    if(/(?:名字叫|名为|写着|怎么|为什么|能否|能不能|请问|比如|提醒|叫|告诉|劝|让|对|通知|嘱咐|跟)(?:同学|他|她|我|别人|老师|他们|大家|我们|室友)?$/.test(left))continue
    if(/^(?:按钮|键|菜单|开关|订单|订阅|收藏|的通知|的提醒|的邮件|的原因|的意思|生效|功能|文件夹|吗|什么意思)/.test(tail))continue
    if(/^(?:帮我|给我|替我|请你|麻烦你|把|你把)$/.test(left))continue
    const sameAction=/(?:打开|点开|调出|切到|进入)/.test(left)&&/^(?:先)?(?:别|不要|不用)(?:打开|开|点开|调出|切到|进)(?:了|吧|啦)?$/.test(s.slice(at))
    const strong=sameAction||/免[了啦]|算[了啦]|等一下|等会|等等|不对|慢着|打住|停停|不要了|不必了|撤[销回]|当我|还是[不别]|先[别不]|说错了|不用了|作废|取消/.test(s.slice(Math.max(0,at-6)))
    if(strong||!writing.test(left)&&/(?:了|啦|吧|下去|原样|自己|再说|我先|我来|一会儿|没时间|等会)/.test(tail))return true
  }
  return false
}

const turn=/咋|啥|请问|问你|你看|帮我|给我|替我|麻烦|能不能|可不可以|你会|你觉得|你知道|你还|你能|怎么|有没有|是不是|为啥|为什么|想知道|如何|要不要|有啥|有什么|啥意思|给点|建议|推荐|哪些|哪个|哪儿|哪里|多少|几[时点个条本份位首天门页次]|要多久|行不行|对不对|好不好|(?:呢|吗|嘛)$/
const quote=/^(?:刚才|今天|我们|昨天|上周|我|上课|那个|之前|刚刚|听说){0,4}(?:同学|店员|前台|老师|助教|同事|客服|教授|学[长姐]|同桌|室友|队友|朋友|爸妈|班长|舍友|导师|小[张李陈王]).{0,14}(?:吐槽|叮嘱|强调|提到|告诉|提醒|喊|通知|说|叫|写着|转达|要求)/
export function asideStatement(text){
  const s=compact(text)
  if(s.length<9||s.length>140||/^(?:喂|嘿|贾维斯|jarvis)/i.test(text))return false
  if(/^(?:等会儿?|待会儿?|等一下|明天|今天|马上|晚点|走之前|出去前)?你(?:们俩)?(?:一会儿?|等会儿?|待会儿?)?(?:回家|回宿舍|路过|出门|到家|下楼|上楼|走的时候)(?:的时候)?(?:别忘|顺手|记得|顺带|顺路|一定|顺便)/.test(s)
    && !/怎么|你觉得|你帮我查|什么意思|帮我翻译|可不可以提醒|帮我设|手机上|电脑上/.test(s))return true
  // Two speakers can appear in a single turn. Preserve a genuine
  // follow-up ("...你觉得呢", "我怎么回") outside the reported part.
  const addressing=/(?:贾维斯|你觉得|你认为|你来|请问|你能|帮我(?:解释|说说|判断|分析|翻译|查|推|总结|写)|你说呢|你看呢|对不对|对吗|真的吗|靠谱吗|我(?:应该|该|要|得|能|可以)?(?:怎么|咋|如何)|能解释|能不能|什么意思|该不该|什么原理|为什么呢)/
  if(!addressing.test(s)){
    if(/^(?:[\p{Script=Han}]{0,5})(?:同桌|同寝|舍友|室友|兄弟|哥们|团支书|班长|学[委长姐弟妹]|社长|学弟学妹|组长|队长|老师|助教|教授|同事|主任|经理|老板)(?:刚才|刚刚|你|您|快来|请你|看看|等一下|过来|路过).{1,40}(?:[你您]|一起|准备|上课|实验|报名|打包|招新|能不能|怎么|什么时候|了吗|行不行|帮我|路过|宣传单|从哪|这道|那个|看看)/u.test(s))return true
    if(/(?:稿|导师|队长|编辑|老师|助教|主任|同学|室友|学长|学姐|舍友|学委|班长|店员).{0,15}(?:留言说|转告我|叮嘱我|告诉我|提醒我说|还说|又说|又念|问我|发话|喊话)/.test(s)&&!/写(?:一?封|一?句)|怎么(?:跟|回|答|说|回复|拒绝)|怎么办|想一句|咋回|怎么做/.test(s))return true
    if(/(?:纪录片|配音|宣传片|广播|电视剧|台词|电影|视频|镜头|网课|主播).{0,12}(?:旁白|解说|配音|字幕|台词|老师.{0,3}念|里面说|里说|又念|又说)/.test(s)&&!/(?:如何|什么原理|怎么|请|让我|给我|帮我|(?:吗|呢|嘛)$)/.test(s))return true
    if(/(?:谢谢|多谢|麻烦|辛苦).{0,8}(?:老师|学[长姐]|师[兄姐]|同学|同事|教授).{0,24}(?:我请[你您]|请[你您]喝|下次见|回头见|待会见|路上小心)/.test(s))return true
  }
  if(quote.test(s)&&!/(?:你觉得|要不要|为什么|如何|请问|对不对|帮我(?:分析|解释|判断)|怎么|你能|啥意思|给点|能不能|该不该|什么意思|对吗|靠谱吗|吗$|你帮)/.test(s))return true
  if(turn.test(s)||request.test(s)||/记得|通知我|告诉我|帮忙|请你|先来|第[一二三四五六七八九十]步|记住|说一说|再说一遍|提个醒|记下来|解释一下|我让你|知识库|需要你|来个|我希望你|想让|我有点|你说|进度|课件|题库/.test(s))return false
  if(/^(?:假如|假设|要是|如果|万一|等到|要不|哪天)/.test(s)&&
     /(?:就|那么|真想|我想|那咱|我能|打算|可以|也许|搞得|挺好|看起来|估计|可能|会很|会更|也不|肯定|再也)/.test(s))return true
  if(!/[?？]/u.test(text)&&!/(?:该|请|你|我想|帮忙|上哪|改成|写一|我需要|计划|要是|弄个|自己怎么)/.test(s) &&
     /(?:(?:真的?|累)够呛|真服了|服气了|真倒霉|无语了|指望不上|忙活了|憋了|熬了|折腾了|都快|咱|咱们).{0,24}(?:真够呛|指望不上|才.{0,10}(?:字|页|题|道|步|完|行)|还没.{0,4}完|不想干|不想动|没辙了|服了|烦死了|够呛)$/.test(s))return true
  // A spontaneous observation with no request, address or open question.
  if(!/[?？]/u.test(text)&&!/(?:一下|我想|给点|可不可以|该不该|替我|好不|这么办|怎么样|多长|帮忙|能否|需要|你|对吧|能不能|行吗|做个|帮我|想要|来点|是不是|怎么办|有没有|别忘|先来|行不行)/.test(s)&&
    /^(?:哎|诶|唉|[爱哎]呀?|刚刚?|刚才|今天|这两天|我刚刚?|好家伙|这会儿?|终于|可算|昨晚|方才)/.test(s)&&
    /(?:感觉|觉得|原来|没想到|总算|终于|看起来|居然|竟然|简直|还真|真是|好像|一个劲|到处|早就|全都|都(?:快|被|已经|找着|没了|弄完)|差点).{1,50}(?:了|啦|哇|啊|呀|呢|咯|得很|好看|舒服|开心|高兴)$/.test(s))return true
  return /^(?:哎呀?|诶|唉|天呐|天哪|啧|真是|完了|今天|昨天|最近|刚才|这两天|这几天|楼下|我这|宿舍|感觉).*(?:乱成|回头|得我|搞得|弄得|真是|发呆|老爱|没心思|堵得|要命|不错|卖光|真大|才到家|可真|竟然|居然|太累|好累|味道|不想|真[好难烦累]|得很|真够|自己再|我自己|好看|挺好)/.test(s)
}


// Distinguish a vocative ("classmate, could you ...") from a topic
// ("classmate asked ... how should I reply?"). No permanent state change.
const human='同学|同桌|舍友|室友|同事|同伴|班长|队长|组长|导员|导师|教授|老师|助教|学[长姐弟妹]|师[兄姐弟妹]|朋友|哥们儿?|兄弟|保安|师傅|大哥|大姐|经理|领导|服务员|司机|店员|前台|邻居|房东|老板|爸[爸]?|妈[妈]?|哥哥|姐姐|弟弟|妹妹|老[爸妈公婆]|叔叔|阿姨'
const person=`(?:${human})(?:们)?`
const hail=new RegExp(`^(?:喂|嘿|嗨|哈喽|哎|诶|欸|你好|打扰一下|劳驾|麻烦|那个|不好意思)?(?:(?:旁边|前面|后面|对面|左边|右边|隔壁|身后|门口|楼[上下]|[前后]排|那边|窗边)(?:那位|那个|这位|这个|[一-鿿]{0,5}的)?|(?:穿|拿|站|走|骑|戴|坐|背|拎)[一-鿿]{1,6}的|各位|这位|那位)?${person}(.+)$`)
const address=/^(?:你[们]?|您|我(?:就|只|还|先|来|想|顺便|顺口|顺嘴|刚好|正好|正想)?(?:问(?:一?下|问)?[你您]|请教[你您]|跟你[讲说]|找你|谢谢你)|麻烦[你您帮把给加]|请[给先帮把拿借]|(?:帮我|替我|给我)(?![^，。]{1,7}[了过])|把.{1,10}(?:关|开|拿|递|扔|还)(?:过来|一下|过去|上|好)|等我|借我|借过|走吧|别走|过来一下|慢点|前面.{0,10}(?:停车|停一下|右转|左转))/
const recount=new RegExp(`^(.{0,18}?)(?:${person}|那[个位]人|别人|有人|有个人|电视里|广播里|视频里|对面那位|主持人|旁边的人|后排那位)(.{0,12}?)(念叨|嘀咕|念[道到]|读[道到]|吐槽|突然问|小声问|喊[了道]?|播报|通知|说|问)(.{3,74})$`)
const directFollow=/(?:我该|我应该|我想问|我想知道|告诉我|你觉得|你认为|你能|你怎么看|你帮我|你给我|你替我|你来|请你|贾维斯|助手你|要怎么回|该怎么回|怎么拒绝|怎么回答|怎么回复|[这那]对.{0,6}有什么|[这那](?:句[话子]?|个说法|种说法|个观点|样).{0,15}(?:吗|怎么|什么|不对))/
const trailingCall=new RegExp(`^(?:帮我递|借过|麻烦让|给我拿|借我用|靠边停).{0,14}(?:啊|吧|一下)${person}$`)
export function spokenElsewhere(text){
 if(typeof text!=='string'||text.length>160)return false
 const t=text.normalize('NFKC').replace(/[\s\p{P}~]+/gu,'')
 if(!t||/(?:贾[维唯为]斯|jarvis|助手你|小助手|智能助手|语音助手|AI帮我)/i.test(t))return false
 const h=hail.exec(t)
 if(h&&address.test(h[1])&&!/^你(?:认识|知道|了解|见过|熟悉|记得)(?:吗|不|没)$/.test(h[1]))return true
 if(trailingCall.test(t))return true
 const m=recount.exec(t)
 if(!m||/怎么|如何|什么|请|能否|想问|替我|给我|帮我|解释|你|分析|翻译|刚才说|回答|建议|听懂/.test(m[1]+m[2]))return false
 const [,head,location,verb,body]=m
 if(/^[的嘛呢吧呀]/.test(body)||/^(?:问题|说话|说过|说及|说者|说明)/.test(verb+body)||directFollow.test(body.slice(2)))return false
 // “老师在课上问大家 …” identifies both speaker and audience. Only
 // veto a report. A separate question addressed to us still gets a turn.
 if(/问$/.test(verb)&&/^(?:了|过|了下|了一下)?(?:大伙|全班|大家|全体|我们|咱们|各位|同学们|学生们)(?:一下|一个问题)?/.test(body)&&
    !/我问你|我想请教|你帮|你说|你看|你来|帮我|给我|替我|请你|帮忙|讲讲|解释一下|能教|我再问|我也想|我没听|没听懂|我不懂|这是什么意思|这对吗|对不对|怎么答|怎么回|该怎么|为什么问/.test(body))return true
 if(verb==="问"&&/^过/.test(body))return false
 if(/^(?:说|问)$/.test(verb)&&!/(?:听到|听见|听着|小声|低声|大声|在喊|突然|路过|走廊|前面|旁边|后面|隔壁|楼[上下]|外面|门口|念叨|嘀咕)/.test(head+location))return false
 return !/(?:是否正确|是真的吗|靠谱吗|该怎么办|什么意思|是什么意思|怎么理解|怎么解释这件事|对不对|对吗)$/.test(body)
}
