"""用虚拟时钟跑真实发送逻辑，另按 24 kHz 样本时钟计算客户端听到了多少。"""
import asyncio
import math
from types import SimpleNamespace
import numpy as np

import realtime
from test_barge import Rig, FakeTTS

tone = (6000 * np.sin(np.arange(1920) * 2 * np.pi * 175 / 24000)).astype(np.int16).tobytes()


class Receiver:
    def __init__(self):
        self.now = self.queued = self.played = 0.
        self.first = self.last = self.stop = None
        self.gaps = []
        self.runs = []
        self.active = False
        self.pcm = bytearray()
        self.stops = []
        self.pauses = []

    def advance(self, now):
        if self.queued and not self.active and now >= self.last + 150:
            self.start(self.last + 150)
        if self.active:
            duration = min(self.queued, now - self.now)
            self.played += duration
            self.queued -= duration
            if self.queued < .001:
                self.stop = self.now + duration
                self.runs.append(self.stop - self.started)
                self.active = False
                self.queued = 0.
        self.now = now

    def start(self, now):
        if self.first is None:
            self.first = now
        elif self.stop is not None:
            gap = now - self.stop
            if gap > .01:
                self.stops.append((round(self.played * 24), gap))
        self.active = True
        self.started = self.now = now

    def push(self, now, pcm):
        self.advance(now)
        self.last = now
        self.queued += len(pcm) / 48
        if not self.active and self.queued >= (60 if self.first is None else 300):
            self.start(now)
        self.pcm.extend(pcm)

    def classify(self):
        # 按实际播放到的样本位置切开，跨包取空白两侧各 40 ms，不能用发送端的静音标签。
        samples = np.abs(np.frombuffer(self.pcm, "<i2").astype(np.float32)) / 32768
        for offset, gap in self.stops:
            before = samples[max(0, offset-960):offset].max(initial=0)
            after = samples[offset:offset+960].max(initial=0)
            (self.gaps if min(before, after) > .03 else self.pauses).append(gap)


async def run(rate, lengths, cut=None, pause_ms=80):
    rig = Rig()
    # This benchmark specifically exercises the opt-in low-latency stream.
    # Whole-sentence playback is covered by test_sentence_audio.py.
    rig.hub.sentence_playback = False
    s = rig.s
    now = 0.
    realtime.time = SimpleNamespace(monotonic=lambda: 10 + now / 1000)
    player = Receiver()
    text = '，'.join('字' * round(n * 80 / 185) for n in lengths)
    audio = bytes(48 * pause_ms).join(tone * n for n in lengths)
    frames = [audio[i:i+3840] for i in range(0, len(audio), 3840)]
    startup = 230

    class TTS(FakeTTS):
        name = "breeze"

        async def stream(self, text, voice):
            nonlocal now
            for i, frame in enumerate(frames):
                now = startup + i * 80 * rate
                if cut and now >= cut:
                    now = cut
                    player.advance(now)
                    await s._barge_in(realtime.time.monotonic(), "stop")
                    yield frame
                    return
                yield frame

    async def output(pcm):
        player.push(now, pcm)

    rig.hub.breeze = TTS()
    s._await_first_audio = True
    s.ws.send_bytes = output
    await s._speak_one('A', text, False)
    await s.close()
    assert abs(player.played + player.queued - s._sent_ms) < .01
    if cut:
        event = rig.to_brain('barge_in')[-1]
        assert event['sentMs'] == int(s._sent_ms)
        error = abs(event['playedMs'] - player.played)
        assert error <= 100, error
        return error
    player.advance(now + 10000)
    player.classify()
    old = startup + (math.ceil(min(200, .06 * len(text) * 185 * 1.25 + 30) / 80) - 1) * rate * 80
    assert player.first - old <= 150 and player.first - startup <= 350
    assert max(player.pauses, default=0) <= 600, player.pauses
    assert not player.gaps or min(player.runs[1:]) >= 300
    assert abs(s._segs[-1]['end'] - player.played) < .01
    return player, player.first - old


async def merge():
    r = Rig()
    r.hub.sentence_playback = False
    calls = []
    async def speak(turn, text, filler):
        r.s._turn = turn
        calls.append(text)
    r.s._speak_one = speak
    for t in ['首句', '短句', '接着', '过渡', '三', '四'*40]:
        r.s.say('A', t, t == '过渡')
    r.s.say('B', '换轮')
    await asyncio.sleep(0)
    assert calls == ['首句','短句接着','过渡','三','四'*40,'换轮'], calls
    await r.s.close()


async def main():
    await merge()
    # Public replay uses generated PCM only.
    # 闭塞音两侧即使有一边较轻，也不能借机重攒。120ms 刚好跨两包。
    for ms in (30, 80, 90, 110, 120):
        player, _ = await run(1.15, [24, 24], pause_ms=ms)
        assert len(player.stops) == int(ms >= 120), (ms, player.stops)
    print("30/80/90/110ms 不重攒，120ms 重攒一次")
    for rate in [1., 1.15, 1.3, 1.6]:
        duration = longest = lag = breaks = 0
        for lengths in ([5], [10, 12], [45, 22, 80, 25], [160], [21, 37, 75, 22] * 3):
            player, delta = await run(rate, lengths)
            duration += player.played
            longest = max([longest, *player.pauses])
            lag = max(lag, delta)
            breaks += len(player.gaps)
        error = max([await run(rate, [45, 22, 80], cut) for cut in (950, 2330, 4120, 6160)])
        print(f'{rate:.2f}× 放音 {duration/1000:.1f}s，句中断 {breaks}，最长额外停顿 {longest:.1f}ms，首声最多增加 {lag:.1f}ms，打断最大误差 {error:.1f}ms')
        assert duration >= 60000 and breaks <= (0 if rate <= 1.3 else duration / 30000)


if __name__ == '__main__':
    asyncio.run(main())
