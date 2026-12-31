"""Local second opinion. Audio only crosses an anonymous pipe to the installed macOS recognizer."""
from __future__ import annotations

import atexit
import base64
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from difflib import SequenceMatcher
import json
import os
from pathlib import Path
import re
import select
import subprocess
import threading
from time import monotonic
import unicodedata

import numpy as np

_DIGITS = str.maketrans('零〇一幺二两三四五六七八九', '0011223456789')
_NUMBER = re.compile('[零〇一幺二两三四五六七八九十百]+')
_COURSE = re.compile(r'(?<![a-z])(csci|engr)[ -]?([零〇一幺二两三四五六七八九十百\d]{3,6})(?![零〇一幺二两三四五六七八九十百千万\d])', re.I)
_TECH = re.compile(r'(?i)[a-z]|(?:\d{3}|[零〇一二两三四五六七八九]百.{0,4})(?:第|课程|课件|讲义|学分|笔记)')
_FOREIGN = re.compile(r'^(?:hey|ok|okay|hi|嗨|嘿|你好)?(?:siri|alexa|okgoogle|小爱同学|小度小度|天猫精灵)')
_CODE_TOKEN = re.compile(r'(?:csci|engr)[1-9]\d{2}(?!\d)', re.I)
_CRITICAL = re.compile(r'删|清空|覆盖|转账|支付|付款|发送|发给|发出去|转发|推送|发布|提交|上线|部署|改权限|授权|下单|购买|提醒|闹钟|定时|日程|给.{1,6}发|发(?:邮件|微信|消息)|记到|加到|记进|存入|写入|设.{0,4}分钟|delete|send|publish|deploy|pay|transfer|schedule|alarm')
_DENY = re.compile(r'不|没|别|勿|禁止|暂缓|取消|仅|只|dont|never|cancel|not')
_FIELDS = re.compile(r'\d+(?:\.\d+)?')
# Punctuation folding is valid for words, never let it erase signed quantities,
# percent units or time separators while applying a user vocabulary.
_NUMERIC = re.compile(r'[+\-−]?(?:[£$¥￥€])?\d+(?:[.:]\d+)*(?:%|‰|°|元|美元|英镑|欧元|英里|公里|分钟|毫秒|小时|千克|公斤|千米|厘米|毫米|[μµmkg]?hz|[μµmk]?v|[μµmk]?a|[μµmk]?s|db|kg|km)?',re.I)
def numeric_facts(s):
    s = _NUMBER.sub(number,unicodedata.normalize('NFKC',s)).lower().replace('−','-')
    return _NUMERIC.findall(re.sub(r'\s+', '', s))

_TERM = re.compile(r'[A-Za-z]{2,}\d*')
_REPEATED = re.compile(r'(.{2,28})\1{3,}')


def number(m):
    value = m.group().translate(_DIGITS)
    if not re.search('[十百]', value):
        return value
    if re.fullmatch(r'\d百[1-9]', value):  # “三百八”既可能是三百八十，也可能是三百零八。
        return m.group()
    if not re.fullmatch(r'(?:\d百)?(?:0?\d?十)?0?\d?', value):
        return m.group()
    n = 0
    for ch, multiplier in (('百', 100), ('十', 10)):
        if ch in value:
            head, value = value.split(ch, 1)
            n += int(head or '1') * multiplier
    return str(n + int(value or '0'))


def course_codes(text):
    """Never infer a subject prefix from three digits alone or map a code to a different number."""
    def replace(m):
        digits = _NUMBER.sub(number, m[2])
        return m[1].upper() + digits if re.fullmatch('[1-9][0-9]{2}', digits) else m[0]
    return _COURSE.sub(replace, text)


def signature(s):
    s = _NUMBER.sub(number, unicodedata.normalize('NFKC', s).lower())
    return re.sub(r'(?<!\d)\.|\.(?!\d)|[^\w.]|_', '', s)


