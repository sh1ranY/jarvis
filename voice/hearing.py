"""Compare local readings without giving a language model any authority over actions.
The ordinary transcript is never replaced. The alternate copy is ONLY for explaining
an already accepted, non-actionable question. An SI term can separately
be corroborated for passive highlighting on the existing page. Silence is possible on a strong vote.
"""
from pathlib import Path
import os
import re
from functools import lru_cache
import numpy as np
from concurrent.futures import TimeoutError
from local_asr import InstalledSpeech, _CRITICAL, _DENY, _SHOW, _HIDE, _FOREIGN, _REPORT, similar, numeric_facts
from mandarin_check import EXCLUDE

def optional():
    root=os.environ.get('JARVIS_LISTEN_MODEL')
    runtime=os.environ.get('JARVIS_LISTEN_PYTHON')
    if not (root and runtime):return
    location=Path(root)
    worker=Path(__file__).with_name('reading_worker.py')
    if (not location.is_absolute() or not Path(runtime).is_absolute() or
            not all((location/k).is_file() for k in ('config.json','model.safetensors','tokenizer_config.json','vocab.json','merges.txt'))
            or not os.access(runtime,os.X_OK) or not worker.is_file()):return
    reader=InstalledSpeech(runtime,timeout=.85,boot=10,args=('-IB',str(worker),str(location)))
    reader.boot_test=reader.submit(np.zeros(4800,dtype='f'))
    return reader

def warmed(reader):
    if reader is None:return False
    task=getattr(reader,'boot_test',None)
    if not task:return False
    hear(task,10.2)
    p=getattr(reader,'_process',None)
    return bool(p and p.poll() is None and not reader._closed)

def hear(job,timeout=0):
    try:return (job.result(timeout=timeout) or '') if job else ''
    except (TimeoutError,ValueError,OSError,RuntimeError):return ''

# Addressing a classmate is different from asking for advice about a classmate.
# The tie-breaker never switches the assistant into or out of an active session.
_OTHER=re.compile(r'^(爸(?:爸)?|妈(?:妈)?|爷爷|奶奶|外婆|外公|哥(?:哥)?|姐(?:姐)?|弟弟|妹妹|同学|[\u4e00-\u9fff]老师|老师|小(?!心|心点|时|雨|学|组|结|区|题|米)[\u4e00-\u9fff])(?=你|您|咱|麻烦你|我(?:先|来|自己|回|就|这|去|打算|在)|今天(?:晚饭|午饭|晚上|中午)|先别|帮我|把)')
_MINE=re.compile(r'贾维斯|[假佳家甲蒋]维斯|jarvis|贾威斯|维斯你|叫你|问你|对你说|跟你说|你觉得|你能帮|帮我想|我该|我要怎么|怎么办|怎么说|如何|[“”‘’「」"《》]',re.I)
_PLAIN=re.compile(r'为什么|为何|为啥|是什么|什么叫|怎么|怎样|怎么回事|有啥|什么区别|什么原因|什么用|能不能|是不是|有没有|吗$|区别$|原理$|怎么理解|哪种|叫做')
_DANGEROUS=re.compile(r'停|不用|先别|等一等|等一下|重来|不必|最近复习|最近学习|未读|我的数据|我这|撤销|取消|录音|调出|数据[板版]|练习库|学习[才材]|看屏|下单|给我发|发一|帮我|启动|跳到|收起|开一下|音量|歌曲|放歌|进群|选项|翻页|共享|日历|给我看|应用|浏览|切换|打开|关掉|登录|搜索|改成|改为|同学|老师|订阅|关机|解锁|私信|指令|通讯录|录屏|下载|播放|下一|上一|点开|生成|演示|画一|第几|写一|删除|停止|话说|转告|改写|密码|执行|发给')
_PUNCT=re.compile(r'[\s，、,。.!！？?…；;]+')
_PREFIX=re.compile(r'^(?:(?:嘿|你好)?贾维斯|(?:hey)?jarvis)',re.I)

