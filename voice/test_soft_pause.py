"""Reversible playout pause. No actual recorder, player, TTS or network is used."""
import asyncio
import time
import unittest
from unittest.mock import patch
from test_barge import Rig,SOUND

class SoftPause(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.probe=patch('realtime.recording_apps',return_value=[])
        self.probe.start()
    async def asyncTearDown(self):
        for s in Rig.opened:await s.close()
        Rig.opened.clear()
        self.probe.stop()
    async def start(self,v='我先接一个电话',answer='这里有一条待确认的安排。',support=True):
        r=Rig(v);r.mine=None
        r.s.can_pause=support
        await r.tell('say',text=answer);await r.tell('turn_end')
        await r.mic(224)
        self.assertEqual(r.s.state,'speaking')
        return r
    async def test_brief_noise_does_not_pause(self):
        r=await self.start('')
        await r.mic(288,SOUND);self.assertTrue(r.s._ducked)
        await r.mic(1408)
        self.assertFalse(r.s._ducked)
        self.assertFalse(any(m.get('hold') for m in r.ws.log))
        self.assertFalse(r.to_brain('barge_in'))
        self.assertEqual(len(r.to_brain('spoke')),1)
    async def test_held_until_decided_then_yield(self):
        r=await self.start()
        await r.mic(416,SOUND)
        self.assertFalse(r.s._frozen_at)
        await r.mic(32,SOUND)
        self.assertTrue(r.s._frozen_at)
        expected=r.s._sent_ms-1000*max(0,r.s._play_until-r.s._frozen_at)
        await r.mic(1120,SOUND)
        self.assertFalse(r.to_brain('spoke'))
        self.assertEqual(sum(bool(m.get('hold')) for m in r.ws.log),1)
        await r.mic(352)
        end=r.to_brain('heard')[-1]
        self.assertTrue(end['final'])
        await r.tell('verdict',utt=end['utt'],n=end['n'],mine=False,away=True,private=True)
        self.assertEqual(r.s.state,'standby')
        side,=r.to_brain('barge_in')
        self.assertEqual(side['by'],'side')
        self.assertLessEqual(abs(side['playedMs']-expected),2)
        self.assertFalse(r.s._frozen_at)
        self.assertFalse(r.to_brain('commit') or r.to_brain('spoke'))
        ev=[t['t'] for t in r.ws.log if t['t'] in ('duck','flush')]
        self.assertEqual(ev,['duck','duck','flush','duck'])
    async def test_ignore_resumes_without_dropping_audio(self):
        msg='这是当前播报的一句话。'
        r=await self.start('嗯嗯',msg)
        await r.mic(928,SOUND)
        self.assertTrue(r.s._frozen_at)
        await r.mic(544)
        self.assertFalse(r.to_brain('spoke'))
        await r.mic(1472)
        self.assertEqual(len(r.to_brain('spoke')),1)
        self.assertEqual(r.ws.audio_ms,len(msg)*100)
        self.assertFalse(r.to_brain('barge_in') or r.to_brain('commit'))
    async def test_legacy_clients_only_duck(self):
        r=await self.start(support=False)
        await r.mic(608,SOUND)
        self.assertTrue(r.s._ducked)
        self.assertFalse(r.s._frozen_at)
        self.assertFalse(any(m.get('hold') for m in r.ws.log))
    async def test_mic_lost_recovers_and_manual_cancel_clears(self):
        r=await self.start()
        await r.mic(672,SOUND)
        self.assertTrue(r.s._frozen_at)
        await asyncio.sleep(1.17)
        self.assertFalse(r.s._frozen_at or r.s._unsure)
        r=await self.start()
        await r.mic(672,SOUND)
        await r.s._barge_in(time.monotonic(),by='stop')
        self.assertFalse(r.s._frozen_at or r.s._ducked)
        self.assertEqual(len(r.to_brain('barge_in')),1)
        self.assertFalse(r.to_brain('spoke'))

if __name__=='__main__':unittest.main()
