"""
什么时候算“你说完了”（End-of-turn policy）。

实时对话里最影响手感的一个决定：停顿多久，贾维斯才开口。
太短会抢话，太长会显得迟钝。初版是固定等 1350 毫秒；这里按“这句话像不像说完了”来定。

流程（由 realtime.py 调用）：
  1. 你停顿 SOFT_MS 毫秒后，先在本机把已经说的话转成文字（约 0.1 秒）。
  2. 把文字交给 commit_silence_ms()，得到“总共停顿多少毫秒才算说完”。
  3. 在那之前你又开口，就当作同一句话接着说。
"""
from __future__ import annotations

import re

# 停顿多久后开始转写并让大脑“提前想”（毫秒）。7 帧 × 32ms。
SOFT_MS = 224

# 你的习惯：每一档都多等这么久（毫秒）。觉得它抢话就调大，觉得它慢就调小。
# 声音按 32 毫秒一帧处理，所以用 32 的倍数；96 = 约 0.1 秒（2026-12-25 试用后加的）。
EXTRA_MS = 96

# 三档等待时间（毫秒，指从你最后一个字算起的总停顿，不含上面的 EXTRA_MS）
FAST_MS = 352      # 明确的问句或指令：马上回答
NORMAL_MS = 576    # 普通陈述句
# 第三档是 patient_ms：来自设置里的 silenceMs（默认 1350），用于“话没说完”的情况

# 以这些词结尾，多半还没说完
_HESITATION_TAIL = re.compile(
    r"(然后|然后呢|就是|就是说|那个|这个|所以|所以说|但是|不过|因为|比如|比如说|还有|以及|而且|或者|如果|的话|"
    r"首先|其次|接着|另外|应该是|可能是|觉得是|觉得|我想|我又|嗯|呃|额|啊)[，,、\s…]*$",
    re.IGNORECASE,
)
# 以这些结尾，多半是在等回答
_QUESTION_TAIL = re.compile(
    r"(吗|呢|吧|么|没有|对不对|对吗|对吧|是不是|好不好|行不行|可以吗|怎么办|怎么样|为什么|是什么|[?？])[。！!\s]*$"
)
# 听写结果经常不带标点，所以也看句子里有没有疑问词
_QUESTION_WORD = re.compile(
    r"(什么|怎么|怎样|为什么|为啥|哪(个|件|些|里|儿|天|门|科|一)|多少|几(个|天|点|道|次|分)|谁|"
    r"是不是|能不能|可不可以|有没有|要不要|对不对|行不行|好不好|该不该|吗|呢$)"
)
_COMMAND_HEAD = re.compile(r"^(帮我|给我|替我|请|麻烦|调出|打开|看一下|查一下|算一下|记一下|播报|派给|切换|换成)")
_PUNCT = re.compile(r"[\s，。！？,.!?、…]+")


_INCOMPLETE = re.compile(
    r"(?:我还没[说讲]完|先别(?:回答|急着|着急)|我还要|我想让你|再一个(?:就是)?|"
    r"帮我(?:把|给|先|查一下那个)|我说的是|指的是|不(?:对|是)我说的?是|应该改成|改到|不是让你|"
    r"一方面|另一方面|包括|我的意思是|你看能不能|先把|比方说|分成|我在想|你等我想想|"
    r"呃+|嗯+|额+|(?:^|[^a-z])(?:and|so|but|because|then|or|um|uh|like))$", re.I)
_STOP = re.compile(r"^(?:嘿|嗨)?(?:贾维斯|jarvis)?(?:好吧?|那|你|请|先)*(?:停(?:一下|下来?|吧)?|暂停|打住|闭嘴|别说了|别念了|安静|stop)+$", re.I)

# An invitation to listen is not yet a question. These are grammatical
# fragments, never a new wake signal. Constrain both ends so that a finished
# question with the same preface retains its ordinary low-latency path.
_ASK = re.compile(
    r"^(?:嘿|喂|你好|您好|贾维斯|jarvis|嗯+|呃+|啊|对了|还有|那个|然后|那|就是|其实){0,4}"
    r"(?:请|麻烦你?|我(?:现在|刚才|刚刚|另外|还|也|再|这边|主要|就是|真正){0,3})?"
    r"(?:(?:想要?|打算|准备|能不能|要|需要|先|再){0,2}"
    r"(?:问一问|问问?|咨询|请教|了解|确认|打听|知道|弄清楚|弄明白|讲一下|补充说明)"
    r"(?:你|您|一下|下|一件事|一?个事情?|一?个小?问题|几个问题|一点|的是){0,3}"
    r"|(?:还有|有|遇到)(?:一?个|几个|两个|一点|一个小)(?:问题|情况|疑问|想法|事情?)(?:想(?:请教|问)(?:你|您)?(?:一下)?)?"
    r"|(?:这个|那个|我的|下一个|第二个|第一个)(?:疑问|问题|情况|需求)"
    r"|(?:让我|我先|容我)(?:想想|想一下|想一想|捋一下|想一会儿)|我跟你说一下|我想要?|我需要|我要|我准备)"
    r"(?:啊|呃+|嗯+|哦|哈|呀|那个|是|就是){0,2}$",re.I)
