"""Prepare a bounded spoken reply. No audio is persisted or sent off-device."""
from __future__ import annotations

import asyncio
from contextlib import aclosing
import re

import numpy as np

# A typical reply is 1–2 short sentences. Group those for prosody. Longer
# answers can begin playback while the next paragraph is being synthesized.
FIRST_BUDGET = 80
NEXT_BUDGET = 40
MAX_PCM_BYTES = 24_000 * 2 * 60
SENTENCE = re.compile(r'[。！？；!?;\n]+[”’」』】）]*|[.](?=\s|$)')
CLAUSE = re.compile(r'[，、：]|[,:](?=\s|$)')
FINISHED = re.compile(r'[。！？；!?;.\n]+[”’」』】）]*$')
CONTINUES = re.compile(r'[，、：,:]$')


def paragraphs(text, budget=FIRST_BUDGET):
    """Prefer punctuation. Do not slice a name, decimal, or an unbroken word."""
    while len(text) > budget:
        ends = [m.end() for m in SENTENCE.finditer(text) if m.end() <= budget]
        if not ends or ends[-1] < budget // 2:
            pauses = [m.end() for m in CLAUSE.finditer(text) if m.end() <= budget]
            if pauses and (not ends or pauses[-1] > ends[-1]):
                ends = pauses
        if not ends:
            match = SENTENCE.search(text) or CLAUSE.search(text)
            if not match:
                break
            ends = [match.end()]
        yield text[:ends[-1]]
        budget = NEXT_BUDGET
        text = text[ends[-1]:].lstrip()
    if text:
        yield text


class Sentences:
    """Coalesce a turn until its end, a natural paragraph break or an input stall."""
    def __init__(self, emit, first_ready=None):
        self._send = emit
        self.first_ready = first_ready
        self.last_body = None
        self.pending = None
        self.timer = None

    def emit(self, unit):
        turn, text, filler = unit
        if text and not filler:
            self.last_body = turn
        elif text is None and self.last_body == turn:
            self.last_body = None
        self._send(unit)

    def clear(self):
        self.pending = None
        if self.timer is not None:
            self.timer.cancel()
            self.timer = None

    def flush(self):
        unit = self.pending
        self.clear()
        if unit is not None:
            self.emit(unit)

    def push(self, turn, text, filler):
        if self.pending and self.pending[0] != turn:
            self.flush()
        if not text or filler:
            self.flush()
            self.emit((turn, text, filler))
            return
        # Do not re-synthesize a complete response already available in this voice.
        # Never stop at a comma merely because an additional token is late.
        if self.first_ready and not self.pending and FINISHED.search(text) and self.first_ready(text):
            self.emit((turn,text,False))
            return
        if self.pending:
            before = self.pending[1]
            self.clear()
            sep = ' ' if before[-1] in ',:;.!?' and text[0].isascii() else ''
            text = before + sep + text
        # Let the first passage run longer. Its playback overlaps synthesis
        # of the next one, so a short opening won't exhaust a long reply.
        budget = NEXT_BUDGET if self.last_body == turn else FIRST_BUDGET
        parts = list(paragraphs(text, budget))
        for part in parts[:-1]:
            self.emit((turn, part, False))
        tail = parts[-1]
        unit = (turn, tail, False)
        weak = CONTINUES.search(tail)
        if len(tail) < (NEXT_BUDGET if self.last_body == turn else FIRST_BUDGET) and (weak or FINISHED.search(tail)):
            # turn_end flushes synchronously. This timer only handles a late
            # continuation or a gateway that has not yet delivered its marker.
            self.pending = unit
            delay = 2.5 if weak else 1.
            self.timer = asyncio.get_running_loop().call_later(delay, self.flush)
        else:
            self.emit(unit)


def shorten_internal_silence(pcm):
    """Shorten only sustained near-zero plateaus surrounded by clear signal.

    Keep 230 ms on either side. Leave attacks, trailing silence, room tone,
    breaths and the waveform of every word untouched. 24 kHz mono PCM16.
    """
    frames = len(pcm) // 480
    if frames < 92:
        return pcm
    samples = np.frombuffer(pcm, '<i2', count=frames*240).reshape(-1, 240)
    # Test extrema before multiplying to avoid int16 overflow (including -32768).
    quiet = (samples.max(axis=1) < 56) & (samples.min(axis=1) > -56)
    if quiet.sum() < 90:
        return pcm
    quiet[quiet] = np.mean(np.square(samples[quiet], dtype=np.float32),axis=1) < 400
    edges = np.flatnonzero(np.diff(np.r_[False, quiet, False]))
    signal = (samples.max(axis=1) > 300) | (samples.min(axis=1) < -300)
    active = np.flatnonzero(signal)
    if not active.size:
        return pcm
    keep = []
    pos = 0
    for a,b in edges.reshape(-1,2):
        if b-a >= 90 and active[0] < a and active[-1] >= b:
            keep.append(pcm[pos:(a+23)*480])
            pos = (b-23)*480
    return b''.join(keep+[pcm[pos:]]) if keep else pcm