def action_key(s):
    """Permit formatting differences only. Keep recipients, polarity, sign, time, decimal and units."""
    s = unicodedata.normalize('NFKC', s).casefold().replace('−','-')
    s = re.sub(r'(?<=\d)[ ,](?=\d{3}(?:\D|$))', '', s)
    s = _NUMBER.sub(number, s)
    def clock(m):
        hour=int(m[1])
        if hour>23:
            return m.group()
        if m[2] is not None:
            minute=int(m[2])
        elif m[3]=='半':
            minute=30
        else:
            minute=int(m[4] or 0)
        return f'{hour}:{minute:02d}' if minute<60 else m.group()
    # 保留 08:00 和 8:30 的区别。只合并明确无歧义的时钟写法。
    s=re.sub(r'(?<!\d)(\d{1,2})(?::(\d{2})|点(?:(半)|(\d{1,2})分|钟|整)?)(?![\d.%])',clock,s)
    s = re.sub(r'(?<!\d)[.:]|[.:](?!\d)', '', s)
    return re.sub(r'[^\w.:＋+%￥$€£@/-]|_', '', s)


def safe_repair(text, vocab):
    if not vocab or not text or _CRITICAL.search(signature(text)):
        return text
    fixed = vocab.repair(text)
    if not fixed or fixed==text:
        return text
    left,right=signature(text),signature(fixed)
    if (_CRITICAL.search(right) or _DENY.findall(left)!=_DENY.findall(right)
            or _FIELDS.findall(left)!=_FIELDS.findall(right) or numeric_facts(text)!=numeric_facts(fixed)):
        return text
    return fixed


def similar(a, b):
    # Bound quadratic work even if a backend emits a pathological token loop.
    return SequenceMatcher(None, a[:512], b[:512], autojunk=False).ratio()


# 把本机面板和近音的文件、数据库放在同一份短词表里。提示只给名词和
# 常用动词，不给完整指令。单独出现“数据”不能触发动作。
_PANEL_NOUN = re.compile(r'数据[板版]|学习[板版]|仪表[板盘]|(?:数据|学习|今日|注意力|待办)面板|dashboard')
_OTHER_OBJECT = re.compile(r'数据(?:库|表|盘|包|源|集|结构|线|手册|文件)|学习班|数学本|硬盘|(?:学习|数据)版(?:本|号|权|的?(?:协议|说明|软件|安装包|文件|程序|客户端))|(?:软件|应用|程序|产品|客户端|app)(?:的)?(?:学习|数据)版', re.I)
_SHOW = re.compile(r'打开|调出|展示|显示|弹出|给我看|切到|拉出来')
_HIDE = re.compile(r'关掉|关上|关闭|收起|隐藏|收掉')
_DIFFERENT_VERB = re.compile(r'绕开|避开|让开|错开|移开|分开|撕开|挪开|放开|断开|切开|离开|拆开|解开')
_REPORT = re.compile(r'^(?:[小老][\u3400-\u9fff]你|[他她我]刚?说|[他她]让|[爸妈哥姐]|喂(?:妈|爸)|同学|老师)')
_CUE = re.compile(r'(?:数据|学习).{0,4}开|(?:打开|给我看|展示|调出|显示|把).{0,7}(?:数据|学习[板版])|向量|切分|检索')
_TECH_WORDS = ('向量切分','向量检索','向量数据库','语义切分','知识库')
_FOCUS = '数据板、学习板、数据表、数据盘、数据库、练习库、向量检索、向量切分、课件、打开、关闭、收起、展示。'


def focused_prompt(fast, apple, name):
    a,b=signature(fast),signature(apple)
    if not a or not b or a==b or max(len(a),len(b))>36:
        return ''
    if any(_CRITICAL.search(s) or _FOREIGN.match(s) or _DENY.search(s) or re.search('[a-z0-9]',s) for s in (a,b)):
        return ''
    if _CUE.search(a) or _CUE.search(b) or (similar(a,b)<.50 and any(re.search('谁|如何|怎么',s) for s in (a,b))):
        return (name+'。' if re.fullmatch(r'[\u3400-\u9fff]{2,8}',name or '') else '')+_FOCUS
    return ''


