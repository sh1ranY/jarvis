"""No network, microphones, local voice or MLX model required."""
import asyncio,struct,unittest
from types import SimpleNamespace
from unittest.mock import patch
from dialogue_voice import clear_copy
from dual_pronunciation import combined,arpabet
from speech_pipe import Speaker,SpeechStream
class Names(unittest.TestCase):
    def test_standard_deviation_can_use_the_same_voice(self):
        line=clear_copy('先检查判据（如 3σ原则），再复测。',mixed=True)
        self.assertTrue(line)
        self.assertIn('西格玛',line)
        self.assertNotIn('σ',line)
        self.assertIsNone(clear_copy('abc<σ>def',mixed=True))

    def test_boundaries(self):
        self.assertIn('Sample City Lime Street',clear_copy('这里是 Sample City  Lime Street。',mixed=True))
        self.assertIsNone(clear_copy('这里是 Sample City Lime Street。'))
        self.assertIsNone(clear_copy('<script>打开',mixed=True))
        self.assertIsNone(clear_copy('Oxford Road',mixed=True))
        self.assertNotIn('SQL',clear_copy('SQL 用于数据库。',mixed=True))
    def test_tokens(self):
        p=SimpleNamespace(g2p=lambda part:('声',None),model=SimpleNamespace(vocab=set('ab')))
        words={'Main':'a','Road':'b'}
        with patch('dual_pronunciation.say',side_effect=words.__getitem__):
            self.assertEqual(combined(p,'走Main Road向西'),'声 a b 声')
            with self.assertRaises(KeyError):combined(p,'走Main Nowhere。')
            with self.assertRaises(ValueError):combined(p,'回家吧。')
            with self.assertRaises(ValueError):combined(p,'走'+'Main '*13)
            with self.assertRaises(ValueError):combined(p,'Main Road')
        self.assertTrue(arpabet('M EY1 N'))
class Protocol(unittest.IsolatedAsyncioTestCase):
    async def test_cancel_during_render_does_not_reload(self):
        commands=[]
        class Sink:
            def write(self,b):
                commands.append(b)
                if b==b'null\n':p.stdout.feed_data(struct.pack('>i',0))
        pipe=Speaker.__new__(Speaker)
        pipe.compact=pipe.ready=True
        pipe.lock=asyncio.Lock()
        p=pipe.p=SimpleNamespace(stdout=asyncio.StreamReader(),stdin=Sink())
        async with asyncio.timeout(1):
            job=asyncio.create_task(anext(pipe.chunks('复习','yunxi')))
            await asyncio.sleep(0)
            job.cancel()
            with self.assertRaises(asyncio.CancelledError):await job
            self.assertEqual(commands[-1],b'null\n')
            p.stdout.feed_data(struct.pack('>i',4)+b'next'+struct.pack('>i',0))
            self.assertEqual([b async for b in pipe.chunks('下一句','yunxi')],[b'next'])
        self.assertIs(pipe.p,p)
        self.assertTrue(pipe.ready)

    async def test_recover(self):
        class Safe:
            name='fallback'
            seen=[]
            async def stream(self,s,voice):self.seen.append(s);yield b'fallback'
        class Sink:
            def write(self,b):pass
        pipe=Speaker.__new__(Speaker)
        pipe.compact=pipe.ready=True
        pipe.lock=asyncio.Lock()
        pipe.name='kokoro-yunxi'
        p=pipe.p=SimpleNamespace(stdout=asyncio.StreamReader(),stdin=Sink())
        p.stdout.feed_data(struct.pack('>ii',-2,4)+b'good'+struct.pack('>i',0))
        s=SpeechStream(pipe,Safe(),'yunxi')
        q='前方是 Unknown Avenue。'
        self.assertEqual([b async for b in s.stream(q,{})],[b'fallback'])
        self.assertEqual(s.name,'fallback')
        self.assertEqual([b async for b in s.stream('再走两步。',{})],[b'good'])
        self.assertEqual(s.name,pipe.name)
        self.assertEqual(s.fallback.seen,[q])
        self.assertIs(pipe.p,p)
        self.assertTrue(pipe.ready)
if __name__=='__main__':unittest.main()
