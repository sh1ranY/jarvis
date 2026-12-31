/**
 * 人声、点名、打断、同意执行是四个不同的信号。只在本机做接话判断。
 * ignore 不影响原来的答复，away 停止声音并等他主动回来，stop 只让出话头。
 * 只有 accept 才能把整句交给后面的聊天、记忆或动作模块。
 */
import {askToRepeat,yieldWithReason,callsOut,continuation,referredAssistant,speakerPausing} from './speech-exchange.mjs';
import {shift,intent,updateInquiry,interactionQuestion,utteranceFrame,overlap} from './speech-focus.mjs';
import {discourse,activeClarification} from './speech-context.mjs';
import {speechControl,clearAside} from './speech-control.mjs';
import {privateRemark,citedQuestion,personalStory,inPerson,performing,asksAbout} from './question-shape.mjs';
import {abandoned,asideStatement,reporting,prohibitedView,spokenElsewhere} from './utterance-scope.mjs';
import {otherAudience,linkedText} from './next-utterance.mjs';
import {LocalDirection} from './local-direction.mjs';
import { follows, isEcho } from './addressing.mjs';
import {parsePanelCommand} from './card-commands.mjs';

const norm = t => String(t || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}~]+/gu, '');
const hesitation = /^(?:(?:喂(?=那个|贾维斯)|嗯|呃|那个|行吧|行了|好吧|好的|好啦|好了|哎|诶|啊|哦|欸)){0,3}/;
const name = /^(?:(?:嗨|嘿|喂|你好|哎|诶|hey|hi|hello))?(?:贾维斯|jarvis)/;
// 只在句首、有直接呼叫上下文时接受常见同音转写，不将“小贾”等真实称呼默认当作唤醒词。
const alias=/^(?:嘿|嗨|你好|hey)?[加假嘉佳]维斯(?=回来|你还在|帮我|继续|再说|我问|刚才)/;
const about = /(?:贾维斯|jarvis)(?:[他它是会真好挺很又在也有的刚能这]|这个|今天|怎么又|还(?:挺|是|真|没)|一直|经常|听错|说了|说过|叫|回答|在吗这个)|(?:你看|我说|说到|那个|这个|问问|让|听说|试试|叫做).{0,5}(?:贾维斯|jarvis)/;
// Explicitly retelling a request made of another person. The reported imperative
// cannot acquire authority from a previous question or recent reply.
const retold=/^(?:那|然后|刚才|刚刚)?我(?:刚刚|刚才|刚|之前|昨天|今天|也|还|是|当时){0,3}(?:跟|对|和|向)(?:我(?:的)?)?(?:同学|同事|室友|老师|朋友|同桌|爸妈|爸爸|妈妈|爸|妈|他|她|小[一-龥]{1,2}|老[一-龥])(?:说|讲|问|提|交代|喊)(?:过|了|的是)?(?:请|你|帮我|把|打开|播放|能不能|让我|给我|发|删除|关闭|贾维斯|查一下|找一下)/;
const quote = /^(?:(?:我|你|他|她|它|老师|同学|朋友|室友|刚才|刚刚|视频里?|电影里?|电视里?|直播里?|录音里?|书上|台词|这句话|这句|这里|这段话|有人|人家|如果|比如|当我|上面|他刚才|你刚才|我刚才|我刚刚|别人|妈妈|小[王李张陈赵刘]){1,3})(?:在|刚|刚才|刚刚|刚刚在|一直|还|跟我|跟你|对我|对他说|跟他说|有|总是|会|就|又)?(?:说过?|问过?|提到|讲过?|念|喊|读|告诉我|写着|叫了|叫我|让你|听到|听见|里面说)|^(?:如果|假如|当|比如|举例|有人|电影|小说|电视|视频|歌词|台词).{0,18}(?:停|说|贾维斯|jarvis)|(?:这句话|这几个字|这句台词|这个词|怎么念|怎么翻译|什么意思)$|^(?:hesaid|shesaid|theysaid)/;
const titleCall=/^(?:喂|哈喽|你好|hello|hi|嗨|哎)?[\p{Script=Han}]{1,3}(?:总监|主管|经理|师傅|总|老师|医生|院士|助教|同学|学姐|学长|师兄|师姐|教授|阿姨|叔叔|工)(?:您好?|你|请|麻烦|我|咱们|早|晚|帮)/u;
const foreignAgent=/^(?:(?:hey|ok|okay|hi|你好|嗨|嘿|黑)?(?:siri|alexa|google|小爱同学|(?:音箱|音响|天猫|小艺|小布|小冰){2}|小度(?:小度)?|天猫精灵)|(?:claude|codex|豆包|小爱|gemini)(?:请|帮|给|你|打开))|(?:我去|改用|换到|我先用|去找).{0,9}(?:豆包|小爱|小度|siri|claude|chatgpt|gemini|另一个助手)/;
const vocative = /^(?:宝宝|乖乖|喂(?:快递|外卖|老师|老板|司机|师傅|对|是我|你好|你[好们]|在吗|听[得不]|能听|妈|爸|谁|哪位|我|你那|[小老阿])|[小老阿][胖王赵钱孙周吴郑陈李张杨刘林黄徐明红丽刚强华美马何胡徐高朱方杰伟白黑哥姐爸妈]|爸[爸]?|妈[妈]?|哥[哥]?|姐[姐]?|弟弟|妹妹|亲爱的|老公|老婆|宝贝|老板|同桌|同学|室友|兄弟|老师[您好你]|师傅|同事|哥们|各位|你们|大家好|外卖|快递|您好请问|hello(?:mom|dad)|hey(?:siri|google|alexa)|siri|小爱同学|(?:音箱|音响|天猫|小艺|小布|小冰){2}|小度小度|豆包[你请帮]|claude[你请帮给]|codex[你请帮给])/;
// 对话对象的证据早于“帮我、怎么、刚才”等任务词，转述中的称呼除外。
const radio=/^(?:哈喽|你好|hello|hi|嗨|hey)?(?:大家好|各位(?:同学|观众|朋友|听众)).{0,20}(?:欢迎|收听|收看|本期|订阅|主播|节目|频道|视频|直播间|今天(?:我|咱们|来).{0,6}(?:介绍|讲解|讲|分享|聊))/;
const sideCall=/^(?:(?:嘿|hey|he|hi|嗨|好(?:的)?|okay|ok|嘿e)?(?:sir{1,2}i|西里|希瑞|希里|alexa?|小爱同学|(?:音箱|音响|天猫|小艺|小布|小冰){2}|小度|谷歌)(?=帮我|问一下|定个|设|打开|关|调|把|查|请|播放|放|提醒|你|来|现在|明天)|(?:哎|诶|嘿|欸|嗨|a)[一-龥]{2,3}你(?:发|给我发|刚才发|刚刚发|上次发|发在|先发|把.{1,8}发)|(?:稍等|等下|等会儿?|先等|我先|那)?[啊下呗等一]{0,3}我(?:先|去|要|得)?(?:跟|去找|和|找|给)(?:组员|同学|朋友|爸|妈|室友|队友|导师|老师|同事|舍友|客户).{0,10}(?:说|聊|对一?下|确认|商量|讨论|电话|碰一下|通话))/;
const callContext=/^(?:喂|你好|哈喽|hello|hi)?(?:嗯|嗯嗯|yes|yeah|ok|okay)?(?:能听[得见到]你|我(?:这边)?(?:现在)?(?:能|可以)听到你|你(?:那边|把).{0,8}(?:麦|摄像头|听得见)|(?:i|we)(?:can|cant|cannot)hearyou|canyou(?:guys)?(?:hear|see)me|youre(?:on)?mute|letmesharemy(?:screen|slides))|(?:你的麦(?:克风)?(?:没开|没声|有回音|静音)|我这边共享一下|那我.{0,10}(?:负责|来改).{0,12}你(?:来|去|就|把|负责)|你.{0,10}我来(?:改|负责|提交|合并))/;
const aside=/^(?:嘶|唉|哎呀|啧|我去|奇怪|天呐|怎么又|真是|真服了|糟糕|完蛋).{0,20}(?:怎么又|怎么还|又报|又没|忘了|真烦|卡死了|不对劲|来不及|出错了|弄哪去了|放哪了)/;
const awayContext = /(?:与会|(?:先|你|别).{0,18}(?:一起(?:吃|点|去|打|订)|该吃饭|点菜|吃饭了|鞋子|拖鞋|收拾桌|去洗手|去接我|关门|开门|帮我拿)|(?:挂了?电话|老地方见|你到哪|咱俩|待会见|我这就来|你过来|来我这|找你去|你来接|你把车|我在路上)|^大家(?:能|听|看|好|先|我们)|^各位|给你打回|我这边.{0,6}(?:信号|吵)|(?:你先|你去|帮我|赶紧|先去).{0,5}(?:洗手|吃饭|洗澡|换衣服|上车|拿快递)|(?:把|给).{0,4}(?:手机|电脑|麦克风)(?:静音|关了)|(?:这杯|麻烦|来一杯|我要一杯).{0,8}(?:去冰|少冰|半糖|打包)|(?:麻烦|请)(?:您|你)?(?:让一下|靠边|扫码|结账))/;
// This mask is only for the nearby-person heuristic. A literal door, notebook,
// glass or piece of furniture still counts. Keep the real transcript and every
// permission, negation and address check untouched.
const digitalNoun=/(?:[这那哪几一二两三四五六七八九十多每各]门(?:专业|选修|公共|必修)?课|[入热]门(?:课|教程|资料|讲义|视频)|桌面|窗[口体格]|[弹浮]窗|笔记(?!本|簿)|笔刷|画笔|书签|电子书|说明书|文书|书库|图书馆|读书(?:进度|记录|清单)|(?:数据|安装|压缩|软件|资源|代码|表情|工具|依赖|课件)包|充电(?:原理|方程|演示|动[画效]|曲线|过程图|示意图)|水印|水平[线轴]|流水[账线]|幻灯片)/g;
const handoff=/(?:帮我|给我|顺手|麻烦你|能不能|你去).{0,19}(?:门|灯|窗[户口]|杯|书签|纸巾|笔记本|快递|纸|钥匙|书|桌|水|伞|饭|奶茶|外卖|包|笔|充电器).{0,4}(?:递给|拿给|递过|拿过|搬过|带过|拿来|带来|递来|关上|捎过|端过|提过|倒进)/;
function physicalContext(t) {
 if(!/(?:开|关|放|调出|显示|搜索|调取|访问|加载|下载|查|切到|切换|跳转|运行|绘制|演示|讲解|看一下|截取)/.test(t)
    || /递给|拿来|带过来|帮我带|帮我买|搬|捎|倒水|插上|拔掉|来一杯/.test(t))return t;
 return t.replace(digitalNoun,x=>'项'.repeat(x.length));
}
const side = /(?:我(?:是?正在|是?在|现在(?:在|得|正)?|这会儿?|先|要|得|得先|正要)?(?:接(?:个|一下|下)?电话|打(?:个|下|一下)?电话|开会|和.{1,6}(?:聊|说话)|跟.{1,6}(?:说话|聊天|讲话|说事))|不是(?:在)?(?:跟|对|和)你(?:说|讲|聊)|别插[嘴话]|一会儿再(?:跟你)?(?:说|聊)|听得[见到]我(?:说话)?吗|你那边.{0,5}(?:听|信号|能|好)|(?:帮我|帮忙|麻烦你|给我|顺手|麻烦|你去|能不能).{0,6}(?:递|拿|带|买|倒|取|捎|关|开|搬|放).{0,12}(?:杯|水|纸巾|桌|门|灯|窗|包|书|饭|外卖|奶茶|筷|盐|笔|钥匙|快递|充电|过来|一下给我)|(?:进来|门口|下楼|楼下|到了没|一起去|吃饭了吗|吃什么|你先吃|等我下|给你开门|一会[儿]?就到|先去吃|回宿舍|去哪吃|去哪儿吃|去吃饭|几点走|到家了吗|先挂了|先挂啦|我挂了|你先走|我马上来|路上小心|能听见吗|能听到吗|帮我接一下|微信上说|我给你发过去|记得带上|你到哪了))/;
const feedback = /^(?:[嗯恩摁哦噢喔啊呃额唔哼哈呵嘿咳]|对[的啊]?|是的?|没错|好[的啊吧嘞]?|行[啊吧]?|了解|知道啦?|明白了?|原来如此|有道理|继续听着|我在听|收到|可以|ok(?:ay)?|h*m+|uh+|um+|yep|yeah|right|sure|gotit|mhm|uhhuh|thanks?)/;
function backchannel(s) {
  // 逐词消费，长串 "mmmm...?" 也不触发嵌套回溯。
  while (s) {
    const m=feedback.exec(s);
    if (!m) return false;
    s=s.slice(m[0].length);
  }
  return true;
}
const negative = /^(?:不是(?:让你|说|叫你)?|别|不用|不要|(?:我(?:刚刚|刚才)?)?(?:没|并没|没有|不是)(?:叫你|让你)|你别|你不要|你不用|你没必要|不需要|千万别)(?:先|再)?(?:停|打住|闭嘴|暂停|打断|安静)|^(?:别|不要|不用|不必)(?:再)?(?:停止|中断)|^(?:dont|donot)stop/;
// 将口头语和控制动词分开消费。每一步要求有进展，不能把“没让你…”丢掉后只送出“发给…”。
const filler=/^(?:不好意思|麻烦你?|抱歉|谢谢你?|没事了|哎呀|诶呀|那个|那就|这样吧|好[的啦吧]?|行(?=停|打住|暂停|先别|别说)|请|你先|你|先|ok|no(?!t)|我知道了|我明白了|真的?|暂时|今天|现在|赶紧|[嗯哦喔哎诶啊呃欸那哈呀噢唔])/;
const hard=/^(?:停(?!掉)(?:下来?|一?下|在这[里儿]?|止(?:播放|朗读|播报|说话)?|住|嘴|着)?|停掉(?:当前|这轮|本次)?(?:播报|播放|朗读|讲话)|打住|闭嘴|暂停(?:一下|播放|朗读|播报)?|静音(?=闭嘴|暂停|停)|安静(?:一?点|一下|一会儿?)?|嘘+|(?:别|不要|不用|不想)(?:再|继续)?(?:往下)?(?:说|讲|念|读|听|唠|播报|播放|放|播|朗读|出声|吭声)(?:话|下去)?|stop(?:it|talking|please)?|shutup|pause(?:一下)?)(?:[吧啊呀了啦哈]+)?/;
const soft=/^(?:等(?:等|一?下|一?会儿?)|等我一下|我还没说完|让我(?:先)?说完|够了|可以了|行了|好了|算了|退下|歇(?:一|一小)?会儿?|不需要|(?:不(?:用|要)?|别)(?:再|继续)?(?:往下)?(?:查|搜|找|播|读|念|说|讲|开|记|提醒|介绍|重复|生成|继续|发(?:送)?|做|回答|执行|解释)|不用|别了|取消(?!静音|闹钟|提醒|预约)|撤回|关了|别动|wait|holdon|nevermind|enough)(?:掉)?(?:吧|啊|呀|了|啦|哈|好?吗)*/;
const endReason=/^(?:先?就?到这[里儿]?|够了|太(?:长|多|啰嗦|烦)了|我缓一缓|我还没跟上|我知道了|我明白了|我听懂了|没(?:啥|什?么)?事了?|不用了?|不需要了?|我不想听了|我就随口一说|谢谢|退下吧?|先这样|下次再说|好[的了]|[啊呢了])(?:吧|啊|呀|啦)?/;
const noun=/^(?:停[车电靠留机工运学水课滞牌顿放泊产业飞用表战经损药产服赛]|(?:停(?:止|下|了)?|暂停)(?:同步|服务|任务|下载|工作|运行|计时|程序|闹钟|更新|录音|录制|键|按钮)|别说是|stopwatch|stop(?:loss|word)|pausebutton)/;
const direct = /^(?:请|帮我|替我|把(?:刚才|这个|这[一二两三四五六七八九十]|那[个份]|音量|声音|语速|字幕|上次|我)|只(?:说|讲|告诉我)|给我|查一下|找一下|打开|调出|调一下|切换|看一下|看下|你(?:接着|继续|先|再|来|把|帮|给|看|查|记|能不能|可不可以|能|刚|说|是不是|为什么|怎么|觉得|知道|还记得)|我(?:想知道|想让你|要你|问你)|麻烦你|说说|讲讲|解释一下|总结一下|提醒我|记一下|设置|设个|查查|列出|显示|收起|关掉|换个|念一下|念一遍|介绍一下|再查|继续(?:说|讲|念|读|刚才|吧|一下)?$|can(?:you|we)|couldyou|tellme|showme|please|what(?:is|are)|how(?:do|can))/;
const repair = /^(?:我(?:刚才)?(?:说|问)的?不是|你(?:刚才|刚刚|刚)?(?:读|念|听|讲|说|写|算|记|理解|弄)(?:错|反|漏|快|慢|得太)|不对|打断一下|重来|不是(?:你|这个|那[个道]|这[个道]|刚才|我|第|这门|说|说的|这个意思|这意思)|我(?:刚才|刚刚)?(?:说的?是|指的?是|问的?是|是说|不是问|不是说|不是让你|意思是|的意思是)|你(?:听错|理解错|说错|搞错|搞反|弄错|别急|先听我说|没听|先等等|说反|再讲|再说|重说|太快|说得太|刚才说错)|纠正一下|更正一下|等[等下]|等一下|换(?:个|一)|重新(?:讲|说|念)|回到刚才|我想问|(?:no|sorry)imeant)/;
const protectedAction = /(?:删(?:掉|除|了)|清空|覆盖|转账|支付|付款|发给|发送|转发|发出去|推送|发布|提交|上线|部署|改权限|授权|下单|购买|给.{1,6}发(?:邮件|消息|微信)|让(?:codex|claude|antigravity|gemini).{0,8}(?:写|改|做)|\b(?:delete|send|publish|deploy|pay)\b)/;
// 有些完整指令放在一段说明之后。要求是明确的助理能力或纠正上下文。
const change=/^(?:别|不要|不用).{1,16}(?:直接|改|只[看要讲说告诉]|换|重新)|(?:太长|太快|听不懂|不明白|太复杂).{0,18}(?:只|直接|给我|换|改)|^(?:先?别(?:说|讲|读|念)(?:太|这么|那么)|(?:抱歉|等会儿?|等一等|先等下|不好意思).{0,8}(?:打断|改|换|纠正)|不要.{1,10}只要|(?:太|有点|还是).{1,5}了换|我不是这个意思)|(?:不是.{1,12}是|改成|改到|换成|换一个|还有别的.{0,6}(?:没|吗)|换.{1,6}便宜|放慢一?点|跳到.{1,6}(?:结论|重点|下一|最后))/;
const embedded=/(?:帮我|替我|麻烦你|给我|顺便|能不能|可不可以)(?:(?:再|把|先|顺便|简单|重新|接着|继续|一下|也)){0,4}.{0,12}(?:整理|找|查|算|翻译|讲|总结|回顾|分析|记一下|订个|复述|调[大小]|换个|写|解释|放慢|改写|举个|回到|提醒|算一下|跳过|再说)/;
const actionRequest=/^(?:把|给|将|算了|别|不要|不用|先别|别再|直接).{0,26}(?:设(?:个|成|为)|推迟|提前|往后挪|改到|存(?:为|成)?草稿|记(?:进|到|在|入)|直接给我|列(?:一|个|出)|换成|改成|补到|加(?:上|进|到))|^(?:查下|check|看看|找找|cancel|取消|删掉|打开|关掉|提醒我|接着念|我这边.{0,5}(?:完了|完事|结束).{0,4}接着)/;
const remark=/^(?:奇怪我|咦我|糟了|真奇怪|唉|哎呀|天啊|天哪|真是|妈呀|好烦|好困|烦死|什么鬼|我去|我的天|完了完了|得了吧).{0,26}(?:烦|累|困|破事|真是|麻烦|服了|好难|找不着|忘了|放哪|算了|无语|离谱)/;
const question = /(?:吗|呢|么|能不能|怎么办|怎么|为什么|哪[里个些天儿门]|有没有|是什么|多少|几[个点天月号门讲次]|谁|怎样|对不对|是否|能否|可不可以|还是)/;
const topic = /(?:第.{1,4}[周讲页次]|资料库|数据库|课程|笔记|讲义|考试|开会|通话记录|课件|作业|论文|工作台|数据板|练习库|收件箱|邮件|消息|待办|简报|计划|日程|会议|闹钟|提醒|文件|项目|代码|版本|屏幕|课表|(?:engr|csci)\d{3}|wiki|上次|刚才)/;