# 转写不稳时只允许短句、本机对象和同一个动作重听一次。
# 再听仍不清楚就复问。不能用重听覆盖数据盘、否定、引语、旁人或其它操作。
_DIRECT_PANEL = re.compile(r'^(?:贾维斯)?(?:请你?|你|麻烦你|帮我|给我){0,3}把(?:我[的这]|这个|那个)?(数据[板版]|学习[板版])[\u3400-\u9fff]{1,2}开(?:一下|吧|啊)?$')


def retry_panel(heard):
    labels=[signature(v) for v in heard if v]
    for s in labels:
        if (len(s)>24 or _DENY.search(s) or _CRITICAL.search(s) or _OTHER_OBJECT.search(s)
                or _REPORT.search(s) or _DIFFERENT_VERB.search(s) or _HIDE.search(s) or _FOREIGN.match(s) or re.search('[a-z0-9]',s)
                or not re.match(r'^(?:贾维斯)?(?:你|请|帮我|给我|麻烦你|把)',s)):
            return ''
    targets={m[1].replace('版','板') for s in labels if (m:=_DIRECT_PANEL.fullmatch(s))}
    if len(targets)!=1:
        return ''
    target=next(iter(targets))
    if any(v.group().replace('版','板')!=target for s in labels if (v:=_PANEL_NOUN.search(s))):
        return ''
    return target if sum(target[:2] in s for s in labels)>=2 else ''


def confirms_panel(result,target):
    if result.uncertain or not result.engine.startswith('adaptive/'):
        return False
    s=signature(result.text)
    match=_DIRECT_PANEL.fullmatch(s)
    return bool(match and match[1].replace('版','板')==target and _SHOW.search(s)
                and not (_DENY.search(s) or _CRITICAL.search(s)))


def panel_result(keys, winner):
    """A named panel is never authority to change the target, direction, addressee or polarity."""
    nouns={k:_PANEL_NOUN.search(s) for k,s in keys.items()}
    if not any(nouns.values()) or not any(_SHOW.search(s) or _HIDE.search(s) or
            _PANEL_NOUN.search(s) and s.endswith('开') for s in keys.values()):
        return winner,False
    if len(set(keys.values()))==1:
        return winner,len(keys)<2
    targets={v.group().replace('版','板') for v in nouns.values() if v}
    mixed=any(_SHOW.search(s) for s in keys.values()) and any(_HIDE.search(s) for s in keys.values())
    polarities={bool(_DENY.search(s.replace('能不能','').replace('可不可以',''))) for s in keys.values()}
    blocked=(len(targets)>1 or mixed or len(polarities)>1 or any(
        _OTHER_OBJECT.search(s) or _DIFFERENT_VERB.search(s) or _REPORT.search(s) or _FOREIGN.match(s) or _CRITICAL.search(s)
        for s in keys.values()))
    if blocked:
        return winner,True
    if True in polarities:
        return winner,False
    # 只选完整候选。一个有真实对象的“打开”须有另一引擎听到相同动作和
    # 对象类别。只有提示词模型听到的“打开”不执行，交由本机复问。
    verb=_HIDE if any(_HIDE.search(s) for s in keys.values()) else _SHOW
    exact=[k for k,v in nouns.items() if v and verb.search(keys[k])]
    if not exact:
        # 有一整句疑似直呼的面板请求，可据此本机澄清。仍然禁止操作。
        if retry_panel(keys.values()):
            return next(k for k,s in keys.items() if _DIRECT_PANEL.fullmatch(s)),True
        return winner,any(_PANEL_NOUN.search(s) and s.endswith('开') for s in keys.values())
    def supported(k):
        prefix=nouns[k].group()[:2]
        return any(j!=k and verb.search(s) and prefix in s and similar(s,keys[k])>=.65 for j,s in keys.items())
    ready=[k for k in exact if supported(k)]
    if not ready:
        return (exact[0] if retry_panel(keys.values()) else winner),True
    # 直接动词比单靠句尾“给我看”更清楚，板/版的同音差异排在动作之后。
    strong=[k for k in ready if re.search('打开|调出|展示|显示|切到|弹出|拉出来',keys[k])]
    ready=strong or ready
    canonical=[k for k in ready if '版' not in nouns[k].group()]
    picks=canonical or ready
    return (winner if winner in picks else picks[0]),False