# Accept an existing transcription, never manufacture a word or mix
# transcripts. Require the topic AND a relation typical of the subject.
# Use only for the local explanation; a proposed answer states its subject.
_SUBJECT=re.compile(r'^(?:主键|外键|候选键|复合键|联合主键|唯一键)(?:的)?(?:取?值|字段|列|约束)(?:究竟|到底)?(?:能不能|可不可以|能否|允许|要不要|是不是|可以|必须|会不会|需要|是|为|应该){1,3}(?:为?空值?|相同|重复|唯一|引用|被引用|指向|关联)(?:吗|呢|么|啊)?$')
_TERM=re.compile(r'^(?:什么叫做?|什么是)(?:采样(?:点|定理|率|频率|周期|时间|间隔|信号)|截止频率|低通滤波器|高通滤波器|卷积|混叠|时序图|状态图|顺序图|差分方程|单位冲激|极点|零点|主键|外键|候选键|主码|关系代数|函数依赖|第一范式|第二范式|第三范式|时间常数)(?:呢|啊)?$')
_AMBIGUOUS=re.compile(r'电话|接线|内线|号码|座机|部门|职责|机构|单位的|窗口|球场|配件|主见|观点|艺术|美术|品味|美学|造型|照片|画面|审美观|电影|明星|文学|电视|老师说|朋友说')
def academic(a,b,others):
    if len(a)!=len(b) or len(a)>30 or _AMBIGUOUS.search(a):return False
    if _TERM.fullmatch(b):
        # Two short near-homophones at a question boundary. The complete
        # academic topic is audible to an independent listener.
        return (a[2:]==b[2:] and a[:2] in ('审美','审么','甚么','什莫','神么')
                and any(x[2:]==b[2:] for x in others))
    if _SUBJECT.fullmatch(b):
        # A phone line has a different meaning from a database key.
        # Require an independent vote for at least one technical anchor.
        return (a[0]==b[0] and a[-4:]==b[-4:] and
                any(b[:2] in x or re.search('取?值|字段|约束',x) for x in others))
    return False


# Optional proof for *a complete exercise*, never for a command, a new
# quantity in a follow-up, or any other tool. Both secondary recognizers
# must agree on the entire reading before a copy can reach the local tutor.
_MATH_CONTEXT=(
    re.compile(r'(?=.*电阻)(?=.*电容)(?=.*时间[常长]数)'),
    re.compile(r'(?=.*[采抽]样)(?=.*(?:赫[兹滋资]|[hH][zZ]))(?=.*(?:折回|混[叠碟]|采样后|基带|余弦|正弦))'),
    re.compile(r'(?=.*表.+表)(?=.*(?:连|联)接)(?=.*(?:行|记录|级型))'),
)
_MATH_DENY=re.compile(r'["“”‘’「」『』《》<>{}\[\]\\@%#;；:：/+=~+-]|[他她]|室友|同学|同桌|师兄|老师|同事|问我|我说|转述|要是|指令|文件|课件|股票|账户|账号|转账|操作|控制|调节|切换|屏幕|截图|买|卖|播放|写入|拨|启动|打开|开一下|发送|运行|提交|删除|收起|帮忙|叫你|程序|设备|仪器|地址|密码|支付|付款|下单(?!个电[阻容])|部署|推送|发布|上线|收款|转发|提醒|定时|授权|登录|粘贴|复制|(?<!分)别|不|没|停|取消|先等|撤回|算了|还是|修改|改成|换成|上次|上一|上一题|这道题|选项|昨天|刚才|软件|连接到|执行|负|减去|加上|乘以|除以|并联|多只|二阶|电感|高阶|示波器|万用表|小李|小王|喂|打电话|误差|比起|第一题|第二题')
# A reply to a local numerical clarification is not a complete question.
# This function cannot initiate the clarification. The server must still have
# a live single-use request for *both* quantities and reparse both utterances.
_PAIR_NUM=r'(?:[0-9]{1,7}(?:\.[0-9]{1,4})?|[零〇一二两三四五六七八九十百]{1,8}(?:点[零〇一二两三四五六七八九]{1,4})?)'
_PAIR_R=r'电阻(?:为|是|等于)?'+_PAIR_NUM+r'[千兆]?欧姆?'
_PAIR_C=r'电容(?:为|是|等于)?'+_PAIR_NUM+r'(?:[微毫纳皮]法拉?|法拉)'
_PAIR_F=r'(?:为|是|等于)?'+_PAIR_NUM+r'[千兆]?赫兹?'
_PAIR_A=r'(?:信号(?:频率)?|[正余]弦波?(?:频率)?)'+_PAIR_F
_PAIR_B=r'[采抽]样(?:频率|率)?'+_PAIR_F
_PAIR=re.compile('|'.join(x+'(?:和|与|还有)?'+y for x,y in
                          ((_PAIR_R,_PAIR_C),(_PAIR_C,_PAIR_R),(_PAIR_A,_PAIR_B),(_PAIR_B,_PAIR_A))))
