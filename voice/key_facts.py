"""In-memory concept ranking for short spoken course questions. No learner records."""
from collections import Counter
from functools import lru_cache
from math import log
import re
import unicodedata

def norm(s):
    # Keep English token boundaries but tolerate ASR spaces between Chinese words.
    s=unicodedata.normalize('NFKC',s).lower().strip(' \n，,;。!！?？')
    return re.sub(r'(?<=[^\x00-\x7f])\s+|\s+(?=[^\x00-\x7f])','',s)

def spans(text):
    for m in re.finditer(r'[a-z][a-z0-9+-]+|[一-鿿]{2,}',text):
        if m[0].isascii():yield m.start(),m.end(),m[0]
        else:
            for i in range(m.start(),m.end()-1):yield i,i+2,text[i:i+2]

@lru_cache(maxsize=8)
def index(cards):
    # Only immutable, bundled course material is indexed. Never cache q.
    bank=[]
    for key,title,cues,note in cards:
        tokens={norm(c) for c in (title,*cues) if len(c)>1}
        parts={s for p in tokens for _,_,s in spans(p)}
        body={g for _,_,g in spans(norm(note))}
        bank.append((key,note,tokens,parts,body))
    freq=Counter(t for _,_,ts,ps,bs in bank for t in ts|ps|bs)
    idf={t:log((1+len(cards))/n)for t,n in freq.items()}
    return bank,idf

def positions(phrase,q):
    i=q.find(phrase)
    while i>=0:
        j=i+len(phrase)
        if not phrase.isascii() or ((not i or not re.match('[a-z0-9]',q[i-1])) and
                                    (j>=len(q) or not re.match('[a-z0-9]',q[j]))):
            yield i,j,phrase
        i=q.find(phrase,i+1)

def rank(text,cards,limit=2):
    q=norm(text)
    if not 1<=len(q)<=120 or not cards or limit<1:return ()
    bank,idf=index(cards)
    terms=list(spans(q))
    tail=max([m.end() for m in re.finditer(r'[,，;；。：:?!]',q)
              if len(q)*0.24<=m.end()<=len(q)-4]or [len(q)/2])
    def emphasis(j):return .70+.5*j/len(q)+.45*(j>=tail)
    ranked=[]
    for key,note,keywords,phrases,body in bank:
        # Prefer the longest available cue, then its last occurrence. Count
        # shared spans once. Match terms in the body only as a tie-breaker.
        exact=[x for p in keywords for x in positions(p,q)]
        weak=[x for x in terms if x[2] in phrases]
        occupied=set()
        seen=set()
        score=0.0
        confidence=False
        for items,factor in [(exact,1.),(weak,.43)]:
            for i,j,t in sorted(items,key=lambda x:(x[1]-x[0],idf[x[2]],x[0]),reverse=True):
                fragment=range(i,j)
                if not occupied.isdisjoint(fragment):continue
                occupied.update(fragment)
                if t in seen:continue
                seen.add(t)
                if factor==1 and idf[t]>.47:confidence=True
                score+=factor*emphasis(j)*idf[t]*min(7,len(t))**.30
        if not (confidence or len(seen)>=2 and score>1.35):continue
        score+=sum(.054*idf[t]*emphasis(j) for i,j,t in terms if t in body and t not in seen)
        ranked.append((score,key,note))
    # Keep curriculum order on a tie. Internal ids carry no semantic weight.
    ranked.sort(key=lambda item:item[0],reverse=True)
    return tuple((k,v) for s,k,v in ranked[:min(limit,2)] if s>=ranked[0][0]*.35)



from course_cards import CARDS
from lesson_kind import generic_question
from lesson_sources import _SKIP,passage
from spoken_principles import DOMAINS,QUESTION