function addressed(t,q) {
  t=t.replace(hesitation, '');
  const custom = norm(q.assistantName);
  const wake = norm(q.wakePhrase);
  const configured = [custom,wake].filter(Boolean).sort((a,b)=>b.length-a.length);
  const first = configured.find(k=>t.startsWith(k));
  const token = first || (!configured.length || configured.some(v=>/贾维斯|jarvis/.test(v)) ? t.match(name)?.[0] || t.match(alias)?.[0] : '');
  if (!token) return null;
  const rest = token ? t.slice(token.length) : t;
  if (/^(?:[它他]|[还真挺好]用|真是|这[个款]|又[开在听]|是[个我]|的|这个功能|能不能用)/.test(rest)) return null;
  return { rest };
}

// 只剥掉句首可独立成立的叫停词。“停车场”、“停止同步”和否定句都保留原意。
export function stopParts(input, q={}) {
  const t=norm(input), hit=addressed(t,q);
  const body=hit?.rest ?? t;
  if (!body || t.length>1800 || negative.test(body)) return null;
  // 独立的结束语只让出话头。转写同音词不能启动其他操作。
  if (q.final!==false && (q.during==='speaking' || q.during==='thinking' || hit) &&
      /^(?:谢谢(?:你)?|行了|好了|嗯|好|就这样|先|请|可以|那){0,4}(?:没(?:有)?别的事(?:情)?了|不(?:再|想)?听了|停(?:了|了吧)|[亭庭]一下|不用(?:再)?接着(?:读|说|讲)了|先到这儿?了?)(?:啊|吧|啦|谢谢)?$/.test(body)) return {tail:'',hard:false};
  let tail=body, count=0, urgent=false;
  for (let i=0; i<32 && tail; i++) {
    if (negative.test(tail) || noun.test(tail)) break;
    const hardHit=hard.exec(tail);
    const m=hardHit||soft.exec(tail);
    if (m) {
      if (/^(?:停|stop)$/.test(m[0]) && tail.length>m[0].length &&
          !/^(?:停|贾维斯|先|我|你|请|嗯|帮我|给我|换个|刚才|重|再|别|不用|不要|够了|就到这|到这|打住|谢谢|行了|stop|now|please)/.test(tail.slice(m[0].length))) break;
      // “别念这么快”“不用 X 改成 Y”本身是一条完整纠正，不能丢掉修饰语。
      const rest=tail.slice(m[0].length);
      if (!/[了呀啦吧]$/.test(m[0]) && /^(?:这么|那么|太|得太|错|反|漏|成|过|的是)/.test(rest)) break;
      count++;
      urgent ||= !!hardHit;
      tail=rest.replace(/^(?:提醒|这些|这个|这段|这部分|下去)?了/,'');
      continue;
    }
    const noise=filler.exec(tail);
    if (noise) { tail=tail.slice(noise[0].length); continue; }
    if (count) {
      const reason=endReason.exec(tail);
      if (reason) {tail=tail.slice(reason[0].length); continue;}
      if (name.test(tail) && !tail.replace(name,'')) tail='';
    }
    break;
  }
  if(count && /^(?:行|行吧|好了|好吧|就行|可以了)$/.test(tail))tail='';
  if (!tail && count) return {tail:'',hard:urgent};
  if (!count || !urgent) {
    // 否定、口误之后再次明确叫停，只允许结束本轮，不能执行“撤回”等动作。
    if (body.length<=60 && /(?:算了|没让你|不想听|随口|没啦|不用|别|没事了|取消|停下|打住)/.test(body) &&
        /(?:先?别(?:生成|说|念|讲|出声)|先?停(?:一下|下来?|着)?|先关了|取消掉?|退下|不用了)(?:吧|啦|啊|了)?$/.test(body) &&
        !/(?:别停|不要停|不用停|没让你停|不是叫你停|怎么|为什么|叫做|是指|意思|这个词)/.test(body))
      return {tail:'',hard:false};
    return null;
  }
  if (/^(?:[这那](?:个|些|一段)|背景|新闻背景|提醒|内容|全文|下面的|后面的|下去){1,4}了/.test(tail))
    tail=tail.slice(tail.indexOf('了')+1);
  if (!tail) return {tail:'',hard:urgent};
  // 留下用户的原始标点、课号和英语词界。
  let i=0;
  for (let left=t.length-tail.length; left>0 && i<input.length; i++) left-=norm(input[i]).length;
  return {tail:input.slice(i).replace(/^[\s\p{P}]+/u,''),hard:urgent};
}
// 同一个动词可以指人，也可以指进入系统的资料。只消去紧邻数字对象
// 的那一次“进来”，不抹掉句中其余的称呼、通话、否定或第二个动作。
const arriving=/(?:数据|资料|文档|课件|邮件|消息|通知|附件|素材|记录|文件|笔记|信息|内容|日志|请求|向量|样本|题目|讲义|论文|pdf|pptx?)(?:被|又|再|刚|刚刚|会|都|也|一|陆续|不断|自动|同步|更新|加|进|传|收|发|存|读|导|放|载入|接收|上传|添加|涌|流){0,4}进来/g;
// 疑问/明确称呼才是试音；“听到了”是反馈，不能变成一个新问题。
const hearingCheck=/^(?:嗯|好|那|请问|试一下|测试一下|现在|刚才|这次|你|还|能不能|能|可以|到底){0,8}听(?:不听得[见到]|得?[到见]|得?清楚?)(?:我|我的声音|我(?:在)?(?:讲|说)(?:的)?(?:话|什么)?|我的话|声音|这句话)?(?:了|清楚)?(?:吗|么|嘛|没有|没|吧|不|了吗|了没)$/;
const affirmAddressee=/^(?:那|哎|嗯|啊|对|是的|不是|对啊)?我(?:刚刚|刚才|明明|就是|确实|现在|一直|还|就|是|正|正在|在){0,5}(?:跟|和|对)你(?:讲|说|聊)(?:话|天)?(?:的|呢|啊|呀|呀喂|呢啊|嘛|着|来着){0,3}$/;
const knowledgeTopic=/(?:向量(?:化|切分|分割|分块|检索|模型|索引|数据库)|知识库|数据库|数据切分|语义切分|分块策略|知识图谱|嵌入模型|embedding|llmwiki)/;
function choice(action,by,extra={}) {
  return {action,by,mine:action==='wait'?null:['accept','stop'].includes(action),ms:0,...extra};
}
// A speaker + speech verb frames what follows as reported speech. A
// specific question about the report can still go through the normal rules.
function quotation(t){
 const m=t.match(/^.{0,16}?(?:老师|同学|别人|他|她|教授|舍友|室友|队长|同事|大爷|学生|师傅|朋友|陌生人|同桌|主持人|讲师|教练|有人|听到|听见|听着|旁边的人|后面的人).{0,12}?(?:嘀咕|念叨|喊(?:了)?(?:一嗓子|一声|话)?|反问|问我们|告诉大家|对我说|对大家说|对着.{0,5}说|冲我说|大声说|讲了一句|说了句)(?:了|着|我们|大家|说|道){0,3}(.{0,65})$/)
 if(!m||/(?:为什么|为啥|怎么|如何|什么叫|听不懂|听不清|听不到|是不是|能不能|谁|解释|没听见|能否|帮我|告诉我|有没有|讲一讲|讲讲)/.test(t.slice(0,t.length-m[1].length)))return false
 return !/(?:你觉得|你能|你看|你认为|贾维斯|对吗|对不对|真的吗|靠谱吗|什么意思|这是什么意思|怎么办|该怎么|我要怎么|怎么理解|我该|我想知道|我想问|能解释|如何理解|你说呢|是真的吗|我没听懂|怎么回答|这样可以吗)/.test(m[1])
}
export function decideTurn(q) {
  const t=norm(q.text);
  if (t.length>1800 || (q.depth||0)>3) return choice('ignore','转写异常');
  if (!t) return choice('ignore','空语音');
  const named=addressed(t,q), body=named?.rest ?? t;
  const end=q.final!==false, speaking=q.during==='speaking', busy=speaking||q.during==='thinking';
  const fresh=q.first || q.ago<24 || q.engaged || busy;
  const leadText=t.replace(hesitation,'');
  const control=stopParts(q.text,q);
  const mentioned = !named && (about.test(t) || /(?:觉得|看|听|刚才|刚刚).{0,3}[它他她](?:刚|说|讲|回答)/.test(t));
  const panel=parsePanelCommand(q.text,q);
  const checkVoice=hearingCheck.test(body)||affirmAddressee.test(body);
  const returning=!!named && (!body || panel || checkVoice || control || direct.test(body) || repair.test(body) ||
    actionRequest.test(body) || (!/^(?:说|叫|好用|有用|是|会|可以用|怎么又|今天(?:挺|真|又|表现)|还(?:是|挺|真)|能(?:用|做)|为什么又)/.test(body) && question.test(body) && !quote.test(body)) ||
    /^(?:回来|在吗|你还在|我(?:聊|说|忙|打)完了|我回来了|接着|刚才|刚刚|继续|恢复|现在|好了|这次|可以|到你|从刚才|开始|你好|听我|再|说|看|前面)/.test(body) || (topic.test(body)&&question.test(body)) || embedded.test(body) || /^(?:backtoyou|youcan|imback|resume|please)/.test(body));
  if ((q.appsNew || q.apps?.length) && !(named && control&&!control.tail)) return choice(end?'away':'wait','其他应用在录音');
  if ((speaking || q.ago<1.2 || t.length>=9) && !named && isEcho(q.text,q.saying)) return choice('ignore','回声');
  if (referredAssistant(t,q)) return choice(!end?'wait':q.away?'ignore':'away','向旁人转述助手的话');
  if (q.away && !returning) return choice(end?'ignore':'wait','保持静默');
  if (!end) {
    // 半句话只接受无歧义的短促叫停。“别听/别停”和“停车”的前半截要等完整转写。
    if (!q.away && control?.hard && !control.tail && !quote.test(t) &&
        /^(?:请|先|你|快|嗯|好|赶紧|麻烦){0,3}(?:停(?:一下|下来|下|住|一停)?|[暂]停(?:一下)?|闭嘴|打住|嘘|别说了|别念了|stop|pause){1,4}(?:了|吧|啊)?$/.test(body))
      return choice('stop','明确叫停');
    return choice('wait','等整句');
  }
  // 硬性静默、外部录音、回声、转述和分句判断在先。精确面板语法与
  // 当前对话的试听确认无需再交给脱离上下文的分类器投票。
  const audience=!named&&otherAudience(t);
  if(audience)return choice('away',audience,{deterministic:true});
  if(!named && !busy && (inPerson(t)||citedQuestion(t)||performing(t))){
    // Only an explicit, unquoted form of address transfers the floor.
    // An ambiguous name or a quotation merely skips this utterance.
    const addressed=vocative.test(leadText)&&!quote.test(t)&&!citedQuestion(t)&&!performing(t)&&inPerson(t)
    return choice(addressed?'away':'ignore',addressed?'句首在称呼旁人':'当面交谈或转述',{deterministic:true})
  }
  // A complete "they invited me ... how do I decline?" is different from
  // repeating what they said. Only the tool-free local engine can attest this.
  const adviceHere=q.guidance && q.advice && !q.localCommand && q.dialogueOpen && q.engaged && !busy &&
     !q.away && (!q.uncertain||q.wordingProof) && !control && !mentioned && !retold.test(t) &&
     !sideCall.test(t) && !radio.test(t) && !callContext.test(t) && !awayContext.test(t) &&
     !abandoned(body) && !protectedAction.test(body)
  const invited=adviceHere && q.advice==='phrasing' && (personalStory(t) ||
     /^(?:我[的那]?)?(?:同学|朋友|室友|舍友|同桌|组员)(?:总是?|一直|老是?|每次|每天|半夜|吐槽|抱怨).{1,17}(?:我想|想提前|想先|我该|我应该|我怎么|怎么开口).{1,14}(?:说啥好|说什么好|才礼貌|不伤.{1,6}|才得体)$/.test(t)
     && !/你|您|他说|她说|让我|告诉我|问|台词|电话|提出|找他|帮他/.test(t))
  // A third person's reported instruction can itself contain a route,
  // action verb or assistant name. Preserve a subsequent question to us.
  if(q.householdAside&&!named&&!busy&&!control&&!q.localCommand)return choice('ignore','当面交谈或转述',{deterministic:true})
  // A teammate's submitted report is an object in the question, never a
  // request to submit. Only the speech-only reply can use this evidence.
  const questionSubject=q.guidance===true && q.advice==='phrasing' ?
    t.replace(/^(队友|组员|搭档|同学)提交的(报告|稿件|初稿|草稿)(?=里|有|中|没|漏)/,'$1的$2') : t
  const own=q.ownFollowup && !named && !busy && !q.away && !q.localCommand && !q.uncertain &&
    q.dialogueOpen && q.engaged && !control && !mentioned && !retold.test(t) && !sideCall.test(t) &&
    !radio.test(t) && !callContext.test(t) && !awayContext.test(t) && !protectedAction.test(questionSubject)
  if(own)return choice('accept','问的是这件事',{deterministic:true,inquiryOnly:true})
  const secondRequest=adviceHere && asksAbout(t)===q.advice
  if(!named && !secondRequest && (reporting(t)||!invited && quotation(t)))return choice('ignore','话里引用了另一位说话者',{deterministic:true})
  if(!named && !q.away && !busy && !invited && !secondRequest && spokenElsewhere(q.text))
    return choice('ignore','话里招呼了其他人',{deterministic:true})
  const reported=/^.{0,11}(?:同学|同事|室友|老师|助教|学长|学姐|班长|师兄|师姐|朋友|队友|同桌|教授|导师|辅导员|他们|她们|旁边的人).{0,9}(?:(?:提醒|通知|转告|叮嘱|嘱咐|告诉|喊|叫|要求)(?:过|了)?(?:我|咱们|大家|我们|他|她|你)|(?:发(?:了|过)?(?:语音|消息|信息)|跟我|对我|当时)说)/.test(t);
  if(adviceHere)return choice('accept','完整的口头请教',{deterministic:true})
  if(!named && reported && !/(?:你觉得|你能|你帮|你看|你认为|贾维斯你|对吗|对不对|真的吗|靠谱吗|为什么|什么意思|怎么办|该怎么|我要怎么|怎么理解|我该|我想知道|能解释|如何理解)/.test(t))
    return choice('ignore','在转述他人的话',{deterministic:true});
  if(!named && retold.test(t))return choice('ignore','向旁人转述指令',{deterministic:true});
  if(!q.away && !mentioned && !quote.test(t) && prohibitedView(body))
    return choice('stop','明确要求不要打开或切换界面',{deterministic:true})
  // A completed withdrawal is a veto even if the ASR engines disagree.
  // It owns no earlier action and cannot close an existing window.
  if(!q.away && !mentioned && !quote.test(t) && abandoned(body))
    return choice('stop','收回刚才的要求',{deterministic:true,withdraw:true})
  if(!named && !q.awaiting && !q.named && !q.afterName && (asideStatement(t) || (!q.localCommand && !q.advice && !busy && privateRemark(t))))
    return choice('ignore','转述或自语',{deterministic:true})
  // An explicit change of mind at the end withdraws the whole command.
  // Do not extract any tool request from the rejected prefix.
  if(!q.away && !mentioned && !quote.test(t) &&
     /(?:打开|调出|帮我放|查下|查一下|设个|拉出来|播放|开一下|展示|演示|点击|翻到).{1,45}(?:(?:算了|不对|等等|还是|哎呀|刚才那个|慢着|现在|诶)?(?:先别|别执行|不用了|取消吧|我不去了|撤回|作废|不出门了|不看了|别放了|别设了|不打开了))(?:吧|了|啦|啊|先|我等会儿?再[做看学]|我一会儿?再[做看学]){0,3}$/.test(t))
      return choice('stop','收回刚才的要求',{deterministic:true})
  if(!named && /(?:你手机(?:上|里|的)|你电脑(?:上|里|的)|你手里|投影上).{0,25}(?:咱们|我抄|班里|你那|你再|你哪|递给我|你手里|你一会)/.test(t))
      return choice('ignore','旁人设备上的内容',{deterministic:true})
  if(!q.away && !busy && !q.uncertain && (named || q.first || q.afterName || q.dialogueOpen)
      && !mentioned && updateInquiry(body))
    return choice('accept','追问新增资料如何判断',{returning:!!named,deterministic:true});
  // “不要播放音乐”是一句完整否定。通用打断规则会误把剩余的“音乐”送进对话。
  if(!q.away && !q.apps?.length && !q.appsNew && !q.uncertain && (named || q.first || q.afterName || q.dialogueOpen) &&
      /^(?:请)?(?:你)?(?:先)?(?:别|不要|不用|不必)(?:再)?(?:打开播放器(?:音乐)?|(?:用播放器(?:音乐)?)?(?:播放|放)(?:一首|首|点)?(?:音乐|歌|歌曲)|暂停音乐)(?:了|吧)?$/.test(body))
    return choice('stop','取消音乐操作',{deterministic:true});
  if(q.directed && q.localCommand && !q.uncertain && !mentioned && !quote.test(t) &&
       !callsOut(t) && !sideCall.test(t) && !isEcho(q.text,q.saying))
    return choice('accept','本机双路确认的明确请求',{deterministic:true});
  if(q.musicRequest && q.localCommand && !q.uncertain && !q.away && !q.apps?.length && !q.appsNew &&
      !mentioned && !quote.test(t) && !callsOut(t) && !sideCall.test(t) && !isEcho(q.text,q.saying))
    return choice('accept','明确播放器音乐指令',{deterministic:true});
  if(panel && (named || !q.away && (fresh || q.afterName || q.dialogueOpen || q.localCommand)))
    return choice('accept','明确的本机面板指令',{returning:!!named,deterministic:true});
  // 始终先执行通话、回声和静默门控。仅在正在等对方指令时，
  // 对明确的第二人称面板短句本机复问。复问不产生可执行的 job。
  if(q.uncertain && !q.away && !busy && (named || q.first || q.afterName || q.dialogueOpen) &&
      /^(?:请你?|你|麻烦你|帮我|给我){0,3}把(?:我[的这]|这个|那个)?(?:数据[板版]|学习[板版])[\u3400-\u9fff]{1,2}开(?:一下|吧|啊)?$/.test(body) &&
      !/(?:不|别|取消|没有|转发|删|发送|关|收起|打电话|开会|说话|聊天)/.test(body))
    return choice('accept','仅在本机复问面板指令',{clarify:true,deterministic:true});
  if(checkVoice && (named || !q.away && (fresh || q.afterName || q.dialogueOpen)))
    return choice('accept','确认助手正在听',{returning:!!named,deterministic:true});
  if(fresh && !q.away && !mentioned && !protectedAction.test(body) && askToRepeat(body))
    return choice('accept','明确要求重听',{returning:!!named});
  // Only a fully parsed, local advice turn may use a role as the
  // third-person subject. "老师讲太快" describes a situation, while
  // "老师你讲太快" addresses someone else. Keep quotes and calls vetoed.
  if((q.advice==='phrasing'||q.advice==='described') && end && !busy && !q.away && !q.uncertain &&
     !mentioned && !control && !sideCall.test(t) && !radio.test(t) && !callContext.test(t) &&
     !awayContext.test(t) && !titleCall.test(t) && !protectedAction.test(t) && !reported &&
     q.dialogueOpen && q.engaged && !/你|您|贾维斯|(?:^|同学|老师|舍友|室友)(?:说|问|告诉|讲过|叫)/.test(t) &&
     (!quote.test(t)||/^(?:老师|同学)(?:讲太|讲课|讲得)/.test(t)) &&
     /^(?:同学|老师|室友|舍友|队友|学长|学姐|师兄|师姐)(?:发了|送了|分享了|借走|给了|讲得|讲太|讲课|上课|语速|总|老|半夜|一直|总是|每天|天天|每次|经常|不配合)/.test(t))
     return choice('accept','正在请教如何应对一件事',{deterministic:true})
  if (!named && !mentioned && callsOut(t))return choice('away','在招呼别人或其他设备');
  if (!q.away&&!mentioned&&fresh&&!protectedAction.test(body)&&speakerPausing(body))
    return choice('stop','叫停后在说自己的安排',{returning:!!named});
  if (speaking && !q.away && !mentioned && !protectedAction.test(body) && yieldWithReason(body))
    return choice('stop','让出话头等他处理',{returning:!!named});
  if(q.invitedReading && q.localCommand && q.dialogueOpen && q.engaged && !busy && !q.away &&
     !q.uncertain && !control && !mentioned && !quote.test(t) && !sideCall.test(t) &&
     !radio.test(t) && !vocative.test(t) && !protectedAction.test(body))
    return choice('accept','完整口算或刚才追问的条件',{deterministic:true})
  if((q.studyView||q.blankMap||q.localIllustration) && !mentioned && !control && !quote.test(t) && !sideCall.test(t) &&
     !radio.test(t) && !vocative.test(t) && !protectedAction.test(body))
    return choice('accept',q.blankMap?'空白导航界面':q.localIllustration?'本机电路示例':'本机练习库入口',{deterministic:true})
  const frame=utteranceFrame(body,{named:!!named,busy,fresh});
  if(frame==='person')return choice('away','句首在称呼旁人');
  if(frame==='pause'&&!q.away)return choice('stop','停下等他继续',{returning:!!named});
  if(!q.away&&!protectedAction.test(body)&&!mentioned&&['meta','reference'].includes(frame))
    return choice('accept',frame==='meta'?'询问交互规则':'继续解释刚才的内容',{returning:!!named});
  const extra=!named&&!mentioned&&!protectedAction.test(body)&&!q.away?continuation(body,q,overlap):undefined;
  if(!q.away && !protectedAction.test(body) && fresh &&
     /^(?:假如|要是|如果|当)我(?:跟你说|说|告诉你|让你|对你说).{0,12}(?:别念|别讲|别说|停|等一下|安静|暂停|继续|闭嘴|打住).{0,6}你会(?:怎么|等|继续|接着|停|闭嘴|安静|明白|理解|知道|判断|以为|自动)/.test(body))
    return choice('accept','询问交互规则',{returning:!!named});
  const role=shift(body,{busy,named,speaking,saying:q.saying,asked:q.asked});
  if (role==='away')return choice('away','通话或面对面沟通');
  if (role==='ignore')return choice('ignore','节目或附和');
  if (role==='stop' && !mentioned && !quote.test(t))return choice('stop','把话说完',{returning:!!named});
  if ((fresh||named) && !q.away && !protectedAction.test(body) && interactionQuestion(body)) return choice('accept','询问交互规则',{returning:!!named});
  // "帮我给新开张的书店起个名字" describes writing, not moving a book.
  // Only the local, tool-free advice handler can set this flag after a full utterance.
  if(q.advice && end && !busy && !q.away && q.dialogueOpen && q.engaged &&
     !mentioned && !control && !quote.test(t) && !sideCall.test(t) && !radio.test(t) &&
     !titleCall.test(t) && !vocative.test(t) && !awayContext.test(t) &&
     (!q.uncertain || q.first && q.advice==='mail') && (!protectedAction.test(t) || q.advice==='mail'))
    return choice('accept','只在本机提供写法和学习思路',{deterministic:true});
  const relation=discourse(t,{named:!!named,speaking:busy,fresh,saying:q.saying});
  if (role!=='ask' && (relation==='aside'||relation==='quoted'))return choice('ignore','转述或自语');
  if (relation==='away')return choice('away','正在对人讲话');
  if (/^(?:我朋友|他|她|老师|同学们|大家好今天|视频外放|电视|广播|剧中|旁白|朋友|电影|听到|新闻里|课上).{0,25}(?:台词|说|写|问|模仿|示范|喊|教)/.test(t))
    return choice('ignore','转述或节目');
  if(!named && /^(?:大家好|各位(?:同学|观众)).{0,12}(?:我们|咱们|本期|今天|欢迎).{0,8}(?:讲|节目|讲解|介绍|分享|视频|收看|收听)/.test(t))
    return choice('ignore','转述或节目');
  if(!named && radio.test(leadText))return choice('ignore','转述或节目');
  if (!named && !quote.test(t) && (callContext.test(leadText)||sideCall.test(t))) return choice('away','电话或实时会议');
  // 唤起其他设备时，快速听写可能把英文设备名听成不明缩写。只允许转为静默。
  if(!named && /^(?:嘿|黑|hey|嗨|hi|ok|okay)[a-z]{2,10}(?:请|给我|帮我|定个|设个|订个|打开|关掉|播放|叫我)/.test(leadText)
    && !/^(?:嘿|黑|hey|嗨|hi|ok|okay)jarvis/.test(leadText))return choice('away','可能在唤起其他设备');
  if (!named && (titleCall.test(leadText) || foreignAgent.test(leadText) || vocative.test(leadText.replace(/^(?:哈喽|hello|hi)/,'')) || (mentioned && /^(?:你们|你看|你听|你别|你觉得[他它]|看它|看他)/.test(leadText)))) return choice('away','招呼别人');
  // “提醒我开会”和“我正在开会”时态不同。“不是在跟你说”始终优先。
  const pauseForPeople=/(?:不是(?:在)?(?:跟|对|和)你(?:说|讲|聊)|别插[嘴话]|我(?:是?正在|是?在|现在(?:在|得|正)?|这会儿?|先|要|得|得先|正要)(?:接(?:个|一下|下)?电话|打(?:个)?电话|开会|和.{1,6}(?:聊|说话)|跟.{1,6}(?:说话|聊天|讲话|说事)))/.test(t);
  const aboutTask=/(?:提醒我|记一下|帮我记|帮我查|怎么|如何|为什么|有没有|几点|我的待办|设个|你能|如果|当我|下次).{0,18}(?:开会|接电话|打电话|说话|聊天|讲话|吃饭|提醒|递|拿|去|开门|关门)/.test(body);
  const directed=!named && !protectedAction.test(body) && !mentioned && !q.away ? intent(body,q) : undefined;
  const contextQuery=directed==='question'&&/^(?:那|请|我|你觉得|话说你|哎|对了|顺便问)/.test(body) || relation==='ask' && /(?:你刚|请问|帮我查|我想问|有没有|如何|怎么走|是什么|在哪|为什么)/.test(body);
  if(!named && !aboutTask && !contextQuery && handoff.test(t))return choice('away','请旁人递送物品');
  const socialText=physicalContext(t.replace(arriving,'资料到达'));
  if (pauseForPeople&&!/^(?:如果|下次|当我|假如|怎么(?:知道|判断))/.test(body) || (!aboutTask && !contextQuery &&
      (!named && awayContext.test(leadText) || side.test(socialText) && (!named || /正在|接电话|说话|开会|聊天|别出声|打电话/.test(t)))))
    return choice('away','转向他人');
  // 引用、讲解操作文案时，句末的“停”也不能被当作指令。
  if (!named && /(?:他说|她说|书里|新闻|写着|电影|广告|字幕|歌词|台词|句子里|说了一句|举个例子|比方说|语音助手说|吐槽说).{0,44}(?:停|暂停|打住|闭嘴|助手|别再)/.test(t)) return choice('ignore','转述或节目');
  const definition=q.termQuestion && body.length>=7 && !control &&
    !/(?:他|她|同学|老师|朋友|爸|妈|同事|室友|小[张王李]|你说|他说|我说|刚才|转述|电影|直播|节目|视频|台词|这句话|提醒|叫我|问我|停|说过|如果|比如|假设|叫你|说的那句|什么意思.*什么)/.test(body);
  const clarification=fresh && (activeClarification(t)||definition||
    q.restated && end && !control && q.dialogueOpen && !q.away && !busy && !q.uncertain && !q.localCommand) && !protectedAction.test(t);
  const speech=speechControl(body,{busy,named});
  if (speech==='yield' && /(?:听到了|听懂了)/.test(body) && !mentioned)return choice('stop','结束本轮播报',{returning:!!named});
  if (mentioned || !returning && (about.test(t) || (!named && role!=='ask' && quote.test(t) && !clarification && !repair.test(t) && !follows(q)))) return choice('ignore','转述或提及');
  if (clarification) return choice('accept','就刚才的内容追问',{returning:!!named});
  // 极短的「先停声」同音误写只能让出话头，不能批准任务或开启对话。
  if (speaking && /^(?:行|行了|好了|好|请|先|你|那){0,4}(?:[停听厅挺庭亭]掉(?:当前|本次|这轮|这个|这段)?(?:播报|播放|朗读)|[暂赞]停[吧把]|[打大]住[吧把]我(?:先|等|要|自己).{0,9}(?:下|遍|次)|[停听]我(?:突然|刚刚|好像)?(?:想起来了|知道了|听懂了|明白了))(?:啊|吧|啦|了|谢谢)?$/.test(body))return choice('stop','播报中短促叫停',{returning:!!named});
  if (speaking && !named && /^(?:行了|好了|行|好吧|好|先|请|够了|现在){0,3}(?:[听挺厅停亭庭](?:一?下|吧|住|下来)|打住|大住)(?:吧|啊|啦|了)*(?:后面.{0,10}(?:知道|自己|不需)|我(?:自己|要睡|知道|懂了)|等我.{1,16}再叫你|先这样|$)/.test(body) && !/(?:然后|怎么|什么|自己说|帮我|给我|先听|刚才|翻译|接着|继续|读给|听一下这个)/.test(body))return choice('stop','播报中疑似叫停');
  if (busy && !q.away && /^(?:请|你|先|快){1,3}[停庭亭][声生](?:吧|了|啊|一下)?$/.test(body))return choice('stop','近音叫停');
  if (named && body.length===0) return choice('stop','只喊名字',{returning:true});
  if (!negative.test(body) && !change.test(body) && !question.test(body.slice(-5)) &&
      /(?:[，,。！!、：:\s]|^)(?:先|请|你|赶紧|快|拜托|麻烦|让你|可以|就|再|给我|稍微){0,4}(?:停(?:一停|一下|下来?)?|打住|暂停|闭嘴|安静|别说了|别念了|别出声|不用再?说|不必再?讲|歇会儿?|到此为止|静音)(?:了|吧|啊|啦|就行|就好|一下|一会儿?)*[。！!\s]*$/.test(q.text) &&
      !/(?:说了?|喊|教|问|意思|如果|比如|按|点击|按钮|别|不要|不用|不必|没让你)(?:我|一句|你|先)?(?:停|闭嘴|打住|暂停)/.test(t))
    return choice('stop','句末叫停',{returning:!!named});
  if (speech==='keep')return choice('ignore','否定叫停');
  if (speech==='yield')return choice('stop','结束本轮播报',{returning:!!named});
  // 换要求保留整句，包括否定、对象和时间。
  if (speech==='redirect' && !protectedAction.test(t)){
    // Keep corrections intact. Strip only a self-contained stop followed by
    // a separate new request. Never reconstruct the tail from normalised text.
    const tail=control?.tail;
    const separate=tail&&/^(?:帮我|麻烦你|请你|请帮我|告诉我|给我)/.test(norm(tail)) &&
      !/(?:别再|不要|否定|不是|不用|没让|没叫|并非|不许|不能)/.test(t);
    return choice('accept','叫停后改要求',{returning:!!named,...(separate?{tail}:{})});
  }
  if (control) {
    if (!control.tail) return choice('stop','叫停',{returning:!!named});
    const next=decideTurn({...q,depth:(q.depth||0)+1,text:control.tail,named:false,away:false,
      first:!!named || q.first,engaged:true,final:true,during:'listening',localCommand:false});
    if (next.action==='away') return next;
    return next.mine && next.action==='accept' ? choice('accept','叫停并换话题',{tail:next.tail||control.tail,returning:!!named}) : choice('stop','只叫停');
  }
  if (!named && (remark.test(t)||(aside.test(t)||clearAside(t)) && !embedded.test(t))) return choice('ignore','像是在自言自语');
  if (speaking && !named && /^(?:嗯|好|噢|没事|没关系|对|知道了|我知道了|你|您|请|好吧){0,5}(?:接着|继续)(?:念|读|说|播|讲)(?:吧|就好|你的|我在听)?$/.test(body))
    return choice('ignore','鼓励继续');
  if (backchannel(body) && !(q.awaiting && !busy && !q.away)) return choice('ignore','附和');
  if (negative.test(body)) return choice('ignore','没有要求停');
  if (busy && /^我(?:刚才)?(?:没|不是|并没)(?:让|叫|要)你/.test(t)) return choice('accept','否定纠正');
  if (!named && protectedAction.test(t) && !q.first && !q.directedRecently && !negative.test(t))
    return choice('ignore','操作缺少明确指向');
  // 唤醒后一轮可以有停顿。问题里的资料/方法是对象，不是现场的听众。
  if ((named || !q.away && (fresh || q.dialogueOpen || q.afterName)) && !mentioned &&
      !quote.test(t) && !protectedAction.test(t) && !control &&
      (knowledgeTopic.test(body) || socialText!==t) &&
      (question.test(body) || /(?:你会|能不能|说一?下|怎么办|如何|以后呢|之后呢|对吧|咋|怎么着)/.test(body)))
    return choice('accept','资料和处理方法的追问',{returning:!!named});
  if (named && (returning || !about.test(t) && !q.away)) return choice('accept','点名',{returning:true});
  if (q.away) return choice('away','等待重新点名');
  if(extra==='anchor')return choice('accept','询问刚刚提到的地点或出处');
  if (relation==='ask'||role==='ask')return choice('accept','有明确对象的追问');
  if (directed==='instruction' && /^(?:请|你|再|麻烦|能不能|就|帮我|给我|顺便|现在){1,5}(?:查|看看|查查|整理|分析|搜索|找|解释|汇总|提醒|写|讲|念|读|翻译)/.test(body))
    return choice('accept','对助手的明确请求');
  if (directed)return choice('accept','对话中的追问或请求');
  if(extra)return choice('accept','话题明确的补问');
  if (q.depth && /^(?:直接|只|我问|我说|我要|换|还|看|再|继续|顺便|改成|回到|重|用|然后|接着|刚才|请|我想|先把|切换|不对|不是|不要|别再)/.test(t))
    return choice('accept','叫停后的补充');
  if(fresh && /^(?:(?:啊|哦|嗯|哎)?(?:等等|等一下|不对|不是|刚才|先停下|等会儿?|哎不对)){0,3}(?:你刚(?:才|刚)?(?:提到|讲到|说到|漏|忘)|(?:我不想听|我不听|不用(?:给我)?(?:讲|读)|不要读).{0,20}(?:跳到|直接|换成|说重点))/.test(t))return choice('accept','承接上一句话');
  if (fresh && (change.test(leadText)||embedded.test(leadText)||actionRequest.test(leadText))) return choice('accept','补充要求或纠正');
  if (busy && (repair.test(t) || follows(q))) return choice('accept','纠正或追问');
  if (q.localCommand || q.first || (q.awaiting && fresh) || (fresh && repair.test(t))) return choice('accept','当前对话');
  const request=t.replace(/^(?:好的?|哦对了|哎|对|就这样|嗯|那|顺便|另外|还有|然后|接下来|再)+/,'');
  if (direct.test(t) || (fresh && (direct.test(request)||/^(?:看看|查查|找找|第.{1,4}(?:条|个|点|讲|章|页)).{0,28}(?:怎么|什么|谁|为什么|会不会|哪|多少|吗|呢)/.test(request)))) return choice('accept','明确请求');
  if (fresh && (question.test(t) && (topic.test(t)||!speaking) ||
    /^(?:再|接着|那[个就再你]?|还有|上一|下一|换成|用|继续|比如|展开|然后呢|为什么|怎么|还有呢|刚才|具体|详细|所以|不对|举个|比方说|就这个|还是|可不可以)/.test(t))) return choice('accept','承接前文');
  if (!busy && topic.test(t) && question.test(t)) return choice('accept','有明确对象的问题');
  if (!busy && /^(?:你好|早上好|晚上好|早安|晚安|在吗|在不在|听得到吗|先这样|退下吧|拜拜|再见|休息吧|今天有什么安排)$/.test(t)) return choice('accept','招呼或结束');
  // If a recent quiz or draft is clearly being revised, allow a local reply
  // only. Do not lower the threshold for commands, background or stale turns.
  if(q.localFollow && !busy && !named && !q.uncertain && !control && !mentioned &&
     !quote.test(t) && linkedText(q.text,q.asked))
    return choice('accept','接着上题或上段讲解',{followSpeech:true});
  return choice('ignore','没有足够的指向证据');
}