def repeated_example(a,b):
    # A fast pass can collapse the first pair of syllables in a spoken
    # example selection. Never construct a transcript or change the number.
    return (re.fullmatch(r'[事试](?:编号|学号)[1-9][0-9]{0,2}',a) is not None
            and b=='试试'+a[1:])

def _example_form(text):
    return re.fullmatch(r'(?:[试事]|试试)(?:编号|学号)[ ]*(?:[1-9][0-9]{0,2}|[一二三四五六七八九十百零]{1,5})[。.]?',text.strip()) is not None

def need_whisper(fast, apple):
    a, b = signature(fast), signature(apple)
    if not a or not b:
        return True
    if a == b:
        return bool(_CRITICAL.search(a) and action_key(fast)!=action_key(apple))
    # Running a third decoder for every ordinary Mandarin content word costs a
    # full model pass. Reserve it for code-switching, high stakes or severe disagreement.
    return bool((repeated_example(a,b) and _example_form(fast) and _example_form(apple))
                or _CUE.search(a) or _CUE.search(b) or _TECH.search(fast) or _TECH.search(apple) or
                _CRITICAL.search(a) or _CRITICAL.search(b) or similar(a, b) < .50)


@dataclass(frozen=True)
class Decision:
    text: str
    source: str
    uncertain: bool = False


_WH = re.compile(r'谁|怎么|如何|什么|哪里|多少')
_OBJECT_ACTION = re.compile(r'请|叫|让|帮我|转述|原话|复述|他说|她说|我说|告诉他|点开|启动|运行|点击|移动|播放|放歌|暂停|音量|切换|修改|编辑|撤销|重命名|复制|下载|搜索|帮你开|窗口|播放器|贾维斯|[a-z\d]')


def disputed_question(*texts):
    """Only re-listen to plain questions sharing both their opening and question word."""
    keys = [signature(t) for t in texts]
    if not keys or len(set(keys)) < 2 or len({k[:2] for k in keys}) != 1:
        return False
    return (all(6 <= len(k) <= 46 and not (_OBJECT_ACTION.search(k) or _DENY.search(k)
                or _CRITICAL.search(k) or _SHOW.search(k) or _HIDE.search(k)
                or _REPORT.search(k) or _FOREIGN.match(k)) for k in keys)
            and bool(set.intersection(*(set(_WH.findall(k)) for k in keys)))
            and similar(*keys[:2]) < .80)


def confirm_terms(winner, fast, apple, mlx, vocab):
    """A third local noun can corroborate an exact homophone. Select a whole hypothesis."""
    terms = getattr(vocab, 'glossary', ())
    if (winner.uncertain or not terms or not mlx or not disputed_question(fast, apple,
            mlx.replace('知不知道', '知道')) or similar(signature(fast), signature(apple)) < .52):
        return winner
    for term in _TECH_WORDS:
        if term not in terms or term not in mlx or term in winner.text:
            continue
        for key, raw in (('apple', apple), ('sensevoice', fast)):
            if term not in raw and term in safe_repair(raw, vocab):
                return Decision(raw, key)
    return winner


