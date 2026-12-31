"""Optional text-only pass. Audio arrives entirely in memory over private pipes."""
import base64
import json
import os
from pathlib import Path
import sys

def main():
    # Only a trusted, already installed, pinned local model is eligible.
    model=Path(sys.argv[1])
    if not model.is_absolute() or not (model/'model.safetensors').is_file():return
    for k in ('HF_HUB_OFFLINE','TRANSFORMERS_OFFLINE','HF_HUB_DISABLE_TELEMETRY','DO_NOT_TRACK'):
        os.environ[k]='1'
    os.environ['TOKENIZERS_PARALLELISM']='false'
    output=os.fdopen(os.dup(1),'wb',buffering=0)
    os.dup2(sys.stderr.fileno(),1)
    import numpy as np
    from mlx_audio.stt.utils import load_model
    import mlx.core as mx
    mx.set_cache_limit(150*1024*1024)
    engine=load_model(model)
    # Fixed, public subject vocabulary only. No user text or history
    # reaches the prompt. Only the non-authoritative reading pass sees it.
    fields='普通话对话。常用词有数据库、软件工程、练习库、题库、操作系统、进程、线程、内存、递归函数、哈希表、时域、频域、卷积、采样频率、信号、运算放大器、二极管、放大电路、负反馈、虚短、电感、真空、导热、热量、热传导、光纤、反射、散射、频谱。'
    def read(samples):
        # Match the framing used for comparing recognizers. Pad the edges of
        # quiet utterances rather than clipping words at the VAD boundary.
        active=np.flatnonzero(np.abs(samples)>.006)
        if len(active):
            samples=np.pad(samples,(max(0,3200-int(active[0])),max(0,2700+int(active[-1])+1-len(samples))))
        return engine.generate(samples,system_prompt=fields,language='Chinese',max_tokens=min(134,20+len(samples)//1700),
                         temperature=0,verbose=False).text.strip()
    read(np.zeros(16000,dtype=np.float32))
    output.write(b'{"text":"ready"}\n')
    while True:
        line=sys.stdin.buffer.readline(820000)
        if not line or not line.endswith(b'\n'):return
        packet=json.loads(line)
        buf=base64.b64decode(packet['audio'],validate=True)
        sound=np.frombuffer(buf,dtype='<i2').astype('float32')/32768
        answer=read(sound) if 14400<=len(sound)<=16*16000 and np.max(abs(sound))>.007 else ''
        output.write((json.dumps(dict(id=packet['id'],text=answer if len(answer)<=162 else ''))+'\n').encode())
        del buf,sound,line,packet,answer
if __name__=='__main__':main()
