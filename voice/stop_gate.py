"""Stop-only path for devices that do not report acoustic echo cancellation.
No input on this path can start a request, invoke a tool or wake a session.
"""
from collections import deque
import re,asyncio,time
import numpy as np

def norm(value):
    return re.sub(r'[\s，。？、！,.!?…]+','',str(value or '')).lower()

def stop_words(value):
    return norm(value).replace('听一下','停一下').replace('听下来','停下来').replace('大住','打住')

def is_stop(value,spoken):
    # During playback an isolated 听一下 also asks us to yield the floor.
    # Never reinterpret this homophone as a command in the dialogue path.
    phrase=stop_words(value)
    if not re.fullmatch(r'(?:贾维斯|jarvis)?(?:请|你|先|请你)?(?:停一下|停一停|先停下|停下来|别说了|先别说了|不要说了|等一下|打住|安静一下|暂停一下|停下|住口|stop)',phrase):return False
    core=re.sub(r'^(?:贾维斯|jarvis)?(?:请|你|先|请你)?','',phrase)
    return core not in stop_words(spoken)

class StopOnly:
    def __init__(self):
        self.pre=deque(maxlen=7)
        self.turn=None
        self.task=self.pending=None
        self.generation=0
        self.flush()
    def flush(self):
        self.pre.clear()
        self.parts=[]
        self.quiet=self.voiced=0
        self.peak=0.
        self.block=False
    def reset(self):
        if self.turn is None:return
        self.turn=self.pending=None
        self.generation+=1
        self.flush()
    def push(self,frame,rms,turn):
        if turn!=self.turn:
            self.reset()
            self.turn=turn
        loud=rms>=.012
        if not self.parts and not loud:
            self.pre.append(frame)
            return
        if self.pre:
            self.parts.extend(self.pre)
            self.pre.clear()
        if not self.block:self.parts.append(frame)
        if len(self.parts)>73:self.block=True
        self.peak=max(self.peak,rms)
        if loud:self.voiced+=1
        self.quiet=self.quiet+1 if rms<.007 else 0
        if self.quiet<6:return
        valid=not self.block and self.voiced>=4 and self.peak>=.024
        audio=np.concatenate(self.parts) if valid else None
        self.flush()
        return audio
    def watch(self,session,frame,rms):
        # Do not make a hole in the input while the recognizer is busy. At most
        # one running request and one latest complete near-field segment.
        turn=session._turn
        audio=self.push(frame,rms,turn)
        if audio is None:return
        self.pending=(turn,self.generation,audio)
        if self.task is None or self.task.done():
            self.task=asyncio.create_task(self.check(session))

    async def check(self,session):
        while self.pending is not None:
            turn,generation,audio=self.pending
            self.pending=None
            try:
                async with asyncio.timeout(.85):
                    result=await session.hub.recognize_once(audio,'贾维斯','hey jarvis','sensevoice',None,True)
                if (turn!=session._turn or self.turn!=turn or generation!=self.generation or
                    session._closed or session.state!='speaking' or session.barge_ok or
                    session.hub.settings.get('bargeIn','auto')!='auto' or session._frozen_at):continue
                if is_stop(result.text,''.join(seg['text'] for seg in session._segs)):
                    self.reset()
                    await session._barge_in(time.monotonic(),by='stop')
                    return
            except Exception:
                continue
