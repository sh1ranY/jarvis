import {screenView} from './display-request.mjs'
// Resolve who has the floor when the speaker carries on after a pause.
// Only decisions about a completed sentence. These rules do not grant permission for a task.
// Decide whether the name is the subject of a report, not permission to respond.
// Consume only a configured vocative or a gateway-bound continuation. Punctuation
// is often unavailable in partial ASR; a bare "说一下" is still an instruction.
// A name may be the subject of a statement. In Chinese a leading time
// expression plus a description of a prior action is particularly ambiguous
// after ASR drops a comma. In that frame require an actual request or question,
// never a high topical similarity or a wake flag alone.
function describesAgent(rest) {
  if(/(?:你们?|大家|你俩|咱俩|各位)(?:之前|也|都|最近|刚刚|刚才|昨天|上次|有没有|是不是|有|也有|还|可以|看|听|来|要不要|都没|试着){0,3}(?:试过|测过|体验过|听到|听见|看到|见过|听说过|用过|玩过|用着|用了|操作过|见识过|接触过|感受到|觉得.{0,10}(?:它|他))/.test(rest)
     && /^(?:的|这|那|刚|又|新|上|现|最近|平时|上次|昨天)/.test(rest)) return true;
  // A person can be addressed at the end of a question with no final particle.
  if (/^(?:刚才|刚刚|上次|之前|这次|那个|又|是不是|这回)/.test(rest)&&/(?:是不是|对不对|有没有|会不会|能不能|听见没|看见没|对吧).{0,32}(?:小|老|阿)\p{Script=Han}{1,2}$/u.test(rest)
      && !/(?:给|叫|发|通知|联系|喊|关于|问|交给|转至|找|寄给|和|见|告诉|认识|记得|提到|知道|叫做|说到|像|看过|遇到)(?:小|老|阿)\p{Script=Han}{1,2}$/u.test(rest))return true;
  const frame=/^(?:刚才|方才|刚刚|刚|前面|之前|以前|原先|昨[天晚日]|前天|上回|上次|上周|前几天|那天|这次|那次|这一回|这一版|这版|最近|这回|现在的|平时|已经|前阵子|今天早上)/.exec(rest);
  const review=/(?:还?挺|蛮|也太|可真|确实|居然|竟然|果然|好像|感觉|简直|至少|一点都不|真是|似乎|比以前|进步|退步|有点|听起来|听着|准确多|出乎|没想到|老是|总是|老爱|太.{1,3}了|很(?:好|准|稳|慢|快|有用|清楚|自然|奇怪|生硬))/;
  const aspect=/^(?:(?:最近|这次|新|刚|现在|的|这个|那个|又|老是|刚才|今天|新版|刚刚|刚才的)){0,3}(?:功能|版本|模式|声音|音色|回答|建议|识别|转写|语音|表现|反应|打断|提醒|发音|记录|推荐|操作|回复|理解|速度|记忆|讲解|效果|更新|用起来|用着|读起来)/;
  if(!frame && !(aspect.test(rest)&&review.test(rest)))return false;
  if(frame && /^.{0,5}(?:没|又没|没能)(?:识别|听清|听到|听懂|明白|理解)(?:出来|过)?我(?:在|刚才)?(?:说|问)(?:的|了)?什么(?:小|老|阿)[一-鿿]{1,2}$/.test(rest))return true;
  const part=frame?rest.slice(frame[0].length):rest;
  if(frame&&/^(?:[他她它](?:又|还|也)?)?(?:帮|替)我(?:找|写|算|读|查|做|改|选|打|发|放|打开)(?:到|好|完)?[了过]/.test(part)&&
     !/(?:吗|哪|什么|怎么|能否|几[张首个次]|请你|帮我再|就好|就行)/.test(part))return true
  // A time adverb followed by an impersonal question is not a report
  // about the assistant. Supplying a topic never confers action rights.
  if(frame&&/^(?:没(?:有)?|有|从|在|是|学|用|看到|听到)/.test(part)&&
     /(?:哪里?来的|从哪儿?|干嘛还|凭啥|为啥还|为什么还|咋就|怎么就)/.test(part)&&
     !/[我你他她它您咱]|说过|告诉|问我|又说|提到|屏幕|[打点]开|提醒|播放|发给|删除|请你|助手|听清|识别|回答|回复|文件|没反应|打断|唤醒|谁|评测|挺好/.test(part))return false
  if(!part||/^(?:你(?:能|可|来|先|给|再|帮|说|把|听|提|在|不|要|回|讲|漏|弄|算|查|记|有|读|忘)|我(?:想|要|希望|是|让|问|要问|没|刚)|请|麻烦|帮我|替我|别|先别|继续|不用|再|说一?下|讲一?下|停|暂停|打住|先停|安静|回来|接着|重来|先说|重新|换成|改成)/.test(part))return false;
  if(/(?:我想知道|我想问|请你|麻烦你?|你能|你把|你再|你来|你帮|你先|帮我|给我再|再给我|能不能|可不可以|方不方便|你能否|你可否|重新|能否|再(?:次|说|讲|查|念|读|列|看|播|算|帮|解释|确认)|换成|改成|改到|更正|确认一下|记一下|提醒我(?:明天|后天|下周)|不要再|别再|你记|继续|别发|别读|别做|记得|直接把|不是.{1,10}是|应该是|我指的是|你漏了|你搞错|说错了|听错了|算错了)/.test(part))return false;
  if(/(?:怎么|为什么|如何|什么意思|什么|哪[个一里几天些次门种条儿]|多少|多久|多长|几[点时次页个分]|谁|可不可以|需不需要|要不要|有没有|是不是|会不会|对不对|行不行|能.{0,12}吗|吗[呀呢啊]?|呢|啥)$/.test(part)
     || /(?:怎么|为什么|如何|什么意思|什么|哪[个一里几天些次门种条儿]|多少|多久|多长|几[点时次页个分]|谁|需不需要|要不要|是不是|有没有|会不会|对不对|行不行)/.test(part)&&!review.test(part))return false;
  // Time + a completed action about the assistant, or a product evaluation.
  return review.test(part)||/^(?:自己|又|也|又把|把|给我|给他|跟我|陪我|和我|替我|教我|带我|帮过|还没|没|还|能|会|在|正|已经|为我|跟你|就是|主动|竟|光|自动|连|第一次)/.test(part)||
    /(?:了|过|以前|他说|它|他又|他还|他会|老是|的(?:答案|版本|这一段|那个|安排|功能))/.test(part);
}
export function referredAssistant(t,q={}) {
  const fold=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}~]+/gu,'');
  const name=fold(q.assistantName)||'贾维斯';
  const names=[name,fold(q.wakePhrase),...(/^(?:贾维斯|jarvis)$/.test(name)?['贾维斯','jarvis']:[])].filter(v=>v.length>1).sort((x,y)=>y.length-x.length);
  const lead=t.replace(/^(?:嗨|嘿|喂|你好|哎|诶|hey|hi|hello|那个|嗯){0,2}/,'');
  const literal=names.find(v=>t.startsWith(v)),prefix=literal||names.find(v=>lead.startsWith(v));
  if(!prefix&&!q.attachedName&&!q.afterName)return false;
  const rest=prefix?(literal?t:lead).slice(prefix.length):t;
  if(!rest)return false;
  if(!screenView(rest)&&describesAgent(rest))return true;
  // 人名放在句末也是称呼。限定为完整的问句，避免把“发给老王”解释成呼叫人。
  if(/(?:吗|呢|吧|啊|呀|对不对|是不是|有没[有]|行不行|你觉得)(?:(?:老|小|阿)[\p{Script=Han}]{1,2}|同学|老师|师傅|学长|学姐|同桌|兄弟|同事)$/u.test(rest))return true;
  if(/^(?:的(?:回答|建议|语音|功能|转写|版本|更新|识别|模型|设置|结果|说法)|(?:这次|那个|新|最近的?)(?:更新|版本|功能|回答|建议|说法|识别|服务)).{0,20}(?:你们?|大家|咱们)(?:觉得|听|感觉|用|体验|试|看|知道|有没有|测试|玩|见|听说)/.test(rest))return true;
  const clause=rest.replace(/^(?:刚才|刚刚|之前|以前|当时|昨天|前天|前几天|上次|刚|已经|先前|今天|还|又|也){0,3}/,'');
  // Compare “刚才说的什么意思” with “刚才说过，明天不去”.
  if(/^(?:你|请|麻烦|说一?下|说说|说重点|说中文|说慢|说快|说清楚|说具体|说简单|说得|说到底|说英文|说个|说两句|说来听|说下去|说完|说人话|说两点|说一遍|说三句)/.test(clause))return false;
  if(/^(?:跟我|给我|对我|给你|跟你|向我|向他|帮我|替我)?(?:说过|说了|提到过|提过|提到了|问过|问了|讲了|讲过|建议过|回答过|回答了|解释过|解释了|回复过|回复了|告诉过我|告诉我说|查过|推荐过|推荐了|写过|写了|做了|算过|听错了|提醒过|提醒了|发了|播了)/.test(clause)
     && !/^(?:说了|说过|讲了|讲过|提到过|问了|回复了|写了)(?:什么|啥|哪|没|的.{0,20}(?:怎么|什么意思|什么|解释|再|请|你|哪|能不能|为什么))/.test(clause))return true;
  if(/^(?:跟我|给我|对我|跟你|给你)?(?:说|讲|告诉我)(?:这|那|他|她|它|你要|今天|昨天|明天|后天|下周|上周|本周|晚上|周[一二三四五六日]|我们|咱们|我应该|我的|只能|不能|不要|不用|得先|应该|是|还没|没有|要先|别|明早|先把)/.test(clause)
    && !/^(?:说|讲)(?:这|那).{0,14}(?:怎么|为什么|什么意思|哪|是什么|再说|就行|就好|就够|就可以|不要说)/.test(clause))return true;
  if(/^(?:好像|似乎|看来|大概|可能|居然|竟然|总是|经常|光是|老是|从来|基本上|差点).{0,16}(?:没有|没|不|会|听|识别|回答|说|说错|忘|弄|犯|给我|记|提醒|查|太|又)/.test(clause))return true;
  return /^(?:said|answered|toldme|toldus|says|usedto|justsaid|recommended|wastryingto)/.test(clause);
}

