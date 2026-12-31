"""Domain-informed phonetic suggestions. Affects only the model's reading of ordinary spoken questions.
Not used for typed questions, transcripts, names, numbers, instructions or any dispatch decision.
"""
from pathlib import Path
from functools import lru_cache
import re

@lru_cache(maxsize=1)
def dictionary():
    from words import syllable
    glossary={}
    lines=Path(__file__).with_name('course_terms.txt').read_text().splitlines()
    for line in lines:
        anchor,*entries=line.split()
        for word in entries:
            if len(word)<2:continue
            key=tuple(map(syllable,word))
            glossary.setdefault(key,[]).append((word,anchor))
    return glossary

@lru_cache(maxsize=1)
def topic_terms():
    # Use whole subject phrases. A pair of common syllables is poor evidence
    # that the class changed. This cache contains only the bundled glossary.
    lines=Path(__file__).with_name('course_terms.txt').read_text().splitlines()
    return tuple(re.compile('|'.join(map(re.escape,terms)))
                 for row in lines if (terms:=[t for t in row.split()[1:] if len(t)>=3]))

_CONTINUED=re.compile(r'还|又|再|继续|接着|重新|换个|一样|例子|举例|举个|延伸|或是|具体点|他们|它|她|这[些个两种次里样件种]|那[些个两种次里样件种]|前面|上次|刚才|刚刚|前[者一个]|先前|上[述个一文道页回]|之前|你[提讲说]|我[提讲说]过|你记|记得|一起|刚说|相[比同反]|对比|跟.{0,7}(?:比|有何)|其中|其他|另外|第二|后者|代入|刚学|沿用|按.{0,7}(?:刚|之前|原)|为什么[会要能]这样|怎么[会能]这样|那(?:为|怎么|如果)|^那|多少呢|有何关系|这[俩边]|两者')
_ASK=re.compile(r'怎么[样办用理解做得来起]?|怎样|为啥|为什么|啥意思|是什么|啥原理|有什么用|原理是|咋回事|如何|是啥|有何作用|有啥用|能干什么|[讲说]清楚|什么意思|讲讲|解释|怎么会|如何用|有什么区别|有何区别|有用吗')
# A two-turn tutoring contract can specify how to reason, not just the language.
_TEACHING=re.compile(
    r'(?:后面|后续|接下去|等下|等会儿?|待会儿?|从现在起|往后|无论|不管).{0,30}'
    r'(?:我问|我提问|回答|解释|你|要用|都|不要|别|先|只|引导|比方|提问|讲)'
    r'|(?:先让我|先问我|反问我|引导我|苏格拉底|先用.{1,6}再用|别说破)'
    r'|(?:回答|提问|解答|讲解)(?:时|的时候|只|要|请).{0,8}(?:别|不要|仅|只|先|一步|一种|用|照|按)')
def has_instruction(history):
    # Existing two-turn context only. No preference tracking or new log.
    return any(isinstance(h,list) and len(h)==2 and isinstance(h[0],str) and
               (_TEACHING.search(h[0]) or re.search(r'提示|线索|(?:给|说|讲|要|听|理).{0,4}思路|以后|接下来|下一个|下面|接着|都用|总是|只用|不要.{1,6}回答|(?:不要|不许|别|不用|先不)(?:直接|马上|先)?(?:给|说|告诉|公布|揭晓|透露)(?:出|我|我正确)?(?:正确)?(?:选项|结论|答案|解法)|只(?:要|用|需)?(?:给我|讲|给|说|提示)?(?:一点|点|一下)?(?:提示|思路|线索)|你扮演|别用|统一|记着|记住|讲给|题干|题目是|接着问|原题|我正在|我现在|我学的|我读的|学过|没学|不会用|不懂|还不熟|不太会|我是.{0,7}(?:生|年级|初学|新手)',h[0]))
               for h in history[-2:])

def continued(q):
    return bool(_CONTINUED.search(q))


def independent_lesson(q,history):
    if not history or len(q)<9 or not (_ASK.search(q) or ambiguous_bias(q)) or continued(q) or has_instruction(history):
        return False
    subjects=[rx for rx in topic_terms() if rx.search(q)]
    if not subjects:return False
    for h in history[-2:]:
        if not (isinstance(h,list) and len(h)==2 and all(isinstance(t,str) for t in h)):return False
        if any(rx.search(h[0]) or rx.search(h[1]) for rx in subjects):return False
    return True

def informal_question(text):
    if re.search(r'粘|贴|吸盘|胶带|挂钩|吸在',text):
        text=re.sub(r'砸(?=(?:老是?|总是?)掉(?:下来|了|啊|呢)?[?？。]?$)','咋',text)
    return text