TARGET='你是助教。学生的猜测可能有错。开头一句先回答问题。然后用依据解释关键条件或反例，保留方向、主语、范围。前提不足要说缺什么。只讲相关的两三句，别提依据。'
SUBJECT={
 'net':r'重复\s*ack|带宽时延积|往返时延|往返时间|链路容量|带宽延迟积|拥塞|发送端.{0,20}接收|接收方.{0,12}(?:窗口|慢|缓存)|发送方.{0,6}(?:重传|窗口)|流量控制|网络拥塞|接收端.{0,6}缓冲|网络.{0,10}丢包|发送窗口|重复确认|接收端.{0,8}窗口|丢包|传输控制协议|零窗口|重传|网络拥塞|拥塞阈值|网线.{0,10}发送速率',
 'db':r'并发控制|两阶段提交|多版本并发|写偏斜|事务快照|未提交的|多版本|事务边界|快照读|脏写|丢失更新|快照隔离|可串行|两阶段锁|脏写|隔离级别|预写日志|写偏差',
 'op':r'一倍增益|反相.{0,3}求和|反相加法|同相放大器|反相放大器|电压跟随|运放',
 'ac':r'选频电路|串联电路.{0,8}(?:带宽|电容|阻抗|电感)|感性负载|相位差.{0,7}感[抗性]|谐振点|品质因数',
 'approx':r'级数收敛|收敛区间|收敛边界|展开级数|(?:高数|微积分).{0,24}(?:导数|多项式|级数|展开点)|高阶余项|拉格朗日余项|多项式.{0,10}近似|最高次项|等价替换|展开中心|麦克劳林|收敛半径|幂级数|零点.{0,5}展开|展开.{0,6}余项'}
SUBJECT={k:re.compile(p,re.I)for k,p in SUBJECT.items()}
# Normalize only technical nouns for the scope check. Never edit the actual
# request, user-facing transcript, intent or speaker attribution.
SCOPE=(
    (re.compile(r'之前(?=(?:发|收到|发出|到达)?的(?:数据包|报文(?:段)?|包(?:丢|还没|乱序|延迟)))'), '早先'),
    (re.compile(r'发送(?:端|窗口|速率|方)'), '传输'),
    (re.compile(r'调[大小](?=(?:串联|总|等效|反馈)?电阻|电感|电容|谐振|接收窗|拥塞窗|接收端的?窗)'), '改变'),
    (re.compile(r'按我的理解|我的理解是|我的看法是|我(?:自己)?总结(?:的|是|成|出)'), '个人理解'),
    (re.compile(r'(?:传输|传|传送|发送|下载)(?:一份|个)?大文件(?:时|的时候|过程中)'), '数据传输期间'),
    (re.compile(r'老师(?:在)?课上(?!(?:让|问|叫|要)我)|课上老师(?!(?:让|问|叫|要)我)'), '课堂'),
)
FOLLOW=re.compile(r'^(?:那如果|接下来|然后|那个|这个|所以|刚才)|之前提到|你说过|举个例子就行|在上面|具体数值|换成我的|推导|接线|写一段|翻译|做成|给.*发|画|表格|这题|上一题|下一题|扮演|讲个故事|给我写|示范|原文|文件|一句话|两个字|一字|多少字|英文|翻译|写诗|讲个故事|能背|联系我|以我|之前|刚才|随便说|别解释|不用解释|我发|动效|画|屏幕|题目里|这道题')
UNCERTAIN=re.compile(r'感觉|直觉|一直以为|我以为|觉得|老觉得|想当然|搞不明白|不确定|不太懂|不明白|搞不懂|不理解|没理解|没弄懂|有点困惑|好奇|困扰|弄混|没理解|拿不准|疑惑|看不懂|不清楚|卡在|卡住|我猜|难道|应该就|为啥|岂不是|想问|怎么说|说不清|还不清楚|没想通|说法|我看|我理解|似乎|应该会|我总|想不通|按理|算不算|搞不清|就能|就该|就应该|没问题吧|干嘛|理应|应该是')
def materials(text):
    if not isinstance(text,str) or not 4<=len(text)<=95:return ()
    if not (UNCERTAIN.search(text) or QUESTION.search(text) or re.search(r'[?？]|对不对|有啥|行吗|啥用|能否|怎么|哪种|哪类|会不会|成立吗|说得通|错在哪|对吗|我想弄清|搞混|分不清|一回事|分界|不明白|有啥用',text)):return ()
    intent=text
    for rx,alias in SCOPE:intent=rx.sub(alias,intent)
    if not generic_question(intent) or _SKIP.search(intent) or FOLLOW.search(intent):return ()
    q=re.sub(r'[\s，,、。？！?!]','',text.lower())
    hits=[d for d,p in DOMAINS.items() if p.search(q) or SUBJECT[d].search(q)]
    if len(hits)!=1:return ()
    return rank(text,CARDS[hits[0]])