const reported=/(?:他说|她说|他们说|听说|提到|转述|如果我|如果有人|假如|下次|比如说|意思是|翻译成|怎么说|教我|在新闻里|歌词里|电视里|你觉得我|写的是|我看到|我听到|字幕|怎么判断|有一句)/;
const questionOrTask=/(?:吗|呢|凭什么|为什么|怎么|怎么办|如何|多少|在哪|哪个|哪些|哪一|几点|能不能|请你|帮我|给我|告诉|提醒|把.{0,10}(?:改|换|放|发|记)|再(?:讲|说|解释|查)|需要你|麻烦你|你能|重新|继续|我问|你刚|你刚才|电脑静音|静音一下|麦克风|发给|删|代替我|派给|记(?:下|住|进)|设个|安排|是让你|只要|直接|别忘|重点|我想听|说的[是时]|不是要你|那你|显示|打开|换成|改成)/;
const otherChannel=/(?:接.{0,4}(?:电话|来电)|电话里|在.{0,4}(?:讲话|说话|开会|电话|通话|连麦)|给.{1,6}打个?电话|跟.{1,8}(?:说|谈|聊|讲)|会议|开会|旁边有人|有人来了|有人找|回个电话|回消息|对方|快递|外卖|跟别人|再叫你|叫你再)/;
const waitPrefix=/^(?:好|行|哎|诶|嗯|那|麻烦|请|先|你|一下|暂时){0,4}(?:(?:稍?[等邓](?:我)?(?:一?下|一?会儿?|等|一下下)?|停(?:一?下|一停|停|住|下来)?|暂停|打住|别(?:再|往下)?(?:念|说|讲)了)(?:啊|哈|哦|吧|先|嘛|呀)?){1,4}(?=(?:等我|让我|我|手上|刚好|门口|这边|先让我))/;
const hasReason=/^(?:我|等我|让我|先让我|手上|刚好|这边|门口)(?:再|得|还|想|先|需要|刚|刚刚|在|有|这边|正|要|自己|一下|去|来|不|没|这会|手|突然|等|马上|找|切|拿|穿|过|记|看|忙|按|换|把|写|关|收|开|装|做|弄|喝|洗|听|抄|整|吃|读|消化|想|理|缓)/;
// An interruption can describe what the speaker is doing next. That account
// should not become a request for the assistant, including when the first stop
// already cancelled playback. A caller, correction, new ask or quote wins.
// A closed set of playback-only requests. Preserve the complete correction.
// The end must be a playback target, not a person or another operation.
const replayLead=/^(?:好|嗯|那|哎|请|你|先){0,4}(?:稍?等我?(?:一?下|一?会儿?|等)?|停(?:一?下|住|下来)?|暂停(?:一下)?|打住)(?:吧|啊|了)?我(?:还|只|就|现在|还是){0,2}(?:想|要)(?:先|再|重新|再重新|接着)?听/;
const replayTarget=/^听?(?:一遍|一次|一下)?(?:刚才(?:那|的)?|刚刚(?:那|的)?|前面那|后面那|最后的?|上|下|这|那|你的)?一?(?:条|句|段|点|部分|重点|答案|结论|建议|解释|开头|结尾|结果|全文|原话)?(?:一遍|一次)?(?:吧|啊|呀)?$/;
export function askToRepeat(s){
  if(!s || s.length>45)return false;
  const m=s.match(replayLead);
  if(!m)return false;
  const tail=s.slice(m[0].length);
  return replayTarget.test(tail) && /(?:听|遍|次|重点|答案|结论|建议|解释|条|句|段|部分|结果|全文|原话|开头|结尾)/.test(tail);
}
export function speakerPausing(s){
  if(askToRepeat(s))return false;
  if(!s || s.length>75 || otherChannel.test(s) || /(?:会议|接听|别人|朋友|同学|打电话|通话|手机|找人|有人|舍友|回消息|跟.{1,8}聊)/.test(s))return false;
  if(/^(?:我说|我要|帮|请帮|他说|她说|如果|假如|假设|举例|这句话|台词|比如|我刚才|当我|我没说)/.test(s))return false;
  if(/^(?:行了?|好了?|嗯|对){1,5}(?:已经|我|都|我已经|现在)?(?:知道|清楚|明白|理解|听懂|找到|搞懂).{0,12}(?:你先|你|先)?(?:歇会儿?|歇着|不用|别再|就别|先别)?(?:别说话|别讲了|别说了|不用念了|不用再读了|别念了|别继续了|歇一会儿?)$/.test(s))return true;
  const start=s.match(/^(?:行了?|好了?|嗯|那|哎|哦|哎呀|你|请|麻烦|先){0,5}(?:(?:稍?等(?:我)?(?:一?下|一?会儿?|等|一下下)?|停(?:一?下|一停|停|住|下来)?|暂停(?:一下)?|打住|别(?:再|往下|接着)?(?:念|报|说|读|讲)了?|不(?:想)?听了|安静(?:一会儿?)?|静音)(?:再(?:讲|念|说|报|读))?(?:吧|啊|了|哈|呢|先|嘛|呀)?){1,4}(?=(?:让我|先让我|等我|我))/);
  if(!start)return false;
  const why=s.slice(start[0].length);
  // A repeated stop on both sides of a first-person explanation is still
  // a request for silence, even if the action verb isn't in our vocabulary.
  if(/^(?:我|等我|让我|先让我).{1,36}(?:(?:先|就)?(?:别|不用|不要)(?:再|继续|接着|往下)?(?:说话|念|读|讲|播|出声|说)(?:下去)?了?|先别出声|安静一下|就到这里)(?:啊|哦|吧|哈)?$/.test(why)
     && !/(?:你帮|请|帮我|改成|取消|提醒我|不是|我说的是|我想问|意思是|换成|另一个|复述|翻译|这句话|问一下|怎么|什么|为什么|能不能|多少|几点|多久|例子|如果|假如)/.test(why))return true;
  if(/(?:麻烦|请你|你帮|你先|帮我|给我|你来|替我|提醒|通知|发给|写进|记住|我说的是|其实|不是|应该是|改为|改成|换成|重新|我希望|我要问|我想问|想知道|想听|想让|是让|叫你|再解释|接着讲|继续说|重复|回到|看不懂|没听清|没听懂|我听不|不明白)/.test(why))return false;
  if(/(?:怎么|为什么|几个|哪(?:个|里|天|一)|多少|会不会|请问|可不可以|能否|能不能|行不行|吗|嘛|什么|是否|对不对|好不好|是不是|几点)/.test(why))return false;
  // The future listener is the user. “等一下，我弄完再听” is a request
  // to pause now. “等下，我想再听一遍” requests an answer instead.
  if(/^(?:我|先?让我|等我).{2,32}(?:再(?:接着|继续|往下)?听|接着听下去)(?:下去|后面(?:的部分)?|剩下的)?(?:啊|吧|哦|哈)?$/.test(why)
       && /(?:完|好|过|先|一下|一会儿?|一遍|之后|一趟|然后|待会|回头|等会|放下|坐下|准备好)/.test(why)
       && !/(?:想再|要再|现在|再来|只想|让你|请|你|重播|再放|放慢|直接|跳到|继续播|漏了|从第|下一段|语速|换个|然后给|按照|复述|翻译|播放|定时|我说|我问|先听)/.test(why))return true;
  const me=why.replace(/^(?:让我|先让我|等我|我)(?:自己|先|得|需要|再|这边|这会儿?|正|手里|手上|在|正在|马上|手头|想|要|来|刚|还|现在|暂时|准备|有点|的){0,6}/,'');
  return /^(?:去|把|写|记|拍|抄|忙|拿|看|弄|对(?:照|一?下)|确认|检查|找|学|读|喝|翻|接(?:一?下|个|各|着)|借个|理|整|消化|想|缓|点开|试|做|改|换|存|关|开|处理|切换|收拾|操作|填|走|吃|戴|听|洗|回忆|背|复制|粘贴|标记|调|听写|端|打字|打印|截|画|擦|算)/.test(me);
}