_OPEN_ROLE = re.compile(
    r"(?:我(?:打算|想要|想|要|准备|希望)你?(?:给我|帮我|替我|把|跟|去)|我(?:希望|想让|要让)你|"
    r"(?:我|你)(?:这边|最近|现在|刚才)?(?:有一个|有个|刚刚|还没|正准备|打算|想要|想把)|"
    r"(?:能不能|可不可以|麻烦你|请你|我想请你)(?:先|帮我|给我|把|替我|帮我把)|"
    r"(?:我的意思|想问的|想知道的|我现在想问|我的问题)(?:是|就是)|"
    r"(?:首先|其次|另外|因为|但是|如果|我觉得|比如说|然后)(?:我|你|他|她|它|还|就|在|要|想|会|有)|"
    r"(?:那我|我现在|我刚才|我刚刚|我这边)(?:还|想|要|就|把|有|在|又)?|"
    r"(?:想知道|我想问|请问|我想请教)(?:为什么|怎么|如何|能不能|是不是|可不可以|怎样))$")
_UNFILLED = re.compile(r"(?:^我(?:的|想|把|就|还|刚|在|打算|会|有|这边有)|"
                         r"^(?:你好|您好|喂)(?:我|我这边|我现在|我有|请问|我想|我想问一下)|"
                         r"(?:我想|请问|我想问|我想知道|可以帮我|能不能帮我).{0,14}(?:我的|这个|那个|把|让|打算|我的那个|我需要|我想要|我能不能|我可不可以))$")


# Defer an omitted object, an unfinished modifier or a reporting clause.
# This test can delay commitment. It never selects a listener or an action.
_OPEN_HEAD=re.compile(
    r"(?:个|种|词|语|问题|现象|概念|原理|定律|东西|名字|效应|理论|方法|说法|公式|一种)"
    r".{0,4}(?:叫(?:做|作)?|称[作为])$|"
    r"(?:叮嘱|提醒|嘱咐|冲|跟|对|向)(?:你|我|[他她]们?|咱俩|大家|同学|我们)(?:又|就|还)?(?:说|问|提)(?:了|过)?一?句?$|"
    r"(?:先|请|我|你|现在|准备|想|要|还是|再|然后|直接)(?:把|将|让|帮|切回|换成|切换到|来个|直接)$|"
    r"(?:你|帮我|给我|替我|请|顺手|顺便)(?:讲讲|说说|看看这个|(?:开|搜|讲|查|找|放|调|演示|介绍|解释)一下)$|"
    r"(?:那就|来着那|顺手|顺便|赶紧|的时候记得|到时候记得|现在直接|先直接)$")
_NEEDS_NOUN=re.compile(
    r"(?:这|那|某|同一|另一)(?:一|几|两)?(?:份|条|本|道|组|种|台|门|篇|张|段|款|套|座|首|幅|项|节|页|块|封|批|位)$|"
    r"(?:关于.{1,9}|提到|说过|说到|讲过|留下|发来|存下|讨论过|看过|上次|之前|昨天|前天|刚才)的$")
_CUE=re.compile(r"我|把|请|麻烦|一个|一份|准备|打算|看到|好像|有|比如|刚|遇到|想|还有|帮忙|问|顺便|先|然后|怎么|对了")
_FULFILLED=re.compile(
    r"(?:谁|哪位|能否)(?:来|可以|能)?帮我$|(?:发|交|寄|转|回|展示|还|递|送|留|讲|读|播|传|推|丢|寄送)给我$|"
    r"(?:怎么|会不会|很|不|太|真|是不是|比较|多)麻烦$|(?:怎么|为什么)(?:切回|换成)$|"
    r"(?:选|先看|讲解|说说|看|打开|念|圈|要|做|点|是|就|讲|听|画)(?:这|那)(?:一|两|几)?.$|"
    r"(?:怎么|哪|谁|为什么|如何|有没有|是不是|是你|是我|是什么).{0,13}的$")
# An introduction can be grammatically complete. Keep the floor when it
# supplies only a disposition, a reported speaker, or a plan without a verb
# addressed to the assistant. A finished request still has the usual budget.
_REPORTED_TOPIC=re.compile(
    r"(?:说|喊|念叨|问|反问|嘀咕|叮嘱|回答|宣布|叫|提醒|告诉)(?:了|着|过)?(?:我|我们|他|她|大家|一句话?|一声|一嗓子)?(?:说|道)?$")
_SETTING_UP=re.compile(
    r"(?:我|有点|一直|有个|有一个|其实|挺|还是|就是|这件事).{0,10}"
    r"(?:没想好|搞不懂|想不清楚|拿不准|想不通|纠结|犹豫|感兴趣|好奇|疑惑|闹不懂|想不明白|搞不明白|没概念|不理解|不太懂|困惑|不确定|挺难的|担心)(?:呢|啊|的|了|来着)?$|"
    r"(?:要|想|准备|需要|打算|打算先|想先|我先|我得|一会儿?|等会儿?).{0,14}"
    r"(?:看图表|看数据|练习|复习|(?:做|刷)(?:一?会儿?|几道|两道)?题|学习|出门|开会|上课|写作业|选课|上自习|做实验|看一眼|看一下|[用到]的(?:软件|东西|工具|界面))(?:了|来着)?$")