# A document highlight has already been requested by the primary transcript.
# The extra reading can attest a spoken SI label only. It cannot change the
# verb, active page, desktop target, presence gate or value in a calculation.
_INK_LABEL=re.compile(r'(圈出|框出|高亮|标出|指出)([零〇一二两三四五六七八九十百千拾时石0-9]{1,7})([微威](?:法拉?|秒))')
# A two-point diagram never accepts text, coordinates or a new destination
# from the optional recognizer. Compare one whole, closed RC instruction.
_INK_RC=re.compile(r'把([一二两三四五六七八九1-9]千|[1-9]000)欧(姆?)和([一二两三四五六七八九十拾时石]|10|[1-9])([微威])法(拉?)连起来。?')
def _links(s,strict=False):
    if not isinstance(s,str) or not 9<=len(s)<=24:return
    m=_INK_RC.fullmatch(s.replace('把 ','把',1))
    if not m:return
    r,ohm,n,micro,farad=m.groups()
    if strict and (micro!='微' or n in ('拾','时','石')):return
    def chinese(z):
        if z.isdecimal():return '零一二三四五六七八九十'[int(z)]
        return '二' if z=='两' else '十' if z in ('拾','时','石') else z
    return chinese(r[0]),ohm,chinese(n),farad

def ink_link(original,fast,apple,third,extra):
    slot=_links(original)
    if not slot or _links(original,True):return ''
    # Both full readings must have the exact unit and number. A different
    # number, unit, verb or extra clause in any path vetoes the correction.
    if not (slot==_links(fast)==_links(apple)==_links(third,True)==_links(extra,True)):return ''
    a,x,b,y=slot
    return 'link:'+a+'千欧'+x+'|'+b+'微法'+y

def ink_agreement(original,fast,apple,third,extra):
    def token(s,strict=False):
        if not isinstance(s,str) or not (4<=len(s)<=24):return
        if re.search(r'[0-9零〇一二两三四五六七八九十百千拾][ ]+[0-9零〇一二两三四五六七八九十百千拾]',s):return
        m=_INK_LABEL.fullmatch(s.replace(' ','').removesuffix('。'))
        if not m:return
        name,n,unit=m.groups()
        if n in ('时','石','拾'):
            if strict:return
            n='十'
        if not re.fullmatch(r'(?:[1-9][0-9]{0,2}|[一二两三四五六七八九十])',n):return
        if strict and unit.startswith('威'):return
        return name,n,unit.replace('威','微')
    primary=token(original)
    if not primary or token(original,True):return ''
    # An exact local transcription plus an independent full reading must
    # agree with both the primary and the earliest whole-command reading.
    if not (token(fast)==token(apple)==token(extra,True)==primary):return ''
    if third and token(third)!=primary:
        # Some recognizers split an unknown prefix off as an isolated
        # letter. This is not evidence. Any different digit or unit vetoes.
        if not isinstance(third,str) or not re.fullmatch(
                re.escape(primary[0]+primary[1])+r' +v +'+re.escape(primary[2][1:])+r'。?',third):return ''
    return 'ink:'+primary[1]+primary[2]