def edge_quiet_ms(pcm, *, tail=False):
    """Count existing quiet at a paragraph boundary without changing the waveform."""
    count = min(30, len(pcm) // 480)
    if not count:
        return 0
    edge = pcm[-480 * count:] if tail else pcm[:480 * count]
    frames = np.frombuffer(edge, '<i2').reshape(-1, 240).astype(np.float32)
    present = (np.max(np.abs(frames), axis=1) > 310) | (np.mean(frames * frames, axis=1) > 6400)
    active = np.flatnonzero(present[::-1] if tail else present)
    return 10 * (int(active[0]) if active.size else count)


def paragraph_pause_ms(last, pcm, idle_ms):
    """Top up only the missing pause between successive rendered paragraphs."""
    if not last or last['filler'] or last['cut'] or 'tail_ms' not in last:
        return 0
    target = 250 if FINISHED.search(last['text']) else 130
    return max(0, target - last['tail_ms'] - edge_quiet_ms(pcm) - round(max(0, idle_ms)))


async def render_sentence(stream):
    """Release a complete PCM16 only on clean EOF. Never play a failed prefix."""
    audio = bytearray()
    async with aclosing(stream) as parts:
        async for chunk in parts:
            if len(audio) + len(chunk) > MAX_PCM_BYTES:
                raise ValueError('TTS sentence exceeded audio limit')
            audio.extend(chunk)
    if not audio or len(audio) % 2:
        raise ValueError('invalid PCM16 response')
    return shorten_internal_silence(bytes(audio))


def duration_bound(text):
    # Numbers and short Latin acronyms often expand to more spoken syllables.
    body=re.sub(r'\s','',text)
    units=len(body)+sum(ch.isascii() and ch.isalnum() for ch in body)*.12
    # Leave room for a slow short phrase. In a longer paragraph fixed
    # breathing pauses take up a smaller fraction of the total duration.
    return max(2300, min(units*310+480, units*210+2600))

class Playout:
    """Estimate how much continuous speech we must have before playback.
    Duration is a conservative local estimate, not a guarantee. Stay in whole
    mode on a slow synthesizer. There is no time stretching and no word splice.
    """

    def __init__(self,text,continuing=False):
        # Synthesis is serial. Leave a little more audio ahead of the playhead
        # for a following paragraph that is already waiting in the same queue.
        self.estimate=duration_bound(text)+(2600 if continuing else 0)
        self.raw=bytearray()
        self.total=0
        self.first=None
        self.playing=False
        self.next_check=0

    def push(self,chunk,ms):
        if not chunk:return
        self.total+=len(chunk)
        if self.total>MAX_PCM_BYTES:raise ValueError('TTS sentence exceeded audio limit')
        self.raw.extend(chunk)
        if self.first is None:self.first=(ms,self.total)
        produced=self.total/48
        if produced<self.next_check:return
        if not self.playing:
            elapsed=ms-self.first[0]
            observed=max(1.,elapsed/max(1,(self.total-self.first[1])/48))
            # Reserve 1.1 s for packet delays and 31% of the upper
            # duration estimate for a sustained slowdown in the second half.
            # The measured shortfall against real time is additive. A fast
            # opening burst must not lower this floor.
            if produced<1100 or observed>1.50:return
            reserve=1100+self.estimate*.31+max(0,self.estimate-produced)*(observed-1)
            if produced<reserve:return
        self.next_check=produced+145
        # A flush must end on active PCM. Retain one frame of context so an
        # interior quiet plateau gives the exact same output as whole rendering.
        n=len(self.raw)//480
        if n<2:return
        x=np.frombuffer(self.raw,'<i2',count=n*240).reshape(n,240)
        voiced=np.flatnonzero((x.max(axis=1)>300)|(x.min(axis=1)<-300))
        if not voiced.size:return
        end=int(voiced[-1])*480
        if not end:return
        packet=shorten_internal_silence(bytes(self.raw[:end+480]))[:-480]
        if not self.playing and len(packet)/48<reserve:return
        self.playing=True
        self.raw=self.raw[end:]
        return packet
    def finish(self):
        if not self.total or self.total%2:raise ValueError('invalid PCM16 response')
        return shorten_internal_silence(bytes(self.raw))


async def play_voice(stream, text, publish, clock, start, *, continuing=False):
    """Use full rendering for an empty hint. Return only the duration actually delivered."""
    if not text:
        data=await render_sentence(stream)
        return len(data)/48000 if await publish(data) else 0.
    queue=Playout(text,continuing)
    sent=0
    async with aclosing(stream) as parts:
        async for block in parts:
            packet=queue.push(block,(clock()-start)*1000)
            if packet:
                if not await publish(packet):return 0.
                sent+=len(packet)
    tail=queue.finish()
    if tail and not await publish(tail):return 0.
    return (sent+len(tail))/48000