_COMPLETE=re.compile(r"为什么|为啥|怎么|咋(?!们)|如何|怎样|为何|是什么|区别|多少|哪[里个些种]|对不对|该不该|建议|能不能|吗|行不行|有没有|是不是|打开|调出|关闭|切换|选中|播放|讲讲|举个例|请解释|帮我|替我|麻烦你|请你|帮忙|给我")
def narrative_lead(s):
    if not 6<=len(s)<=68:return False
    # Treat the reported-voice introduction as an unfilled slot even when
    # a quoted verb sounds like an action or question.
    if (_REPORTED_TOPIC.search(s) and re.search(r"他|她|别人|我们|室友|同[学事桌]|朋友|老师|教授|队长|店员|讲师|主持人|听[见到]|听[着说]|刚才|有人|旁边|路上|课上|对方|身边|师[兄姐]|视频",s)
            and not re.search(r"怎么|怎样|为什么|为啥|谁|你[先再来]|让你|帮我|请你|你来",s)):return True
    if re.search(r"(?:问|找|打开|查|讲讲|帮我|那个|这个|记得).{0,6}(?:叫什么|叫啥)来着$",s):return True
    if re.search(r"(?:那个|这个|刚刚|刚才|脑子里|想到|想起|忘记|记得|叫什么).{0,9}(?:过的|什么来着|啥来着|想说的|想问的)$",s):
        return True
    return not _COMPLETE.search(s) and bool(_SETTING_UP.search(s))

# A closed command needs both a verb and a referent. A preamble may
# supply neither. A bare predicate, attributive or narration of another
# person's speech leaves the current *audio* open, never a permission.
_SOURCE = re.compile(r'(?:同[桌学事]|[室舍]友|老师|助教|对方|导师|讲师|主持人|队友|教授|朋友|学[长姐]|师[兄姐]|[前后邻]桌|隔壁(?:桌|的)|旁边.{0,3}人|室友|班长|有人|别人|[他她]们?)')
_QUOTE_START = re.compile(r'(?:原[话画]|原句|要求|意见|问题|台词|内容|说法|意思)(?:是|就是|好像是|大概是)$|(?:说|讲|念|喊|告诉|嘱咐|提到|[读念]题|提醒|交代|问)(?:到|过|道|了|说|是|我|我们|大家|这么说|这么讲|这么问|一句话|一句){0,3}$')
_WHOLE = re.compile(r'(?:吗|呢|对吧|好不好|对不对|行不行|可以吧|是不是|有没有|你说呢|么意思|有何区别|什么意思|谁说的|怎么办|解释一下怎么做)$')
_CONNECTED = re.compile(r'(?:接下来|紧接着|然后呢[我你]|再接着|我先|你先|咱们先|咱先|那就先|接着我|我准备|接着就是|我想做的|我还想|也就是|那么我|我的问题(?:就是|是)|接着要|准备先|接下来要|现在要|需要先)$')
_ATR = re.compile(r'(?:里面的?|当中的?|上面的?|中的|里边的?|说到的|提到的|刚才那个|其中的|那里面|这个叫|还想问的|准备看的|要看的|我要找的)$')
_WITHOUT_OBJECT = re.compile(r'^(?:(?:啊|哎|请|那|要不|刚才|能不能|可以|麻烦|就|现在|想|你|我|给我|帮我|替我|顺便|先|再|能|还|也|简单|快速|一下|来|让你|不如)){0,8}(?:演示|展示|解释|讲|介绍|播放|调出|打开|说说|看看|显示|调出来)(?:下|一下|个|一个|一遍|那个|这个|点|一张|一段|张|一份)?$')
def unfilled_clause(core):
    if not 3<=len(core)<=100 or _WHOLE.search(core):return False
    if _SOURCE.search(core) and _QUOTE_START.search(core) and not re.search(r'什么|怎么|为啥|为什么|如何|应该|谁|让我|帮我|请你|贾维斯',core):
        return True
    if _CONNECTED.search(core) or _WITHOUT_OBJECT.fullmatch(core):return True
    if re.search('为什么|为啥|多少|怎么|哪[个种天门里]|如何|是谁|什么|什么时候|几时|何时|在哪里|[有可]没有|要不要|能否|去哪',core):
        return False
    if _ATR.search(core) and re.search('里|中|提到|刚才|上面|讲|解释|说|问|捋|学|弄懂|弄明白|明白|想知道|想看|是|看|给|帮|把|需要|要|介绍|叫',core):
        return True
    if re.search(r'(?:叫做|指的是|指的|之所以|原因是|因为|在于|主要是|就是|意思是|应该是|我想的|题目是|说的是|讲的是|讨论的是|说要做|要做的|要先做|想让你做|想要你|麻烦你给|想知道的|我要查的|我要的|我想让|让我想|先来个|让我先|刚才要|那个界面|这个界面|那个页面|这张图里|那个窗口|那个东西|那个啥)$',core):
        if not re.search('打开|关[闭掉]|切到|调出|显示|拉出来|退出|收起',core):return True
    if len(core)>=5 and re.search(r'(?:那个|这个|尤其是|取决于|得先|得要|时我|的时候|的时候我|之前我|我就|还有个|想先|情况下|场景下|的过程[中里]|我的理解是)$',core):
        if not re.search(r'^(?:就|打开|关掉|看看|选|选择|我要|我选|好就|切换到|播放|就是|我就要)',core):return True
    if len(core)>=5 and re.search('(?:里|内|上|时|前|先|是|式|表示)$',core):
        if core.endswith('超前') and closed_choice(core):return False
        # An action with its object or requested unit can be complete.
        if re.search('打开|选择|用.+表示|说一遍|看一下|给出|换算|切换|点一下|指一下|改成|翻译|帮我写|我要看|放在|移到|调出|换成|设为|关[闭掉]|退出|清空|暂停|播放|用中文|[时秒]钟|^现在|请看|^.{0,3}看',core):return False
        if re.search(r'(?:表示|是|时)$',core) and not re.search('没事|定时|计时|倒计时|时候|准时|有时|小[时]|真是|已经是|平时|临时|即时|同时|展示|考试',core):return True
        return bool(re.search(r'(?:上课|学习|课本|电路|笔记|课件|学科|网络|题目|看到|视频|试验|物理|现象|出现|研究|准备|安排|规划|老师|说|刚才|有点|不懂|没懂|想不通|不明白|以后|等会|待会|一会)',core))
    return False

