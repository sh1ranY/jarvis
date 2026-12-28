"""Time anchors from existing SRT/VTT cues, never infer a time from the transcript."""
import html
import re

_CLOCK = r'(?:\d{1,3}:)?[0-5]\d:[0-5]\d(?:[.,]\d{1,3})?'
_LINE = re.compile(r'^\s*(' + _CLOCK + r')\s+-->\s+(' + _CLOCK + r')(?:\s+.*)?$')
_TAG = re.compile(r'<(?:/?(?:v|b|u|i|c|lang|ruby|rt)(?:\.[-\w.]+|\s+[^>]{0,96})?|' + _CLOCK + r')>', re.I)

def clock(s):
    t=s.replace(',','.').split(':')
    return (int(t[0])*3600 if len(t)==3 else 0)+int(t[-2])*60+float(t[-1])

def stamp(sec):
    sec=int(sec)
    return f'{sec//3600:02}:{sec//60%60:02}:{sec%60:02}'

def anchors(raw):
    lines=raw.lstrip('\ufeff').replace('\r\n','\n').replace('\r','\n').split('\n')
    out=[]; paragraph=[]; first=last=letters=0; previous=''
    def flush():
        if paragraph:
            out.append('## 视频 '+stamp(first)+' 至 '+stamp(last if last==int(last) else int(last)+1)+'\n\n'+' '.join(paragraph))
            paragraph.clear()
    i=0
    while i<len(lines):
        line=lines[i].strip(); i+=1
        if re.match(r'^(?:NOTE|STYLE|REGION)(?:\s|$)',line):
            while i<len(lines) and lines[i].strip():i+=1
            continue
        m=_LINE.fullmatch(line)
        if not m:continue
        start,end=clock(m[1]),clock(m[2])
        text=[]
        while i<len(lines) and lines[i].strip() and not _LINE.fullmatch(lines[i]):
            s=lines[i].strip()
            if s.isdigit() and i+1<len(lines) and _LINE.fullmatch(lines[i+1]):
                i+=1
                break
            s=html.unescape(_TAG.sub('',s)).strip()
            i+=1
            if s and (not text or text[-1]!=s):text.append(s)
        if not text or end<=start or end-start>1800:continue
        if paragraph and (start-last>6 or start<first or start-first>=55 or letters>=560):
            flush();previous=''
        if not paragraph:first=start;letters=0
        # Some two-line live captions repeat the preceding line.
        if text[0]==previous and start<=last+.6:
            text.pop(0)
        if text:
            previous=text[-1]
            spoken=' '.join(text).lstrip('#').strip()
            if spoken:paragraph.append(spoken);letters+=len(spoken)
        last=max(last,end) if len(paragraph)>1 else end
    flush()
    return '\n\n'.join(out)
