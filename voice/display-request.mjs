// Only identify an existing reversible surface. Parse the whole utterance,
// including any preamble: never keep just the suffix after another command.
const done=/^(?:我?(?:刚刚?|已经|总算|终于|正好)?(?:学完|看完|复习完|过完|听完|读完|整理完|搞懂|弄懂)(?:了)?(?:第[一二三四五六七八九十两]{1,2}[章节讲]|这[章节讲]|(?:数据库的?)?(?:第[一二三]?)?(?:范[式事]|关系代数|关系模[型式]|函数依赖|索引|事务|视图|连接|主键|外键|表设计|并发控制))|(?:索引|范式|课件|这[章节讲])(?:刚|已经)?(?:学完|看完|复习完|听完))(?:了|啦|之后|以后)?/
// Small completed clauses are optional. Each one must end before the
// actual request, and may not be a report, a condition or a second action.
const studied=/^我?(?:刚刚?|已经|总算|终于)?把(?:数据库的?)?(?:关系代数|范式|关系模型|索引|事务|函数依赖|主键|外键)(?:这|那)?[节章课讲]?(?:复习|学|过|读|看|听)完(?:了|一遍)?/
const overview=/^(?:行了|好了)?(?:先?不(?:闲聊|聊[闲嫌]篇)了|(?:刚刚?|总算|终于)?忙(?:活)?完(?:了|这(?:一)?[阵会]子)?(?:还没看(?:汇总|统计)呢?)?)/
const orient=/^(?:等会儿?|一会儿?|待会儿?)?我(?:想|要|打算|准备)?自己(?:对着屏幕)?(?:看|认|辨认)(?:下|一下)?(?:方位|方向)/
const free=/^(?:手感|状态|精力|时间|感觉)(?:正好|正佳|还行|不错|挺好|刚好|还不错)(?:着呢|呢|了)?|^(?:(?:我|这会儿?)(?:正好|刚好|现在)?有(?:点时间|空)|刚腾出手)/
const ready=/^(?:我?(?:待会儿?|一会儿?|马上|等下)?要出门|我(?:想|要|准备)自己(?:选|标|画)(?:一?下|几个)?点)/
const purpose=/^(?:我?(?:手头安排是|正好|打算|想|准备|得)(?:先|再)?(?:刷|做|练)(?:两道|几道|会儿?|点)?题)/
const polite=/^(?:(?:那就|现在|先|直接|你|请你?|麻烦你?|帮我|替我|给我|只|就){1,4})/
const omit=/^(?:先)?(?:不用|先别|不必|别|无需)(?:填|写|设|输|选择|设置|输入|规划)(?:任何)?(?:地址|路线|目的地|起点|终点|位置|地点)/
const bank=/^(?:那[份个]|一[份个])?(?:数据库(?:(?:这|那)?门?课(?:程)?)?(?:的|在)?(?:练习库(?:里|上)?的?)?|练习库(?:里|理|上)?的?数据库(?:这门?课)?的?)(?:课程|配套)?(?:练习)?题库(?:页面|界面|页)?$/
const map=/^(?:(?:那|这|一)?[张幅个])?(?:(?:没|未|不)(?:填|输入|带|设置)(?:任何)?(?:地址|地点|位置|终点)的)?(?:空白的?|空的)(?:导航)?地图$/
// Asking for an empty view can explicitly exclude setting a destination.
// Both clauses must be consumed. No user-supplied location can be returned.
const noPlan=/^(?:这次)?(?:先)?(?:不用|别|不必|无需|不需要|不要)(?:你|帮我|给我)?(?:再)?(?:(?:去)?(?:规划|设置|选择|设|填|定|输入)(?:任何)?(?:路线|路径|目的地|起点(?:和终点)?|终点|位置|地点)){1,2}(?:了)?/
const emptyMap=/^(?:(?:给我|帮我|替我|先|只要?|请你?|麻烦你?){1,4})?(?:把(?:一张)?空白的?(?:导航地?图|地图)(?:给我|帮我)?(?:打开|调出来|显示出来|展开)|(?:打开|调出|显示|展示)(?:一下)?(?:一张)?空白的?(?:导航地?图|地图))(?:给我)?(?:看看|看一下)?(?:方位|方向)?(?:就行|就好|即可)?(?:吧|呀|啊|吗|了)?/
// An explicit location can precede the verb, attach to the object or
// complete the verb. Keep the entire utterance, including any conditions.
// The grammar can name only a local view, never an external operation.
const setup=/^我?(?:刚刚?|刚才|已经)?(?:把(?:手头的?)?(?:草稿|稿子|文稿|作业|报告|笔记|讲义)(?:理|整理|做|写|改)完|(?:整理|收拾)完(?:了)?(?:书桌|桌子|书包|桌面))(?:了)?(?:我?(?:准备|打算|想)(?:看|读)(?:一?会儿?)?书)?/
const location=/^(?:在|到)?(?:我这边的?|我的?)?屏幕上面?/
const skipRoute=/^(?:先|暂时|这次)?(?:不|不用|不必|无需)(?:设|设置|填|输入|选择|指定|规划)(?:任何)?(?:目的地|起点|终点|路线)/
export function screenView(text) {
 if(typeof text!=='string'||text.length>62||!text.includes('屏幕上')||!/^[一-鿿，, ！!。]{6,62}$/u.test(text))return
 let s=text.replace(/[,， ]/g,'').replace(/[。！!]$/,'').replace(/^(?:嘿|你好)?贾维斯/,'')
    .replace(/(?:看一眼|看一下|看看)?(?:就好|就行|即可)?(?:了?吧|呗|啊|呀)?$/,'')
 const settled=setup.test(s)
 s=s.replace(setup,'').replace(polite,'')
 const omitted=skipRoute.test(s)
 if(omitted)s=s.replace(skipRoute,'').replace(polite,'')
 if(location.test(s))s=s.replace(location,'').replace(polite,'')
 else if(/^把屏幕上(?:面)?的/.test(s))s=s.replace(/^把屏幕上(?:面)?的/,'把')
 else if(!/^把.+(?:放到|放在|铺在|铺到|显示到|显示在|展示在)屏幕上(?:面)?$/.test(s))return
 const front=/^(?:打开|调出|切到|展示|显示|展开)(?:一?下)?(.+)$/.exec(s)
 const back=/^把(.+?)(?:给我|帮我|先)?(?:调出来|打开|显示出来|展开|(?:放到|放在|铺在|铺到|显示到|显示在|展示在)屏幕上(?:面)?)$/.exec(s)
 const noun=(front||back)?.[1]
 if(!noun)return
 if(!settled&&/^(?:一张)?空白的?(?:导航)?地图$/.test(noun))return 'map'
 if(omitted)return
 if(/^(?:我的)?数据[板版]$/.test(noun))return 'board'
 if(/^(?:我的)?练习库的?(?:主页|首页)$/.test(noun))return 'home'
}
export function mapOnly(text) {
 if(screenView(text)==='map')return true
 if(typeof text!=='string'||text.length>66||!/(?:空白的?)(?:导航地?图|地图)/.test(text)||!/^[一-鿿，、。！!, ？?]{6,66}$/u.test(text))return false
 let s=text.replace(/[,，、 ]/g,'').replace(/[。！!？?]$/,'').replace(/^(?:嘿|你好)?贾维斯/,'')
 const may=/^(?:能不能|可不可以|可以|能否)/
 if(/[?？]$/.test(text)&&!may.test(s))return false
 s=s.replace(may,'')
 const begin=noPlan.exec(s)
 if(begin)s=s.slice(begin[0].length)
 const req=emptyMap.exec(s)
 if(!req)return false
 const rest=s.slice(req[0].length)
 return !rest||(!begin&&noPlan.exec(rest)?.[0]===rest)
}
// A bank is a destination. It is not a request for a score card.
// Keep this grammar closed: even the correction path can express only
// a single local study view with a known course, never a chained tool.
export function bankDestination(text) {
 if(typeof text!=='string'||text.length>78||!/题库/.test(text)||!/^[一-鿿，、。！!, ？?]{6,78}$/u.test(text))return
 let t=text.replace(/[，、, ]/g,'').replace(/[。！!？?]$/,'').replace(/^(?:你好|嘿)?贾维斯/,'')
 if(/[?？]$/.test(text)&&!/^(?:你|请问)?(?:能不能|可不可以|能否)/.test(t))return
 t=t.replace(/^(?:我)?(?:准备|想|打算)(?:先)?刷题(?:啦|了)?/,'')
   .replace(/^(?:你|请你?|帮我|给我|先|麻烦你?|能否|能不能|可不可以){0,4}/,'')
   .replace(/(?:吧|呗|好吗|就行|就好|了)$/,'')
 const pivot=/^(?:在练习库(?:里|上|里面|中))?(?:打开|切到|进入)(?:软件工程|数据库|信号(?:与系统|和系统)?)(?:课(?:程)?|题库)?(?:哦|啊)?(?:不对|说错了|说错啦)(?:还是|请|帮我)?(?=打开|切到|换成|改成)/
 const replaced=t.replace(pivot,'')
 if(replaced!==t)t=replaced.replace(/^(?:换成|改成)/,'打开')
 const word=/^(?:打开|进入|切到|点开|调出)(?:一下)?(.+)$/.exec(t)||
      /^(?:把|将)(.+?)(?:给我|帮我)?(?:打开|显示出来|调出来)$/.exec(t)
 if(!word)return
 const m=/^(?:(?:练习库|学习平台)(?:里(?:面)?|上|中)?的?)?(软件工程|数据库(?:系统)?|信号[与和]系统)(?:这门|那门)?(?:课程|课)?的?(?:练习|配套)?题库(?:页面|页)?$/.exec(word[1])
 if(m)return m[1]
}
// Navigate to a local surface only when the full request names it.
// Do not infer a landing page merely from the presence of a school term.
export function studyHome(text){
 if(typeof text!=='string'||text.length>72||!/(?:练习库|学习平台|学习工作台)/.test(text)||!/^[一-鿿，、。！!, ？?]+$/u.test(text))return false
 let s=text.replace(/[,，、 ]/g,'').replace(/[。！!？?]$/,'').replace(/^(?:嘿|你好)?贾维斯/,'')
 if(/[?？]$/.test(text)&&!/(?:可以吗|好吗|行吗)$|^(?:你|请问)?(?:能不能|可不可以|能否)/.test(s))return false
 s=s.replace(/^(?:我)?(?:想|要|想要)(?:看看|看一下|看)(?:今天|本周)?(?:各科|课程|科目|学习)的?(?:总览|概况)/,'')
    .replace(/^(?:直接|请你?|先|麻烦你?|帮我|给我|你|能不能|可不可以|能否){0,5}/,'')
    .replace(/(?:吧|呗|就好|可以吗|好吗|行吗)$/,'')
 const body=/^(?:跳到|打开|进入|调出|点开|回到|切到)(?:一下)?(.+)$/.exec(s)||
            /^(?:把|将)(.+?)(?:打开|调出来|切出来|显示出来)$/.exec(s)
 return !!body&&/^(?:我的)?(?:练习库|学习平台|学习工作台)的?(?:首页|主页|手页)$/.test(body[1])
}
// A damaged destination remains a *question*, never a command.
// Narrowly ask for a full new request. No pending yes/no approval.
export function studyRepair(text){
 if(typeof text!=='string'||text.length>55||!/^[一-鿿，、。！!, ]+$/u.test(text))return false
 const t=text.replace(/[,，、。！! ]/g,'')
 if(!/(?:题库|[首手主]页)(?:吧|呗)?$/.test(t)||!/(?:学习[台才财彩]|学习平台)/.test(t)||
   /(?:别|不要|不要开|不用|无须|无需|没有|还没|不能|不行|没让|取消|撤回|算了|不想|不再|不必|不准|不许|不需要|不问|等等|先停|暂停|关|删|发|给[他她你]|转|原话|说|写|读|问|听|人家|朋友|复述|[他她您]|同[桌事学]|老师|权限|消息|微信|支付|购买|账号|收起|电脑|文件|还有|然后|并且)/.test(t))return false
 return /^(?:直接|麻烦|请你?|请|先){0,3}(?:帮我|给我)(?:要开|打开|调出|点开|进入|跳到)学习/.test(t)||
    /^(?:我)?(?:准备|想|打算)刷题(?:了)?在学习.{2,18}不对.{0,3}开(?:数据库|软件工程|信号)/.test(t)
}
export function viewRequest(text){
 const screen=screenView(text)
 if(screen)return screen
 if(studyHome(text))return 'home'
 if(mapOnly(text))return 'map'
 if(typeof text!=='string'||text.length>66||!(/^[一-鿿，、。！!, ]{6,66}$/u.test(text)))return
 let s=text.replace(/[,，、 ]/g,'').replace(/[。！!]$/,'').replace(/^(?:嘿|你好)?贾维斯/,'')
   .replace(/^(?:哎呀?|诶|欸|嗯|那个|好嘞|对了)/,'').replace(/(?:就行|就好|即可)?(?:了|吧|呀|啊|哈|呗|啦)?$/,'')
 const course=done.test(s)||studied.test(s)||purpose.test(s)
 const trip=ready.test(s)||orient.test(s)
 const seen=overview.test(s)
 // A completed chapter may be followed by a stated study plan.
 // Do not transfer that preamble to a map or an unrelated panel.
 if(course)s=s.replace(done.test(s)?done:studied,'').replace(purpose,'')
 else if(trip)s=s.replace(ready.test(s)?ready:orient,'')
 else if(seen)s=s.replace(overview,'')
 s=s.replace(free,'').replace(polite,'')
 const empty=omit.test(s)
 if(empty)s=s.replace(omit,'').replace(polite,'')
 const last=/^(.*?地图(?:打开|调出来|显示出来|展开)?)(.+)$/.exec(s)
 const end=last&&last[2].replace(omit,'')===''
 if(end)s=last[1]
 const command=/^(?:打开|调出|切(?:换)?到|进入|切进|转到|叫出|显示|展示|开|唤出)(?:一下)?(.+?)(?:看一?下|看看)?$/.exec(s)
 const moved=/^把(.+?)(?:先|给我|帮我)?(?:打开|调出来|显示出来|切出来|展开)(?:一下)?$/.exec(s)
 const target=(command||moved)?.[1]
 if(!course&&!trip&&!empty&&!end&&seen&&/^(?:我的)?数据[板版]$/.test(target||/^看一?下((?:我的)?数据[板版])$/.exec(s)?.[1]))return 'board'
 if(!target||seen)return
 if(!trip&&!empty&&!end&&bank.test(target))return 'bank'
 if(!course&&map.test(target))return 'map'
}