# The verb has not received its object yet. A question opener can
# include a completed description of what the speaker just did.
_OFFER=re.compile(
    r'(?:顺口|顺带|随口|顺便|再|想|还要|还想|请教你|先)(?:再|多|来)?'
    r'(?:问|问你|咨询|请教)(?:个问题|一个问题|两句|一句|一下|下|一声|件事|一件事)$'
    r'|(?:请你?|麻烦你?|你|你来|能不能|可以|给我|替我|帮我)(?:再|先|简单|好好|仔细|详细|用大白话){0,3}'
    r'(?:解释|分析|说明|讲解|介绍|讲讲|说明白|说说|梳理|总结|演示|描述|讲)(?:一?下|下子|一遍|一下子)?$')
# In a 把/将 sentence a teaching verb may already have its full object.
# Keep missing topics, compound commands, reported speech and all external
# actions on the patient path. This rule only informs the silence timer.
_FRONTED_LESSON=re.compile(
    r'^(?:贾维斯|jarvis)?(?:你|请你?|麻烦你?|能不能|先){0,3}(?:把|将)'
    r'(?!.{0,28}(?:打开|操作|取消|删除|播放|发给|文件|资料|上传|转发|它|他们|说|问|然后|不要|没|别|或者|之后|再把))'
    r'[一-鿿A-Za-z0-9]{0,20}(?:过程|用法|原理|区别|示意图|图像|例题|道题|现象|波形|公式|定理|推导|连接|主键|外键|采样|混叠|充电|放电|时序图)$',re.I)
def _topic_first(core,offer):
    return bool(offer and _FRONTED_LESSON.fullmatch(core[:offer.start()])
                and re.search(r'演示|解释|讲|说明|分析',offer.group()))

def open_slot(core):
    if narrative_lead(core) or unfilled_clause(core):return True
    offer=_OFFER.search(core)
    if offer and not _QUESTION_WORD.search(core[:offer.start()]):
        return not _topic_first(core,offer)
    if not 3<=len(core)<=126 or _FULFILLED.search(core):return False
    if _OPEN_HEAD.search(core):return True
    if re.search(r"(?:帮我|给我|替我|请你|麻烦你?|你能不能|拜托你|还想问)$",core):return True
    return bool(_NEEDS_NOUN.search(core) and _CUE.search(core))



# Spoken Chinese uses a single final 啊 both to yield and to hold a
# turn. Require a complete interrogative predicate, not just a question word.
_FINAL_PARTICLE=re.compile(r'(?:怎么|如何|怎样|咋|该怎么)(?:学|做|写|讲|看|用|记|选|算|办|回|读|分|画|拼|推|理解|解释|判断|计算|改进|回答|分辨|处理|表达|区分|证明|复习|安排|准备|入手|下手|解决|回事|来的|形成的|工作的|发生的|做到的)|(?:什么意思|什么原理|什么用|什么区别|啥意思|啥区别|哪个更好|谁做的|哪一种|怎么回事|多少(?:秒|毫秒|赫兹|行|题|个|分|钱))')
def closing_particle(core):
    if not 5<=len(core)<=60 or not core.endswith('啊'):return False
    if re.search(r'^(?:如果|要是|比如|举个例子)|[他她]|我说|他问|说到|先别|让我想|想想|等下|我还没|发给|转账|播放|打开|设置|删除|提醒|发送',core):return False
    return any(m.end()==len(core)-1 for m in _FINAL_PARTICLE.finditer(core))

# Silence after contextual speech is ambiguous. Give the next clause one
# continuous audio buffer unless we can see a hand-off. This is a timer only:
# it never promotes an action, wake word, interrupted turn or partial caption.
_YIELD = re.compile(
    r"为什么|为啥|怎么|如何|怎样|为何|什么|啥|哪|多久|多大|多少|咋(?!们)|几[行次道个时点题毫秒分赫瓦千]|叫做|叫作|有没有|可不可以|能不能|"
    r"帮我|请你?|替我|麻烦你|给我|你能|你来|告诉我|说说|说一下|讲一?讲|解释|教我|算一?算|计算|求出|"
    r"调出|打开|关掉|关闭|开启|展示|放大|标注|指出|演示|画出|切换|翻到|提醒|播放|叫停|发给|选中|"
    r"(?:看|讲|听|画|算|进|查|试|说|开|选|列|搜|停|做|指|写|播|读|换|点|圈|说)一(?:下|个|首|遍|张|道|段|次)|"
    r"^(?:试试|看看|找找|听听|查查|学学|请问)|改成|改为|调到|调成|画图|圈出|点出|圈一下|查找|搜索|更换|重播|切到|"
    r"[黑白]板|数据[板版]|练习库|地图|导航|贾维斯|jarvis", re.I)