def pair_reading(primary,third,extra):
    inputs=(primary,third,extra)
    if not all(isinstance(x,str) and 7<=len(x)<=48 for x in inputs):return ''
    # A clipped first syllable of a label does not supply any numerical
    # information. Both independent readings must agree on the complete
    # labels, units and values before reporting one of those readings.
    lost={'阻':'电','容':'电','号':'信','样':'采'}.get(primary[0],'')
    if not (lost or '电容' in primary and '电阻' in primary or re.search('[采抽]样',primary)):return ''
    from local_asr import number
    def literal(s,allow_sound=False):
        # Do not drop signs, question marks, units, or boundaries between digits.
        if re.search(r'[\r\n]|[0-9零〇一二两三四五六七八九十百拾][ ，、,]+[0-9零〇一二两三四五六七八九十百拾]',s):return ''
        x=re.sub('[ ，、,]','',s.strip(' ')).removesuffix('。').replace('拾','十')
        if allow_sound:
            x=re.sub('(?<=电容)[时石](?:威|微)(?=法)','十微',x)
            x=re.sub('(?<=[零〇一二两三四五六七八九十百0-9])威(?=法)','微',x)
            x=re.sub('(?<=[采抽]样)[律绿](?=[零〇一二两三四五六七八九十百0-9])','率',x)
        if not _PAIR.fullmatch(x):return ''
        x=re.sub('[零〇一二两三四五六七八九十百]+',number,x)
        x=re.sub(r'(?<=\d)点(?=\d)','.',x)
        return re.sub(r'(?<![.\d零〇一二十百千])([1-9]\d{0,3})千(?=欧)',r'\g<1>000',x)
    if lost:
        start=lost+primary[0]
        if not all(v.startswith(start) for v in (third,extra)):return ''
        full=literal(extra)
        if full and literal(third)==full==literal(lost+primary):return 'pair:'+extra
        return ''
    main=literal(primary,True)
    if not main:return ''
    a,b=literal(third),literal(extra)
    if a and b and a==b==main and literal(primary)!=main:
        # Send one literal reading, not a stitched transcript.
        return 'pair:'+extra
    if any(v and v!=main for v in (a,b)):return '!pair'
    return ''

def math_reading(primary,third,extra):
    pair=pair_reading(primary,third,extra)
    if pair:return pair
    inputs=(primary,third,extra)
    if not all(isinstance(x,str) and 11<=len(x)<=105 for x in inputs):return ''
    if not all(re.search(r'多少|几|多大|求|计算|[?？]|折回',s) for s in (primary,third,extra)):return ''
    if any(_MATH_DENY.search(s) for s in inputs):return ''
    if not any(all(pattern.search(s) for s in inputs)for pattern in _MATH_CONTEXT):return ''
    # Keep decimal points, units, signs, and quantity order significant.
    # Only compare; return an intact reading, never splice recognizers.
    from local_asr import number
    _unit=r'(?P<unit>微法拉?|毫法拉?|纳法拉?|皮法拉?|法拉|[千兆]?欧姆?|[千兆毫]?赫兹?|(?:M|m|k)?[Hh][Zz]|[毫微纳]?秒)'
    def key(x,assist=False):
        x=re.sub(r'[\s，、,。!！?？]','',x).replace('拾','十')
        x=re.sub(r'(?<=[一二三四五六七八九十零0-9])合(?=[一二三四五六七八九十零0-9])','和',x)
        # Require one literal, intact reading for 十. Never infer the
        # number across two phonetic guesses. Restrict correction to C.
        if assist:
            x=re.sub('(?<=电容)[时石](?:威|微)(?=法)','十微',x)
            # 威 is not a unit. Only use it to corroborate a reading with
            # the same digits and a literal 微法. Never map watts to farads.
            x=re.sub(r'(?<=[零〇一二两三四五六七八九十百0-9])威(?=法)','微',x)
        x=re.sub('[零〇一二两三四五六七八九十百]+',number,x)
        x=re.sub(r'(?<=\d)点(?=\d)','.',x)
        # Three-thousand ohms and 3000 ohms denote the same quantity.
        return re.sub(r'(?<![.\d零〇一二十百千])([1-9]\d{0,3})千(?=欧)',r'\g<1>000',x)
    a,b,c=map(key,inputs)
    picked=third
    if b!=c:
        if key(third,True)==c:picked=extra
        elif key(extra,True)==b:c=b
        else:return ''
    if c!=key(picked,True) or a==c or abs(len(a)-len(c))>4 or similar(a,c)<.72:return ''
    def evidence(x):
        return (re.findall(r'\d+(?:\.\d+)?',x),re.findall(_unit,x))
    if evidence(key(primary,True))!=evidence(c):return '!'+picked
    return picked

