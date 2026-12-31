"""Short, complete local lines. Never persist microphone audio, arbitrary answers or their hashes."""
from __future__ import annotations
import asyncio
from contextlib import suppress
import os
import re
import struct
import hashlib
import json
from pathlib import Path

# Generated offline from constant UI copy; only exact voice, phrase AND profile matches are usable.
# These strings are not a list of commands. The gateway alone picks the verified result.
LINES=(
    '数据板打开了。','学习已调出。','今天已调出。','接下来已调出。','注意力去向已调出。','收起来了。',
    '这是你的学习进度。','这是今天的安排。','这是接下来的安排。','这是最近的时间分配。',
    '这是知识库目录。','这是 Wiki 目录。','打开了。','面板没打开，请再试一下。',
    '我先比对文件的大小和修改时间。','资料是在这台电脑上切分的。','我会先看文件有没有变化。',
    '新资料先在本机建立索引。','这是最近更新的资料。','我在听。','我能听到。','我在。','我听得见。',
    '我没听准。你要打开什么？','这句没听准，我还没操作。请再说一遍。',
    '找到了。','找到了几份，你想打开哪一份？','没有找到匹配的文件。','已经在访达里选中了。',
    '文件打开了。','已切到这个应用。','已经在前台了。','已打开计算器。','已打开访达。','已打开日历。',
    '已打开备忘录。','已打开浏览器。','请在屏幕上确认。','请在屏幕上选一个。','已取消。','窗口已经变了，我没有点击。',
    '内容有变化，才需要重新切分。','我尽量保留标题、段落和完整的句子。','仅凭索引记录，我无法确认代码作者。',
    '计算器打开了。','已经打开计算器了。','我找到了，你可以看一下。','这是当前窗口里可以操作的控件。','我没找到这个按钮。','请再说一次文件名。',
    '我会结合称呼、对话上下文和其他应用的收音状态来判断。','拿不准时，我会尽量保持安静。',
    '我查一下。','我看一下。','我找一下。','我看一眼。','我记一下。','好，我出声了。'
)

def digest(data):
    return hashlib.sha256(data).hexdigest()

# Only trusted UI and lesson strings. Content, answers and dynamic numbers
# (including a map route, grades or messages) never enter this directory.
UI_LINES=tuple(dict.fromkeys(tuple(t for t in LINES if t not in {
    '我查一下。','我看一下。','我找一下。','我看一眼。','我记一下。'
})+(
    '蓝线一秒振动三次。','先看上方的三个参与者。','每条竖虚线都是一条生命线。',
    '小林的编号是十七。','先找右上角的加号。','电容一开始没有电荷。','开始时电容上没有电压。',
    '这条路线从南门出发。','请填好两个地点，再点规划。','地点会发给苹果地图。',
    '练习库已打开。','练习库需要登录。','登录后会回到你选的课程。','请先在练习库登录。',
    '这道例题只在本机练习。','题目已经换了。','回到对话了。','这一处已经标出来了。',
    '已收起标记。','已收起图示。','已切到实时男声。','语音已暂停。','已标出放大按钮。',
)))
UI_PROFILE='kokoro-yunxi-1055-v1'
SAMPLE_BYTES=48 # mono signed 16-bit, 24 kHz, milliseconds

def read_verified(root,entries,allowed):
    for line in allowed:
        row=entries.get(line)
        if not isinstance(row,dict):continue
        asset=root/(digest(line.encode())[:20]+'.pcm')
        try:
            if asset.is_symlink() or not asset.is_file() or not 4800<=asset.stat().st_size<=SAMPLE_BYTES*7500:continue
            pcm=asset.read_bytes()
            if len(pcm)%2==0 and row.get('hash')==digest(pcm):yield line,pcm
        except OSError:continue