_RETROSPECTIVE = re.compile(r'(?:本来|原本|起初|原先|之前|刚才?|一开始)(?:我|还|是|也|本来){0,3}(?:想|准备|打算)')
# A completed view command and a symmetric choice do not need a second
# clause. Match only a view control, never the start of a destination.
_VIEW_REQUEST=re.compile(
    r'(?:贾维斯)?(?:(?:查看|回到|看一下|显示|回|重看)(?:路线)?(?:全程|全览|全路线)|'
    r'(?:回到|返回|切到|切回|显示|看看|恢复)(?:路线)?全程参照|缩小到全程|放回全程|'
    r'放大(?:一下)?(?:这(?:一)?段|本段|当前(?:这一)?段)(?:路线|路)?)')
_CHOICE_END=re.compile(
    r'(?:超前还是滞后|滞后还是超前|感性还是容性|容性还是感性|串联还是并联|并联还是串联|'
    r'增大还是减小|减小还是增大|变大还是变小|变小还是变大|变宽还是变窄|变窄还是变宽|'
    r'正反馈还是负反馈|负反馈还是正反馈|收敛还是发散|发散还是收敛|同步还是异步|异步还是同步)$')
def closed_choice(s):
    return (8<=len(s)<=55 and bool(_CHOICE_END.search(s))
            and bool(re.search(r'电[容感流压路阻源]|阻抗|信号|频率|相位|运放|级数|带宽|谐振|编程|调用|函数|回调|异步任务',s))
            and not _SOURCE.search(s) and not re.search(r'说|问|发给|转述|别人|你猜|写给|改成|打开|删除|点击|提交|现在不|别|不要|主意|犹豫|不知道|记不得|我在想|我想想|不确定',s))



def contextual_pause(s):
    if not 6<=len(s)<=110 or len(re.findall('[一-鿿]',s))<5:return False
    # Stopping playback and giving the reason is still a complete turn.
    if re.match(r'^(?:你|请|先|好了|够了){0,3}(?:停一下|先停|打住|安静|闭嘴|(?:别|不要|不用|不必)(?:再|继续|接着)?(?:念|说|讲|读|播|出声))',s):return False
    if _VIEW_REQUEST.fullmatch(s) or closed_choice(s):return False
    if _QUESTION_WORD.search(s) or _WHOLE.search(s) or _FULFILLED.search(s):return False
    if _RETROSPECTIVE.search(s) and not re.search('现在|改成|还是请|那就|要不你|你现在|麻烦你',s):return True
    if _COMMAND_HEAD.search(s) or _YIELD.search(s):return False
    # Acknowledgements and explicit turn relinquishment do not need a second clause.
    if re.search(r'(?:明白|听懂|知道|懂了|谢谢|挺好|很好|可以|没问题|好的|结束|停了|算了|不用了|不用回|再见|先这样|行了|没事)[吧了啊呀啦呢]?$|(?:我选|我觉得答案|答案是)',s):return False
    return True


# "Calculate ..." is not complete when it is followed by a setup.
# Keep the original audio across a pause between the circuit / table
# description and the quantities. No number is inferred here.
_CALCULATE=re.compile(
    r'^(?:(?:贾维斯|那个|请你?|你|麻烦你?|能不能|现在|再|先|想让你|帮我|给我|替我|帮忙|来)){0,6}'
    r'(?:算一下|算一算|算算看|算下|算算|算[一个道]{1,2}题|帮忙算|口算|计算一下|计算|求一下|求一求)(?:这[个道]题|这个|一下)?')
_GIVEN=re.compile(r'^(?:已知|假设|如果|设有|有|一个|单个|在|当|电路|电阻|电容|采样率|信号|[甲乙假左右AB]表|两[张个]表)')
_DATA=re.compile(r'串联|并联|电[容阻组筑]|电路|[电建]融|[正余于鱼]弦|[采抽]样|赫[兹斯滋资]|[甲乙假左右AB]表|两[张个]表|编号')
_WAIT_OPERAND=re.compile(
    r'(?:串联|并联|串连|并连|连接起来|连在一起|一?个电[容阻]|理想电路|[甲乙假左右AB]表|有[一二两三四五六0-9][行条]|编号(?:依次|分别|依序)?(?:是|为)?|'
    r'电阻(?:是|为|等于)?|电容(?:是|为|等于)?|[千兆]?欧姆?|[微纳毫皮威]法拉?|[采抽]样(?:率|频率)?(?:是|为)?|[千兆]?赫[兹斯滋资]|[余正]弦波?)(?:时|后|的时候|的话)?$')
_MEASURE_END=re.compile(r'(?:是多少|有多少|是多少个|多少|几)(?:[微毫纳]?秒|[千兆]?赫兹|行|条记录|千?焦耳?)(?:呢|啊|呀)?$')
_MEASURE_TASK=re.compile(r'时间[长常]数|混[叠迭]|折[回叠]|[采抽]样后|[内左右]连接|吸收.{0,8}热量')
_OPERATION=re.compile(r'(?:[零〇一二三四五六七八九十百千万两\d])(?:乘以?|除以?|加上?|减去?|[×÷+−])')
_RETRACT=re.compile(r'不算了|算了|别算|先别|不用|作废|取消|暂时不|不必|停一下|打住|弄错|拿错')
def arithmetic_grace(s):
    # A mathematical expression is easy to extend after a breath. Leave
    # room for a second operation or a withdrawal after an explicit request.
    return bool(4<=len(s)<=126 and _CALCULATE.match(s) and
                (_OPERATION.search(s) or _DATA.search(s)) and not _RETRACT.search(s))

