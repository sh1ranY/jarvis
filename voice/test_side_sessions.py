"""Regression tests for the private voice gate, using fake acoustic and recording signals."""
import asyncio
import unittest
from unittest.mock import patch
import realtime
from test_barge import Rig,SOUND

class Gate(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.apps=[]
        self.probe=patch('realtime.recording_apps',side_effect=lambda:list(self.apps))
        self.probe.start()
    async def asyncTearDown(self):
        for s in Rig.opened:await s.close()
        Rig.opened.clear()
        self.probe.stop()
    async def _returning(self):
        from types import SimpleNamespace
        r=Rig()
        r.s.oww=SimpleNamespace(predict=lambda _: {})
        r.hub.get_config()['wakeEnabled']=True
        await r.tell('focus',enabled=False,direct=False,returning=True)
        await r.tell('standby',reason='side')
        self.assertTrue(r.s.preview.returning)
        self.assertFalse(r.s.preview.enabled or r.s.preview.direct)
        return r

    async def test_returning_requires_the_entire_call(self):
        from types import SimpleNamespace
        r=await self._returning()
        def dec(*args):
            if args[3]=='sensevoice':
                return SimpleNamespace(text='怎么回事' if len(args[0])<16000 else '蒋维斯你把我的数据本打开')
            self.assertTrue(args[-1])
            return SimpleNamespace(text='贾维斯你把我的数据板打开',engine='adaptive-recall',
                                   uncertain=False,corroborated=True)
        r.hub.asr.transcribe_sync=dec
        await r.mic(416,SOUND); await r.mic(832)
        self.assertEqual(r.s.state,'standby')
        self.assertFalse(r.to_brain('cue') or r.to_brain('soft_end'))
        await r.mic(928,SOUND); await r.mic(1120)
        msg,=r.to_brain('commit')
        self.assertFalse(msg['direct'])
        self.assertTrue(msg['named'] and msg['corroborated'])

    async def test_returning_hides_unnamed_and_other_mic(self):
        for text,apps in [('你把我的数据板打开',[]),('蒋维斯你把我的数据本打开',['通话'])]:
            r=await self._returning()
            self.apps=apps
            r.hears=text
            await r.mic(736,SOUND); await r.mic(896)
            self.assertEqual(r.s.state,'standby')
            self.assertFalse(r.to_brain('wake') or r.to_brain('cue') or r.to_brain('soft_end') or r.to_brain('commit'))
            self.assertNotIn('adaptive',r.engines)
            await r.tell('focus',enabled=False,direct=False)
            self.assertFalse(r.s.preview.returning)

    async def test_visibility_change_invalidates_pending_confirmation(self):
        from types import SimpleNamespace
        r=await self._returning()
        started=asyncio.Event()
        ready=asyncio.Event()
        async def decode(*args):
            if args[3]=='sensevoice':return SimpleNamespace(text='蒋维斯你把我的数据本打开')
            started.set()
            await ready.wait()
            return SimpleNamespace(text='贾维斯你把我的数据板打开',engine='adaptive-recall',
                                   uncertain=False,corroborated=True)
        r.hub.recognize_once=decode
        await r.mic(736,SOUND);await r.mic(256)
        await asyncio.wait_for(started.wait(),1)
        await r.tell('focus',enabled=False,direct=False)
        self.assertFalse(r.s._in_speech or r.s._chunks)
        await r.tell('focus',enabled=False,direct=False,returning=True)
        ready.set()
        await r.mic(864)
        self.assertFalse(r.to_brain('wake') or r.to_brain('cue') or r.to_brain('soft_end') or r.to_brain('commit'))

    async def test_mic_state_checked_again(self):
        r=Rig('我明天可以先把')
        await r.mic(512,SOUND)
        await r.mic(384)
        self.assertTrue(r.to_brain('soft_end'))
        self.assertFalse(r.to_brain('commit'))
        self.apps=['other-call']
        await r.mic(1312)
        m,=r.to_brain('commit')
        self.assertEqual(m['apps'],self.apps)
        await r.tell('ignored',utt=m['utt'],private=True)
        self.assertFalse(any(x.get('text')==r.hears for x in r.ws.log))
    async def test_new_call_then_quiet(self):
        r=Rig('我正跟同事聊')
        async def respond(m):
            r.brain.log.append(m)
            if m['t']=='heard' and m['final']:
                await r.tell('verdict',utt=m['utt'],n=m['n'],away=True,mine=False,private=True)
        r.brain.send_json=respond
        await r.tell('say',text='现在继续介绍本周的安排，包括时间和地点。')
        await r.tell('turn_end')
        await r.mic(192);await r.mic(640,SOUND);await r.mic(704)
        self.assertEqual(r.s.state,'standby')
        self.assertFalse(r.to_brain('commit') or r.to_brain('soft_end'))
        self.assertEqual([x['by'] for x in r.to_brain('barge_in')],['side'])
        self.assertFalse(any(x.get('text')==r.hears for x in r.ws.log))
    async def test_immediate_stop_not_two_commits(self):
        r=Rig('别念了')
        await r.tell('say',text='接下来给你介绍明天的日程。'*6)
        await r.tell('turn_end')
        await r.mic(192);await r.mic(704,SOUND);await r.mic(416)
        self.assertEqual(len(r.to_brain('barge_in')),1)
        self.assertFalse(r.to_brain('commit'))
        r.hears='别念了，后面的我都听过了。'
        await r.mic(576,SOUND);await r.mic(1152)
        self.assertEqual([m['text'] for m in r.to_brain('commit')],[r.hears])
        self.assertEqual(len(r.to_brain('barge_in')),1)

    async def test_old_verdict_cannot_reopen(self):
        r=Rig('等一下')
        r.mine=None
        await r.tell('say',text='归纳一下今天讨论的三个问题。')
        await r.tell('turn_end')
        await r.mic(192);await r.mic(576,SOUND)
        current=r.s._utt
        self.assertTrue(current)
        await r.tell('standby')
        await r.tell('verdict',utt=current,n=1,mine=True)
        await r.mic(416)
        self.assertEqual(r.s.state,'standby')
        self.assertFalse(r.to_brain('commit') or r.to_brain('barge_in'))
    async def test_timeout_privacy(self):
        r=Rig('不确定是否对着设备说的一句话')
        r.mine=None
        with patch.object(realtime,'VERDICT_SEC',.06):
            await r.tell('say',text='好，我们接着讲。'*8)
            await r.tell('turn_end')
            await r.mic(192);await r.mic(640,SOUND);await r.mic(800)
        self.assertFalse(r.to_brain('commit') or r.to_brain('barge_in'))
        self.assertFalse(any(x.get('text')==r.hears for x in r.ws.log))
        self.assertEqual(r.s.state,'speaking')
if __name__=='__main__':unittest.main()