# A vocative on its own must never end a session. A noisy greeting may
# silence this sentence only when an independent reading supplies the
# complete title, another retains part of it, and both address 'you'.
_TITLE=re.compile('^(?:喂|哎|嘿|诶|嗨|欸|[为唯位魏会对])?(同桌|同学|同事|室友|队长|班长|师兄|师姐|学长|学姐|老师)(?:您|你)')
_NEAR_TITLE=re.compile('^(?:喂|哎|嘿|诶|嗨|欸|[为唯位魏会对])?([一-龥]{2})(?:您|你)')
def addressed_elsewhere(forms):
    if not forms[0] or _MINE.search(forms[0]):return False
    # Punctuation added by one recognizer must not erase a vocative heard
    # by two other engines. A positive address to the assistant always wins.
    if any(_MINE.search(re.sub('[“”‘’「」"《》]','',s)) for s in forms[1:]):return False
    heard=_NEAR_TITLE.match(forms[0])
    if not heard:return False
    recognized=[_NEAR_TITLE.match(x) for x in forms[1:]]
    if sum(bool(x) for x in recognized)<2:return False
    for text in forms[1:]:
        title=_TITLE.match(text)
        if not title:continue
        if len(heard[0])<4 and heard[1] in ('老师','同学'):continue
        if sum(x is not None and x[1]==title[1] for x in recognized)>=2 and heard[1]==title[1]:return True
        if (len(title[0])>=4 and len(heard[0])>=4 and
            sum(x==y for x,y in zip(title[1],heard[1]))==1):return True
    return False

# A long request can contain several speakers. Wait a little longer only
# when the first reading contains evidence of a classroom or a conversation.
# These readings may veto a reply, never authorize a new command.
_discussion=re.compile(r'别睡|醒醒|起床|初中生|高中生|小学生|注意看|同学们|会议|集会|指着|老师问|刚才.{0,8}会上|黑板问|大会|吼了|喊了|请大家|讲一下.{1,12}课')
def shared_text(s):
    return 18<=len(s)<=88 and bool(_discussion.search(s))

def aside_votes(primary,fast,apple,third,extra):
    heard=[_PUNCT.sub('',s) for s in (fast,apple,third,extra) if isinstance(s,str) and s]
    if not shared_text(primary) or len(heard)<2:return False
    if any(re.search('贾维斯|jarvis|怎么回|如何回|我该|我应该|我想问|我想知道|我不懂|什么意思|解释|你怎么看|有什么办法|有什么建议|翻译|帮我想|怎么说|分析一下|为什么',s,re.I) for s in heard+[primary]):return False
    live=(
        r'(?:醒醒|起床|别睡).{0,16}(?:刷牙|别睡|咱|等你|起来|睡过|快去|迟到)',
        r'(?:大会|会场|会议|台上|老师|教授|导员).{0,22}(?:吼|喊|大声说|指着|问道|黑板问).{2,52}(?:赶紧|现在|立刻|站起来|举手|看懂了吗|起立|回答我)',
        r'(?:讲一下|讲一遍|试讲|试一下|初中生|高中生|小学生|同学们).{2,26}注意看',
    )
    return any(sum(bool(re.search(cue,s)) for s in heard)>=2 for cue in live)

# A plausible transcription can invert a correct explanation. Agreement
# about the word 向 is not agreement about *which* way. Keep the order
# and multiplicity of qualifiers, even for a majority of alternate readers.
_POLARITY=re.compile(
    r'[正反负逆顺](?:方向|向|偏|相|反馈|比|极|电荷|电流|电压|号)|[高低](?:通|频|温|压|电平|于)'
    r'|[大等小]于|超过|不足|以上|以下|至少|至多|最高|最低|最大|最小|上升|下降|升高|降低|提高|增[加大长]|减[少小]|变[大小快慢长短]'
    r'|[左右内外](?=[联连]接)|串联|并联|断开|闭合|导通|截止|开路|短路|超前|滞后|同相|异相|充电|放电'
    r'|从[冷热]|到[冷热]|向[上下左右前后]|[升降]序|[冷热]水|无(?:法|需|效|穷)|并非|禁止')
def same_qualifiers(a,b):
    return (_DENY.findall(a)==_DENY.findall(b) and numeric_facts(a)==numeric_facts(b)
            and _POLARITY.findall(a)==_POLARITY.findall(b))