const candidateSilence=new Set(['对话中的追问或请求','没有足够的指向证据','承接前文','话题明确的补问','明确请求','当前对话','纠正或追问','有明确对象的问题','叫停并换话题','有明确对象的追问','补充要求或纠正']);
const stopCue=/(?:停|别(?:再|继续|往下|念|说|出声|讲)|够了|静音|安静|打住|不想听|闭嘴|歇|用不着|不用|别读|打断|等会|别吵|到此|暂停|闭麦|holdon|enough|stop|pause)/;
// 对象判断宁可保守。仅把无法确定的转写降为停声、静默；任何分类分数都不能授予执行权。
export function applySilence(q,r,score) {
  if (!score || q.final===false || q.away || !candidateSilence.has(r.by)) return r;
  const t=norm(q.text),called=addressed(t,q);
  if(!called && q.during==='speaking'){
    // 主动插话需要足够的指向。极弱的转写、带疑问语气的自语容易误入检索。
    // 语义分只可收紧，绝不放行原本没有通过的内容。
    const directive=/(?:请问|那你|你刚|你先|你说的|能不能|可以帮|帮我|给我|替我|我问|我想知道|我说的是|解释|改成|换成|我们刚才|没听清|听不清|没跟上|慢点|太快|不明白|换算|你讲|怎么做)/.test(t);
    if(r.action==='accept'&&!directive&&!q.awaiting){
      if(r.by==='话题明确的补问'&&score.away<.35&&score.stop<.4&&score.ignore<.62)return r;
      if(score.ignore>.84 || (score.accept<.43 && score.ignore>.34 && score.stop<.25 && !r.tail))
        return choice('ignore','疑似自语');
      if(score.away>.88 && !r.tail)return choice('away','疑似转向他人');
    }
    if(r.by==='没有足够的指向证据' && !directive && !quote.test(t) && !negative.test(t)
        && score.stop>=.9 && /(?:[停听挺厅亭](?:一?下|住|吧|罢|下来)|别|不必|不用|够了|到这|结束|暂停|歇会|安静|打住|闭嘴|停声)/.test(t) && !question.test(t) && !change.test(t) && !/(?:一下这个|听一下这|不要停|别停|继续|按下|我跟|字幕|意思|听一下[我他她]的)/.test(t))
      return choice('stop','疑似叫停，仅停声');
  }
  if(r.by==='对话中的追问或请求'){
    if (score.stop>.8 && stopCue.test(t) && !change.test(t))return choice('stop','疑似叫停，仅停声');
    // A short unfamiliar address plus an imperative can be a corrupted
    // person or device name. Do not promote it to an assistant request.
    if(score.away>.54 && /^[\p{Script=Han}]{2,4}(?:你把|帮我把|你来|你帮我|你给我)/u.test(t)
        && !/^(?:请你|能不能|可以|麻烦|那你|等一下|对了|先|再|那就|然后|接着|接下来|现在|顺便|可不可以|不如|刚才|我想|要不|要是)/.test(t))return choice('away','可能在吩咐其他人');
    if (score.away>=.88 && !/^(?:其实|我想问|顺便问|帮我查|假如|如果|话说你|对了你觉得|可以告诉我)/.test(t))return choice('away','疑似转向他人');
    if (score.ignore>=.75 && !/(?:没听清|再说一遍|还?来得及吗|有没有|能不能|要不要)/.test(t))return choice('ignore','疑似背景');
    return r;
  }
  const directTail=r.tail && /帮我|给我|请|改|换|查|问|继续|直接|重新|只要|讲讲|只说|只讲|[吗呢么]|为什么|多少|改成|解释|翻译/.test(norm(r.tail));
  if ((!called || r.tail) && !directTail && !negative.test(t) && !quote.test(t) &&
      !/(?:歌词|台词|句子|字幕|在说|他说|她说|书里|广告|朗读|写着|模仿|告诉过|歌词|按下|按钮|说了一句|停[电车]|别让|别停|不要停)/.test(t)
      && score.stop>=.67 && stopCue.test(t) && !change.test(t) &&
      !/(?:直接|继续帮|请把|我说的是|我是说|换成|而是|改成|翻译|只告诉|只要|回到|刚才那个)/.test(t))
    return choice('stop','疑似叫停，仅停声');
  if (!called && !directTail && !quote.test(t) && !(t.length<=5 && /(?:说|问|讲|喊|写着|读|念)$/.test(t)) && !/(?:接着|继续)(?:讲|念|读|说)你的/.test(t) && !/(?:我室友|他|她|老师|那人|同学).{0,20}(?:喊|说|告诉我|跟我讲)/.test(t) && score.away>=(r.mine ? .83 : .73) &&
      !/(?:他说|她说|吐槽说|书里|学校通知|转述|字幕|电脑提示|这段话)/.test(t))
    return choice('away','疑似转向他人');
  return r;
}
export class LocalAttention {
  constructor(model=new LocalDirection()) {this.model=model;}
  warm() { this.model.warm?.(); }
  close() { this.model.close?.(); }
  async judge(q) {
    const r=decideTurn(q);
    // 连着名字说的完整句，可能只是在向别人介绍助手。单独叫我后
    // 再说的话、短控制词和已拒绝的句子不经此判断，分数只可收紧。
    if(r.deterministic) return r;
    if(q.final!==false && r.action==='accept' && r.mine) {
      const body=addressed(norm(q.text),q)?.rest;
      if(!q.explicitGuidance && body?.length>=6 && body.length<=160 && /[\u3400-\u9fff]/.test(body) &&
          !/^(?:请|你帮|帮我(?:查|搜|调|改|设|把|看|记|算)|我想问|我问你|回来|接着|我回来了|不对|重新|麻烦你|继续|告诉我|请问)/.test(body)){
        try{
          const score=await this.model.mention?.(body);
          if(Number.isFinite(score) && score>=this.model.threshold?.(q.namedOnly?'called':'auto'))
            return choice(q.away?'ignore':'away','可能在向旁人描述助手');
        }catch{/* 本机语言资源缺失时沿用静态判断 */}
      }
    }
    if (q.final===false || q.away || !candidateSilence.has(r.by)) return r;
    const start=performance.now();
    try {
      const result=applySilence(q,r,await this.model.predict(q.text));
      // 概率不等于用户离开。聆听中没有其他证据时，仅丢弃不确定的
      // 这一句，不发往聊天和动作模块，不关闭主窗和悬浮窗的整段会话。
      if(q.dialogueOpen && q.during==='listening' && result.action==='away' && r.action!=='away')
        return choice('ignore','指向不明，保留聆听');
      return {...result,ms:Math.round(performance.now()-start)};
    } catch { return r; }
  }
}