def select_result(fast, apple, mlx, glossary=()):
    """Choose one whole transcript, never splice digits, commands, or negatives between engines."""
    values = {k: v.strip() for k, v in (('sensevoice',fast),('apple',apple),('mlx',mlx))
              if v and v.strip() and len(v) <= 2048 and not _REPEATED.search(v[:512])}
    if not values:
        return Decision('', 'none')
    keys = {k: signature(v) for k,v in values.items()}
    # Only the same whole selection from both independent decoders can
    # resolve this disagreement. The active lesson still checks its scope.
    if (repeated_example(keys.get('sensevoice',''),keys.get('apple',''))
            and (keys.get('mlx')!=keys['apple'] or not all(_example_form(x) for x in values.values()))):
        return Decision(values['sensevoice'],'sensevoice',True)
    terms = {t.lower() for w in glossary for t in _TERM.findall(w) if len(t)>=3}
    # 词表中的中文专业名词也可作为证据，但只用于互相支持的问题转写，
    # 不能改动项目号、指令、对象、否定或数字。
    topic=([w for w in _TECH_WORDS if w in glossary] if
           all(not (_DENY.search(s) or _CRITICAL.search(s) or _FOREIGN.match(s) or _SHOW.search(s)
                    or _HIDE.search(s) or _REPORT.search(s) or re.search('[a-z0-9]',s)) for s in keys.values())
           else [])
    def merits(k):
        a = keys[k]
        matches = sum(a == b for j,b in keys.items() if j!=k)
        similarity = sum(similar(a,b) for j,b in keys.items() if j!=k)
        # Compact ASR tends to miss mixed-language terms. A prompt match is useful only
        # within plausible text and cannot authorize an action.
        hits = sum(t in a for t in terms)
        bonus = min(hits, 3) * .37
        if (matches==0 and any(term in a for term in topic) and re.search('谁|如何|怎么|什么|吗',a)
                and any(j!=k and a[:2]==b[:2] and similar(a,b)>=.40 for j,b in keys.items())
                and len(set(keys.values()))==len(keys)):
            bonus += .70
        if k == 'mlx' and re.search('[a-z]', a):
            bonus += .24
        # Other devices have their own wake words. If heard explicitly by one
        # local recognizer, prefer staying silent to competing for the request.
        if _FOREIGN.match(a):
            bonus += 1.1
        if k == 'sensevoice':
            bonus += .08
        return matches * .52 + similarity + bonus
    winner = max(values, key=merits)
    # “算一下 / 单个电阻” can look like a purchase after tokenization.
    # Check for this boundary only in a complete R-C exercise. Never
    # change the transcript, bypass a real request or relax any other veto.
    def action_risk(s):
        if (re.fullmatch(r'(?:请|帮我|请帮我)?算1下单个电[阻容](?:和|与)单个电[阻容](?:理想)?串联'
                         r'(?:电[容阻](?:为|是)?[0-9]{1,6}(?:千?欧姆?|[威微纳毫皮]法拉?)){2}'
                         r'(?:的)?时间[常长]数(?:是|为)?多少毫秒',s)):
            s=s.replace('算1下单个','算单个',1)
        return bool(_CRITICAL.search(s))
    dangerous = any(action_risk(a) for a in keys.values())
    # Treat two explicit but contradictory course names as a conflict.
    # A number heard without its subject prefix is insufficient to infer a course.
    courses = {tuple(_CODE_TOKEN.findall(course_codes(v).lower())) for v in values.values()}
    courses.discard(())
    conflict = len(courses) > 1
    if dangerous:
        polarities = {bool(_DENY.search(a)) for a in keys.values()}
        quantities = {tuple(_FIELDS.findall(action_key(a))) for a in values.values()}
        critical = {bool(_CRITICAL.search(a)) for a in keys.values()}
        # “发给小陈”和“发给小程”只有一字之差，整体相似度不能消除对象歧义。
        exact = {action_key(v) for v in values.values()}
        conflict = conflict or (len(exact)>1 or len(polarities)>1 or len(quantities)>1 or len(critical)>1 or
                    len(values)<2)
    # Resolve a spelling-only dispute before the panel gate. Require one
    # literal reading and agreement of every complete command. Never rewrite
    # what was heard or suppress a protected-action conflict.
    if len(keys)>1 and any('待办面板' in v for v in values.values()):
        from focus import task_label
        normalized={k:signature(task_label(v)) for k,v in values.items()}
        if len(set(normalized.values()))==1:
            keys=normalized
    # A short question at the end of a request to write a notice is easy to
    # miss. Only two *complete* transcripts with the same literal prefix and
    # a tightly bounded phonetic discrepancy qualify. Keep the original
    # conflict flag. At most the isolated, text-only writer can answer.
    chosen=keys[winner]
    if (conflict and 10<=len(chosen)<=70 and re.search(r'(?:纸条|告示|提示牌|留言).{0,16}提醒大家',chosen)
            and chosen.endswith(('杂血','杂写','咋血','咋鞋','咱写'))
            and all(not (_FOREIGN.match(v) or _SHOW.search(v) or _HIDE.search(v) or _DENY.search(v)
                    or _REPORT.search(v) or re.search(r'发|发送|替|语音|转告|委托|播放|删|定时|日程|约|安排|提醒我|[0-9a-z]',v))
                    and similar(chosen,v)>=.73 for v in keys.values())):
        literal=next((k for k,v in keys.items() if v==chosen[:-2]+'咋写'),None)
        if literal is not None:winner=literal
    winner,unclear=panel_result(keys,winner)
    return Decision(values[winner], winner, conflict or unclear)