def supported_word(primary,platform,verification,extra):
    """Keep one *whole* existing reading if three recognizers agree.

    Never construct a transcript by splicing words. Restricted to an
    interior phonetic spelling conflict in an already addressed explanation.
    """
    if not (primary and platform and verification and extra and platform==verification!=primary):return ''
    if not 12<=len(primary)==len(verification)<=72 or not verification.isalpha():return ''
    if not re.fullmatch(r'[一-鿿]+',verification) or any(
            re.search(r'(?:说|喊|问|声音助手|电话|对话|联系|室友|舍友|父母|同桌|同事|[他她您你我]|助手|人名|同学|朋友|[小老][王李赵钱陈]|名字|地点|账户|资料|文件|消息|新闻|提醒|应用|地图|订阅|数据板|工具|[零〇一二三四五六七八九十两\d](?:秒|米|克|分|岁|个钟|点|时|号)|或者|还是|怎么写|怎么读|听写|输入法)',s)
            for s in [primary,verification,extra]):return ''
    if not same_qualifiers(primary,verification):return ''
    diff=[i for i,(a,b) in enumerate(zip(primary,verification)) if a!=b]
    if not diff or len(diff)>2 or diff[0]<2 or diff[-1]>=len(primary)-2 or diff[-1]-diff[0]>1:return ''
    left,right=diff[0]-1,diff[-1]+2
    if verification[left:right] not in extra or similar(primary,verification)<.82:return ''
    from words import syllable
    def sound(c):
        return re.sub(r'([aei])ng$',r'\1n',syllable(c))
    if all(sound(primary[i])==sound(verification[i]) for i in diff):return verification
    return ''

# These are pairs of established course terms, not commands. In an
# isolated comparison the incorrect homophones can be a perfect majority.
# Require both readings to be the same complete sentence phonetically,
# and require the entire academic pair in the secondary reading.
_COMPARISONS=(
    ('进程','线程'),('主键','外键'),('主键','候选键'),('主键','复合键'),
    ('时域','频域'),('卷积','相关'),('虚短','虚断'),('电容','电感'),
    ('队列','栈'),('高通滤波器','低通滤波器'),('栈','堆'),('串联','并联'),
    ('信号量','互斥锁'),('类','对象'),('编译','解释'),('电压','电流'),
    ('采样率','采样周期'),('模拟信号','数字信号'),('左连接','内连接'))
_PAIRS=tuple(a+op+b for x,y in _COMPARISONS for a,b in ((x,y),(y,x))
             for op in ('和','与','跟','还有','对比'))
_PAIR_END=r'(?:之[间間])?(?:(?:最|主要|核心|本质|具体|根本|最大){0,3}的?)?(?:(?:区别|差异|不同)(?:在哪[儿里]?|在什么地方|是什么|是啥|有哪些)?|有(?:什么|啥|哪些|何)(?:区别|差异|不同)|怎么(?:区分|辨别))(?:呢|呀|啊)?'
_PAIR_GLOSS=re.compile('(?:'+'|'.join(_PAIRS)+')'+_PAIR_END)
_END=re.compile(_PAIR_END+'$')

@lru_cache(maxsize=1)
def _paired_sounds():
    # Cache a fixed vocabulary, never an utterance.
    from words import syllable
    return frozenset(tuple(map(syllable,s)) for s in _PAIRS)

def awaiting_pair(text):
    """Only an unresolved, complete comparison can use the extra time."""
    if not 6<=len(text)<=38:return False
    t=_PREFIX.sub('',_PUNCT.sub('',text))
    if _PAIR_GLOSS.fullmatch(t) or not re.fullmatch('[一-鿿]+',t):return False
    end=_END.search(t)
    if not end or end.start()<4:return False
    from words import syllable
    return tuple(map(syllable,t[:end.start()])) in _paired_sounds()

def pair_comparison(a,b,peers):
    if len(a)!=len(b) or not _PAIR_GLOSS.fullmatch(b) or not any(p==a or p==b for p in peers):return False
    from words import syllable
    return all(x==y or syllable(x)==syllable(y) for x,y in zip(a,b))

