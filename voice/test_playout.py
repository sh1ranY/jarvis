"""Playout timing tests with generated samples and virtual delivery times. No system audio."""
import asyncio
import unittest
from unittest.mock import AsyncMock
from sentence_audio import Playout, play_voice, shorten_internal_silence
import test_sentence_audio as harness

VOICE=b"\x01\x05"*1920  # 80ms


class PlayoutQueue(unittest.IsolatedAsyncioTestCase):
    def test_continuing_paragraph_keeps_extra_audio_in_front(self):
        def onset(more):
            q=Playout('从上一次检查点开始，先把上一页内容完整地读出来。',continuing=more)
            for j in range(100):
                if q.push(VOICE,300+92*j):return j
            self.fail('no initial packet')
        self.assertGreater(onset(True)-onset(False),6)

    def test_timing_surge_does_not_split_mid_word(self):
        # 7.28s of voice with late compute contention and a single stalled request.
        for lag in (2650,3450,4800,5900):
            queue=Playout('已经提交的操作需要重做，没有提交的可以继续。')
            until=0
            received=bytearray()
            for j in range(91):
                t=350+83*j+max(0,j-40)*43+(650 if 80*j>lag else 0)
                packet=queue.push(VOICE,t)
                if packet:
                    if received:self.assertLess(t,until)
                    until=(until or t)+len(packet)/48
                    received.extend(packet)
            self.assertGreater(len(received),0)
            self.assertLess(t,until)
            self.assertEqual(received+queue.finish(),VOICE*91)

    def test_exact_waveform_even_when_an_internal_quiet_spans_chunks(self):
        data=VOICE*23+b"\0"*48000+VOICE*10+b"\0"*24000+VOICE*15
        target=shorten_internal_silence(data)
        self.assertLess(len(target),len(data))
        for block in [3840,7680,8541,17760]:
            q=Playout('今天有三门课。')
            parts=[]
            for pos in range(0,len(data),block):
                buf=q.push(data[pos:pos+block],(pos+block)/48+130)
                if buf:parts.append(buf)
            self.assertGreater(len(parts),1)
            self.assertEqual(b''.join(parts)+q.finish(),target)
    def test_slow_generation_keeps_entire_sentence(self):
        q=Playout('慢一点可以，别在句子里停下来。')
        for j in range(80):
            self.assertFalse(q.push(VOICE,450+j*126))
        self.assertEqual(q.finish(),VOICE*80)
        for invalid in [b'',b'\0']:
            q=Playout('测试')
            q.push(invalid,0)
            with self.assertRaises(ValueError):q.finish()
    async def test_guard_refusal_closes_generator_before_second_packet(self):
        exited=asyncio.Event()
        times=[.18]
        async def voice():
            try:
                for i in range(120):
                    times[0]+=.08
                    yield VOICE
            finally:exited.set()
        check=AsyncMock(return_value=False)
        self.assertEqual(await play_voice(voice(),'新的课件进来了。',check,lambda:times[0],0),0.)
        check.assert_awaited_once()
        self.assertTrue(exited.is_set())
        self.assertLess(times[0],5)
    async def test_no_partial_when_mode_requires_completion(self):
        async def voice():
            yield VOICE*55
            raise OSError('fixture failure')
        check=AsyncMock()
        with self.assertRaises(OSError):
            await play_voice(voice(),None,check,lambda:0,0)
        check.assert_not_awaited()


class PlayoutSession(unittest.IsolatedAsyncioTestCase):
    asyncSetUp=harness.SentenceAudio.asyncSetUp
    asyncTearDown=harness.SentenceAudio.asyncTearDown
    wait=harness.SentenceAudio.wait
    begin=harness.SentenceAudio.begin

    async def test_a_stop_cancels_a_pending_read_even_after_initial_packet(self):
        self.r.hub.settings['speechMode']='balanced'
        async def synth(text,voice):
            try:
                yield VOICE*42
                self.b.started.set()
                await self.b.finish.wait()
                yield VOICE*10
            finally:self.b.closed.set()
        self.b.stream=synth
        await self.begin()
        self.assertGreater(len(self.packets),0)
        self.assertEqual(self.s._output_mode,'buffered')
        sent=len(self.packets)
        await self.s.cancel(self.s._turn)
        await self.wait(self.b.closed.is_set)
        self.b.finish.set()
        await asyncio.sleep(.04)
        self.assertEqual(len(self.packets),sent)

    async def test_before_first_packet_recheck_denies_whole_message(self):
        self.r.hub.settings['speechMode']='balanced'
        self.s._output_guard.recheck=AsyncMock(return_value=False)
        await self.begin()
        self.b.finish.set()
        await self.wait(self.b.closed.is_set)
        await asyncio.sleep(.04)
        self.s._output_guard.recheck.assert_awaited_once()
        self.assertFalse(self.packets)
