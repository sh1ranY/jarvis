import {addressedToPerson} from './utterance-scope.mjs'
// A role at the start may introduce a *subject* or an addressee. Do not
// decide from the noun. Require both a described event and a request about
// it in the same utterance. This module never authorizes a local command.
const person=/(?:同学|学长|学姐|师兄|师姐|老师|助教|导师|舍友|室友|同桌|室长|队友|组员|组长|班长|朋友|社友|同事|搭档|搭子|同伴|别人|人家)/
const purpose=/(?:我(?:想|要|得|需要|打算|该|应该|不知道|准备|不想)|咱俩|对方|婉拒|拒绝|催促|道歉|道谢|提个醒|提醒|委婉|礼貌|语气|得体|措辞|圆场|合适|尴尬|面子|生分|自然|突兀|生硬|体面|委屈|客气|冒昧|伤人|伤感情|不太好|不想|借走|忘了|借了|迟到|找我|喊我|叫我|邀我|帮我|帮了)/
const form=/(?:(?:怎么|怎样|咋|如何|用啥|什么|哪[样种]|说点|回点|讲点|聊点).{0,9}(?:开口|提|劝|回|说|讲|聊|问|告诉|道歉|拒绝|要求|商量|婉拒|催|谢|邀|提醒|答|表达|沟通|推辞|推掉|礼貌|措[辞词]|话|得体|委婉|解释)|(?:回|说|讲|聊|答|问|发|开口|搭话|拒绝|婉拒|措[辞词]|提).{0,5}(?:哪[样种]|啥|什么|怎么|怎样|如何|咋)).{0,12}$/
const learning=/自习|科目|工期|课设|作业|复习|备考|笔记|预习|刷题|听课|背书|错题|学习|上课|答题|背单词|课堂|专业课|答辩|课本|汇报|网课|小组|组队|组员|分工|报告|论文|考试|文献|组里|回顾|期末|结课|知识点/
const method=/(?:用|按|有|定|做|先|排|要|想|什么|讲|安排|靠)?(?:啥|什么|哪[种些几样一]|怎样|如何|咋|怎么|有没有).{0,18}(?:建议|规矩|方法|办法|法子|做法|窍门|技巧|顺序|流程|节奏|步骤|效率|见效|有用|管用|好|推荐|更快|先后|才行|复习|分工|分配|入手|有效|提高|合适|比较|稳妥|比较快|安排|赶上|解决|准备|开始|分段|合理|记住|规划|组织|整理|统一|协调|才能|管住|有招|招儿?|窍门|主意|点子).{0,8}$/
const phenomenon=/光[斑点]|投影|反光|门把手|话筒|车胎|轮胎|音[箱响]|回[声音]|啸叫|噪[声音]|温度计|金属|磁场|电流|起雾|结冰|发霉|吸水|浮起|下沉|变硬|变软|气泡|发黄|变色|变亮|白烟|阳光|折射|成像|水珠|水滴|彩虹|声音|光线|发光|静电|噼啪|磁铁|物体|气压|沸腾|凝结|保温|空气|水蒸气|溶[解化]|融化|地球|光速|温差|水汽|冷凝|热量|反射/
const cause=/(?:为啥|为什么|怎么(?:就|会|回事|能)|咋(?:一|就|会|能|回事)|什么原理|什么原因|啥原理|啥道[理利]|靠的是|靠什么|原理是|为何|背后是|什么道理|什么现象|怎么形成|啥原因|咋来的|怎么来的|咋回事|咋形成)/
const addressedElsewhere=/请你|你们?|您|咱|各位|大家好|有人吗|同学们|老师们|朋友们|兄弟们|[他她]们?(?:说|喊|问)|(?:我|同学|老师|舍友|室友|朋友|助教|队友)(?:刚刚?|突然|昨晚|之前|曾经|上次)?(?:对我说|跟我说|说|问我|提醒我|告诉我|要求|叮嘱)|说过|问过|听说|听到|给我说|念一|台词|原话|转述|下次看到|转告|告诉他|告诉她|对了各位|视频|电影|直播|电视|配音|录音|字幕|开会|电话|通话|[“”「」《》"'<>@:：]|助手|贾维斯|小爱|小度|天猫精灵|小艺|siri|jarvis|^(?:喂|诶喂|嘿|嘿嘿|哈[喽啰]|你好|老[王张李]|小[刘张李陈吴林明王赵马周])|(?:老师|同学|哥们|室友|学长|学姐|朋友)[呀啊]?$/
const control=/别说|停下|别管|不必|算了|不要|先别|取消|不用了|等等|帮我把|请把|替我|发一|发给|发送|给我发|代我|再帮|记得|转发|转给|安排到|交给|提醒我|删除|立刻|赶紧|马上|顺便|快点|过来|递给|顺手|开门|帮忙拿|拿一下|帮我(?:开|放|看|找|查|去|拿|带|做|定|订|设置|提醒|改|发|借|处理)|(?:好|行|是|对|可以|没问题)吧$/
const date=/(?:上|下|这)(?:个)?(?:周|星期|学期)|刚才|刚刚|今天|昨天|明天|最近|现在/g
const title=/^(?:同学|老师|舍友|室友|助教|组员|同桌|队友|学[长姐]|师[兄姐]|组长|班长|朋友|同伴)/
const event=/^(?:(?:最近|今天|昨天|一直|每[天次]|上周|刚才|临时|突然|经常|半夜|总是?|上次|刚刚?|老是?|有时|又){0,3})(?:喊我|叫我|约我|请我|邀(?:请)?我|给了|送了|借了|借走|欠[了我]|求我|帮了|找我|让我|不(?:愿|肯|还|配合|好|想|会)|没[有来]|忘了|迟到|太|讲得|讲太|上课|发了|讲课|过来找|打游戏|放音乐|开外放|很|希望我|想让|来问|拉我|说得|睡觉|总是|熬夜|生气)/
// Speech roles, not a list of names. "X invited me" introduces the
// subject of a story. "X, you were there" names the person addressed.
// Quoting X's own question supplies neither consent nor our user's intent.
const subject=/^(?:(?:嗯|那个|刚才|刚刚|昨天|上周|有个|那位|我的){0,2})([\p{Script=Han}]{1,5}?)(?:(?:今天|刚刚?|最近|临时|突然|这周|昨天|上周|这学期|一直|还|晚上|前两天|又){0,3})(喊我|叫我|拉我|约我|请我|邀请我|邀我|提醒我(?!们)|问我(?!们)|借(?:了|走)我|想(?:借我|跟我|向我|让我)|把我|给我|帮我|替我|还我|找我|送我|托我|要我|求我)(.{3,55})$/u
const noName=/^(?:能|可|请|麻烦|劳驾|先|再|想|给|帮|然后|如果|假如|比如|怎么|怎样|如何|快|等|还|别|记得|你|她说|他说|我要|我想|应该|记一下|问一下|打算|等下|稍后|明天|到时|要不|有事|一会|今天|刚才|那就|希望|现在|下次)|[我你您咱们的着把请让叫喊去吗]$/
const speakerTurn=/(?:可[是]?我|然而我|但[是]?我|而我|我(?:就|又|先|也|还|真|实在|其实|怕|担心|打算|觉得|不太|不想|该|应该|想|准备|刚|得|不知道|这|要|好像|有点|完全|没法|不愿|不方便)|帮我(?:写|想|拟|编|出).{0,7}(?:句|回复|措辞)|教我(?:如何|怎么))/
const manner=/(?:(?:怎么|怎样|如何|咋|说点啥|说啥|拿啥话|找啥理由|有啥办法|啥理由|什么话|说什么).{0,8}(?:说|开口|违和|婉拒|回|催|推|讲|表达|提|拒|谢|答|劝|聊|安慰|道歉|沟通|搭话|措辞|打招呼)|(?:帮我|教我)(?:出|拟|写|想|编).{0,16}(?:话|句|说法|开场|回复|感谢|拒绝|措辞)).{0,15}$/
const outside=/(?:镜头|电话|录音|开会|回答我|喊了|说过|问过|读到|原话|对我说|跟我说|转述|提醒我(?:在|等|每天|按时|到时)|帮我查|代我|转给|发出|发[他她给到]|顺手|设置|记一下|转告|播报|查询|查看|转达|分享给|银行|证件|验证码|短信|课表|号码|发过去|[他她]说(?:了|过|道))|[你您咱“”「」『』"'@:：<>]/
// Recover the user's question after describing a situation. Test the
// narrator, the request and the output form separately. No operational
// destination can be expressed here, even if a third party is quoted.
const audienceCue=/[你您咱]|各位|大家|同学们|我让|我叫|告诉|交代|记得|当面|对我说|问过|说完|叫我去|跟我|转发|台词|重复|演示|转述|朗读|念一|号码|操作|转告|贾维斯|提醒我|帮我把|撤销|听说|视频|替我|代我|电话|课表|开会|现场|看着|然后|再发|发到|再读|提醒我|放首歌|播放|付款|转账|打开|启动|记到|删除|发给|起床|过来|停一下|私信|^喂|^嗨|^老[王张李陈]|^小[王张李陈]|[「」“”<>@:]/
// The subject is a claim *attributed* to someone. Questions and
// instructions quoted from them are never a claim made by the user.
const attributed=/^(?:(?:我的?|上课时|课上|今天|刚才|[一-鿿]{1,4}学|[一-鿿]{1,4}课|[一-鿿]{1,4}部|产品|技术)){0,2}(?:老师|讲师|导师|助教|教授|同学|同事|室友|朋友|经理)(?:(?:在)?(?:课上|课堂上|上课时|课里|今天|平时|总是?|经常|常|曾经)){0,3}(?:说|讲过|提到|讲的|认为)(?!请|给我|帮我|明天|马上|大家|要|得|应该|不许|如何|怎么|为什么)(.{4,56})$/
const explainClaim=/(?:(?:这|这个|这种|这句话|这到底)?(?:观点|结论|说法|推导)?(?:具体)?(?:指什么|错在哪[里儿]?|怎么理解|是什么意思|是什么含义|合理吗|正确吗|准确吗|对吗|对不对)|(?:能否|能不能|帮我|给我)?(?:举个例子?(?:解释(?:一?下)?)?|分析|拆解|解读)(?:一?下)?(?:这个|这)?(?:说法|观点|论断|结论|推理)?(?:背后的逻辑)?)(?:呢|吗|啊)?$/
const contextEvent=/(?:我不想|我想|我怕|但我|因为|有个|错了|借|未还|没还|半个|半夜|一直|老是?|总是?|搞错|弄丢了我|不理我|把我|帮了我|不好意思|不小心|碰碎|撞坏|临时|那会儿|迟到|获奖|[邀欠])/
const draftRequest=/(?:帮我(?:想|写|拟|编)|给我?(?:想|写|拟|编|来)?|教我|叫我(?=一句)|求)(?:一|两|几)?(?:句|个|段).{1,19}(?:措[词辞](?:建议)?|回复|寄语|话术|客气话|说辞|说法|话|开场白|道歉|问候|感谢|祝福|提醒|致谢|邀请|表态)$/
const language=/(?:措[词辞]|礼貌|得体|推辞|真诚|委婉|谢|道歉|催|提醒|恳切|气氛|不伤|正式|安慰|拒绝|圆场|挽回|和气|委屈|客气|诚恳|自然|轻松|体面|尴尬)/
export function asksAbout(t){
  if(t.length<10||t.length>86||audienceCue.test(t))return
  const claim=attributed.exec(t)?.[1]
  if(claim&&!/问|请|命令|让我|叫我|要我|帮我把|原话|赶紧|现在|今天|你|记得|快点|帮我去|必须去/.test(claim)&&explainClaim.test(claim))return 'explain'
  if(/(?:老师|教授|导师|讲师|助教|课上).{1,28}这句话.{0,9}(?:表达|代表|讲|指|想说).{0,6}(?:什么意思|什么含义|什么|啥意思)$/.test(t)||
     /(?:定理|定律|特征|积分|卷积|函数|代数|几何|矩阵|信号|电路|算法|原理).{2,40}听(?:完)?(?:老师|教授|讲师|助教).{0,12}我?(?:还是|一直|依然|仍然)(?:没懂|没听懂|不太懂|弄不明白|不明白|没明白|迷迷糊糊的?)$/.test(t))return 'explain'
  if(/说|问|让人|写给|传给|执行|快帮|顺手帮|命令|请帮|通知|喊/.test(t.replace(/(?:怎么说|好说|说法|说辞|问候|问原因|问问原因)$/,'')))return
  const m=draftRequest.exec(t)
  if(m&&m.index>=6&&contextEvent.test(t.slice(0,m.index))&&language.test(m[0])&&
     !/帮我|给我|教我|原话|想听|去找|找他|换成|点开|能否|说了|要我|叫我|喊我|(?:让|叫)我(?!.*但我)/.test(t.slice(0,m.index)))return 'phrasing'
  if(contextEvent.test(t)&&language.test(t)&&
     /(?:怎么|怎么样|怎样|如何|咋).{0,6}(?:开口|问|说|催|提|劝|回|道谢|措[词辞]).{0,10}$/.test(t)&&!outside.test(t))return 'phrasing'
}

export function personalStory(t){
  if(!t||t.length<12||t.length>86||!manner.test(t)||outside.test(t))return
  const event=subject.exec(t)
  if(!event||noName.test(event[1]))return
  const [,who,relation,body]=event
  if((/^(?:问我|提醒我|要我|把我|替我|帮我|给我|托我|喊我|叫我|求我)/.test(relation)&&!speakerTurn.test(body))||
     /(?:(?<![跟对向])[他她]说|让(?:我|大家)|问(?:我|大家)|说了|问了|提出|要我|叫我|说的是|一声|早点叫我|(?:帮我|替我|让我)(?:把|开|发|查|约|安排|定|提醒|删|联系))/.test(body))return
  if(/^(?:给我|帮我|替我)/.test(relation)&&!/(?:了|完|过|好)(?:[一两三几半个]|.{0,8}我)/.test(body))return
  if(!speakerTurn.test(body)&&!/(?:合适|婉拒|得体|不[伤扫]|冒昧|礼貌|委婉|尴尬|自然|显得|体面|客气)/.test(body))return
  return {who,relation,body}
}
export function citedQuestion(t){
  if(t.length<10||t.length>96||
     /(?:你觉得|你认为|你能|你看|帮我|告诉我|我想|我应该|我该|我要怎么|但我|可我|而我|该怎么回|什么意思|你同意|解释|是真的吗|怎么理解|怎么办|你刚|对吗|讲讲|翻译|贾维斯)/.test(t))return false
  return /^(?:.{0,14}?)(?:室友|舍友|同桌|同学|辅导员|班长|老师|教授|导师|助教|同屋|队友|组长|部长|经理|同事|学[长姐]|师[兄姐]|朋友|有人|别人|[男女]生|[他她])(?:.{0,9}?)(?:在.{0,6}会上建议|建议我们|(?:练|背|念|读)台词|问了?一句|问(?:我|同伴|别人|同桌|对方|大家)|嘱咐我们|叮嘱我们|告诉我们|举例说).{3,68}$/.test(t)
}
// The speaker is addressing an audience or quoting a complete instruction.
// An assistant can still discuss that quote when explicitly asked to.
export function performing(t){
  if(t.length<10||t.length>112)return false
  if(/(?:醒醒|别睡|起床).{0,21}(?:起床|醒醒|别睡|刷牙|咱|等你|快去)/.test(t) && !/请问|怎么|什么原因|为什么|能不能|是不是/.test(t))return true
  // Reject a quote only if it is the utterance's final speech act.
  // An independent request to discuss it always goes through normal policy.
  const report=/(?:教练|评委|考官|老师|教授|面试官|导师).{0,19}(?:考我|点我.{0,5}回答|照着.{0,4}题.{0,5}(?:提|抛|问))|(?:演练|讲台上|试讲|彩排).{0,9}我(?:会|就|要)?问|(?:笔记|本子).{0,6}摘.{0,5}原话/
  if(/(?:你怎么看|我想听(?:个|一个)?(?:例子|解释)?|我想了解|有(?:没有)?什么建议|合理吗|说得对吗|怎么答|怎么回|怎么理解|我没听懂|具体怎么算|是什么含义|如何回答|给个例子|能否讲讲|解释下)[呢吗呀啊吧嘛]?$/.test(t))return false
  if(/(?:背|念)[一两]遍.{0,8}台词/.test(t) &&
     !/(?:帮我|给我|教我|你觉得|我想|怎么样|我应该|我该怎么回|解释一下|我不明白|你帮|你听|如何|打分|评价|翻译|你能|演得|读得)/.test(t))return true
  if(/帮我|给我|替我|教我|我想问|我该|我应该|我想知道|能不能帮|你觉得|你认为|我没懂|我不明白|你帮|你来|你能|帮忙|请你写|请问你|有什么建议|怎么写|怎么说|什么意思|解释一下|翻译|评价一下|说得怎么样|这句话.{0,9}(?:对吗|对不对|合理吗)/.test(t))return false
  if(report.test(t))return true
  const stage=/试讲|试录|排练|彩排|背[一两]遍|练[一两]遍|试[一两]遍|学一段|录(?:个|条|一|两|的|给)|开录|试试.{1,12}(?:播音|主播|广播|主持|配音)|我们今天的(?:节目|课程)|上课啦|主持词|学着.{0,7}说|旁白|小样|解说词|台词|独白|模仿/
  const house=/观众|听众|同学们|大家(?:好|来|注意|请|看|想想|一起)|老师们|请(?:前排|后排|各位|对方|全体|大家|跟随|注意|你先暂停)|朋友们|屏幕前|镜头前|主持人|辩友|解说员|小朋友们|掌声|举手|问大家|各位|本期|欢迎收看|请看|亲爱的.{0,6}们/
  if(/(?:会议|会上|大会|台上|排练|集会|集合|导员|老师|教授).{0,22}(?:吼了?|喊了?|指着|问道).{2,40}(?:现在|赶紧|起立|站起来|快点|交上来|举手)/.test(t))return true
  if(/^(?:我|好|那我).{0,4}(?:讲|想).{1,19}(?:初中生|高中生|小学生|同学们|课堂|这节课).{1,14}注意看/.test(t))return true
  const print=/(?:书上|课本|教材|教科书|讲义|论文|原文|公告|通知|黑板|屏幕|报纸|手册|文件|文稿|海报|食谱|牌子|展板).{0,15}(?:印着|写着|写道|提出问题|反问道|要求如下|原文是|原话是|念道|这一句是)/
  const chair=/(?:开会|议题|议程|散会|下一个环节|咱们|各位|每个小组|小组讨论|大家先|每个人).{0,22}(?:谁来|每人|请.{1,7}(?:同学|代表|上台|发言|汇报|作答|表态|举手)|轮流|举手|逐一|轮到)/
  if((print.test(t)||chair.test(t))&&!/(?:举个例|如何理解|合理吗|对不对|对吗|请分析|能否|怎么解|怎么算|讲一下|怎么理解|解答|什么意思|怎么回|我没听懂|矛盾吗|怎么看)$/.test(t))return true
  if(stage.test(t)&&house.test(t))return true
  return /(?:老师|导员|辅导员|导师|同事|班长|教授|有人|同学|室友|组长|助教).{0,22}(?:吼|喊|念|说|叫|问|讲|读)了?(?:[一两几]句|一声|一遍|一句话).{2,48}(?:吗|呢|吧|起来|赶紧|快点|准备|安静|集合|上交|交上来|别迟到|坐下|出去|过来|现在|立刻|下课)/.test(t)
}
export function inPerson(t){
  if(addressedToPerson(t))return true
  const m=/^(?:哎|欸|诶|喂)?([\p{Script=Han}]{1,4}?)(?:你|您)(.{5,80})$/u.exec(t)
  if(!m||noName.test(m[1])||/^(?:好|对|那|继续|所以|其实|刚好|之前|刚才|直接|这回|接下来|等会|不对|听说|还是|然后|以后|这次|现在|刚刚|上次|等等|先|再|就|那就|刚|怎么|为啥|为什么|对了|行了|谢谢|可是|但是|不错|问题|既然|麻烦|好了|顺便|不如|哎|嗯|那行|刚刚好|关于)/.test(m[1]))return false
  return /(?:[上下]铺|在场|当时也在|在旁边|别光顾|吃[饭零]|宿舍|床上|出门|一起去|下课|递过来|衣服|下楼|坐过来|等我|拿过来|借我|刚来|还在学校|当面|摘.{0,5}耳机|帮忙带)/.test(m[2])&&/(?:帮我|给我|替我|你说|请教你|怎么|怎样|如何|待会|等会|顺手|别|麻烦)/.test(m[2])
}
function courtesy(t,protectedSubject){
  const p=personalStory(t)
  if(!p)return
  // Only human events can supply the local role. Keep the full utterance
  // for the assistant and recheck resources after accounting for the subject.
  const body=p.body.replace(/(?:跟|向|对)[他她]说/g,'表达').replace(date,'').replace(/(?:如何|怎么|怎样|咋)(?:开口|委婉)?提醒(?!我)/g,'')
  if(protectedSubject.test(p.who+body)||control.test(body)||addressedElsewhere.test(body))return
  if(/添加|联系|[删搜查](?!重)|文件|身份|开启|确认|备注|写到|付费|群里|摄像|读取|命令|贾维斯/.test(t))return
  return 'phrasing'
}
// In free conversation the named resource can be a study method ("只看
// 讲义记不住") or an actual request to read a document. Only the first
// shape can be answered as general advice. Keep all other protected nouns.
const notAdvice=/(?:给别人说|我在跟|我在和|对着镜头|照着念|问大家|问同学|原话是|老师你|老师您|同学你|[小老][一-鿿]你|室友你|舍友你|发给|调出|查我|帮我查|打开|再读|先读|实际进度|查看|(?:我的|这份|那份|哪个)文件|先复制|算了不用|再把|转述|写进|看我的|先看我的|先找|群发|自动发|发群里)/
const askMethod=/(?:换啥办法|有(?:什么|啥)方法|怎么|咋|怎样|如何|该按[啥何]|该用什么|支[一个]{1,2}|给(?:我)?[个点些]|用啥办法).{0,13}(?:更高效|快一些|省时|效率高|处理|改进|步骤|记[得更]?牢|方法|办法|建议|窍门|招儿?|技巧|练好|熟练|记住|有效)(?:呀|啊|呢|吗|呗|吧)?$/
const studyContext=/(?:练习|复习|学习|(?:话剧|节目|舞台|演出|合唱|乐队)排[练列]|排练|看教材|背书|做实验|实验时|做题|讲义|课堂笔记|做笔记|整理笔记|背单词|做报告|读论文|练琴|读书|读数|分工|背课文|练口语|定理)/
const askWords=/(?:教我|叫我(?=一?句)|帮我(?:想|拟)|给我|拿啥话|该怎么|怎么|如何|说[句点些]|用什么话).{0,12}(?:得体|婉[拒具]|推辞|开头|催促话|分寸|拒绝|提醒|客气|体面|开口|合适|不冒犯|委婉|礼貌)(?:呀|啊|呢|吗|呗|吧)?$/
const participant=/^(?:社团|小组|活动|最近|我的|一起)?(?:[队组]员|队友|部长|组长|学[长姐]|朋友|同学|搭档|同事|师[兄姐]|室友|舍友)(?:提[的出]|(?:老是?|一直|总是?|又|还|迟迟|经常|每次|突然).{1,20}|提交|约我|邀请|想让我|托我|请我)/
// The sole verb in this frame requests a draft. The closing group
// phrase gives its audience. Never remove an independent delivery request.
export function groupDraft(s,protectedSubject){
 if(typeof s!=='string'||s.length<12||s.length>72||/[“”‘’「」"'<>]/u.test(s))return false
 const m=/^(.{5,48}?)(?:帮我|替我|给我)(?:拟|写|想|编)一?句((?:委婉|公道|礼貌|和气|客气|合适|不伤人|中肯|简短|暖心|体面|婉转|公平|鼓励|自然)的?话)(?:准备|好|可以)?发到?(?:小组|讨论|项目|班级|学习)?群里$/.exec(s)
 if(!m||!/分工|开会时|合作|小组作业|意见|方案|统稿|讨论|竞赛|社团|班会|活动|组员/.test(m[1]))return false
 return !protectedSubject.test(m[1])&&!control.test(m[1])&&!notAdvice.test(m[1])&&!inPerson(s)&&!citedQuestion(s)&&
  !/(?:说|问|转|据|传|发|读|查|找|存|提[交醒]|收件|附件|链接|演讲|复述|朗诵|命令|朗读|你|您|咱|原话|他们|别人|当面|室友|同学|现场|大家好|大家听|通知|如果|假设|让[他我她]|账户|账号|内容|别人|帮我|替我|为我|^小[一-鿿]你|删除|处理|登陆|不要|停下|不用|别[帮发]|算了|马上|现在|直接|顺便|然后|先给|再给)/.test(m[1])
}
export function technique(s,protectedSubject){
 if(groupDraft(s,protectedSubject))return 'phrasing'
 if(s.length<10||s.length>82||notAdvice.test(s)||control.test(s.replace(/忙不过来/g,"很忙"))||citedQuestion(s)||inPerson(s)||performing(s)||
     /你|您|咱|复述|演讲|转告|电话|通话|原话|读给|喊道|说[了说给过]|他们说|他说|她说|写着|听见|听说|发[到给]|查[一找]|转给|记录我|帮我把|我跟|跟我|(?<!教)我说|问我|[“”「」]|(?:请|先|把).{0,3}(?:放|读|查|调|翻|看|发|催|接)|别[帮叫]|[不别]用|不必/.test(s))return
 if(!title.test(s)&&!protectedSubject.test(s)&&/水[珠滴汽]|液滴|雾气|结冰|结霜|气泡|彩虹|光斑|影子|回声|波纹|水雾|露水/.test(s)&&/怎么(?:形成|出现|产生|发生)的[呀吗呢]?$/.test(s))return 'explain'
 // "支个…招" and "这个…招" frequently collide in fast speech.
 // Only a concrete shared difficulty plus an explicit method noun counts.
 const cooperative=/^(?:两人|两个人|小组|我们组|搭档|团队).{2,15}(?:总是?|老是?|经常|容易|每次).{2,20}这个(?:配合|分工|协作|合作|记忆|练习)(?:的)?(?:招儿?|窍门|办法)$/.test(s)
 if((askMethod.test(s)||cooperative)&&studyContext.test(s)&&!title.test(s)){
   const body=s.replace(/(?:只|光|平常|一直|总是?|反复|平时)?看讲义(?=总|老|记不|学不|还是|时|很难)/,'自学')
   if(!protectedSubject.test(body))return 'study'
 }
 if(askWords.test(s)&&participant.test(s)){
   const body=s.replace(/(?:可|但)我(?:这周|这几天|最近)/,'但我').replace(/(?:老是?|总是?|一直|迟迟)不(?:报|汇报|同步|更新)进度/,'不反馈').replace(/(?:礼貌|客气|委婉)的提醒$/,'建议')
   if(!protectedSubject.test(body))return 'phrasing'
 }
}
export function guidanceFrame(text,protectedSubject){
  const s=text.normalize('NFKC').replace(/[。！？!?，,、\s]+/gu,'').replace(/^(?:哎呀?|嗯|呃|对了|那个){1,2}/,'')
  if(s.length<9||s.length>86||citedQuestion(s)||inPerson(s))return
  const intent=technique(s,protectedSubject)
  if(intent)return intent
  if(notAdvice.test(s))return
  const second=asksAbout(s)
  if(second){
    const context=s.replace(date,'').replace(/提醒(?=[他她]|的?话|$)/,'劝说')
    if(!control.test(context)&&!protectedSubject.test(context))return second
  }
  if(courtesy(s,protectedSubject))return 'phrasing'
  // In a description, "马上" describes a phenomenon and "顺手" can
  // describe what a roommate did. Never strip either from an imperative.
  if(!/[你您咱]|各位|大家|我让|我叫|跟我说|我说|他说|她说|问我|告诉我|台词|原话|对我说|转述|命令|回复他|找他|发给|读取|记一下|提醒我|能帮我|(?:老[师板]|同事|朋友|同桌|同学|室友)(?:呀|啊|请|能|帮|给|让|也|有空|麻烦)/.test(s)){
    if(phenomenon.test(s) && cause.test(s) && !/说过|曾说|讲过|提到|[问喊叫]了|他|她|上次|是谁/.test(s)
       && !control.test(s.replace(/马上(?=就|有|[起冒结变发消凝])/,'')) && !protectedSubject.test(s)
       && (!title.test(s)||/^(?:老师|同学|室友)(?:拿|用|每次|一[进出开关碰]|在)/.test(s)))return 'explain'
    const phrasing=/(?:拿啥话|有啥话|说啥|说点什么|讲啥|找(?:啥|什么)理由|支个招|[怎咋]么?(?:开口|提|提醒|婉拒|拒绝)).{0,10}(?:回绝|拒绝|委婉|礼貌|提醒|推掉|尴尬|得体|婉拒|不伤.{0,4}|不显.{0,5}|合适|体面|好)(?:呗|啊|呀|呢|吗)?$/
    const talk=s.replace(/(?:总|老|经常)顺手(?=用|拿|借)/,'总').replace(/开口提醒(?!我)/,'开口说')
    if(phrasing.test(s) && (person.test(s)||/宿舍|朋友|聚餐|同屋|组里|散场|尴尬|借走|归还|用我东西|是有总|[舍室]友/.test(s)) &&
       !control.test(talk) && !protectedSubject.test(talk) &&
       !/替我|叫我|让我|给我|帮我|发消息|通知|说要|他问|她问|同事问|朋友问|室友问|同学问|刚问|帮他|向我|告诉|点开|点一下.{1,9}(?:按钮|窗口|链接)/.test(s))return 'phrasing'
  }
  if(addressedElsewhere.test(s))return
  const role=title.exec(s)
  if(role){
    const after=s.slice(role[0].length)
    if(!event.test(after)||/^(?:上课|讲课|半夜|每天|经常|迟到|一般|平常|讲得|天天|这次|每次|最近)(?:要|该|都|一般|再)?(?:咋|怎么|怎样|如何|什么|能不能|可以|为啥)/.test(after))return
  }
  // A writing request can mention its medium as the owner's context.
  // Reject all operations on a message and all unstated sources.
  const writing=/(?:帮我|给我|麻烦)(?:把这段.{0,5}(?:道歉|致谢|邀请|措辞)|写|拟|想|顺|说|编|改写)(?:个|句|段|几|一|成|条|改|封).{1,25}(?:措辞|道歉|请假|真诚|委婉|客气|提醒|感谢|拒绝|催|表达|语气|轻松|礼貌|说法|顺口|安慰|借口|开场白)/.test(s)
  if(writing&&person.test(s)&&!/查|读取|打开|看一下|看下|找到|联系|回复(?:这|那|我|他|她)|转告|发[给到出]|发送|转发|帮我发|替我|代我|给我发|实际|然后|顺便|(?:先|再|还要|并且|接着|马上|立即)发|通知[他她]|提醒我|读出来|最近的|总结|对话|记录|内容|说过|验证码|提取/.test(s)){
    const draft=s.replace(/(?:我(?:刚刚?|已经))?收到(.{2,15})的微信/,'收到$1')
      .replace(/(?:我)?(?:正|手头)?(?:准备|打算|要)(?:给.{1,6})?发(?:微信|邮件|消息)/,'')
      .replace(/我的(?=实验器材|课本|书|笔记)/,'')
      .replace(/我现在(?:就)?(?:得|打算|准备|想)发(?:群里|到群里)$/,'')
      .replace(/帮我把这段(?=道歉|致谢|邀请|措辞)/,'').replace(date,'')
      .replace(/(?:委婉|温和|礼貌|客气|友好|含蓄|的)提醒(?=又|的话|$)/,'措辞')
    if(!protectedSubject.test(draft)&&!control.test(draft))return 'phrasing'
  }
  if(learning.test(s)&&!role&&/(?:教我|帮我分析|怎么|如何|哪种|怎样|有啥|靠啥|有何|求个).{0,35}(?:方法|法子|办法|窍门|点子|招儿?|管住进度|效率|高效|效果|建议|好处|合适|步骤|技巧|牢靠|牢固|记住).{0,6}$/.test(s)&&
      !control.test(s.replace(/马上要/,'即将'))&&!protectedSubject.test(s.replace(date,'').replace(/讲义(?=顺序|从头|的方法|还是|更好|怎么)|考试(?=了|前|后)|复习计划|管住进度/g,'')))return 'study'
  if(control.test(s))return
  // Remove time modifiers only for a non-action request. Never let a
  // date erase a request to fetch a record, send something, or set a timer.
  const residue=s.replace(date,'').replace(/等我的(?=同学|朋友|队友)/g,'等我').replace(/(?:我想|如何|怎样|怎么|咋)(?:委婉地?)?提醒(?!我)/gu,'')
    .replace(/(?:[两三四五六七八九十几]个人|我的(?=(?:参考书|教科书|课本|笔记|本子|作业|课后题|草稿|书)))/gu,'')
  const why=!role&&!person.test(s)&&phenomenon.test(s)&&cause.test(s)
  if(protectedSubject.test(why?residue.replace(/我的(?=.{1,8}(?:上|里|一|在|会|怎么|为啥|为什么|咋))/,''):residue))return
  if(person.test(s)&&purpose.test(s)&&form.test(s))return 'phrasing'
  if(learning.test(s)&&method.test(s))return 'study'
  if(why)return 'explain'
}

// Only an already accepted conversation can reach this second opinion.
// Keep explicit follow-ups and technical requests off the extra model path.
export function sharedRoom(text){
  if(typeof text!=='string'||text.length<8||text.length>100||/^(?:贾维斯|jarvis|嘿贾维斯|请问|我想问你|你刚才说|你刚刚|你刚说|你之前说)/i.test(text))return false
  if(/(?:考我|点我.{0,5}回答|(?:印|刻|贴|写)着(?:一句|一行|一道)|临场反问|当场反问)/.test(text))return true
  if(/(?:程式|公式|定律|原理|数据[板库]|向量|傅里叶|电[阻容路]|采样|定理|主键|外键|练习库|第[一二三四五六七八九十\d]+题|微法|毫秒|千欧|千?赫兹)/.test(text))return false
  if(text.length<17) {
    if(/(?:陪我|听我说|安慰我|换[个一].*例子|继续(?:说|讲)|我想知道|^请你|^我刚才)/.test(text))return false
    // Brief orders to someone nearby and observations seldom have a
    // question mark. They were falling through the old length filter.
    if(!/(?:怎么|咋|什么|为啥|哪|如何|怎样|多少|讲|举例|能否|吗|建议|教我|解释|帮我|请|应该|可以|有没有|好不好|能不能|还是|会不会|能给|能帮|要不要|需要|想问|想听|说说)/.test(text))return true
    if(text.length<12)return false
  }
  return text.length>=17||/[他她爷奶哥姐弟妹叔姨爸妈你您咱]|同[桌学伴事]|室友|朋友|队友|老师|别人|有人|导师|房东|教练|台词|原话|剧本|表演|背一|讲座|发言|这句|转述|听说|上次|提到|问[过我了]|替我|请我|跟我|邀我|喊我|约我|叫我|递我|宿舍|商量|搭话|尴尬|委婉|催促|婉拒|物品|光顾着/.test(text)
}

// Prefer silence for a clearly completed aside. Short emotional statements
// and replies to a question remain conversational, even without a verb.
export function privateRemark(t){
  if(t.length<12||t.length>75||/你|他|她|我(?:想问|要问|想知道)|咱|谁|[怎咋啥哪几]|[为什]么|起来吗|有没|是不是|要不要|可以|能否|可能吗|什么|怎么办|因为|介绍|告诉|帮|记一下|提醒|安排|给我|请|打开|放一|关掉|查|建议|说说|教我|解释|讲讲|应该|贾维斯|谢谢|晚安|就这样|安慰|陪我|好不好|能不能|听我说|[吗呢吧么]$/.test(t))return false
  if(/^(?:唉|哎呀?|坏了|糟了|完了|到了)?(?:我的?)?(?:校园卡|饭卡|学生证|水杯|雨伞|钥匙|书包|公交卡)(?:估计|可能|好像|又|似乎|大概|应该)?(?:落|忘|丢|掉)(?:在|到)?[^?？]{2,17}(?:了|啦)$/.test(t))return true
  const observation=/(?:哎呀?|唉|天气|今天|午饭|早餐|晚饭|早饭|午觉|这[场个么]?[风雪雨天]|窗外|外面|刚吃|刚睡|刚跑|刚走)/
  return observation.test(t)&&/(?:只想|想睡|真想|好想|困[得死]|美滋滋|怕是|估计又|累死|舒服多了|亏得|还好没|太[饱撑困热冷]|没完没了|算我倒霉|可真是|幸亏|可算是|总算是)/.test(t)
}