# Compact, contrastable statements. The comparison path is deliberately small.
# A free-form question still goes through ordinary explanation.
TERMS=(
    {'脏读':'脏读看的是，读到的修改当时有没有提交。读到了另一笔事务尚未提交的修改，就算脏读。',
     '不可重复读':'不可重复读看的是，在同一事务里重读同一行，别的事务提交修改或删除后，两次结果不同。',
     '幻读':'幻读看的是，在同一个事务里按相同条件重查，别的事务改了数据，符合条件的行集合变了。'},
    {'一致性':'事务的一致性要求数据在提交前后都满足约束和业务规则。',
     '隔离性':'隔离性规定并发的事务可以在多大程度上影响彼此。',
     '原子性':'原子性要求一笔事务里的数据库更改，要么全部生效，要么全部撤销。',
     '持久性':'持久性要求事务成功提交后，数据库的更改在故障恢复后仍然保留。'},
    {'虚短':'虚短说的是两输入端电压近似相等，前提是稳定负反馈、线性工作和足够大的环路增益。',
     '虚断':'虚断说的是两输入端各自流入的电流近似为零，依据是输入阻抗很高。',
     '虚地':'虚地说的是一个没有直接接地的点，电位却接近零。例如同相端接地、满足虚短的反相输入端。'},
    {'流量控制':'流量控制保护接收方。接收端通过接收窗口，告诉发送方还有多少空间。',
     '拥塞控制':'拥塞控制保护传输路径。发送方根据拥塞信号，调整允许在途的数据量。'},
    {'接收窗口':'接收窗口由接收方通告，用来避免缓冲区溢出。',
     '拥塞窗口':'拥塞窗口由发送方维护，用来控制网络负载。'},
    {'感抗':'感抗描述电感对交流的阻碍。电感不变时，频率越高，感抗越大。',
     '容抗':'容抗描述电容对交流的阻碍。电容不变时，频率越高，容抗的大小越小。'},
)
COMPARE=(
 r'^(?:请|麻烦|给我|你能|能不能|可以|帮我|我总|我老|我一直|我还是|用通俗的话|通俗地?){0,4}'
 r'(?:讲讲|解释一下|说说|比较一下|区分一下|区别|区分|怎么区分|怎么分清|怎么辨别|如何区分|分不清|搞混|对比一下|对比|比较|分辨一下|讲一下)?'
 r'(?P<domain>数据库|事务|关系数据库|数据库事务|理想运放|运放|运算放大器|tcp|交流电路|电路)?(?:里的|中的|中|里|的)?'
 r'({terms})(?:跟|和|同|与|还有|、)({terms})'
 r'(?:这两者|它们|两者|到底|主要|其实|究竟|之间|有|有啥|有何|有什么|的|各自|本质|核心|根本|最重要|最关键|要紧|最关键的|最重要的|关键|关键的|是不是|是|怎么|如何|到底是){0,6}'
 r'(?:的区别|区别|差别|不同|能分清|一样|一回事|区分|分清|差在哪|区别在哪|区别在哪里|分辨|分别指什么|区别是什么|有什么不一样|区别是啥|的概念|看什么|判断标准是什么|该看什么|要看什么|怎么判断)?'
 r'(?:吗|呢|嘛|呀|啊|吧|么)?$')
DOM=('数据库|事务|关系数据库|数据库事务','数据库|事务|关系数据库|数据库事务','理想运放|运放|运算放大器','tcp','tcp','交流电路|电路')
PATTERNS=[re.compile(COMPARE.replace('{terms}','|'.join(sorted(g,key=len,reverse=True)))) for g in TERMS]