def term_spelling(a,b,peers):
    """Only a shared pronunciation inside an independently attested term.

    The copy can go to the local explanation, never to an action, the
    wake detector, or memory. Do not splice tokens between recognizers.
    """
    if b not in peers[1:] or not 7<=len(a)==len(b)<=68:return False
    if not re.search('啥|咋|什么|哪里|哪一|在哪|怎么|为什|为啥|为何|怎会|是不是|对吗|[吗呢吧]$',b):return False
    from lesson_kind import _DOMAIN, _EXCLUDE
    if _EXCLUDE.search(b):return False
    for t in [a,b,*peers]:
        if (_AMBIGUOUS.search(t) or _OTHER.match(t) or
          re.search(r'^(?:小|老|阿|妈|爸)|他|她|[你我您咱]|问我|原话|命令|设置|交易|讲义|课件|权限|朗读|复述|翻译|地图|路线|导航|别回答|打住|别说|不要|联系人|念题|向量切分|代码里|文件|写入|屏幕',t)):return False
    different=[i for i,(x,y) in enumerate(zip(a,b)) if x!=y]
    if not 0<len(different)<=3:return False
    from words import syllable
    if any(syllable(a[i])!=syllable(b[i]) for i in different):return False
    terms=list(_DOMAIN.finditer(b))+list(re.finditer('(?:内|外|左|右|自然)连接',b))
    return any(m.start()<=different[0] and different[-1]<m.end() and
               m[0] not in a and len(m[0])>=2 for m in terms)

def decide(original,fast,apple,third,extra):
    if not original:return '',False
    all_text=(original,fast,apple,third,extra)
    forms=[_PUNCT.sub('',s) for s in all_text]
    if any(len(s)>164 for s in forms):return '',False
    if addressed_elsewhere(forms):return '',True
    if not any(_MINE.search(x) for x in all_text):
        # Only veto a missed form of address. If already present in the
        # primary text, normal turn-taking still handles the change of focus.
        if not _OTHER.match(forms[0]):
            names=[]
            for candidate,plain in zip(all_text[1:],forms[1:]):
                person=_OTHER.match(plain)
                if not person:person=re.match(r'^(妈|爸|同学|老师)[，,]',candidate)
                if person:names.append(person[1])
            if len(names)!=len(set(names)):return '',True
            if names and names[-1] in ('妈','爸','同学','老师') and re.match(names[-1]+'[，,]',extra) and any(
                    x.startswith(names[-1]) for x in forms[1:4]):return '',True
    if not extra:return '',False
    cleaned=[_PREFIX.sub('',s) for s in forms]
    a,*others,b=cleaned
    if a==b or not 5<=min(len(a),len(b))<=max(len(a),len(b))<=95:return '',False
    if a.translate(str.maketrans('地得','的的'))==b.translate(str.maketrans('地得','的的')):return '',False
    comparison=pair_comparison(a,b,others) if re.fullmatch('[一-鿿]+',a) else False
    if abs(len(a)-len(b))>4:return '',False
    plain=bool(_PLAIN.search(a) and _PLAIN.search(b))
    if not (comparison or plain or b in others[1:]):return '',False
    if not (re.fullmatch('[一-鿿]+',a) and re.fullmatch('[一-鿿]+',b)):return '',False
    # A content pass cannot change the subject, a negation, a quoted instruction,
    # amounts, physical units, mode, recipient, question ownership or a named call.
    if bool(_PREFIX.match(forms[0]))!=bool(_PREFIX.match(forms[-1])):return '',False
    if any(re.search(r'[“”‘’「」"《》]',v) for v in all_text):return '',False
    for x in filter(None,cleaned):
        if any(reg.search(x) for reg in (_CRITICAL,_SHOW,_HIDE,_FOREIGN,_REPORT,EXCLUDE,_DANGEROUS)):return '',False
    if not same_qualifiers(a,b):return '',False
    if re.findall('[他你我您她]',a)!=re.findall('[他你我您她]',b):return '',False
    if comparison or term_spelling(a,b,others):return b,False
    if not plain:return '',False
    dist=similar(a,b)
    # Prefer a complete independent match. Only consider an otherwise unconfirmed
    # reading when it retains both ends and corrects a short internal discrepancy.
    if b in others and dist>=.69:return b,False
    if dist>=.78:
        agreed=supported_word(a,others[1],others[2],b)
        if agreed:return agreed,False
    if dist>=.72 and academic(a,b,others):return b,False
    if others.count(a)<2 and dist>=.84 and a[:2]==b[:2] and a[-2:]==b[-2:]:
        # A single reader's spelling cannot overturn an otherwise
        # unchallenged word merely by agreeing with its pronunciation.
        if len(a)==len(b) and any(x!=y and not any(b[i-1:i+2] in t for t in others)
                                  for i,(x,y) in enumerate(zip(a,b))):return '',False
        return b,False
    return '',False