export function yieldWithReason(s){
  if(askToRepeat(s))return false;
  if(!s || s.length>43 || reported.test(s)||otherChannel.test(s)||questionOrTask.test(s))return false;
  if(/^(?:哎|诶|爱|喂|啊)?(?:停停|婷婷|听听|厅厅|亭亭)(?:这[个段句条]|别再|先|我|等我|让我).{0,15}(?:别念|别讲|别说|不想听|我先记|我先写|记一下|暂停|等我|我先想|我先找)/.test(s))return true;
  if(/^(?:哎|诶|爱|嗯)?(?:停停|婷婷|听听|厅厅|亭亭)(?:我|让我|等我)(?:先|自己)?(?:想|记|写|拿|查一下|整理|抄|找)/.test(s))return true;
  const prefix=s.match(waitPrefix);
  if(!prefix)return /^(?:哎|诶|嗯|那|好)?(?:等){2,5}(?:先|你先)?(?:打[住主出]|先停|停住|[停听]一?下)(?:一下|啊|吧|了)?$/.test(s);
  return hasReason.test(s.slice(prefix[0].length))&&!/^(?:我说|我问|我要问|我觉得|我想让|我希望|我指的|我讲的|我想知道|我让你|我想要|我听不|我想问|我想看|我记错|我想听|我看不|我没听|我没看|我在问)/.test(s.slice(prefix[0].length));
}

