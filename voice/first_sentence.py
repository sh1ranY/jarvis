"""One pending local PCM buffer per session. This object has no output path."""
from contextlib import aclosing
import asyncio
from output_guard import occupied
import re
import time

class FirstSentence:
    def __init__(self):
        self.task=self.timer=None
        self.ticket=self.utt=self.turn=self.line=''
        self.committed=False
        self.credit=0

    def clear(self):
        if self.timer:self.timer.cancel()
        if self.task and not self.task.done():self.task.cancel()
        self.task=self.timer=None
        self.ticket=self.utt=self.turn=self.line=''
        self.committed=False
        self.credit=0

    def start(self,s,m):
        # No fallback, disk, network, output stream, or generic synthesis calls.
        if (self.task or s._closed or s.state!='listening' or not s._soft or
            not s._in_speech or s._unsure or not s.preview.enabled or getattr(getattr(s,"film",None),"key",None) or
            m.get('session')!=s.sid or not s._utt or m.get('utt')!=s._utt or
            s._soft.get('text')!=m.get('source') or occupied('native',s._soft.get('apps') or ()) or
            any(s._soft.get(k) for k in ('direct','uncertain','speechOnly','reentry','mathReading')) or
            s._soft.get('commitMs',0)-32*s._silence<48 or
            not s.hub.sentence_playback or s.hub.settings.get('speechMode')!='dialogue'):
            return
        v=s.hub.speaker
        raw=m.get('line')
        ticket=m.get('ticket')
        if not (v.ready and v.name=='kokoro-yunxi' and v.compact and not v.lock.locked() and
                isinstance(ticket,str) and re.fullmatch('[0-9a-f]{20}',ticket) and
                isinstance(raw,str) and 4<=len(raw)<=76 and raw not in v.lines):
            return
        from dialogue_voice import clear_copy
        normal=clear_copy(raw,mixed=True)
        if not normal or len(normal)>80:return
        self.utt,self.ticket,self.line=s._utt,ticket,raw
        self.started=time.monotonic()
        self.task=asyncio.create_task(render(v,normal))
        soft=s._soft
        if (soft['commitMs']>1024 and soft.get('corroborated') and soft.get('during')=='listening'
                and 2200<=soft.get('speechMs',0)<14500 and not soft.get('reading') and not soft.get('filmKey')
                and not getattr(s.preview,"is_tail",True) and not getattr(s.preview,"follows_other",True)):
            from endpoint_policy import prepared_question
            if prepared_question(soft['text']):
                # Leave three more input frames for a correction. The
                # ordinary commit still rechecks the mic and the turn.
                soft['commitMs']=min(soft['commitMs'],max(896,32*s._silence+96))
        self.timer=asyncio.get_running_loop().call_later(2.2,self.clear)

    def commit(self,utt,blocked):
        if self.task is None:return
        if blocked or self.utt!=utt:
            self.clear()
        else:
            self.committed=True

    def confirm(self,m):
        # A message to prepare cannot authorize playback. Only the ordinary
        # 'say' route after commit can bind the exact same private ticket.
        if self.task is None or self.turn:return
        if (self.committed and m.get('turn') and not m.get('filler') and
            m.get('ticket')==self.ticket and m.get('text')==self.line):
            self.turn=m['turn']
            self.credit=round((time.monotonic()-self.started)*1000)
        else:self.clear()

    def take(self,turn,text,tts):
        if (not self.task or not turn or turn!=self.turn or self.line!=text or
            tts.name!='kokoro-yunxi'):return None,0
        task,self.task=self.task,None
        credit=self.credit
        self.clear()
        return task,credit

async def render(v,prepared):
    try:
        async with asyncio.timeout(1.5):
            async with aclosing(v.chunks(prepared,v.persona)) as parts:
                buf=bytearray()
                async for chunk in parts:
                    if len(buf)+len(chunk)>1_920_000:return
                    buf.extend(chunk)
                if buf and len(buf)%2==0:return bytes(buf)
    except Exception:
        return None

async def use_or_render(task,tts,text,voice,record):
    if task is not None:
        try:pcm=await task
        except asyncio.CancelledError:
            if asyncio.current_task().cancelling():raise
            pcm=None
        if pcm:
            record()
            yield pcm
            return
    async with aclosing(tts.stream(text,voice)) as normal:
        async for buf in normal:yield buf