# Spoken comparisons can provide two mutually consistent clues even if
# neither term is spelled correctly. Whole-question frames only. Never feed
# a reconstructed term back to ASR, a command or a displayed transcript.
_PAIR_SHAPE=re.compile(COMPARE.replace('{terms}',r'[一-鿿]{2,5}?'))
_PAIR_ASK=re.compile(r'比较|对比|分不清|搞混|区别|差别|差在|不同|一样|一回事|区分|分辨|分清|分别指|怎么辨别|有什么联系')
@lru_cache(maxsize=1)
def _pairs():
    from words import syllable
    out={}
    for d,terms in enumerate(TERMS):
        for a in terms:
            for b in terms:
                if a==b:continue
                key=tuple(map(syllable,a)),tuple(map(syllable,b))
                out.setdefault(key,[]).append((d,a,b))
    return out
# The names 虚短 and 虚断 can collapse into one word in speech.
# Asking for BOTH sets of assumptions is unordered. A singular term,
# an ordered comparison or a question outside op-amps stays literal.
_JOINT_ASSUMPTIONS=re.compile(
    r'^(?:嗯|请问|在|分析|理想|这个|那个){0,3}(?:运放|运算放大器)(?:电路)?'
    r'(?:里面|中|里|上|老|经常|常常|提到|说到|常说|的){0,5}(虚短|虚断)(和|与|跟|、)\1'
    r'(?:分别|各|都|两个|两者|的){0,2}(?:(?:要|需要|要有|得|有)?(?:满足|具备)?(?:什么|哪些|啥)条件(?:下|时|才|能|会|可以|成立|适用){0,4}|'
    r'(?:成立|适用)(?:的)?(?:条件|前提)(?:是什么|是啥|有哪些)|(?:在)?什么时候(?:能|才|可以)?(?:成立|适用))(?:啊|呢|呀)?[，。？！!?]?$')
def spoken_pair(q):
    if len(q)<=50 and (pair:=_JOINT_ASSUMPTIONS.fullmatch(q)):
        return q[:pair.start(1)]+'虚短'+pair[2]+'虚断'+q[pair.end(2)+2:]
    if not 6<=len(q)<=52 or not _PAIR_ASK.search(q):return q
    if re.search(r'["「」“”@/]|\.{2}|[!?！？。].*[一-鿿]',q):return q
    # Preserve list separators until coupled nouns have been located.
    clean=re.sub(r'[，, 。？！!？?\s]','',q.lower())
    m=_PAIR_SHAPE.fullmatch(clean)
    if not m:return q
    domain,a,b=m.groups()
    if a==b and not (domain in ('运放','理想运放','运算放大器') and re.search('区别|对比|区分|差别|比较|分清|分辨',q)):return q
    from words import syllable
    a0,b0=a,b
    a,b=(re.sub('^[拥庸][色涩瑟](?=窗口|控制)','拥塞',t)for t in (a,b))
    hits=_pairs().get((tuple(map(syllable,a)),tuple(map(syllable,b))),())
    if len(hits)==1:
        d,x,y=hits[0]
    elif len(hits)==2 and domain in ('运放','理想运放','运算放大器') and set(a+b)&set('虚短断') and re.search('区别|对比|区分|差别|比较|分清|分辨',q):
        # A request to contrast both xū duǎn and xū duàn is unordered.
        # A single uncertain terminal, or a directional question, is not.
        if not all(d==2 and {x,y}=={'虚短','虚断'} for d,x,y in hits):return q
        d,x,y=hits[0] if a==b or {a,b}!={'虚短','虚断'} else (2,a,b)
    else:return q
    if (domain and domain not in DOM[d].split('|')) or (not domain and d in (1,2,5)):return q
    if (a0,b0)==(x,y):return q
    overlap=sum(c==e for c,e in zip(a+b,x+y))
    if overlap<max(1,len(x+y)-3):return q
    if not domain and d==0 and not any(c in a+b for c in '脏幻读'):return q
    if not domain and d in (3,4) and ('控制' not in a+b and '窗口' not in a+b):return q
    return clean[:m.start(2)]+x+clean[m.end(2):m.start(3)]+y+clean[m.end(3):]


def compare(q):
    if len(q)>58 or not _PAIR_ASK.search(q):return ()
    text=re.sub(r'[，, 。？！!？?\s]','',q.lower())
    for d,pattern in enumerate(PATTERNS):
        m=pattern.fullmatch(text)
        if not m:continue
        domain,a,b=m.groups()
        if a==b or (domain and domain not in DOM[d].split('|')):return ()
        return TERMS[d][a],TERMS[d][b]
    return ()


