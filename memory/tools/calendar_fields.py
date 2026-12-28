"""Extract inert evidence from a single iCalendar invitation, never act on it."""
from datetime import datetime
from hashlib import sha256
import re

LIMIT=1024*1024
FIELDS={"UID","SUMMARY","DTSTART","DTEND","DTSTAMP","RECURRENCE-ID","SEQUENCE","STATUS","RRULE","RDATE","EXDATE","DURATION"}
PROTECTED=re.compile(r"密码|验证码|口令|密钥|会议号|邀请码|pass(?:code|word)|secret|token|access.?code|login|otp|security.?code|one.time|\bPIN\b",re.I)

def date(field):
    key,value=field
    if not value or not re.fullmatch(r"\d{8}(?:T\d{6}Z?)?",value):
        raise ValueError("unknown calendar date")
    day=len(value)==8
    d=datetime.strptime(value.removesuffix("Z"),"%Y%m%d" if day else "%Y%m%dT%H%M%S")
    rendered=d.strftime("%Y-%m-%d" if day else "%Y-%m-%d %H:%M:%S")
    zone=re.search(r'(?:^|;)TZID="?([A-Za-z0-9/_ +.-]{1,70})"?(?:;|$)',key,re.I)
    return rendered+(" 全天" if day else " UTC" if value.endswith("Z") else " "+zone[1] if zone else " 时区未注明")

def read_calendar(file):
    with open(file,"rb") as f:
        raw=f.read(LIMIT+1)
    return parse_calendar(raw)


def parse_calendar(raw):
    if len(raw)>LIMIT:raise ValueError("calendar size")
    # Unfold UTF-8 at the byte level. No URI dereferencing, alarm execution or external attachments.
    text=re.sub(rb'\r?\n[ \t]',b'',raw).decode("utf-8-sig")
    stack,events=[],[]
    method=""
    for line in text.splitlines():
        if not line.strip():continue
        if len(line)>65536:raise ValueError("calendar line")
        k,sep,v=line.partition(":")
        name=k.split(";")[0].upper()
        if not sep:raise ValueError("calendar syntax")
        if name=="BEGIN":
            stack.append(v.upper())
            if len(stack)>12:raise ValueError("calendar nesting")
            if stack==["VCALENDAR","VEVENT"]:events.append({})
        elif name=="END":
            if not stack or stack.pop()!=v.upper():raise ValueError("calendar nesting")
        elif stack==["VCALENDAR"] and name=="METHOD":
            method=v.strip().upper()
        elif stack==["VCALENDAR","VEVENT"] and name in FIELDS:
            if name in events[-1] and name not in {"EXDATE","RDATE"}:raise ValueError("calendar ambiguity")
            events[-1][name]=(k,v.strip())
    if stack or len(events)!=1 or method not in ["","CANCEL","PUBLISH","REQUEST"]:
        raise ValueError("not a single invitation")
    e=events[0]
    def value(k):return e.get(k,("",""))[1]
    status=value("STATUS").upper()
    canceled=method=="CANCEL" or status=="CANCELLED"
    if status not in {"","CANCELLED","CONFIRMED","TENTATIVE"}:raise ValueError("unknown status")
    if not value("UID") or len(value("UID"))>1024:raise ValueError("calendar id")
    if not re.fullmatch(r"\d{1,9}",value("SEQUENCE") or "0"):raise ValueError("calendar sequence")
    if value("DTSTAMP"):
        if not value("DTSTAMP").endswith("Z"):raise ValueError("calendar revision")
        date(e["DTSTAMP"])
    if not canceled and not value("DTSTART"):raise ValueError("no event time")
    title=re.sub(r'(?:[a-z]+://|www\.|mailto:)\S+|\S+@\S+|\d[\d -]{6,}\d','',value("SUMMARY"),flags=re.I)
    title=re.sub(r'\\[nN]|[\r\n\t<>［］\[\]{}]',' ',title).replace(r'\,',',').replace(r'\;',';').strip()
    if PROTECTED.search(title):title=""
    recurrence=date(e["RECURRENCE-ID"]) if "RECURRENCE-ID" in e else ""
    uid=sha256((value("UID")+"\0"+recurrence).encode()).hexdigest()
    raw_sequence=int(value("SEQUENCE") or "0")
    info={"key":uid,"sequence":raw_sequence,"revision":value("DTSTAMP"),"canceled":canceled}
    lines=["邮件日历邀请"+("（已取消）" if canceled else "（暂定）" if status=="TENTATIVE" else "（仅作邀请记录，出席未核实）")]
    if title:lines.append("主题 "+title[:150])
    if recurrence:lines.append("单次例外 "+recurrence)
    if "DTSTART" in e and not canceled:lines.append("开始 "+date(e["DTSTART"]))
    if "DTEND" in e and not canceled:lines.append("结束（不含） "+date(e["DTEND"]))
    if any(x in e for x in ("RRULE","EXDATE","RDATE")):lines.append("重复安排，未推算后续各次时间，请查原邀请。")
    return {"text":"\n".join(lines),"pages":None,"event":info}
