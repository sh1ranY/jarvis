"""A stalled or failing local recognizer must not strand playback or commit a late result."""
import asyncio
import threading
import time
import unittest
from unittest.mock import patch
import realtime
from test_barge import Rig, SOUND

class Faults(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.errors=[]
        loop=asyncio.get_running_loop()
        loop.set_exception_handler(lambda l,c:self.errors.append(c.get("message","")))
        self.early=patch.object(realtime,"ASR_GRACE_SEC",.12,create=True)
        self.early.start()
        self.apps=patch("realtime.recording_apps",return_value=[])
        self.apps.start()
    async def asyncTearDown(self):
        for s in Rig.opened:await s.close()
        Rig.opened.clear()
        self.early.stop()
        self.apps.stop()
    async def play(self,r):
        r.s.can_pause=True
        await r.tell("say",text="原本播放的无关内容。"*9)
        await r.tell("turn_end")
        await r.mic(192)
        await r.mic(672,SOUND)
        self.assertTrue(r.s._frozen_at)
        await r.mic(576)
    def safe(self,r):
        self.assertFalse(r.s._ducked or r.s._frozen_at)
        self.assertFalse(r.s._in_speech)
        self.assertFalse(r.to_brain("commit") or r.to_brain("soft_end"))
        self.assertFalse(any(m.get("text")==r.hears for m in r.ws.log))
        self.assertEqual(r.s.state,"standby")
        self.assertTrue(any(m["t"]=="asr_error" for m in r.ws.log))
        flush=next(i for i,m in enumerate(r.ws.log) if m["t"]=="flush")
        up=next(i for i,m in enumerate(r.ws.log) if m["t"]=="duck" and not m["on"])
        self.assertLess(flush,up)
    async def test_short_name_needs_two_exact_rechecks(self):
        for said,checks,wake in [('小维斯',['贾维斯','贾维斯'],True),
                                ('小维斯',['贾维斯','小维斯'],False),
                                ('小维斯',['小维斯','小维斯'],False),
                                ('小维斯帮我开灯',[],False),('戴维斯',[],False),('小度小度',[],False)]:
            with self.subTest(said=said,checks=checks):
                r=Rig()
                s=r.s
                s.state='standby'
                s._in_speech=True
                s._chunks=[SOUND.astype("float32")/32768]*24
                s._speech_end=time.monotonic()
                seq=iter([said,*checks])
                async def recognize(*a):
                    self.assertEqual(a[3],'sensevoice')
                    return type('Heard',(),{'text':next(seq)})()
                r.hub.recognize_once=recognize
                await s._recognize_pause(s._soft_token,False)
                self.assertEqual(s.state,'listening' if wake else 'standby')
                self.assertFalse(r.to_brain('commit'))
                self.assertTrue(all('nameAgeMs' not in m for m in r.to_brain('wake')))
                await s.close()

    async def test_late_second_pass_cannot_cancel_speech_after_wake(self):
        r=Rig()
        s=r.s
        r.hub.asr_pref='adaptive'
        s.state='standby'
        s._utt='wake-and-follow'
        s._in_speech=s._soft_started=True
        s._chunks=[SOUND.astype("float32")/32768]*25
        s._silence=8
        s._speech_end=time.monotonic()
        started=asyncio.Event()
        release=asyncio.Event()
        async def recognize(*a):
            if a[3]=='sensevoice':
                return type('Quick',(),{'text':'贾维斯你把我的数据板'})()
            started.set()
            await release.wait()
            return type('Late',(),{'text':'你把我的数据板'})()
        r.hub.recognize_once=recognize
        old=s._soft_token
        task=asyncio.create_task(s._recognize_pause(old,False))
        await asyncio.wait_for(started.wait(),.8)
        self.assertEqual(s.state,'listening')
        await s.feed(SOUND)
        self.assertNotEqual(s._soft_token,old)
        release.set()
        await task
        self.assertEqual(s.state,'listening')
        self.assertTrue(s._in_speech)
        self.assertEqual(len(s._chunks),26)
        self.assertFalse(r.to_brain('commit') or r.to_brain('soft_end'))
        r.hub.recognize_once=lambda *a: asyncio.sleep(0,result=type('Final',(),{'text':'贾维斯你把我的数据板打开'})())
        await s._recognize_pause(s._soft_token,True)
        self.assertEqual(r.to_brain('soft_end')[-1]['text'],'贾维斯你把我的数据板打开')

    async def test_quick_followup_has_no_audio_from_previous_onset(self):
        r=Rig()
        # 先大声、后小声。前后间隔不足 384ms 时也不许拼入前一句的开头。
        for _ in range(8):
            await r.s.feed(SOUND*2)
        self.assertTrue(r.s._in_speech)
        self.assertTrue(any(frame.max()>.3 for frame in r.s._chunks))
        await r.s._ignore()
        await r.s.feed(SOUND*0)
        for _ in range(6):
            await r.s.feed(SOUND)
        self.assertTrue(r.s._in_speech)
        self.assertTrue(any(frame.max()>.1 for frame in r.s._chunks))
        self.assertFalse(any(frame.max()>.3 for frame in r.s._chunks))

    async def test_stalled_during_playback(self):
        r=Rig("请继续回答")
        r.asr_sec=1.4
        await self.play(r)
        self.safe(r)
        await r.mic(928)
        self.safe(r)
        self.assertFalse(self.errors)
    async def test_native_error_including_partial(self):
        r=Rig("别念我的私信")
        def fail(*args):raise OSError("internal, do not expose")
        r.hub.asr.transcribe_sync=fail
        await self.play(r)
        self.safe(r)
        self.assertNotIn('internal',str(r.ws.log))
        self.assertFalse(self.errors)
    async def test_fresh_turn_after_error(self):
        r=Rig("上一句绝不提交")
        r.asr_sec=.76
        await r.mic(416,SOUND);await r.mic(544)
        self.assertFalse(r.s._in_speech)
        self.assertEqual(r.s.state,"listening")
        r.asr_sec=0;r.hears="我想了解明天有哪些安排？"
        await r.mic(640,SOUND);await r.mic(1152)
        self.assertEqual([m["text"] for m in r.to_brain("commit")],[r.hears])
        self.assertFalse(self.errors)
    async def test_no_unbounded_native_jobs(self):
        r=Rig("这一句过期了")
        lock=threading.Lock()
        jobs=[]
        def busy(*a):
            with lock: jobs.append(time.monotonic())
            time.sleep(1.3)
            raise ValueError("fault")
        r.hub.asr.transcribe_sync=busy
        with self.assertRaises(asyncio.TimeoutError):
            async with asyncio.timeout(.15):
                await asyncio.gather(*[r.hub.recognize_once(None,'a','w','sensevoice',None,True) for _ in range(12)])
        self.assertGreater(len(jobs),0)
        self.assertLessEqual(len(jobs),2)
        await asyncio.sleep(1.25)
        self.assertFalse(self.errors)
        self.assertEqual(r.hub._asr_slots._value,2)


class CaptureLimit(unittest.IsolatedAsyncioTestCase):
    async def test_long_noisy_speech_finalises_once_and_next_turn_works(self):
        from test_barge import QUIET
        r=Rig("重复的背景声")
        queued=[]
        release=asyncio.Event()
        original=r.s._recognize_pause
        async def slow(token,force):
            queued.append((token,len(r.s._chunks),force))
            await release.wait()
            await original(token,force)
        r.s._recognize_pause=slow
        try:
            with patch("realtime.recording_apps",return_value=[]):
                for n in range(1250+31*25):
                    await r.s.feed(SOUND if n<1250 or n%25>=2 else QUIET)
                    if n%12==0: await asyncio.sleep(0)
                self.assertEqual(len(queued),1)
                self.assertTrue(queued[0][-1])
                self.assertLessEqual(len(r.s._chunks)*512,realtime.MAX_UTT_SAMPLES)
                self.assertTrue(r.s.busy_for_indexing())
                release.set()
                async with asyncio.timeout(2):
                    while not r.to_brain('commit'): await asyncio.sleep(.01)
                self.assertTrue(r.to_brain('commit')[0]['uncertain'])
                self.assertFalse(r.s._sealed)
                await r.s.not_mine(r.to_brain('commit')[0]['utt'],private=True)
                r.s._recognize_pause=original
                r.s._last_voice=r.s._engaged=time.monotonic()-16
                self.assertFalse(r.s.busy_for_indexing())
                # 真实的下一句前已停顿。最后若干静音帧让 VAD 观察到句子边界。
                for _ in range(10):await r.s.feed(QUIET)
                r.hears="你能听到我吗"
                await r.mic(544,SOUND)
                await r.mic(1120,QUIET)
                self.assertEqual([m['text'] for m in r.to_brain('commit')],['重复的背景声','你能听到我吗'])
        finally:
            release.set()
            await r.s.close()

    async def test_hard_boundary_rejects_continuous_tail_until_real_pause(self):
        from test_barge import QUIET
        r=Rig("不要")
        try:
            with patch("realtime.recording_apps",return_value=[]),patch("realtime.MAX_UTT_SAMPLES",16000):
                for _ in range(32): await r.s.feed(SOUND)
                async with asyncio.timeout(1):
                    while not r.to_brain('commit'):await asyncio.sleep(.01)
                first=r.to_brain('commit')[0]
                self.assertTrue(first["uncertain"])
                await r.s.not_mine(first["utt"],private=True)
                # “不要 | 打开数据板”的后半句是同一口气，不是一个新指令。
                r.hears="打开数据板"
                for _ in range(19):await r.s.feed(SOUND)
                for _ in range(3):await r.s.feed(QUIET)
                for _ in range(7):await r.s.feed(SOUND)
                self.assertFalse(r.s._in_speech or r.s._chunks or r.s._preroll)
                self.assertEqual(len(r.to_brain("commit")),1)
                for _ in range(14):await r.s.feed(QUIET)
                self.assertFalse(r.s._in_speech)
                r.hears="现在请你继续"
                with patch("realtime.MAX_UTT_SAMPLES",16000*40):
                    await r.mic(544,SOUND)
                    await r.mic(1120,QUIET)
                self.assertEqual([m['text'] for m in r.to_brain('commit')],['不要','现在请你继续'])
        finally:
            await r.s.close()

    async def test_manual_exit_during_forced_recognition_discards_old_result(self):
        r=Rig("被取消的半句")
        r.asr_sec=.18
        try:
            with patch("realtime.recording_apps",return_value=[]),patch("realtime.MAX_UTT_SAMPLES",16000):
                for _ in range(45): await r.s.feed(SOUND)
                await asyncio.sleep(.025)
                self.assertTrue(r.s._sealed)
                await r.s.set_state('standby','manual')
                await asyncio.sleep(.22)
                self.assertFalse(r.s._sealed or r.s._chunks or r.to_brain("commit"))
                self.assertFalse(r.s.busy_for_indexing())
        finally:
            await r.s.close()


if __name__=="__main__": unittest.main()