class InstalledSpeech:
    """Single serial worker, one request at a time. Failure never downloads assets or stalls ASR."""
    def __init__(self, binary=None, timeout=1.2, cooldown=90.0, *, args=(), boot=None):
        self.binary = Path(binary or Path(__file__).resolve().parent / 'bin/apple_listen')
        self.timeout = timeout
        self.args = tuple(args)
        self.boot = boot or timeout
        self.cooldown = cooldown
        self.failed_until = 0.0
        self._pending = threading.Lock()
        self._pool = ThreadPoolExecutor(1, thread_name_prefix='local-speech')
        self._process = None
        self._counter = 0
        self._closed = False
        atexit.register(self.close)

    def submit(self, samples):
        if (self._closed or len(samples)>40*16000 or monotonic()<self.failed_until or
                not os.access(self.binary, os.X_OK) or not self._pending.acquire(False)):
            return None
        try:
            job = self._pool.submit(self._request, samples)
        except RuntimeError:
            self._pending.release()
            return None
        job.add_done_callback(lambda _: self._pending.release())
        return job

    def _line(self, deadline):
        fd = self._process.stdout.fileno()
        line = bytearray()
        while len(line)<65536:
            left = deadline - monotonic()
            if left<=0 or not select.select([fd], [], [], left)[0]:
                raise TimeoutError
            part = os.read(fd,8192)
            if not part:
                raise EOFError
            line.extend(part)
            if b'\n' in part:
                return json.loads(line)
        raise ValueError('oversized response')

    def _request(self, samples):
        try:
            deadline = monotonic()+(self.boot if self._process is None else self.timeout)
            if self._process is None:
                self._process = subprocess.Popen([str(self.binary),*self.args], stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0, close_fds=True)
                if self._line(deadline).get('text') != 'ready':
                    raise ValueError('unavailable')
                os.set_blocking(self._process.stdin.fileno(),False)
            self._counter += 1
            pcm = np.clip(np.rint(samples*32768), -32768,32767).astype('<i2').tobytes()
            data = memoryview((json.dumps(dict(id=self._counter,
                audio=base64.b64encode(pcm).decode('ascii'), hints=[]))+'\n').encode())
            fd = self._process.stdin.fileno()
            while data:
                left = deadline - monotonic()
                if left<=0 or not select.select([], [fd], [], left)[1]:
                    raise TimeoutError
                try:
                    data = data[os.write(fd,data):]
                except BlockingIOError:
                    continue
            result = self._line(deadline)
            if result.get('id')!=self._counter or result.get('error') or not isinstance(result.get('text'),str):
                raise ValueError('unavailable')
            return result['text'].strip()
        except (OSError, EOFError, ValueError, AttributeError, TypeError, subprocess.SubprocessError):
            self.failed_until = monotonic()+self.cooldown
            self._stop()
            return ''

    def _stop(self):
        p,self._process = self._process,None
        if p is None:
            return
        p.stdin.close()
        try:
            p.wait(timeout=.15)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait(timeout=1)
        finally:
            p.stdout.close()

    def close(self):
        if not self._closed:
            self._closed = True
            self._pool.shutdown(wait=True,cancel_futures=True)
            self._stop()
            atexit.unregister(self.close)
