"""Short, local neural answers. Bounded CPU work. No network or audio files."""
from __future__ import annotations
import asyncio
from concurrent.futures import ThreadPoolExecutor
import math
import os
from pathlib import Path
import re
import time
import unicodedata
import numpy as np

VOICES = {'dialogue':'chaowen', 'light':'xiao_ya'}
# Read isolated option letters. Never silently delete a letter, sign, unit or English word.
LETTERS = dict(zip('ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  '诶 比 西 迪 伊 艾弗 吉 艾尺 爱 杰 开 艾欧 艾姆 恩 欧 披 丘 阿尔 艾斯 提 优 维 达不溜 艾克斯 歪 泽德'.split()))
TERMS = {'HZ':'赫兹','KHZ':'千赫兹','MHZ':'兆赫兹','GHZ':'吉赫兹','MS':'毫秒',
         'MB':'兆字节','GB':'吉字节','KB':'千字节','JARVIS':'贾维斯',
         'CSCI':'西艾斯西艾','ENGR':'伊恩吉阿','JOIN':'连接','INNER':'内','LEFT':'左','RIGHT':'右',
         'WHERE':'筛选条件','SQL':'艾斯丘艾欧','UML':'优艾姆艾欧','AI':'诶爱','PDF':'披迪艾弗',
         'WIKI':'维基','MAC':'麦克','PPT':'幻灯片','API':'诶披爱','LLM':'大语言模型',
         'NULL':'空值','WIFI':'无线网'}
# Only a small set of unambiguous polyphones is normalized in the spoken copy.
READINGS = [('重新','崇新'),('重复','崇复'),('重试','崇试'),('重来','崇来'),
            ('重播','崇播'),('银行','银航'),('两行','两航'),('每行','每航'),
            ('行数','航数'),('行列','航列'),('音乐','音月'),('乐曲','月曲'),
            ('曲线','取线'),('调出','掉出'),('调整','条整'),('向量','向亮'),
            ('重量','重亮'),('变量','变亮'),('测量','测良'),('倒数','到数'),
            ('长度','常度'),('长按','常按'),('时间长','时间常'),('角色','绝色'),
            ('相位','像位'),('记录','纪录')]
def pronunciation(text,*,contextual=False):
    text=unicodedata.normalize('NFKC',text).strip()
    if not text or len(text)>330 or re.search(r'<\s*/?[a-zA-Z][^>]{0,200}>',text):return None
    text=re.sub(r'(?<=\d)[.](?=\d)', '点',text)
    text=re.sub(r'(\d+(?:点\d+)?)%',r'百分之\1',text)
    text=re.sub(r'(?<=[0-9])\s*[xX×*]\s*(?=\d)','乘以',text)
    text=re.sub(r'(?<=\d)\s*[-−]\s*(?=\d)','减',text)
    text=re.sub(r'[-−](?=\d)','负',text)
    text=re.sub(r'(?<=\d)\s*/\s*(?=\d)','除以',text)
    text=re.sub(r'(?<=\d)\s*[sS](?![a-zA-Z])','秒',text)
    text=re.sub(r'(?<=\d)\s*dB','分贝',text)
    text=re.sub(r'(?<=\d)\s*°C','摄氏度',text)
    if not contextual:text=re.sub(r'(?<=第)([一二三四五六七八九十百零\d]+)行',r'\1航',text)
    text=text.replace('>=','大于等于').replace('<=','小于等于')
    text=text.translate(str.maketrans({'≥':'大于等于','≤':'小于等于','>':'大于','<':'小于',
        '→':'到','=':'等于','≈':'约等于','π':'派','Ω':'欧姆','×':'乘以','÷':'除以','+':'加','%':'百分比'}))
    if contextual:
        # The generative voice already disambiguates Chinese homographs. Do not give it
        # the pronunciation workarounds required by the older single-character lexicon.
        text=re.sub(r'(?<![a-zA-Z])(CSCI|ENGR)\s*(\d{3})(?!\d)',lambda m:TERMS[m[1]]+''.join('零一二三四五六七八九'[int(d)] for d in m[2]),text)
        text=re.sub(r'(?<=[0-9])\s*(kHz|MHz|GHz|Hz|ms|MB|GB|KB)(?![a-zA-Z])',lambda m:TERMS[m[1].upper()],text,flags=re.I)
        text=re.sub('[“”‘’「」《》【】"\']','',text)
        return text if re.fullmatch(r'[\u4e00-\u9fff\sa-zA-Z0-9,.!?。！？、，:：;；()\-]+',text) else None
    def word(m):
        w=m[0].upper()
        if w in TERMS:return TERMS[w]
        if len(w)<=6 and (len(w)==1 or m[0].isupper()):return ''.join(LETTERS[c] for c in w)
        return m[0]
    text=re.sub('[a-zA-Z]+',word,text)
    for a,b in READINGS:text=text.replace(a,b)
    text=re.sub(r'(?<=[一二三四五六七八九十百千两\d])行(?=数据|记录|表格|[,。 ]|$)','航',text)
    text=re.sub(r'[\s“”‘’「」《》【】()"\'\[\]]','',text)
    text=text.replace(':','，').replace(';','，').replace('、','，')
    text=re.sub(r'[,，]{1,}','，',text)
    text=re.sub(r'[。,.，、!！?？]+$',lambda m:'？' if '?' in m[0] or '？' in m[0] else '。',text)
    return text if re.fullmatch(r'[\u4e00-\u9fff0-9,.!?。！？，]+',text) else None

def clear_copy(line,*,mixed=False):
    """Mixed sentences keep English boundaries until the offline pronunciation pass."""
    raw=unicodedata.normalize('NFKC',line)
    # Keep the scope of a spoken formula. Parenthetical asides otherwise
    # need natural pauses so the label does not run into the last word.
    if '(' in raw or ')' in raw:
        if raw.count('(')!=raw.count(')'):return None
        if re.search(r'[+−*/÷×=^]|\b\d+\s*\(|\)\s*\d',raw):
            raw=raw.replace('(','左括号').replace(')','右括号')
            raw=raw.replace('*','乘以').replace('/','除以')
            raw=re.sub(r'(?<=[数字号\d])\s*[-−]\s*(?=左括号|\d)','减',raw)
        else:
            raw=re.sub(r'[\(\)]','，',raw).strip('，')
            raw=re.sub('，+(?=[。！？!?])','',raw)
    # Lowercase statistical sigma, not the summation operator or a capital.
    raw=re.sub(r'(?<=[0-9一二三四五六七八九十])σ(?![a-zA-Z0-9])','西格玛',raw)
    raw=re.sub(r'(?<=\d)\s*kΩ','千欧姆',raw,flags=re.I)
    raw=re.sub(r'(?<=\d)\s*(?:μ|u)F','微法',raw,flags=re.I)
    raw=re.sub(r'(?<=\d)\s*nF','纳法',raw,flags=re.I)
    raw=re.sub(r'(?<=\d)\s*mA','毫安',raw,flags=re.I)
    raw=re.sub(r'(?<=\d)\s*(V|A)(?![a-zA-Z])',lambda m:'伏' if m[1]=='V' else '安',raw)
    raw=re.sub(r'(?<=\d)\s*°(?!C)','度',raw)
    s=pronunciation(re.sub(r'(?<=\S)\s+[-—]\s+(?=\S)','，',raw),contextual=True)
    if not s:return None
    # A decimal tail is read digit by digit. Leave clock times like 8点25分
    # alone, and finish expanding units before the final digit stops being ASCII.
    numbers=iter(re.findall(r'(?<=\d)([.点])\d+',unicodedata.normalize('NFKC',raw)))
    def fraction(m):
        if next(numbers,'点')!='.':return m[0]
        return '点'+m[1].translate(str.maketrans('0123456789','零一二三四五六七八九'))
    s=re.sub(r'(?<=\d)点([0-9]+)',fraction,s)
    def letters(m):
        word=m[0]
        if word.upper() in TERMS:return TERMS[word.upper()]
        if len(word)<=6 and (word.isupper() or len(word)==1):
            return ''.join(LETTERS[c] for c in word.upper())
        return word
    s=re.sub('[a-zA-Z]+',letters,s)
    # In tables, the classifier uses háng; 出行、行走、执行 remain unchanged.
    s=re.sub(r'((?:第)?[好几零两一二三四五六七八九十百千\d]+|每一?|哪一?|哪些|各|这几?|那几?)行(?=[数据记录表列文是的能需要中和,。]|$)',r'\1航',s)
    s=s.replace('多行查询','多航查询').replace('行列式','航列式')
    if mixed:
        s=re.sub(r'(?<![A-Za-z])\s+|\s+(?![A-Za-z])','',re.sub(r'\s+',' ',s))
    else:s=re.sub(r'\s+','',s)
    s=re.sub(r'[,，;；:：、]+','，',s)
    s=re.sub(r'[，。!！?？]+$',lambda m:'？' if '?' in m[0] or '？' in m[0] else '。',s)
    pattern=r'[\u4e00-\u9fffa-zA-Z 0-9,.!?。！？，]+' if mixed else r'[\u4e00-\u9fff0-9,.!?。！？，]+'
    if not re.fullmatch(pattern,s) or not re.search(r'[\u4e00-\u9fff\d]',s):return None
    return s if s[-1] in '。.!?！？' else s+'。'

def shape(samples,hz):
    a=np.asarray(samples,dtype=np.float32)
    if a.size<hz//12 or a.size>hz*60 or not np.isfinite(a).all():raise ValueError('invalid output')
    # Avoid dropping fricatives. Keep at least 35 ms either side of detectable speech.
    peak=float(np.max(np.abs(a)))
    if peak<.012:raise ValueError('silent output')
    where=np.flatnonzero(np.abs(a)>min(.006,peak*.012))
    a=a[max(0,int(where[0])-int(.035*hz)):int(where[-1])+int(.065*hz)]
    if hz!=24000:
        from scipy.signal import resample_poly
        divisor=math.gcd(hz,24000)
        a=resample_poly(a,24000//divisor,hz//divisor)
    a*=min(1.45,.92/(float(np.max(np.abs(a)))+.0001))
    return (a*32767).clip(-32767,32767).astype('<i2').tobytes()

class LocalNeural:
    """All sessions share one serial execution lane. A timed-out job holds its slot
    until native inference exits. No stale audio can be delivered to the next turn."""
    def __init__(self,fallback,root=None):
        self.fallback=fallback
        self.root=Path(root or os.environ.get('JARVIS_SPOKEN_MODELS') or Path(__file__).with_name('models'))
        self.pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='spoken')
        self.slot=asyncio.Semaphore(1)
        self.cache={}
        self.failed={}
        self.warming=set()

    def load(self,mode):
        if mode in self.cache:return self.cache[mode]
        home=self.root/('vits-piper-zh_CN-'+VOICES[mode]+'-medium')
        model=home/('zh_CN-'+VOICES[mode]+'-medium.onnx')
        if not model.is_file():raise OSError('no neural voice')
        import sherpa_onnx as sh
        lex=home/'lexicon.txt'
        keys=frozenset(line.split(' ',1)[0] for line in lex.read_text().splitlines())
        voice=sh.OfflineTtsVitsModelConfig(model=str(model),tokens=str(home/'tokens.txt'),lexicon=str(lex),
              noise_scale=.53,noise_scale_w=.48)
        cfg=sh.OfflineTtsConfig(model=sh.OfflineTtsModelConfig(vits=voice,num_threads=4,provider='cpu'),
              rule_fsts=','.join(str(home/k) for k in ['phone.fst','date.fst','number.fst']),
              max_num_sentences=1,silence_scale=.28)
        if not cfg.validate():raise ValueError('neural voice config')
        pair=(sh.OfflineTts(cfg),keys)
        self.cache[mode]=pair
        return pair

    def synthesize(self,mode,text):
        engine,keys=self.load(mode)
        if any(c not in keys for c in text if '\u4e00'<=c<='\u9fff'):return None
        audio=engine.generate(text,sid=0,speed=1.045 if mode=='dialogue' else 1.035)
        return shape(audio.samples,audio.sample_rate)

    async def render(self,mode,raw):
        spoken=pronunciation(raw)
        if not spoken or time.monotonic()<self.failed.get(mode,0):return None
        try:
            async with asyncio.timeout(3 if len(spoken)<120 else 7):
                await self.slot.acquire()
                job=asyncio.get_running_loop().run_in_executor(self.pool,self.synthesize,mode,spoken)
                def done(f):
                    self.slot.release()
                    if not f.cancelled():f.exception()
                job.add_done_callback(done)
                return await asyncio.shield(job)
        except Exception:
            self.failed[mode]=time.monotonic()+20
            return None
    async def warm(self,mode):
        if mode not in VOICES or mode in self.cache or mode in self.warming:return
        self.warming.add(mode)
        try:await self.render(mode,'在听。')
        finally:self.warming.discard(mode)

class DialogueTTS:
    def __init__(self,neural,mode):
        self.neural=neural
        self.mode=mode
        self.name='piper-'+VOICES[mode]
    async def stream(self,text,voice):
        pcm=await self.neural.render(self.mode,text)
        if pcm:
            yield pcm
        else:
            # Unknown foreign words, missing models, and failed inference: preserve the full sentence.
            self.name=self.neural.fallback.name
            async for chunk in self.neural.fallback.stream(text,voice):yield chunk
