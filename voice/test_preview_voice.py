import unittest,asyncio,types
import numpy as np
from speech_pipe import SafeLead,SpeechStream,play_lead
from stop_gate import is_stop, StopOnly
from dialogue_voice import pronunciation
from academic import spoken_question
from unittest.mock import AsyncMock

class TrimTest(unittest.TestCase):
    def test_stream_keeps_every_interior_sample(self):
        x=(np.sin(np.arange(81233)*.071)*12040).astype('<i2')
        x[:4000]=0;x[24011:47819]=0;x[-7101:]=0
        for n in [151,490,7680,7681,22000,len(x)]:
            t=SafeLead()
            y=b''.join(t.push(x[i:i+n].tobytes()) or b'' for i in range(0,len(x),n))+t.finish()
            self.assertIn(x[4000:-7101].tobytes(),y)
            self.assertLessEqual(len(y),len(x)*2)
    def test_silence_and_alignment(self):
        for bad in [bytes(48*2000),bytes(5001),b'']:
            with self.assertRaises(ValueError):SafeLead().push(bad)
        with self.assertRaises(ValueError):SafeLead().finish()
    def test_isolated_trigger(self):
        for x in ['停一下。','听一下。','先停一下！','贾维斯，停下来','等一下','你别说了']:
            self.assertTrue(is_stop(x,'之前的内容。'))
        for x in ['请打开照片','他跟我说你停一下','先不要停下来','等一下开音乐','你什么时候停','打开桌面']:
            self.assertFalse(is_stop(x,''))
        self.assertTrue(is_stop('大住。','刚才的原句。'))
        self.assertFalse(is_stop('大住。','你可以说打住。'))
        self.assertFalse(is_stop('他说大住','之前的内容。'))
        self.assertFalse(is_stop('大住然后打开软件','之前的内容。'))
        self.assertFalse(is_stop('停一下','你可以让我停一下。'))
        self.assertFalse(is_stop('听一下','请听一下这几个句子。'))
        self.assertFalse(is_stop('听一下音乐','正在说话'))
    def test_soft_and_long_utterances_discarded(self):
        for level,count in [(.005,20),(.05,85),(.04,2)]:
            flag=StopOnly()
            x=np.zeros(512)
            self.assertTrue(all(flag.push(x,r,'a') is None for r in [level]*count+[0]*10))
    def test_chunks_do_not_cross_turns(self):
        gate=StopOnly();x=np.ones(512)
        for _ in range(32):gate.push(x,.1,'1')
        for _ in range(8):self.assertIsNone(gate.push(x,0,'2'))
        for _ in range(13):gate.push(x,.2,'2')
        self.assertEqual(len([a for i in range(7) if (a:=gate.push(x,0,'2')) is not None]),1)
    def test_parenthetical_speech(self):
        from dialogue_voice import clear_copy
        self.assertEqual(clear_copy('不能重复（唯一性），也不能为空（非空性）。'),'不能重复，唯一性，也不能为空，非空性。')
        self.assertEqual(clear_copy('水蒸气(气态)遇冷。'),'水蒸气，气态，遇冷。')
        self.assertEqual(clear_copy('2×(3+5)。'),'2乘以左括号3加5右括号。')
        self.assertEqual(clear_copy('9-(4+1)。'),'9减左括号4加1右括号。')
        self.assertIsNone(clear_copy('不完整（暂缺。'))

    def test_voice_words(self):
        x=pronunciation('看CSCI207的第三行数据，3.2 kHz。',contextual=True)
        self.assertEqual(x,'看西艾斯西艾二零七的第三行数据,3点2千赫兹。')
        self.assertEqual(pronunciation('<img src=1>',contextual=True),None)
    def test_meaning_does_not_change_commands(self):
        for x in ['打开文件','我说的是现成那个','他说电阻的组织','把我的组织人员列表打开','这些是他现成的雨衣','把电阻放在3个盒子里']:
            self.assertEqual(spoken_question(x),x)
        for x,y in [('并联电阻的总组织是怎么变的','总阻值'),('数据结构的站和对列有什么区别','栈和队列'),('操作系统中的进程和现成怎么理解','线程')]:
            self.assertIn(y,spoken_question(x))

class VoiceAsync(unittest.IsolatedAsyncioTestCase):
    async def test_stream_cancel(self):
        closed=[]
        async def stream():
            try:
                yield bytes(512)
                raise AssertionError()
            finally:closed.append(True)
        self.assertEqual(await play_lead(stream(),AsyncMock(return_value=False)),0)
        self.assertEqual(closed,[True])
    async def test_fallback_is_before_first_packet_only(self):
        class Engine:
            ready=True
            async def chunks(self,text,voice):
                if len(text)>2:yield b'audio'
                raise OSError()
        class Safe:
            name='safe'
            async def stream(self,text,voice):
                yield b'fallback'
        def play(x):return SpeechStream(Engine(),Safe(),'ryan').stream(x,{})
        self.assertEqual([b async for b in play('停。')],[b'fallback'])
        seen=[]
        with self.assertRaises(OSError):
            async for b in play('内容足够了'):seen.append(b)
        self.assertEqual(seen,[b'audio'])
    async def test_second_request_while_first_is_in_flight(self):
        for reset in (False,True):
            waiting=asyncio.Event()
            heard=[]
            async def transcribe(*a):
                heard.append(len(a[0]))
                await waiting.wait()
                return types.SimpleNamespace(text='停一下' if len(heard)>1 else '贾维斯')
            hub=types.SimpleNamespace(settings={},recognize_once=transcribe)
            s=types.SimpleNamespace(_turn='one',_closed=False,hub=hub,_segs=[],_frozen_at=None,barge_ok=False,state='speaking',_barge_in=AsyncMock())
            gate=StopOnly()
            for n in [12,17]:
                for r in [.1]*n+[0]*7:gate.watch(s,np.ones(512),r)
                await asyncio.sleep(0)
            if reset:gate.reset()
            waiting.set()
            await gate.task
            self.assertEqual(len(heard),1 if reset else 2)
            self.assertEqual(s._barge_in.await_count,0 if reset else 1)
    async def test_turn_change_discards_stop(self):
        async def recognize(*a):
            await asyncio.sleep(.001)
            return types.SimpleNamespace(text='停一下')
        for changed in [True,False]:
            hub=types.SimpleNamespace(settings={},recognize_once=recognize)
            s=types.SimpleNamespace(_turn='a',_closed=False,hub=hub,_segs=[],_frozen_at=None,barge_ok=False,state='speaking',_barge_in=AsyncMock())
            gate=StopOnly()
            for r in [.1]*10+[0]*6:gate.watch(s,np.ones(512),r)
            if changed:s._turn='b'
            await gate.task
            self.assertEqual(s._barge_in.await_count,0 if changed else 1)
if __name__=='__main__':unittest.main()
