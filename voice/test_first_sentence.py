"""The optional renderer may speculate. Only the confirmed turn may speak."""
import asyncio
import unittest
from test_barge import Rig, SOUND, QUIET
from first_sentence import use_or_render

LINE = '先看入射的光。'
SOURCE = '为什么天是蓝色的'
TICKET = 'a' * 20
PCM = b'\x00\x10' * 2400


class Voice:
    name = 'kokoro-yunxi'
    persona = 'yunxi'
    compact = ready = True

    def __init__(self):
        self.lines = {}
        self.lock = asyncio.Lock()
        self.renders = 0

    def warm(self):
        pass

    async def chunks(self, text, persona):
        self.renders += 1
        yield PCM


class FirstSentenceIntegration(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.rig = Rig()
        self.rig.hub.speaker = self.voice = Voice()
        self.rig.hub.sentence_playback = True
        await self.rig.tell('settings', speechMode='dialogue')
        self.s = self.rig.s
        self.s.preview.enabled = True
        self.s._in_speech = True
        self.s._utt = 'u'
        self.s._unsure = False
        self.s._silence = 1
        self.s._soft = dict(text=SOURCE, commitMs=800, apps=[])
        self.pending = self.s._first_sentence

    async def asyncTearDown(self):
        await self.s.close()
        Rig.opened.remove(self.s)

    async def prepare(self, **overrides):
        msg = dict(utt='u', source=SOURCE, line=LINE, ticket=TICKET)
        await self.rig.tell('prepare_first', **{**msg, **overrides})
        return self.pending.task

    async def test_silent_until_confirmed_and_consumed_only_once(self):
        job = await self.prepare()
        self.assertEqual(await job, PCM)
        self.assertEqual(self.rig.ws.audio_ms, 0)
        self.assertEqual(self.s._q.qsize(), 0)
        tts = await self.rig.hub.pick_tts()
        self.assertIsNone(self.pending.take('T2', LINE, tts)[0])
        self.pending.commit('u', False)
        self.pending.confirm(dict(turn='T2', text=LINE, ticket=TICKET))
        self.assertIsNone(self.pending.take('wrong', LINE, tts)[0])
        self.assertIsNone(self.pending.take('T2', '不同的文字', tts)[0])
        task, _ = self.pending.take('T2', LINE, tts)
        self.assertIs(task, job)
        self.assertIsNone(self.pending.take('T2', LINE, tts)[0])
        used = []
        result = [b async for b in use_or_render(task, tts, LINE, {}, lambda: used.append(True))]
        self.assertEqual((result, used, self.voice.renders), ([PCM], [True], 1))

    async def test_hub_routes_only_a_matching_say_to_the_prepared_audio(self):
        job = await self.prepare()
        await job
        self.pending.commit('u', False)
        await self.rig.tell('say', text=LINE, ticket=TICKET)
        await self.rig.tell('turn_end')
        async with asyncio.timeout(2):
            while not self.rig.ws.audio_ms:
                await asyncio.sleep(.005)
        self.assertIsNone(self.pending.task)
        self.assertEqual(self.voice.renders, 1)

    async def test_unrelated_and_busy_inputs_never_start_the_renderer(self):
        for msg in (dict(utt='old'), dict(session='another'), dict(source='other'), dict(ticket='x')):
            self.assertIsNone(await self.prepare(**msg))
        for key, value in [('apps', ['Call']), ('uncertain', True), ('direct', True),
                           ('speechOnly', True), ('mathReading', True), ('commitMs', 42)]:
            old = self.s._soft
            self.s._soft = {**old, key: value}
            self.assertIsNone(await self.prepare())
            self.s._soft = old
        self.assertEqual(self.voice.renders, 0)
        self.assertEqual(self.rig.ws.audio_ms, 0)

    async def test_changed_ticket_commit_or_window_discards_prepared_audio(self):
        for change in ('early', 'blocked', 'ticket', 'cancel', 'hidden', 'mode'):
            job = await self.prepare()
            await job
            if change != 'early':
                self.pending.commit('u', change == 'blocked')
            if change == 'cancel':
                await self.rig.tell('cancel')
            elif change == 'hidden':
                await self.rig.tell('focus', enabled=False)
            elif change == 'mode':
                await self.rig.tell('settings', speechMode='balanced')
            else:
                self.pending.confirm(dict(turn='T2', ticket='b'*20 if change=='ticket' else TICKET, text=LINE))
            self.assertIsNone(self.pending.task, change)
            self.s.preview.enabled = True
        self.assertEqual(self.rig.ws.audio_ms, 0)

    async def test_without_optional_worker_the_previous_synthesizer_is_available(self):
        self.rig.hub.speaker = None
        self.assertIsNone(await self.prepare())
        self.assertIs(await self.rig.hub.pick_tts(), self.rig.hub.breeze)

    async def test_guarded_audio_can_only_stop_playback(self):
        self.s.aec = False
        self.rig.hub.settings['bargeIn'] = 'auto'
        self.rig.hears = '停一下'
        await self.s.set_state('speaking')
        self.s._turn = 'spoken'
        for frame in [SOUND]*6 + [QUIET]*7:
            await self.s.feed(frame)
        await self.s._stop_gate.task
        self.assertEqual(self.s.state, 'listening')
        self.assertFalse(self.rig.to_brain('heard'))
        self.assertEqual(len(self.rig.to_brain('barge_in')), 1)

    async def test_disabled_or_hidden_microphone_cannot_stop_the_player(self):
        self.s.aec = False
        self.rig.hears = '停一下'
        await self.s.set_state('speaking')
        self.s._turn = 'spoken'
        for mode, visible in [('off', True), ('auto', False)]:
            self.s.preview.enabled = visible
            self.rig.hub.settings['bargeIn'] = mode
            for frame in [SOUND]*6 + [QUIET]*7:
                await self.s.feed(frame)
            self.assertIsNone(self.s._stop_gate.task)
            self.assertEqual(self.s.state, 'speaking')
            self.assertFalse(self.rig.to_brain('heard'))
            self.assertFalse(self.rig.to_brain('barge_in'))