def ambiguous_bias(text):
    # The direction of a junction bias is a premise of the question.
    # An unintelligible adjective is not a reason to infer the premise
    # from the desired outcome. Only a short, self-contained spoken question.
    s=re.sub(r'[，。？！、?!,.\s]','',text)
    if not 10<=len(s)<=44 or not re.match(r'^(?:请问|那个|为啥|为什么|如果|当)?(?:二[极级]管|PN结)',s,re.I):return False
    if not re.search('为什|为啥|为何|会怎样|怎么会',s):return False
    if re.search('设置|查|打开|文件|说|先别|暂停|算了|[他她我你]|对比|念|停止|不要|取消|读|原话|不对|正偏|反偏|方向电压|[反正逆双负顺同横纵侧法轴径切单多斜定]向|不同方向|改变方向|这个方向|电流方向|信号方向|换个方向',s):return False
    return bool(re.search(r'[一-龥]向(?:偏[压置]|电压|压降)',s))

def spoken_question(text):
    if not 5<len(text)<=160 or re.search(r'(?:[0-9]|[一二三四五六七八九十]点|他说|我说|名字|姓名|人名|文件|文档|路径|搜索|打开|关闭|启动|发送|转给|发给|点击|双击|上传|删除|提交|改名|设备|播放|复述|转述|逐字|说的是|“|‘|「|是叫|[<>@])',text):return text
    # An abandoned topic must not lend its words to the next request.
    if re.search(r'(?:不|别|暂停|停止|先放下|不再|不要|别再)(?:说|管|聊|提|看|讨论|学|讲|谈)|换个?话题|回到正题|另说|怎么[读念]|读音|发音|怎么写这个字|读法',text):return text
    from words import syllable
    from key_facts import spoken_pair
    text=spoken_pair(text)
    # Ambiguities that change the relation between neighbouring terms. These
    # local readings never change the transcript, a number, or a dispatch verb.
    if re.search(r'电阻|等效电路|并联|串联|欧姆|伏特',text):
        text=re.sub(r'串联(起来|时)?合并联',r'串联\1和并联',text)
        text=re.sub(r'(?:总|等效|电阻的?|并联后|串联后)阻?[组织直值]{2}',lambda m:m[0][:-2]+'阻值' if m[0].endswith(('组织','阻直')) else m[0],text)
    if re.search(r'数据结构|后进先出|先进先出|出栈|入栈|存取顺序',text):
        text=re.sub(r'[战站栈][核和][队对]列','栈和队列',text)
    if re.search(r'操作系统|计算机|多进程|多任务|并发编程|同步锁',text):
        text=re.sub(r'进[程城]([和与跟])[现线][成程]',r'进程\1线程',text)
    if re.search(r'夜景|白天|夜晚|街景|下雨|雨滴|阴天|晴天|雨景|雨夜|雨伞|雨季',text):
        text=re.sub(r'与天(?=夜景|街景|夜晚|路面|场景|出行|的雨)','雨天',text)
    # Polyphonic 塞 is read differently on its own and in 拥塞.
    if re.search(r'网络|TCP|路由|丢包|带宽|数据包|互联网',text,re.I):
        text=re.sub(r'[拥庸][色涩瑟塞](?=控制|避免|窗口|算法|机制|状态)','拥塞',text)
    # Spoken-only glossary corrections must not rewrite an attribution or
    # a quoted phrase about how a word is spelled.
    if re.search(r'(?:老师|同学|室友|别人|朋友|他|她)(?:说|叫我|让我|问我)|你说的是|这几个字|原封不动|发音|怎么读|原话',text):return text
    text=informal_question(text)
    # Non-academic homophones require a material and a physical action.
    if re.search(r'拉链|门轴|合页|轴承|铰链',text) and re.search(r'润滑|拉不动|卡住|推不动|拉不开',text):
        text=re.sub(r'(特别|有点|非常|很|太|变得)色(?!彩|泽|调|差|号)',r'\1涩',text)
    index=dictionary()
    def fix(match):
        part=match.group()
        sounds=tuple(map(syllable,part))
        adjusted='';i=0
        while i<len(part):
            found=False
            for n in range(min(8,len(part)-i),1,-1):
                original=part[i:i+n]
                if re.search(r'不|没|别|否|勿|停止|禁止|打开|关闭|播放|贾维斯',original):continue
                possible={term for term,clues in index.get(sounds[i:i+n],()) if
                          (term==original or re.search(clues,text[:match.start()+i]+' '+text[match.start()+i+n:]) and
                           sum(x==y for x,y in zip(term,original))>=max(1,n-2))}
                if len(possible)!=1:continue
                adjusted+=next(iter(possible));i+=n;found=True;break
            if not found:adjusted+=part[i];i+=1
        return adjusted
    return re.sub(r'[\u4e00-\u9fa5]{2,}',fix,text)