def setting_values(s):
    if not 2<=len(s)<=126:return False
    op=_CALCULATE.match(s)
    if op and op.end()==len(s):return True
    if not (op or _GIVEN.search(s)) or not _DATA.search(s):return False
    if re.search('怎么|咋|如何|是不是|为什么|能否|能不能.{0,4}(?:把|将)|算了|别|取消|不必|不用|画|演示|播放|解释|举例|调出|打开|关闭|发送|提交|提醒|变成|换成|改为|改成|多少.*[秒行条]|几[行条]',s):return False
    if _WHOLE.search(s) or _MEASURE_END.search(s):return False
    return bool(_WAIT_OPERAND.search(s))

# When a speaker has just described what they intend to do, 把 is
# frequently transcribed as 吧. Preserve the next noun, not a generic
# sentence-final 吧 ("打开练习库吧" is already complete).
_UNFINISHED_REQUEST=re.compile(
    r'(?:忘了|想不起(?:来)?|记不[清住]|没想好|不记得|没弄懂|没搞懂|没听清|想知道|不太懂|没听懂|突然想到|不确定)(?:应该|到底|具体|是|要|该){0,2}(?:怎么|如何|怎样|哪[个种]|哪一)$|'
    r'(?:麻烦(?:你|您)?|帮我|给我|请你?|替我|能不能|可以帮我|帮忙|赶紧|顺便|请帮忙|你先|你再|你能不能)(?:先|顺手|帮我|给我|替我|再|现在|直接){0,2}(?:把|将)$|'
    r'(?:先|准备|打算|现在|接下来|开始|继续|刚|刚才|我得|我要|我想|我这边).{1,20}(?:麻烦(?:你|您)?|请你|帮我|给我|替我|你先)吧$')
def incomplete(text):
    # The recognizer can append a full stop while the speaker is thinking.
    clean = re.sub(r"[\s，。！？,.!?、…；;：:]+$", "", text or "")
    core = _PUNCT.sub("",clean)
    if closing_particle(core):return False
    if _HESITATION_TAIL.search(clean) or _INCOMPLETE.search(clean):return True
    if len(core)<2 or len(core)>126 or core in ('确认','了解','知道','好','收到','我想想看'):return False
    return bool(_UNFINISHED_REQUEST.search(core) or setting_values(core) or open_slot(core) or (len(core)<=38 and _ASK.fullmatch(core)) or _OPEN_ROLE.search(core) or _UNFILLED.search(core))


def stable_pause(previous, text, at):
    core = re.sub(r"[\W_]+", "", text)
    if not core or incomplete(text):
        return None, False
    if previous and previous[0] == core:
        return previous, at - previous[1] >= 1.2 - 1e-9
    return (core, at), False


# A long setup is not necessarily a long turn. Only shorten the pause
# after a complete question, never after a pause in the user's reasoning,
# never for an external instruction and never on an overlapping utterance.
_REQUEST_END = re.compile(
    r"(?:为啥|为什么|咋|什么|如何|怎么|怎样|啥|哪几|哪[种样个]|要不要|能不能|有没有|是不是)"
    r".{0,15}(?:了|呀|啊|嘛|呢|好|些|更快|合适|清楚|顺口|自然|简单|稳妥|方法|办法|技巧|原因|"
    r"原理|道理|情况|建议|回事|科学|好处|区别|影响|优点|缺点|出来|发生|解决|理解|判断|做|办|"
    r"工作|形成|实现|处理|开始|解释|区分|安排|反应|招|管用|效率高|比较高|顺利|舒服|体面|礼貌|"
    r"得体|生分|帮助|礼节|尴尬|直接|突兀|面子|一点|推荐|意思|合算|靠谱|样|成|么|啥|为啥|"
    r"(?:产生|出现|形成|造成|发生|工作|运作|传播|传递|转换|建立|推导|定义|实现|计算|发现|判断|区分|运转|进行|起作用|得出|导致)的)$")
_IN_PROGRESS = re.compile(
    r"(?:要是|如果|比方说|举个例子|继续听|等一下|思路是|要说|我要讲|我觉得|你可能觉得|我还?在想|比如说)"
    r"|(?:让我|帮我|替我|交给|发给|登录|录音|设置|播放|打电话|提醒我|消息|邮件|打开|点击|删除|购买|转账|定时|上传|下载|文件|授权|日历|待办|修改|发布|账户|密码|开个|新建)"
    r"|(?:就|这|那个|这个|第一|算了|不用了|想问|刚说|哪种|怎么|为什么要|什么|这样做|是什么样)$")


def _last_question(text, speech_ms):
    s = _PUNCT.sub("", text or "")
    return (6000 <= speech_ms < 12500 and 8 <= len(s) <= 46 and not incomplete(text)
            and not _IN_PROGRESS.search(s) and _REQUEST_END.search(s) is not None)


_ANSWERABLE = re.compile(
    r'(?:怎么|如何|怎样)(?:产生|形成|发生|变化|运作|影响|实现|出现|推导|解决|算出来)(?:的|了)?'
    r'|(?:给我|帮我|请你|你给我)?(?:讲讲|讲一下|讲一讲|说说|分析|捋捋|解释一下|解释下|解释解释)(?:(?:其中|里面|这里|背后)?的?)?(?:.{0,4}(?:原理|原因|理由|缘故|道理|机制|区别|差别))?'
    r'|(?:为啥|为什么|怎么|哪[些个里]|[有换拿用]啥).{0,14}(?:回事|这么多|好几倍|这么大|一样|这样|这种情况|门道|差别|区别|记得?更?牢|效率更高|更高效|更好|合适|得体|开口|才好|开头|效果好)'
    r'|(?:支个|给点|教我|想个).{0,9}(?:招儿?|办法|练法|客气话|建议|方法|技巧)'
    r'|(?:该|如何|怎么|怎么样).{0,9}(?:安排时间|计划时间|分配时间|安排顺序|分工|配合|处理|开始)'
    r'|(?:教我|给我|帮我想|来|想)一?句.{0,8}(?:话|开场白|措辞|回复|表达)$')
