"""Opt-in, finite dictation. Caller chooses the end. Never starts a chat or a task."""
import re
from typing import NamedTuple
import numpy as np

RATE = 16_000
FRAME = 512
MAX_TIME = 180

class Span(NamedTuple):
    start: int
    end: int
    hard: bool

def split_note(samples, vad):
    """Partition the input exactly. Prefer a real pause near each 11 s mark."""
    n = len(samples)
    if samples.ndim != 1 or n < RATE // 4 or n > RATE * MAX_TIME or not np.all(np.isfinite(samples)):
        raise ValueError("one 16 kHz mono note expected")
    if n <= 15*RATE:
        return [Span(0, n, False)]
    state = vad.create_state() if vad is not None else None
    frames = (n+FRAME-1)//FRAME
    power = np.sqrt(np.mean(np.pad(samples,(0,frames*FRAME-n)).reshape((-1,FRAME))**2,axis=1))
    threshold = min(.015,max(.002,1.9*np.percentile(power,12)))
    # The recurrent VAD tends to ring after the end of a word. A sustained
    # near-floor interval can still be a good place to split.
    floor = max(.0009,min(.008,1.18*np.percentile(power,6)))
    silence = power<=threshold
    if state:
        for k in range(frames):
            prob = state.step_512(samples[k*FRAME:(k+1)*FRAME])
            silence[k] = power[k] <= floor or (prob<.18 and (power[k]<=threshold or power[k]<.012))
    # End both sides of a pause away from a phoneme transition. Never feed a
    # decoder overlapping audio or remove repeated words on the speaker's behalf.
    changes = np.diff(np.r_[False,silence,False].astype(np.int8))
    pauses = [(int(a+b)*FRAME//2,int(b-a)) for a,b in zip(np.flatnonzero(changes==1),np.flatnonzero(changes==-1)) if b-a>=4]
    start = 0
    spans = []
    while n-start > 15*RATE:
        lower = start+6*RATE
        upper = min(n-4*RATE,start+14*RATE)
        target = min(start+11*RATE,(start+n)//2 if n-start<21*RATE else n)
        best = max(((min(length,14)*.33-abs(pos-target)/RATE,pos) for pos,length in pauses if lower<=pos<=upper),default=None)
        if best is None:
            # A pause longer than the target window may have its midpoint
            # outside it. Cut well inside that interval, not at its edge.
            for position,length in pauses:
                a,b = position-length*FRAME//2+2*FRAME,position+length*FRAME//2-2*FRAME
                if a<=target<=b:
                    best = (0,target)
                    break
        hard = best is None
        if best:
            end = best[1]
        else:
            # No reliable pause. Pick the quietest boundary and mark both sides for review.
            a,b = max(lower,target-2*RATE)//FRAME,min(upper,target+2*RATE)//FRAME
            end = (a+int(np.argmin(power[a:b])))*FRAME+FRAME//2
        spans.append(Span(start,end,hard))
        start=end
    spans.append(Span(start,n,False))
    return spans

def transcribe_note(model, samples, engine='adaptive'):
    spans = split_note(samples,getattr(model,'_vad_guard',None))
    rows=[]
    pieces=[]
    adjacent=False
    for start,end,hard in spans:
        portion=samples[start:end]
        quiet=float(np.max(np.abs(portion)))<.001
        if quiet:
            text='';model_flag=False;source='silence'
        else:
            try:
                result=model.transcribe_sync(portion,preferred_engine=engine)
                text=result.text.strip()
                model_flag=bool(result.uncertain)
                source=result.engine
            except (RuntimeError,ValueError,TimeoutError,OSError):
                text='';model_flag=True;source='unreadable'
        if len(text)>800:
            text='';model_flag=True;source='unreadable'
        uncertain=bool(not quiet and (hard or adjacent or model_flag or not text))
        rows.append(dict(startMs=round(start*1000/RATE),endMs=round(end*1000/RATE),
                         text=text,source=source,uncertain=uncertain,hard=hard))
        if text:
            if pieces and not adjacent and not re.search(r'[。！？；、，,.?!:：]$',pieces[-1]):
                pieces.append('\n')
            pieces.append(text)
        adjacent=hard
    return dict(text=''.join(pieces),segments=rows,uncertain=any(r['uncertain'] for r in rows))