# A writing/explanation request can be about a person. Alternate readings
# here are answers-only. They cannot replace the primary transcript or
# settle uncertainty about whom to contact, amounts or any other action.
_help = re.compile(r'帮我(?:写|想|拟|编)|给我(?:想|写|拟|编|来|一?个|一?句)|措[词辞]|[这那]句话.{0,12}(?:表达|什么意思|怎么理解)|听(?:完)?(?:老师|教授|讲师|助教).{0,10}(?:还是|依然|仍然).{0,10}$')
_boundary = re.compile(r'你|您|咱|大家|各位|贾维斯|同学们|朋友们|听众|点名|喂|举手|试讲|台词|读[一下]|朗读|转述|念[一下]|复述|请问他|叫我|让我|告诉|通知|转告|代我|替我|给我发|我让|发到|然后|发送|来电|启动|播放|帮我发|请把|代发|转发|抄送|邮件|联系人|联系他|下单|发信|发一|记下|留言|电话|闹铃|定时|日程|找出|给我找|查[一找看]|请帮|先别|取消|不用|撤回|撤销|关掉|关机|开机|播放|保存|移动|截图|微信|消息|文件|资料|数据[板版]|练习库|笔记|屏幕|翻页|地图|应用|浏览器|软件|网址|密码|验证码|账号|快递|地址|画图|画线|箭头|圈出|元钱|毫秒|公里|度数|分钟|小时|百分之|点半|微法|千欧|毫安|毫伏|赫兹')
def possible_advice(text):
    return 18<=len(text)<=88 and bool(_help.search(text))

def advice_copy(primary,third,extra,uncertain):
    if not (primary and third and extra) or not possible_advice(primary):return ''
    a,m,q=all_three=[_PUNCT.sub('',s).replace('说：“','说').replace('”','') for s in (primary,third,extra)]
    for s in all_three:
        if not re.fullmatch('[一-鿿]{16,88}',s) or _boundary.search(s) or _OTHER.match(s):return ''
        body=re.sub(r'(?<=委婉)提醒(?=[他她]的)|(?<=礼貌)提醒(?=[他她]的)','措辞',s)
        if _CRITICAL.search(body) or _SHOW.search(s) or _HIDE.search(s):return ''
    if uncertain:
        # Three complete, independent transcriptions must agree verbatim.
        return a if primary==a==m==q and re.search('(?:帮我|给我)(?:想|写|拟|编)[一两]?句.{0,9}(?:委婉|礼貌)提醒[他她]的.{0,3}话$',a) else ''
    # All three turns end at the same request, with no appended clause.
    if a[-1]!=m[-1] or a[-1]!=q[-1] or not re.search(r'(?:话|建议|措[词辞]|自然|委婉|得体|诚恳|礼貌|意味|理解|意思|含义|意义|没懂|不懂|听懂|明白|迷糊的?|迷迷糊糊的?|糊涂|困惑)$',q):return ''
    if a==q or not possible_advice(q) or not _help.search(m) or abs(len(a)-len(q))>6:return ''
    if min(similar(a,m),similar(a,q),similar(m,q))<.56 or similar(m,q)<.70:return ''
    def polarity(s):return re.findall('不(?!小心)|别(?!人)|没|勿|禁止',s)
    if polarity(a)!=polarity(q) or polarity(m)!=polarity(q):return ''
    if any(_POLARITY.findall(s)!=_POLARITY.findall(q) for s in (a,m)):return ''
    def digits(s):return numeric_facts(re.sub('一(?:堆|些|直|下|般|样|起)','',s))
    # A reported saying is never used for calculations. A conflicting
    # quantity elsewhere must not enter the alternative.
    if digits(m)!=digits(q) or (digits(a)!=digits(q) and not all(
        re.search(r'课上说.{3,32}这句话',s) for s in all_three)):return ''
    anchors=lambda s:{s[i:i+2] for i in range(len(s)-1)}
    if len(anchors(a)&anchors(m)&anchors(q))<6:return ''
    return q