# Rank as a supporting concept first. A prepared explanation must have
# independent, specific support and no competing context or special request.
_EXPLAIN_LIMIT=re.compile(r'如果要|用什么方法|算出|算一下|数值|算算|具体怎么做|拆分成|哪一步|一步步|那个式|怎么用|画图|详细|公式推|计算|推导|设为|求出|求解|证明|给出一种|一行|改写|写成|不同例子|举个|举例|比喻|类比|推算|套用|示范|分析这|第[一二三四五六七八九十]|一个字|作业|仿照|别说|说个|应用到|实验步骤|换一种|代码|实现方案|排查|实际接线|故障|配件|正反馈振荡|并联谐振|并联电路|放大倍数|实际测量|有源滤波|瞬间|断线|程式|设计|哪种隔离|最高隔离|替换后|不相关|外语|操作系统|(?:mysql|oracle|sqlite|mariadb|sql\s*server|innodb|redis|quic|vegas|reno|cubic|bbr|udp)',re.I)
def explain(q):
    if _EXPLAIN_LIMIT.search(q) or not 6<=len(q)<=75:return ()
    refs=materials(q)
    if not refs:return ()
    key,note=refs[0]
    # If two related terms are explicitly named, the highest ranked
    # single-term card cannot answer the whole question. Prefer a
    # validated joint reference or leave both cards for the tutor.
    for group in TERMS:
        named=[word for word in group if word in q]
        if len(named)>1 and any(word not in note for word in named):
            note=passage(q)
            if not note or any(word not in note for word in named):return ()
    words=norm(q)
    # Do not present an implementation detail as a portable guarantee.
    pg=bool(re.search(r'(?<![a-z])(?:pg|postgres(?:ql)?)(?![a-z])',words))
    if pg!=(key=='postgresql_mvcc_isolation'):return ()
    if len(refs)>1 and re.search('区别|对比|相比|不同|比较|一回事|两种|同时|一样|有何联系|和.{1,7}的关系',words):return ()
    if key in ('series_rlc_quality_factor_bandwidth','series_rlc_magnitude_frequency_response') and re.search('电压|相位|超前|滞后|相同|替换|断电',words):return ()
    if key=='opamp_inverting_noninverting_virtual_ground' and re.search('导通|短接|接地|连起来',words):return ()
    if key=='rto_vs_fast_retransmit' and not re.search('重传|重发|超时|三[个次]重复|计时器|退避|rto|快恢复',words):return ()
    if key=='ack_retransmission_reordering' and re.search('重传超时|超时重传|三次重复|三个重复|快速重传|超时定时器|拥塞窗口',words):return ()
    if key=='zero_window_probe' and not re.search('零|0|探测|缓存满|缓冲区满|窗口更新|持续计时',words):return ()
    if key=='flow_congestion_windows' and re.search('窗口.{0,7}(?:0|零)|零窗|缓存满|缓冲区满|窗口更新|探测|慢启动|重传|丢包|公平|死锁|拥塞避免',words):return ()
    if key=='tcp_slow_start' and not re.search('慢启动|初始|起步|刚开始|连接建立|指数',words):return ()
    if key=='taylor_local_expansion_center' and re.search('抵消|消去|相减|极限|同阶|高阶|无穷小',words):return ()
    if key=='row_vs_predicate_change' and re.search('隔离级别|读已提交|可重复读|快照|可串行',words):return ()
    return tuple(p+'。'for p in note.rstrip('。').split('。')if p)


def course_prompt(q,refs):
    return "依据："+" ".join(v for _,v in refs)+"\n学生问："+q

def uncomplicated(q):
    return (generic_question(q) and len(q.rstrip('，。！？?! '))<=25 and
            not re.search(r'如果|假设|加大|调大|调小|案例|只看|例外|相当于|项目|本来|课上|觉得|只要|声称|听说|老师|我猜|说法|前提下|那如果|能代替|错在哪|快照隔离|零窗口|窗口为零',q))