_NOT_SIMPLE=re.compile(
    r'如果|例如|比方|比如|假如|假设|也许|可能要|先别|别急|不必|不用了|等会儿?|等我|算了|我想想|还没说完|接下来|然后|我打算|我是说'
    r'|提醒|打电话|转述|通知|跟.{0,6}说|转告|[说问]道|朝着|对着|传给|帮我改|修改|版[本权]|删除|操作|发送|提交|发布|发给|打开|调出|显示|播放|点击|演示|下载|搜索|保存|开机|启动|登[陆录]|截图|共享|文件夹|权限|我[的有]|微信|题库|数据板|课件|任务|日历|待办|报时|收起|来一首|取消|打断|念出|引用|注意事项|读给|密码')
# Whole interrogative predicates in longer explanations. Unlike a bare 啊
# they can yield the turn, but only on the existing no-tool speech path.
_CLOSED_PREDICATE=re.compile(
    r'(?:'
    r'(?:要?满足)?(?:哪[些种]|什么|啥)(?:条件|前提|要求|假设)(?:下|才|才能|才会|可以|才算|时|才可以){0,2}(?:成立|满足|生效|起作用|实现|适用|收敛|有效)'
    r'|(?:为什么|为啥|为何|为什)(?:几乎|基本|反而|通常|一般|几乎都|就|会|都|能|完全){0,3}(?:没|没有|不[能会]?|很|那么|这么)(?:电流|电压|信号|反应|能量|高|低|强|弱|稳定|行|起作用|发光|导通|导电|工作|通过|接收|导热|发热)'
    r'|(?:为何|为啥|为什么)(?:电压|电流|温度|功率|阻抗|信号|声音|频率)(?:很|那么|这么|特别|变得|反而)(?:高|低|小|大|微弱|强|弱|快|慢)'
    r'|(?:为啥|为什么|如何|怎么|怎样).{0,7}同时.{1,7}(?:又|还|也)(?:能|可以)?(?:隔[热音]|保[冷热温]|降噪|清晰|稳定|省电|降温|透气|防水|放大|缩小|节能|保湿)(?:的|了)?'
    r'|(?:为什么|为啥).{1,9}(?:却|反而|就)(?:不行|可以|没用|失效|生效|更好|更差|不能用|消失|不起作用)'
    r'|(?:为啥|为什么|为何).{1,8}(?:离散|连续|分立|均匀)的(?:谱线|频谱|信号|波形|曲线|图像)'
    r'|有(?:什么|啥|没有)(?:办法|方法|技巧)(?:能|可以|能够).{0,9}(?:干净|回去|下来|回来|均匀|更好|恢复|变平|改善|避免|解决))\Z')
_OPEN_OR_OTHER=re.compile(
    r'要是|说到|靠近我|等|没有说完|最后还有|举例|转账|预约|订个|去找|文件|搜索|帮我搜|点开|关掉|关闭|关机|写进|保存|播放|应用|录音|消息|购买|操作|按一下|翻译|复述|语音输入|台词|演练|排练|换成|扔掉|给.{1,10}讲|告诉|[“”「」<>]|联系|日程|转发')
def _closed_description(s):
    if _SOURCE.search(s) or _OPEN_OR_OTHER.search(s):return False
    core=s[:-1] if s.endswith(('呀','呢','啊','吗','嘛','吧','呗')) else s
    return bool(_CLOSED_PREDICATE.search(core) and not incomplete(core))

# The explainer can finish a whole sentence under a conservative VAD
# timeout. Require a complete, corroborated question before using that
# signal. Never evaluate a proposed action, rewrite the ASR or end a turn.
def prepared_question(text):
    s=_PUNCT.sub('',text or '')
    if not 9<=len(s)<=54 or incomplete(text):return False
    if any(rule.search(s) for rule in (_SOURCE,_OPEN_OR_OTHER,_NOT_SIMPLE,_IN_PROGRESS,_RETROSPECTIVE)):return False
    if re.search(r'你|我|您|谁|说|问|听|讲|还没|另外|没完|还有|别|给|不用|不要|刚才|小[王李张赵刘]|详细|继续|命令|执行|桌面|地图|导航|题目|题库|资料|网页|屏幕|按钮|音量|开关机|微信|练习库|^请|算一下|[「」『』“”"]',s):return False
    if re.search(r'(?:的时候|之后|之前|有关|关于|作用于|还有|情况下?|能够?|应该|可能|需要|发生|出现|一般|往往|可以|这个|那个|这种|打算|怎么|为啥|为什么|是|对|和|在|当|让|把|将|的|先|要|去|用)$',s):return False
    from academic import informal_question
    return bool(re.search(r'(?:为什么|为啥|为何|咋(?!们)|怎么|如何|怎样)[一-鿿]{2,19}$',informal_question(s)))

