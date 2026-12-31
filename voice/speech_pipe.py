"""Packetised MLX speech. Keep onset below a sentence while preserving PCM continuity."""
import os,asyncio,struct,json,re,time
from pathlib import Path
from contextlib import aclosing
import numpy as np

class SafeLead:
    """At most 55 ms of detected quiet ahead of the first voice onset.
    Keep the last 210 ms until EOF. Trim only verified quiet at the edges.
    """
    def __init__(self):
        self.parts=bytearray()
        self.total=0
        self.started=False
        self.audible=False
        self.emitted=False
    def push(self,b):
        self.total+=len(b)
        if self.total>48*54000 or not b or len(b)%2:raise ValueError()
        self.parts.extend(b)
        if not self.audible:
            x=np.frombuffer(b,'<i2').astype(np.int32)
            sound=np.flatnonzero(abs(x)>105)
            if sound.size:
                self.audible=True
                onset=len(self.parts)-len(b)+int(sound[0])*2
                del self.parts[:max(0,onset-48*55)]
            elif self.total>48*1800:raise ValueError('silence')
        if not self.audible:return
        if len(self.parts)<48*(530 if not self.started else 380):return
        self.started=True
        # The first buffer always holds >= 320 ms of speech. Preserve all samples
        # between the first and last phoneme even when a word spans two packets.
        end=len(self.parts)-48*210
        chunk=bytes(self.parts[:end])
        del self.parts[:end]
        self.emitted=True
        return chunk
    def finish(self):
        if not self.audible:raise ValueError('no audible speech')
        x=np.frombuffer(self.parts,'<i2').astype(np.int32)
        active=np.flatnonzero(abs(x)>90)
        end=(int(active[-1])*2 if active.size else 0)+48*65
        return bytes(self.parts[:end])

class UnsupportedUtterance(ValueError):pass

class Speaker:
    def __init__(self):
        self.python=os.getenv('JARVIS_STREAM_SPEECH')
        self.persona=os.getenv('JARVIS_SPEAKER','yunxi')
        from quick_voice import offline_lines
        self.lines=offline_lines(os.getenv('JARVIS_SPOKEN_MODELS')) if self.persona=='yunxi' else {}
        self.compact=self.persona in ('yunxi','yunjian')
        self.name=('kokoro-' if self.compact else 'qwen3-tts-')+self.persona
        self.ready=False
        self.p=None
        self.starting=None
        self.lock=asyncio.Lock()
        self.next=0
    def warm(self):
        if self.python and not self.ready and not self.starting and time.monotonic()>self.next:
            self.starting=asyncio.create_task(self._open())
    async def _open(self):
        try:
            async with asyncio.timeout(35):
                self.p=await asyncio.create_subprocess_exec(self.python,'-B','-u',str(Path(__file__).with_name('stream_speaker.py')),
                    stdin=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL,
                    env={**{k:os.environ[k] for k in ('HOME','TMPDIR','LANG','PATH','JARVIS_SPEAKER','JARVIS_SPOKEN_MODELS','JARVIS_STATIC_SPEECH') if k in os.environ},
                         'HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1','PYTHONNOUSERSITE':'1'})
                if await self._header(self.p)!=-8:raise ValueError()
                self.ready=True
        except Exception:
            self.next=time.monotonic()+60
            await self.close()
        finally:self.starting=None
    async def close(self):
        self.ready=False
        p,self.p=self.p,None
        if p:
            if p.stdin:p.stdin.close()
            if p.returncode is None:
                try:p.terminate()
                except ProcessLookupError:pass
            await p.communicate()
    @staticmethod
    async def _header(p):
        return struct.unpack('>i',await p.stdout.readexactly(4))[0]
    async def read(self,p):
        while True:
            n=await self._header(p)
            if n==0:return
            if n==-2 and self.compact:raise UnsupportedUtterance('unsupported utterance')
            if n<0 or n>192000:raise ValueError('speech stopped')
            yield await p.stdout.readexactly(n)
    async def _generate(self,p,output,discard):
        # Exactly one coroutine consumes stdout, including after cancellation.
        # The queue is bounded by SafeLead.total, even if the player stalls.
        try:
            queue=SafeLead()
            complete=bytearray()
            async with aclosing(self.read(p)) as packets:
                while True:
                    try:
                        async with asyncio.timeout(2.5):data=await anext(packets)
                    except StopAsyncIteration:break
                    if self.compact:
                        if not data or len(data)%2 or len(complete)+len(data)>48*54000:raise ValueError('audio')
                        complete.extend(data)
                        continue
                    piece=queue.push(data)
                    if piece:output.put_nowait(piece)
            # A cancelled utterance can end with zero frames. The worker still
            # emitted the final delimiter, so draining it is sufficient. Only
            # an unexpected empty synthesis requires a fallback and restart.
            if discard.is_set():return
            if self.compact:
                if not complete:raise ValueError('no audio')
                output.put_nowait(bytes(complete))
            elif queue.audible:
                tail=queue.finish()
                if tail:output.put_nowait(tail)
            else:output.put_nowait(ValueError('no audible speech'))
        except UnsupportedUtterance as err:
            # The sender consumed this message and emitted no PCM. It is
            # synchronized for the next request, so the whole model stays hot.
            output.put_nowait(err)
        except Exception as err:
            output.put_nowait(err)
            await self.close()
            self.warm()
        finally:
            output.put_nowait(None)

    async def chunks(self,text,voice):
        async with self.lock:
            p=self.p
            if not self.ready or not p:raise OSError('speech unavailable')
            packets=asyncio.Queue()
            try:
                p.stdin.write(json.dumps([text,voice],ensure_ascii=False).encode()+b'\n')
            except (OSError,RuntimeError):
                await self.close()
                self.warm()
                raise
            discard=asyncio.Event()
            reader=asyncio.create_task(self._generate(p,packets,discard))
            try:
                while (part:=await packets.get()) is not None:
                    if isinstance(part,Exception):raise part
                    yield part
            finally:
                if not reader.done() and p is self.p:
                    # Cancel generation, then discard any in-flight chunks until
                    # the zero-length end marker. This keeps the voice warm.
                    discard.set()
                    try:p.stdin.write(b'null\n')
                    except (OSError,RuntimeError):pass
                await asyncio.shield(reader)