def offline_lines(root):
    if not root:return {}
    path=Path(root)/UI_PROFILE
    try:
        index=path/'index.json'
        if path.is_symlink() or index.is_symlink() or not index.is_file() or index.stat().st_size>90000:return {}
        manifest=json.loads(index.read_bytes())
        if manifest['profile']==UI_PROFILE and manifest['sampleRate']==24000:
            return dict(read_verified(path,manifest['lines'],UI_LINES))
    except (OSError,KeyError,ValueError,TypeError,AttributeError):pass
    return {}

class VoiceLines:
    """Load a bounded, static asset set once. Corrupt or stale audio falls back to synthesis."""
    def __init__(self, voices=None, base=None):
        self.profile=None
        self.lines={}
        if not voices or not base:return
        root=Path(base)
        try:
            index=root/'index.json'
            if index.is_symlink() or not index.is_file() or index.stat().st_size>2_000_000:return
            manifest=json.loads(index.read_text())
            voice=manifest['voice']
            key=voice.get('voiceId')
            if not isinstance(key, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', key):return
            if manifest.get('sampleRate')!=24000:return
            profile=Path(voices)/(key+'.voice.json')
            if profile.is_symlink() or not profile.is_file() or profile.stat().st_size>2_000_000:return
            if digest(profile.read_bytes())!=manifest.get('source'):return
            entries=manifest['lines']
            if not isinstance(entries,dict):return
            self.profile=voice
            self.lines=dict(read_verified(root,entries,LINES))
        except (OSError,KeyError,ValueError,TypeError,AttributeError):return

    def lookup(self,text,voice):
        if self.profile and self.profile==voice:
            return self.lines.get(text)



class ResidentSpeech:
    """One private pipe per hub, at most one request in flight. No utterance on argv."""
    def __init__(self, binary=None):
        self.lock=asyncio.Lock()
        self.path=binary or Path(__file__).with_name('bin')/'system_speech'
        self.child=None
        self.timer=None
        self.fail_until=0.

    def release(self):
        if self.timer:self.timer.cancel()
        self.timer=None
        child,self.child=self.child,None
        if child is None:return
        with suppress(OSError,RuntimeError):
            child.stdin.close()
        if child.returncode is None:
            with suppress(ProcessLookupError):
                child.kill()  # Only our stateless PCM helper. Never leave a stalled pipe alive.
        return asyncio.create_task(child.wait())

    async def close(self):
        pending=self.release()
        if pending:await pending

    async def warm(self):
        if self.child is None and not self.lock.locked():
            await self.render('在。',200)

    async def render(self,text,rate):
        loop=asyncio.get_running_loop()
        if not text or len(text.encode())>4608 or not 140<=rate<=230:return None
        async with self.lock:
            if loop.time()<self.fail_until:return None
            if self.timer:self.timer.cancel()
            try:
                async with asyncio.timeout(4):
                    if not self.child or self.child.returncode is not None:
                        self.child=await asyncio.create_subprocess_exec(str(self.path),
                            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                            stderr=asyncio.subprocess.DEVNULL,
                            env={'HOME':os.path.expanduser('~'),'PATH':'/bin:/usr/bin','LANG':'zh_CN.UTF-8'})
                    p=self.child
                    line=json.dumps({'text':text,'rate':rate},ensure_ascii=False)+'\n'
                    p.stdin.write(line.encode())
                    await p.stdin.drain()
                    hz,n=struct.unpack('<II',await p.stdout.readexactly(8))
                    if not 8000<=hz<=48000 or n%2 or not 1200<=n<=120*hz:raise ValueError()
                    raw=await p.stdout.readexactly(n)
                    import numpy as np
                    from audio_engine import resample_pcm16
                    samples=np.frombuffer(raw,'<i2')
                    if max(int(samples.max()),-int(samples.min()))<300:raise ValueError()
                    self.timer=loop.call_later(100,self.release)
                    return resample_pcm16(samples,hz,24000).tobytes()
            except asyncio.CancelledError:
                await self.close()
                raise
            except (OSError,ImportError,asyncio.IncompleteReadError,RuntimeError,ValueError):
                self.fail_until=loop.time()+30
                await self.close()
                return None