// "你方便过来领一下吗" stays directed at a person even if the item was just mentioned by the assistant.
export function callsOut(s) {
  if(reported.test(s)||/^(?:替我|你说|你觉得|帮我|帮忙|告诉我|我想知道|对了|请教|我想问|查查|请你解释|为什么|怎么|如何|比较|打开|提醒我|问问|问一下|我刚才|刚才你|我说的)/.test(s))return false;
  // 能在现场做的事与帮忙规划一件事不同。句子里只出现“楼下”不足以判定。
  if(!/(?:提醒我|帮我查|你说我|路线|模拟|应该怎么|怎么说|转告|你觉得|帮我写|帮我问|录音|把这句话|更正|他说|怎么翻译|如果是|下一次我|刚才你|告诉我|我该|分析|查一下)/.test(s)){
    const visit=/(?:上楼|下楼|出门|回家|到家|路过|来我家|进门|去(?:教室|超市|店里|食堂|便利店|图书馆)|回宿舍|经过|进宿舍|出教室|下课)(?:的?时候|前|后|了|之前|以后|时)?(?:记得|顺便|顺手|顺道|先|能不能|可以|麻烦|帮我|替我|给我|别忘了){1,4}(?:带|买|递|签|拿|问|看|去|开|关|叫|取|送|收|等|告诉|留|借|拍|接)/;
    if(/^(?:[\p{Script=Han}]{0,4})(?:你|您)(?:待会儿?|等下|晚上|现在|一会儿?|明天|今天|正好|等会儿?|刚好|先)?/u.test(s)&&visit.test(s))return true;
    if(/^(?:[\p{Script=Han}]{0,5})(?:你|您)(?:要是|如果|是不是|还在|正在|就在|回去|路上).{0,10}(?:超市|商场|便利店|楼下|药店|校门口|食堂).{0,10}(?:带|买|取|拿|接一下|帮我看|帮忙看)/u.test(s))return true;
    if(/^(?:[\p{Script=Han}]{0,11})(?:你|您)(?:自己|到底|究竟|到底是|更|想|要|爱|愿意|打算|准备|今天|晚上|明天|又想){1,3}(?:吃|喝|去|坐|穿|买|拿|带|点|过来|来我|回家).{0,18}(?:吗|嘛|呢|不|还是|哪一个|哪种|什么|好不好|行不行)/u.test(s))return true;
  }
  if(/^(?:嗯|那|行|好|稍?等(?:我)?(?:一?下|等|一?会儿?)|先停一?下|停|那好|哎){0,4}我(?:现在|正|在|得|先|要|去|得先|正要|正在){0,3}(?:要?跟|和|给|找)(?!你|您).{1,9}(?:说一?下|说几句|讲一?下|打个?招呼|解释一?下|聊一?会儿?|通个?电话|谈一?下)(?:吧|了|啊|哈|再说|晚点聊)?$/.test(s))return true;
  if(/^(?:[aei哎诶嗨嘿喂][呀哎啊]?|hi|ok|hey|你好|哈喽){1,3}(?:小[\p{Script=Han}]{1,2}|[a-z]{2,12})(?:你先|帮忙|能不能|请|先|给我|帮我|麻烦|替我|开|切换|放一|播放|调到|导航|设个|关掉|查一)/u.test(s))return true;
  if(/^(?:喂|哎|诶|哎呀|那个|嘿|你好){0,3}(?:小家伙|小宝贝|宝宝|宝贝|乖乖|小乖|咪咪|毛毛|狗狗|宝儿|小朋友)(?:你|别|不|过来|妈妈|爸爸|乖|快|慢|怎么|坐|在|听|跟|吃|把)/.test(s))return true;
  if(/^(?:喂|诶|嘿|魏|为|未|唯|位)[一-龥]{2,3}你(?:之前|上次|先前|昨天|记不记得|说|当时|下次|今晚|下午|那边|刚|好|见|来|是不是|到哪)/.test(s)&& !/(?:刚才说|刚才讲|你讲|你再给我)/.test(s))return true;
  if(/^(?:喂|魏|为|未|唯|诶|哎)[一-龥]{1,4}(?:我们|咱们|我到|我到了|你再|是我|您在|你是|你去|你到|你等).{1,23}(?:见[面吧了]?|来接|来了|门口|等我|见吧|过去|到了|碰头|在哪|开门|下楼)/.test(s))return true;
  if(/^(?:喂|未|为|魏|唯|诶)(?:你[好号]|[前钱][台排]|客[服福]|店里|[前钱]厅|接待处|师[傅父])(?:吗|嘛|妈|吧|您好|你好|请问|喂|是吧)(?:我|请|你|这|那|刚|有|能|麻烦)/.test(s))return true;
  if(/^(?:[一-龥\da-z]{0,16})你(?:今天|明天|早上|上午|午饭后|中午|下午|晚上|一会儿?|待会儿?|等下|现在|放学后|路上|下班|回家|顺便|能|方便|可以|记得|帮忙|能不能|要不|能否|去|先|快|要不要|过来){1,6}(?:帮忙|帮我|顺手|顺便|过来|去|来|下楼|带上|把.{0,7}){0,4}(?:领|买|还给|交给|签收|带给|拿|递|接我|取|带过来|搬|接一下|送到|带回来|关门|关窗|盖上|开门|去一趟|交一下|来吗|赶过来|参加|过来|走一趟)/.test(s)
    && !/(?:你能不能买|怎么买|帮我买|下单|在网上|需要|开车去|你说我|问他|去哪里|去哪|你知道|接着|拿到数据|拿来举例)/.test(s))return true;
  return false;
}