def handoff(seconds,render,elapsed):
    """When the opening is short, spend only available time waiting for
    the next checked line (or end marker). No blind delay for slower turns."""
    if not 0 < seconds < 2.2 or elapsed < 0 or elapsed >= 1.30:return 0.
    # Normal rate: cover exceptionally short answers. If synthesizing
    # the lead itself took a while, allow for a slower continuation.
    desired=2.15 if render>=.22 else 1.12
    return max(0.,min(desired-seconds,1.30-elapsed,.36))


def continuation(text):
    """Only a long, *already final* Chinese sentence. Keep all its bytes
    and a natural break. Do not split a number, quote, term or a formula."""
    if not 30<=len(text)<=75 or not re.fullmatch(r'[一-鿿，、]+[。；！？]',text):return
    for i in range(10,min(21,len(text)-10)):
        if text[i]=='，' or (text[i]=='、' and i>=14 and '，' not in text[:21]):
            return text[:i+1],text[i+1:]

class SpeechStream:
    progressive=True
    def __init__(self,engine,fallback,persona):
        self.engine=engine
        self.persona=persona
        self.name=getattr(engine,'name','qwen3-tts-'+persona)
        self.fallback=fallback
    async def bridge(self,text,voice):
        # Normalise once, so a comma doesn't become a full stop. This
        # synthesizer returns one finished buffer per request. If either
        # request fails, recover exactly the unspoken suffix.
        from dialogue_voice import clear_copy
        split=continuation(text)
        normal=clear_copy(text,mixed=True) if split else None
        if not (split and normal and self.engine.ready and len(normal)==len(text)
                and normal[len(split[0])-1]=='，'):
            async with aclosing(self.stream(text,voice)) as stream:
                async for chunk in stream:yield chunk
            return
        from sentence_audio import edge_quiet_ms
        offset=trailing=0
        for span in split:
            end=offset+len(span)
            delivered=False
            try:
                async with aclosing(self.engine.chunks(normal[offset:end],self.persona)) as stream:
                    async for chunk in stream:
                        if offset and not delivered:
                            pause=155 if split[0].endswith('、') else 205
                            chunk=bytes(48*max(0,pause-trailing-edge_quiet_ms(chunk)))+chunk
                        delivered=True
                        trailing=edge_quiet_ms(chunk,tail=True)
                        yield chunk
                if not delivered:raise ValueError('missing clause')
            except Exception:
                if delivered:raise
                async with aclosing(self.stream(text[offset:],voice)) as backup:
                    async for chunk in backup:yield chunk
                return
            offset=end

    async def stream(self,text,voice):
        from dialogue_voice import pronunciation,clear_copy
        compact=getattr(self.engine,'compact',False)
        prepared=clear_copy(text,mixed=True) if compact else pronunciation(text,contextual=True)
        started=False
        self.name=getattr(self.engine,"name","qwen3-tts-"+self.persona)
        if self.engine.ready and prepared and len(prepared)<=(80 if compact else 185):
            try:
                async with aclosing(self.engine.chunks(prepared,self.persona)) as parts:
                    async for chunk in parts:
                        started=True
                        yield chunk
                return
            except Exception:
                if started:raise
        self.name=self.fallback.name
        async for chunk in self.fallback.stream(text,voice):
            self.name=self.fallback.name
            yield chunk

async def play_lead(stream,publish):
    total=0
    async with aclosing(stream) as blocks:
        async for chunk in blocks:
            if not await publish(chunk):return 0.
            total+=len(chunk)
    if not total:raise ValueError('empty speech')
    return total/48000
