"""A resident, optional, all-local second opinion for ordinary Mandarin questions.
It is not a wake-word source, action voter, or general-purpose spell corrector.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os, re, threading
from local_asr import (_CRITICAL,_SHOW,_HIDE,_FOREIGN,_REPORT,_DENY,Decision,similar,
                       course_codes,numeric_facts,signature)

QUESTION=re.compile(r'什么|怎[样么会]|哪[里个些]|为啥|为什么|如何|为何|能否|区别|解释|讲讲|帮我想|吗$|呢$')
EXCLUDE=re.compile(r'你说|他|她|老师|同学|室友|妈妈|爸爸|说过|问过|告诉|听说|如果说|比如|假如|你帮|(?:小|老)[\u4e00-\u9fff]你|在吗|待机|唤醒|闭嘴|请停|停止|静音|继续|退出|算了|记住|看一下|操作|执行|点击|按下|暂停|标记|标注|箭头|下一步|到第|导航|查找|搜索|屏幕|音乐|播放|窗口|桌面|日历|日程|课件|练习库|题库|选项|向量|资料|知识库|切换|贾维斯|维斯|微信|邮件|消息|文件|任务|提醒|群聊|验证码|密码|[a-z]')
class MandarinCheck:
    def __init__(self,folder):
        from sherpa_onnx import OfflineRecognizer
        self.engine=OfflineRecognizer.from_paraformer(paraformer=str(folder/'model.int8.onnx'),
            tokens=str(folder/'tokens.txt'),num_threads=2)
        self.slots=threading.BoundedSemaphore(1)
        self.pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='mandarin')
    @classmethod
    def optional(cls):
        base=os.getenv('JARVIS_MANDARIN_CHECK')
        if base and all((Path(base)/name).is_file() for name in ('model.int8.onnx','tokens.txt')):
            try:return cls(Path(base))
            except (ImportError,OSError,RuntimeError,ValueError):pass
    def submit(self,samples,*,long_exercise=False):
        # The regular transcript still observes the original ten-second cap.
        limit=16_000*(16 if long_exercise else 10)
        if not 12400<=len(samples)<=limit or not self.slots.acquire(blocking=False):return None
        def work():
            try:
                stream=self.engine.create_stream()
                stream.accept_waveform(16000,samples)
                self.engine.decode_stream(stream)
                return str(stream.result.text).strip()
            finally:self.slots.release()
        return self.pool.submit(work)

def overrides_agreement(a,b,prior):
    """Disagreement elsewhere cannot erase a locally agreed phrase.
    None of these recognizers expose calibrated, comparable confidences.
    Compare contiguous spans so punctuation and insertions are harmless.
    """
    from difflib import SequenceMatcher
    keep=set()
    for i,first in enumerate(prior):
        for second in prior[i+1:]:
            for x,_,n in SequenceMatcher(None,first,second,autojunk=False).get_matching_blocks():
                if n>=2 and first[x:x+n] in a:keep.add(first[x:x+n])
    return any(s not in b for s in keep)

def review(winner,job,fast,apple,mlx):
    if not job or winner.uncertain or not fast:return winner
    # Only a homophone already contradicted by an independent full direction
    # can spend another 55 ms on the pending cross-check. Keep the same voting rule.
    def step(s):return re.sub(r'[，、,。.!！？?\s]','',s or '')
    candidate=(re.fullmatch(r'[上下]一[服副部布]',step(winner.text)) and
               step(apple)==step(winner.text)[:2]+'步' and step(fast)==step(winner.text))
    try:other=job.result(timeout=.080 if candidate else .025)
    except (TimeoutError,OSError,ValueError,RuntimeError):return winner
    if not other:return winner
    a,b=signature(winner.text),signature(other)
    # A short directional homophone can only be resolved from two other full
    # readings. Never change order, negation, names or any unrelated verb.
    if (re.fullmatch(r'[上下]一[服副部布]',step(winner.text)) and step(other) in ('上一步','下一步')
            and a[0]==b[0] and step(apple)==step(other) and step(fast)==step(winner.text)
            and (not mlx or signature(mlx) in (a,b))):
        return Decision(other,'mandarin')
    if a==b or not 6<=len(a)<=62 or abs(len(a)-len(b))>3:return winner
    tentative=bool(re.match('^(?:要是|如果|假如)',a) and a[:4]==b[:4] and
               re.search(r'难.会',a) and '难道会' in b and '难道会' in step(apple) and
               re.search('频率|电流|电压|能量|温度|速度|长度|周期|光速|重力|电阻|功率|信号|物理|声波',b) and
               similar(a,b)>=.81)
    if not (tentative or QUESTION.search(a) and QUESTION.search(b) and similar(a,b)>=.68):return winner
    forms=[s for s in (winner.text,fast,apple,mlx,other) if s]
    if len({tuple(numeric_facts(s)) for s in forms})>1:return winner
    if tentative and any(re.search(r'[“”「」《》<>“”‘’]|[你我他她您]|请|人家|朋友|叫|喊|问|说|教|开|关|操控|系统设置|记录|改|存|传给|去找|试试|来个|应用|歌曲|收起|支付|买|提示|执行|运行|读|拿',s) for s in forms):return winner
    for k in map(signature,forms):
        if any(r.search(k) for r in (_CRITICAL,_DENY,_SHOW,_HIDE,_REPORT,_FOREIGN,EXCLUDE)):return winner
    # No overriding an existing two-way match, no extrapolating an isolated person or a negation.
    prior=[signature(x) for x in (fast,apple,mlx) if x]
    if prior.count(a)>=2 or re.search(r'[0-9a-z]',course_codes(other),re.I):return winner
    # Keep the whole alternate transcript only. A central homophone in an otherwise identical
    # question or a second engine affirming the same wording can justify the switch.
    same_context=(a[:2]==b[:2] or a[-4:]==b[-4:])
    if b not in prior and overrides_agreement(a,b,prior):return winner
    if tentative or b in prior or same_context and similar(a,b)>=.74 and (QUESTION.search(b).group()!='怎会'):
        return Decision(other,'mandarin')
    return winner

# A near-name is only a reason to compare the original audio, never a wake alias.
# Require an exact name from another full decoder + agreement on the question.
# This path can only reach a speech draft. It has no desktop, data or task capability.
_NEAR_Q=re.compile(r'^(贾[威唯雷]斯|[加佳][威维]斯|[达夏]维斯)(.{6,65})$')
_EXACT_Q=re.compile(r'^贾维斯(.{6,65})$')
_UNSAFE_Q=re.compile(r'贾维斯|维斯|小贾|戴维斯|告诉她|你说|问你|同学|朋友|家人|老师|刚才|小[王张李刘明]|小爱|小度|他|她|你帮|你给|你把|你看|你去|你来|你能|大家|你们|哥|姐|妈妈|爸爸|手机|开机|关机|帮我|给我|照做|执行|指令|替我|操作|复制|按下|按住|用鼠标|标记|点击|点一下|点开|导航|地图|移动|拖动|最小化|窗口|应用|屏幕|桌面|音乐|播放|暂停|继续|打住|别说|退出|不要|停止|待机|唤醒|静音|声音|音量|叫你|保存|记住|转交|标注|高亮|切换|打开|关闭|收起|查找|搜索|联系人|密码|微信|邮件|日历|练习库|题库|课件|资料|题目|屏幕|文件|消息|网页|账户|设置|[a-z0-9]')
def _plain_question(s):
    return not any(r.search(s) for r in (_CRITICAL,_SHOW,_HIDE,_FOREIGN,_REPORT,_UNSAFE_Q))

def _question_text(s):return re.sub(r"[\s\W_]",'',s or '').casefold()
def probe_question(s):
    part=_NEAR_Q.fullmatch(_question_text(s))
    return bool(part and _plain_question(part[2]) and re.search('什么|怎[么样]|如何|区别|差在|为何|哪[个些里种]|有什么|意思|有何',part[2]))

def heard_question(fast,second,third,onset=False):
    if not probe_question(fast):return ''
    name,body=_NEAR_Q.fullmatch(_question_text(fast)).groups()
    words=[_question_text(x) for x in (second,third) if x]
    if any('戴维斯' in s or '小维斯' in s or not _plain_question(s[3:]) for s in words):return ''
    exact=[v[1] for s in words if (v:=_EXACT_Q.fullmatch(s))]
    if not exact:return ''
    # Strongly homophonous original or an exact earlier start; a name with
    # a different initial consonant requires two independent literal readings.
    if len(exact)<2 and not (name in ('贾威斯','贾唯斯') or onset and third and _EXACT_Q.fullmatch(signature(third))):return ''
    if len({tuple(numeric_facts(s)) for s in (fast,second,third) if s})>1:return ''
    if any(len(w)<9 or similar(body,w[3:])<.60 for w in words):return ''
    if any(re.findall('不|没|否|别|只',w[3:])!=re.findall('不|没|否|别|只',body) for w in words):return ''
    if not QUESTION.search(exact[0]) and not re.search(r'差在|有何',exact[0]):return ''
    # Return a complete transcript from one recognizer, never a stitched string.
    return second if _EXACT_Q.fullmatch(signature(second)) else third

def compare_call(reviewer,samples,fast,apple,onset):
    if not reviewer:return ''
    other=reviewer.submit(samples)
    if not other:return ''
    try:
        second=other.result(timeout=.33)
        third=apple.result(timeout=.13) if apple else ''
        return heard_question(fast,second,third,onset)
    except (TimeoutError,RuntimeError,OSError,ValueError):return ''