const specific=/(?:怎么|哪|为什么|会不会|什么时候|需不需要|是不是|有没有|可不可以|多少|多久|要不要|好不好|大不大|能不能|来得及|值得吗|有没有可能|如何|还是|行不行|可行吗|可不可靠|有没有问题|多重|哪一)/;
const writing=/(?:措辞|语气|开头|结尾|称呼|最后那句话|第一句|第二句|表达|正文|格式|用词|标题|段落|落款|结构|第一段|最后一段)/;
const compose=/(?:润色|措辞|口播|稿子|起草|拟一|邀请函|文案|写|文章|改写|请假条|简历|编辑|草稿|帮我拟|翻译|总结|整理成|邮件|改一|怎么说|表述)/;
// Explicit speech acts only. An earlier shared word cannot turn a physical
// request, sensitive action or unrelated conversation into a follow-up.
export function continuation(s,q,shared) {
  const busy=q.during==='speaking'||q.during==='thinking';
  if(!busy||!q.asked||q.away||q.apps?.length||s.length<6||s.length>95)return;
  if(/^(?:喂|诶你|你们|您|他刚|她刚|你那|咱|宝|唉呀|嘿|你好|哎呀|这人|哎你|完了|我自己|我先|奇怪|我怎么|我想想|我猜|太|真|你去|快点|算了|天哪|原来|看来|我好像|我记得|我的天)/.test(s)||reported.test(s)||otherChannel.test(s))return;
  const ask=specific.test(s);
  const answer=String(q.saying||'').replace(/[\s\p{P}]/gu,'');
  const overlap=shared(s,answer+q.asked);
  if(/^(?:它|他|她|这|那)(?:这么|这样|刚才|一直|老是|总是).{1,12}(?:是不是因为|有没有可能是|会不会因为|什么原因|该怎么办|是不是说明)/.test(s)&&
     !/(?:跟我说|对我说|跟你说|对你说|你要|你帮|你能)/.test(s))return 'option';
  if(overlap>=2 && /(?:是在|具体在|在哪|究竟在).{0,8}(?:哪种|哪[里条个门份节讲周一]|什么[地位时路课阶])/.test(s)&& !/你|您|找我|来接|过去接|陪我|等我|过来|你们/.test(s))return 'anchor';
  if(writing.test(s.slice(0,8)) && compose.test(q.asked) &&
       /(?:别用|不要|换|改|更|再|加上|去掉|简短|精简|缩短|太|客气|正式|口语|礼貌|随意|一点|能不能)/.test(s))return 'style';
  if(/^(?:哎|我说|那|不过|还有|刚才|你|等一下|先|嗯|这次|重新|前面){0,4}(?:别|不要|不用)(?:光|老|一直|知|只|再|一味|跟我|给我|光给我|一上来就)?(?:讲|念|说|给|告诉我|读|复述).{1,17}(?:先|重点|直接|就|还是|我想听|只要)(?:给|讲|念|报|说|看|告诉|列|解释|概括|总结|读|帮我|写|宝|来)/.test(s))return 'style';
  if(overlap>=1&&ask&&!/你|您|过来|陪我|接我|我去找|借我|带回来|一起去|买点/.test(s)
     && /(?:哪[里家间条个本门份段项种天一]|多少|多长|有没有|需不需要|能不能用|能否|应不应该|来得及|要不要|是否|还是|会不会|是不是|具体|几个|怎么)/.test(s))return 'context';
  if(/^(?:那|这个|那样|但|要是|如果|可|不过|那要是|我这边)?(?:没[有带法买]|不用|只剩|换成|我没|只有|我只有|买不到|我只有|那我能不能).{1,18}(?:的话)?(?:可不可以|能不能|能否|用|换|可以).{0,12}(?:替[换代]|代替|可以吗|行吗|能用吗|合适吗)/.test(s))return 'option';
  if(/(?:有没有必要|适不适合|该不该|要不要|能不能用|可不可以用|需不需要|会不会影响|可不可以换).{0,12}(?:大不大|高不高|长不长|重不重|严不严重|需要多久|够不够|怎么办|呢|适合吗|合适吗|会不会|能不能|有没有|要不要)/.test(s)&& !/你|您|我帮|要不咱/.test(s))return 'option';
  if(/^(?:那|如果|要是|再|就|然后|顺便|我还想|能不能|可以){0,3}(?:考虑|算上|加上|包括|去掉|排除|算进|如果算|扣掉|算下来|不算|算不算|这样算).{2,30}(?:来得及|还够|够吗|还有多久|多少|够不够|需要多|具体|能赶|合适吗)/.test(s))return 'option';
}
