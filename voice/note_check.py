"""Review hints for a user-initiated draft only. Never edit the selected text."""
import re
from copy import copy
from local_asr import course_codes, signature

_CODE = re.compile(r'(?<![a-z])(?:CSCI|ENGR)\s*[1-9]\d{2}(?!\d)', re.I)
_COURSE = re.compile(r'课程|[特课客]号|[讲蒋将][义意]|上课|这节|这门|正门课|课件|概念课|实验报告|这周|这学期|本学期|我在学|课程表|选课|学分课|第.{1,3}[周课讲]|(?:com|ele)[a-z]?\s*\d{3}', re.I)
_TRIPLE = re.compile(r'(?<![\d.])[1-9]\d{2}(?!\d|\.\d)')
_NOT_CODE = re.compile(r'不(?:要|用)(?:给我)?(?:猜|补)|不确定课号|没(?:有)?确定课号|不知道课号|别(?:把.{0,8}当成|猜|补)|不是课号|[不没]确[认定].{0,12}(?:课号|课程编号)|(?:不要|不用|别).{0,15}(?:猜|补上)')
_LOCATION = re.compile(r'(?:课室|教室|房间|宿舍|楼号|门牌|抽屉|包裹|订单|储物柜|桌号|实验室号|手机号|电话|电压|测量(?:值|结果)|温度|第|翻到|金额|用了|花了|公交|坐|编号)(?:为|是|在|大约|大概在|大概|约|到)?$')
_UNIT = re.compile(r'^(?:页|号|室|路|块|秒|分|小时|分钟|门|周|学分|个|天|组|行|列|人|套|份|本|道|题|次|度|字|课时|节课|[兆吉千]字节|兆|[kmg]b\b|公里|转|小时|辆|英尺|毫[符福浮]|[毫微千]?[伏安瓦欧赫米克帕焦法]|公斤|公里|英里|英镑|元|[mkμ]?v\b|[mkg]?(?:hz|w|a|ah|ohm|rpm|mm|cm|km|kg)\b)')

def _possible(line):
    if _NOT_CODE.search(line) or not _COURSE.search(line):return set()
    text=signature(line)
    possible=set()
    for m in _TRIPLE.finditer(text):
        before,after=text[:m.start()],text[m.end():]
        if re.search(r'(?:engr|csci|com)$',before) or not (_LOCATION.search(before) or _UNIT.search(after)):
            possible.add(m.group())
    return possible

def _observed(source, other, digits):
    # The wider window may contain an adjacent lecture. Same digits alone
    # are not a match if they are repeated or clearly belong to another phrase.
    a=signature(source)
    b=signature(other)
    seen=set()
    for code in _CODE.findall(course_codes(other)):
        code=code.upper().replace(' ','')
        key=code[-3:]
        if key not in digits or a.count(key)!=1:continue
        if b.count(key)!=1:
            seen.add('?')
            continue
        if len(a)>13 and len(b)>13:
            left,right=a.split(key,1)
            prev,nxt=b.split(key,1)
            # Exact adjacent words anchor a candidate to the same passage.
            contexts=(left[-12:],right[:12])
            if not any(part[i:i+2] in side for part,side in zip(contexts,(prev[-16:],nxt[:16])) for i in range(len(part)-1)):continue
        seen.add(code)
    return seen
_CONTROL = re.compile(r'(?:暂时先?|先|千万|记住|记得|一定|暂且|现在|请)?(?:不要|不准|先别|不用|可别|不需要|不许|禁止|切勿|勿|别|不可以|不能|暂缓|取消|先不|暂不|等我)(?:帮我|直接|急着|把|给|往|去|再|先|自动|那|替我){0,3}.{0,8}?(?:发|提交|删|推送|改动|购买|订票|付款|转账|提醒|上线|部署|操作|下单|覆盖|执行|上传|转发|通知|动原|改原|放进|写进)')
_IMPORTANT = re.compile(r'别|先不|不必|不能|不用|不要|取消|禁止|不需要|保留|等我|暂时|之前|先给我|给我看|这次不|切勿')
def _portion(samples,row):
    return samples[row['startMs']*16:row['endMs']*16]

def _focused(text):
    plain=re.sub(r'[\W_]+','',text or '')
    m=_CONTROL.search(plain)
    if not m:return ''
    return plain[m.start():m.end()+2]

def _subject_check(asr,samples,row,possible):
    """Give the existing local recognizer only subject names. No course numbers."""
    if not hasattr(asr,'words') or not getattr(asr,'whisper_ready',True):return set()
    from words import Vocabulary
    # Share the loaded weights and their locks. Do not change the live glossary.
    checker=copy(asr)
    checker.words=Vocabulary(['大学计算机与电子工程课程。CSCI、ENGR、讲义、课件、实验报告、教程。'],[],[])
    start=row['startMs']*16
    end=min(start+16*16000,row['endMs']*16+16000)
    alt=checker.transcribe_sync(samples[start:end],preferred_engine='mlx').text
    return _observed(row['text'],alt,possible)

def review_draft(asr,samples,rows):
    """At most three context checks, two long retries, two subject checks and four control checks. Hints only."""
    wide=short=long_checks=subject_checks=0
    for i,row in enumerate(rows):
        line=row['text']
        if not line:continue
        notes=[]
        all_codes=_CODE.findall(course_codes(line))
        if all_codes:
            notes.append('请核对课号的字母和数字。')
        else:
            possible=_possible(line)
            if possible:
                hint='听到了三位数字，未确认课号前缀。'
                if wide<3:
                    wide+=1
                    start=rows[i-1]['startMs'] if i>0 else row['startMs']
                    end=rows[min(i+1,len(rows)-1)]['endMs']
                    left=max(0,min(start*16,row['startMs']*16))
                    limit=max(row['endMs']*16,min(end*16,left+34*16000))
                    try:
                        extra=asr.transcribe_sync(samples[left:limit],preferred_engine='adaptive').text
                        found=_observed(line,extra,possible)
                        if not found and long_checks<2 and getattr(asr,'whisper_ready',True) and len(samples)>limit+2*16000:
                            # Same local model with a larger window. Never synthesize
                            # a prefix from the user's course inventory or another utterance.
                            long_checks+=1
                            second=asr.transcribe_sync(samples[left:left+39*16000],preferred_engine='mlx').text
                            found=_observed(line,second,possible)
                        if not found and subject_checks<2:
                            subject_checks+=1
                            found=_subject_check(asr,samples,row,possible)
                        if len(found)==1 and '?' not in found:hint+='本机复听的另一种听法是 '+next(iter(found))+'。'
                    except (ValueError,RuntimeError,OSError,TimeoutError):pass
                notes.append(hint)
        marked=_focused(line)
        if marked:
            hint='请核对限制条件和操作对象。'
            if short<4 and not row.get('source','').endswith('sensevoice'):
                short+=1
                try:
                    alt=_focused(asr.transcribe_sync(_portion(samples,row),preferred_engine='sensevoice').text)
                    # Only quote an alternative heard in this very interval. Never
                    # join a negative from one engine to a verb from the other.
                    if alt and _IMPORTANT.search(alt) and signature(alt)!=signature(marked):
                        hint+='另一种听法是“'+alt+'”。'
                except (ValueError,RuntimeError,OSError,TimeoutError):pass
            notes.append(hint)
        if notes:row['notes']=notes
