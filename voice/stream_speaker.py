"""Isolated offline MLX speech generator. stdin is JSONL, stdout is framed PCM.
Reads user-supplied local weights. Does not open the microphone or store conversations.
"""
import os,sys,struct,threading,queue,json,re
from pathlib import Path
# The protocol owns stdout only in the worker process. Importing the module
# for inspection must not change its caller's environment or descriptors.
def configure():
    global sink, load_model, mx, np
    for key in ('HF_HUB_OFFLINE','TRANSFORMERS_OFFLINE','HF_HUB_DISABLE_TELEMETRY','DO_NOT_TRACK'):
        os.environ[key]='1'
    os.environ['TOKENIZERS_PARALLELISM']='false'
    sink=os.fdopen(os.dup(1),'wb',buffering=0)
    os.dup2(sys.stderr.fileno(),1)
    from mlx_audio.tts.utils import load_model
    import mlx.core as mx
    import numpy as np

def packet(data=b'',status=0):
    buf=memoryview(struct.pack('>i',status or len(data))+data)
    while buf:buf=buf[sink.write(buf):]

class Work:
    def __init__(self):
        self.jobs=queue.Queue(2)
        self.latest=0
    def listen(self):
        for line in sys.stdin.buffer:
            if len(line)>4096:break
            raw=json.loads(line)
            self.latest+=1
            if raw is not None:self.jobs.put((self.latest,raw))
        self.latest+=1
        self.jobs.put(None)

def audio(m,text,voice,stop):
    # Distinct, deterministic synthesis of each complete sentence. Do not condition
    # on user audio or on the previous request, even when it was interrupted.
    mx.random.seed(2714)
    limit=min(650,32+5*len(text))
    total=0
    for result in m.generate(text=text,voice=voice,lang_code='chinese',temperature=.35,
               max_tokens=limit,stream=True,streaming_interval=.32):
        if stop():return
        mx.eval(result.audio)
        x=np.asarray(result.audio).reshape(-1)
        if not x.size:continue
        if result.sample_rate!=24000 or not np.isfinite(x).all():raise ValueError()
        total+=len(x)
        if total>limit*1920:raise ValueError()
        yield np.clip(x*31400,-32767,32767).astype('<i2').tobytes()

def local_voice(m,text,voice,stop):
    # Generate one whole sentence before any part reaches the player.
    # A non-autoregressive acoustic model cannot get stuck on the first token.
    from dialogue_voice import shape
    folder=Path(os.environ['JARVIS_SPOKEN_MODELS'])/'Kokoro-82M-bf16'
    path=folder/'voices'/('zm_'+voice+'.safetensors')
    if not path.is_file():raise FileNotFoundError()
    chunks=[]
    if re.search('[a-zA-Z]',text):
        from dual_pronunciation import render
        speech=render(m,text,str(path),1.055)
    else:
        speech=m.generate(text=text,lang_code='z',speed=1.055,voice=str(path))
    for frame in speech:
        if stop():return
        if frame.sample_rate!=24000:raise ValueError()
        mx.eval(frame.audio)
        chunks.append(np.asarray(frame.audio).copy().reshape(-1))
    if not chunks or stop():return
    data=shape(np.concatenate(chunks),24000)
    # Do not publish a truncated paragraph or a failed synthesis.
    if len(data)<48*max(105,53*len(text)) or len(data)>48*(1200+len(text)*1050):raise ValueError('duration')
    for start in range(0,len(data),96000):
        if stop():return
        yield data[start:start+96000]

def run():
    if not os.environ.get('JARVIS_SPOKEN_MODELS'):raise ValueError('Set a local models directory')
    persona=os.environ.get('JARVIS_SPEAKER','yunxi')
    if persona not in ('yunxi','yunjian','ryan'):raise ValueError('voice')
    compact=persona!='ryan'
    folder=Path(os.environ['JARVIS_SPOKEN_MODELS'])/('Kokoro-82M-bf16' if compact else 'Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit')
    if not (folder/('kokoro-v1_0.safetensors' if compact else 'model.safetensors')).is_file():raise FileNotFoundError('local voice')
    speak=local_voice if compact else audio
    w=Work()
    threading.Thread(target=w.listen,daemon=True).start()
    model=load_model(str(folder))
    mx.set_cache_limit(240*1024*1024)
    def warm(net):
        for _ in speak(net,'这是本机的语音预热。',persona,lambda:False):pass
    if compact and os.getenv('JARVIS_STATIC_SPEECH','1')=='1':
        try:
            from acoustic import Speaker
            model=Speaker(model)
            warm(model)
        except Exception:
            # The stock renderer is always available for other MLX versions.
            print('Static voice adapter unavailable. Reloading original layers.',file=sys.stderr)
            model=load_model(str(folder))
            warm(model)
    else:warm(model)
    if compact:
        try:
            from dual_pronunciation import dictionary
            dictionary()
        except (ImportError,ValueError,OSError):pass
    from dual_pronunciation import Unspoken
    packet(status=-8)
    while (job:=w.jobs.get()) is not None:
        n,raw=job
        try:
            text,voice=raw
            if voice!=persona or not 1<=len(text)<=210 or re.search(r'[\x00-\x1f<>]',text):raise ValueError()
            for b in speak(model,text,voice,lambda:n!=w.latest):packet(b)
        except Unspoken:
            packet(status=-2)
            continue
        except (OSError,BrokenPipeError):break
        except Exception:
            packet(status=-1)
            continue
        packet()
if __name__=='__main__':
    configure()
    run()