def explanation_wait(text: str, speech_ms: float, wait: int) -> int:
    """Bound only the long setup of a complete ordinary question.

    Caller also excludes overlap, revocation, uncertainty and occupied mics.
    This does not trigger a turn or change its text.
    """
    if wait<=608 or not 4300<=speech_ms<14500:return wait
    s=_PUNCT.sub("",text or "")
    if not 12<=len(s)<=66 or _NOT_SIMPLE.search(s):return wait
    if _closed_description(s):return 608
    if incomplete(text):
        # The generic "解释下…" rule expects a following object. Here the
        # question has already stated both the cause and a changed outcome.
        postscript=re.fullmatch(r'(.{6,}(?:就|才|却|反而|突然|总是|还是).{1,12}(?:了|不见|消失|看不清|听不清))(?:给我|帮我|请你)解释一?下',s)
        if not postscript or incomplete(postscript[1]):return wait
    s=re.sub(r'(?:呀|啊|呢|嘛|呗|吗|吧)$','',s)
    # Pattern arms have different lengths. Only accept a terminal match.
    if any(m.end()==len(s) for m in _ANSWERABLE.finditer(s)):return 608
    return wait


def commit_silence_ms(text: str, speech_ms: float, patient_ms: int, *, interrupted: bool = False) -> int:
    """返回：从你最后一个字算起，总共停顿多少毫秒后，认定这句话说完了。"""
    wait = _base_silence_ms(text, speech_ms, patient_ms) + EXTRA_MS
    if not interrupted and wait > NORMAL_MS + EXTRA_MS and _last_question(text, speech_ms):
        wait = min(wait, 544)
    if wait<640:
        core=_PUNCT.sub('',text or '')
        if _topic_first(core,_OFFER.search(core)):wait=640
    if not interrupted and wait>640 and 3700<=speech_ms<19600:
        s=_PUNCT.sub('',text or '')
        if (10<=len(s)<=102 and _MEASURE_END.search(s) and _MEASURE_TASK.search(s)
                and not re.search(r'操作|发给|文件|打开|删除|播放|提交|转账|发送|写入|启动|点击|邮件|提醒|上传|购买|记住我|取消|会议',s)
                and not _SOURCE.search(s) and not incomplete(text)):
            wait=640
    # A short hesitation between a quantity and its unit sounds like a
    # question end. Require a numbered measurement and a named quantity.
    # The normal, explicit unit ending takes the existing faster route.
    if not interrupted and wait<800:
        core=_PUNCT.sub('',text or '')
        if (8<=len(core)<=104 and core.endswith(('多少','几')) and
                re.search(r'(?:时间[常长]数|[采抽]样[率律绿]|频率|电流|电压|电阻|电容|功率|热量|波长|周期)(?:大概|应该|一共|大约)?(?:是|有|为|等于|还剩)?(?:多少|几)$',core) and
                re.search(r'[零〇一二两三四五六七八九十百\d][千兆毫微纳皮]?(?:赫[兹资滋斯]|[欧偶]姆?|[伏瓦安秒法焦]|[米克])',core)):
            wait=800
    if wait<960 and not interrupted and arithmetic_grace(_PUNCT.sub('',text or '')):
        wait=960
    # 停声已由抢话分支完成。短促的“别念了，…”还可能带理由或下一项要求。
    # 保留本轮原音频到最后一个字后 24 帧，避免一句变成两个任务。
    if interrupted and _STOP.fullmatch(_PUNCT.sub("", text or "")):
        wait = max(wait, min(768, patient_ms + EXTRA_MS))
    return wait


def _base_silence_ms(text: str, speech_ms: float, patient_ms: int) -> int:
    """按“这句话像不像说完了”分档。

    text       本机转写出的这句话
    speech_ms  这句话已经说了多长（毫秒）
    patient_ms 你在设置里给的“耐心等待”时长（silenceMs）

    这个函数是可以按你自己的说话习惯调的：
    例如你讲题时经常说到一半停下来想，就把长段落那一档调大。
    """
    t = (text or "").strip()
    core = _PUNCT.sub("", t)

    if _STOP.fullmatch(core):
        return 160                             # 叫停不必再等 1.4 秒
    if len(core) <= 1:
        return patient_ms                      # 只有一个字，多半是“嗯”，继续等
    if core in ("你好","您好","喂你好","喂您好","嗨你好"):
        return min(patient_ms,800)              # A greeting often precedes the actual request.
    if incomplete(t):
        return patient_ms                      # 以“然后、就是、所以”结尾：还没说完
    # 口语中的“怎么…”和“还有什么…”常接做法或限定条件。
    # 这里的“么”不是句尾语气词。短问和明确的“是什么”仍可快速结束。
    if speech_ms >= 6000 and re.search(r"(?:该怎么|还有什么|我在想怎么|具体要怎么|想知道怎么)$", core):
        return max(NORMAL_MS, int(patient_ms * 0.65))
    if closing_particle(core) and speech_ms<12500:return FAST_MS
    if _QUESTION_TAIL.search(t) or (_COMMAND_HEAD.search(t) and len(core) >= 4):
        return FAST_MS                         # 问句或指令：马上回答
    if _QUESTION_WORD.search(core) and 5 <= len(core) <= 40 and speech_ms < 6000:
        return FAST_MS                         # 没有标点、但带疑问词的短句：也当问句
    if contextual_pause(core):return min(patient_ms,1280)
    if speech_ms >= 6000:
        return max(NORMAL_MS, int(patient_ms * 0.65))   # 长段落：你在边想边说，多等一会
    return NORMAL_MS
