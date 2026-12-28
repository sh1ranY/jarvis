"""Exercise sentence playback with no live mic, audio output, account or network."""
import asyncio
import os
import time
import unittest
from unittest.mock import patch
from test_barge import Rig

FRAME = b'\x34\x12' * 1920

class Synth:
    name = 'breeze'
    last_used = float('inf')
    streams = 0
    def __init__(self):
        self.started = asyncio.Event()
        self.finish = asyncio.Event()
        self.closed = asyncio.Event()
        self.calls = []
        self.fail = False
    async def healthy(self):
        return True
    async def stream(self, text, voice):
        self.calls.append(text)
        try:
            yield FRAME
            yield FRAME
            yield FRAME
            self.started.set()
            await self.finish.wait()
            if self.fail:
                raise RuntimeError('cut off')
            yield FRAME[:864]
        finally:
            self.closed.set()

class SentenceAudio(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.apps = ['贾维斯']
        mic=patch('realtime.recording_apps',side_effect=lambda:list(self.apps))
        mic.start()
        self.addCleanup(mic.stop)
        with patch.dict(os.environ, JARVIS_TTS_PLAYBACK='sentence'):
            self.r = Rig()
        self.s=self.r.s
        self.b=self.r.hub.breeze=Synth()
        self.packets=[]
        async def send(data):
            self.packets.append(bytes(data))
        self.s.ws.send_bytes=send
        await self.s.set_state('thinking','commit')
    async def asyncTearDown(self):
        self.b.finish.set()
        await self.s.close()
        await asyncio.gather(self.s._speaker_task,return_exceptions=True)
    async def wait(self,check):
        async with asyncio.timeout(2):
            while not check(): await asyncio.sleep(.005)
    async def begin(self,**extra):
        await self.r.tell('say',text='可以把一句话说完。',**extra)
        await self.r.tell('turn_end')
        await self.wait(self.b.started.is_set)
    async def test_no_packet_until_complete_no_stretch(self):
        await self.begin()
        self.assertEqual(self.packets,[])
        self.assertEqual(self.s.state,'thinking')
        self.b.finish.set()
        await self.wait(lambda:self.packets)
        self.assertEqual(self.packets,[FRAME*3+FRAME[:864]])
        self.assertEqual(self.s._sent_ms,258)
        self.assertEqual(self.s.state,'speaking')
        await self.wait(lambda:self.r.to_brain('spoke'))
        self.assertEqual(self.s.state,'listening')
    async def test_comma_across_delayed_messages_is_not_a_sentence(self):
        await self.r.tell('say',text='有新的数据进来时，')
        await asyncio.sleep(.08)
        self.assertEqual(self.b.calls,[])
        await self.r.tell('say',text='我会先核对更新。')
        await self.r.tell('turn_end')
        self.b.finish.set()
        await self.wait(lambda:self.packets)
        self.assertEqual(self.b.calls,['有新的数据进来时，我会先核对更新。'])
    async def test_partial_synthesis_failure_never_plays_prefix(self):
        self.b.fail=True
        await self.begin()
        self.b.finish.set()
        await self.wait(lambda:self.r.to_brain('tts_error'))
        self.assertFalse(self.packets)
        self.assertEqual(self.r.to_brain('spoke')[0]['audioMs'],0)
    async def test_stop_during_render_releases_synth_and_next_answer_works(self):
        await self.begin()
        await self.s._barge_in(time.monotonic(),'stop')
        await self.wait(self.b.closed.is_set)
        self.assertFalse(self.packets)
        self.assertFalse(self.r.to_brain('spoke'))
        self.assertEqual(self.r.to_brain('barge_in')[-1]['playedMs'],0)
        self.b.finish.set()
        await self.r.tell('say','T3',text='下一轮。')
        await self.r.tell('turn_end','T3')
        await self.wait(lambda:self.packets)
        self.assertEqual(len(self.packets),1)
        self.assertEqual(self.s._turn,'T3')
    async def test_manual_standby_discards_pending_voice(self):
        await self.begin()
        await self.r.tell('standby')
        self.b.finish.set()
        await asyncio.sleep(.05)
        self.assertFalse(self.packets)
        self.assertEqual(self.s.state,'standby')
    async def test_phone_call_before_release(self):
        self.s._output_guard.period=30
        await self.begin(micScope='native')
        self.apps.append('FaceTime')
        self.b.finish.set()
        await self.wait(lambda:self.r.to_brain('other_input'))
        self.assertFalse(self.packets)
        self.assertEqual(self.s.state,'standby')
    async def test_side_talk_before_release(self):
        await self.begin()
        await self.r.tell('standby',reason='side')
        self.b.finish.set()
        await asyncio.sleep(.06)
        self.assertFalse(self.packets)
    async def test_pause_and_stop_count_only_heard_part(self):
        self.b.finish.set()
        await self.begin()
        await self.wait(lambda:self.packets)
        await self.s._duck(True)
        self.s._frozen_at=self.s._play_until-.17
        await self.s._barge_in(time.monotonic(),'stop')
        ev=self.r.to_brain('barge_in')[0]
        self.assertLessEqual(abs(ev['playedMs']-88),1)
        self.assertEqual(ev['sentMs'],258)
        self.assertTrue(any(m['t']=='flush' for m in self.r.ws.log))
        self.assertFalse(self.r.to_brain('spoke'))
    async def test_unfinished_text_does_not_cross_rounds_or_filler(self):
        await self.r.tell('say',text='这一段不能泄漏，')
        await self.r.tell('cancel')
        await self.r.tell('say','T3',text='正在查，',filler=True)
        await self.r.tell('say','T3',text='刚才说到，')
        await self.r.tell('turn_end','T3')
        self.b.finish.set()
        await self.wait(lambda:len(self.b.calls)==2)
        self.assertEqual(self.b.calls,['正在查，','刚才说到，'])
    async def test_close_aborts_unplayed_audio(self):
        await self.begin()
        await self.s.close()
        await self.wait(self.b.closed.is_set)
        self.assertFalse(self.packets)



class Paragraphs(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from sentence_audio import Sentences
        self.items=[]
        self.joiner=Sentences(self.items.append)
        self.addCleanup(self.joiner.clear)

    async def test_short_sentences_and_soft_boundary_in_one_render(self):
        for text in ['明白了。','这份文件没变，','可以沿用原来的内容。']:
            self.joiner.push('A',text,False)
        self.assertFalse(self.items)
        self.joiner.push('A',None,False)
        self.assertEqual(self.items,[('A','明白了。这份文件没变，可以沿用原来的内容。',False),('A',None,False)])
        self.assertIsNone(self.joiner.timer)

    async def test_prefix_has_a_deadline_and_cancel_is_final(self):
        self.joiner.push('A','我先看一下。',False)
        self.joiner.clear()
        self.joiner.push('B','这一句可以单独播放。',False)
        await asyncio.sleep(1.06)
        self.assertEqual(self.items,[('B','这一句可以单独播放。',False)])
        self.assertIsNone(self.joiner.pending)

    async def test_fillers_and_other_turns_are_separate(self):
        self.joiner.push('A','确认。',False)
        self.joiner.push('B','请稍等。',True)
        self.joiner.push('B','第二轮。',False)
        self.joiner.push('B',None,False)
        self.assertEqual(self.items,[('A','确认。',False),('B','请稍等。',True),('B','第二轮。',False),('B',None,False)])

    async def test_controlled_breaks_and_numbers(self):
        from sentence_audio import paragraphs
        words=['这是第一句话。','今天完成了七道题，正确率和用时都已记录。','第二个数值是 3.14，不要漏掉小数点。','我们可以从上一次做错的那道题继续。']*4
        for text in words:
            self.joiner.push('A',text,False)
        self.joiner.push('A',None,False)
        spans=[q[1] for q in self.items[:-1]]
        self.assertGreater(len(spans),1)
        self.assertTrue(all(q[-1] in '。，' for q in spans))
        self.assertEqual(''.join(spans),''.join(words))
        self.assertEqual(sum(s.count('3.14') for s in spans),4)
        self.assertEqual(list(paragraphs('x'*121)),['x'*121])

    async def test_only_true_long_internal_silence_changes(self):
        from sentence_audio import shorten_internal_silence
        signal=FRAME*3
        for middle in (bytes(48*890),b'\x42\x00'*24000,b'\x00\x80'*24000):
            x=signal+middle+signal
            self.assertEqual(shorten_internal_silence(x),x)
        silence=bytes(48*2050)
        for x in (signal+silence,silence+signal,silence):
            self.assertEqual(shorten_internal_silence(x),x)
        within=signal+silence+signal+silence+signal
        self.assertEqual(shorten_internal_silence(within),signal+(bytes(48*460)+signal)*2)

    async def test_endpoint_and_boundary_pauses(self):
        from sentence_audio import paragraph_pause_ms
        last=dict(filler=False,cut=False,text='上一句。',tail_ms=120)
        self.assertEqual(paragraph_pause_ms(last,FRAME,0),130)
        self.assertEqual(paragraph_pause_ms(last,bytes(48*100)+FRAME,0),30)
        self.assertEqual(paragraph_pause_ms(last,FRAME,200),0)
        self.assertEqual(paragraph_pause_ms(dict(last,text='没说完，'),FRAME,0),10)
        self.assertEqual(paragraph_pause_ms(dict(last,cut=True),FRAME,0),0)
        self.assertEqual(paragraph_pause_ms(dict(last,filler=True),FRAME,0),0)

    async def test_odd_empty_and_oversized_results_are_rejected(self):
        from sentence_audio import render_sentence
        async def source(blob):
            yield blob
        with patch('sentence_audio.MAX_PCM_BYTES',64):
            for data in (b'',bytes(7),bytes(66)):
                with self.assertRaises(ValueError):
                    await render_sentence(source(data))

if __name__=='__main__':unittest.main()
