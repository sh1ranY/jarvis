import asyncio, unittest, tempfile, json
from pathlib import Path
from sentence_audio import Sentences
from quick_voice import ResidentSpeech, VoiceLines, digest, LINES

class QuickReplies(unittest.TestCase):
    def test_asset_identity_voice_and_limit(self):
        with tempfile.TemporaryDirectory() as dirname:
            p=Path(dirname)
            text=LINES[0]
            voice={'voiceId':'demo','seed':42}
            profile=p/'demo.voice.json';profile.write_bytes(b'test')
            asset=p/(digest(text.encode())[:20]+'.pcm')
            index=p/'index.json'
            def install(pcm):
                asset.write_bytes(pcm)
                index.write_text(json.dumps(dict(voice=voice,source=digest(b'test'),sampleRate=24000,
                    lines={text:dict(hash=digest(pcm))})))
            line=b'\x71\x02'*9200
            install(line)
            v=VoiceLines(p,p)
            self.assertEqual(v.lookup(text,voice),line)
            self.assertIsNone(v.lookup(text[:-1],voice))
            self.assertIsNone(v.lookup(text,dict(voice,voiceId='alternate')))
            self.assertIsNone(v.lookup(text,dict(voice,seed=1)))
            asset.write_bytes(line+b'xx')
            self.assertIsNone(VoiceLines(p,p).lookup(text,voice))
            for invalid in (b'',line+b'x',line*40):
                install(invalid);self.assertFalse(VoiceLines(p,p).lines)
            install(line);profile.write_bytes(b'changed');self.assertFalse(VoiceLines(p,p).lines)
            index.write_bytes(b'invalid');self.assertFalse(VoiceLines(p,p).lines)
            profile.write_bytes(b'test')
            install(line)
            separate=p/'other.pcm'
            asset.rename(separate)
            asset.symlink_to(separate)
            self.assertFalse(VoiceLines(p,p).lines)
            separate.replace(asset)
            self.assertEqual(VoiceLines(p,p).lookup(text,voice),line)
            saved=p/'other.json'
            index.rename(saved)
            index.symlink_to(saved)
            self.assertFalse(VoiceLines(p,p).lines)

    def test_requires_explicit_roots_and_rejects_unknown_lines(self):
        self.assertFalse(VoiceLines().lines)
        with tempfile.TemporaryDirectory() as root:
            p=Path(root)
            (p/'demo.voice.json').write_bytes(b'test')
            text='Not an approved line'
            line=b'aa'*4000
            (p/(digest(text.encode())[:20]+'.pcm')).write_bytes(line)
            for key in ('demo','../demo', '', None):
                (p/'index.json').write_text(json.dumps(dict(voice=dict(voiceId=key),source=digest(b'test'),
                    sampleRate=24000,lines={text:dict(hash=digest(line))})))
                v=VoiceLines(p,p)
                self.assertFalse(v.lines)
                if key!='demo': self.assertIsNone(v.profile)


class Timing(unittest.IsolatedAsyncioTestCase):
    async def test_cached_exact_sentence_immediate_and_regular_passage_whole(self):
        sent=[]
        s=Sentences(sent.append,lambda text:text=='我在。')
        s.push('a','我在。',False)
        self.assertEqual(sent,[('a','我在。',False)])
        s.push('a',None,False)
        s.push('b','先说结论，没变的课件不用再处理。',False)
        s.push('b','只需要处理新材料。',False)
        self.assertEqual(len(sent),2)
        s.push('b',None,False)
        self.assertEqual(sent[-2],('b','先说结论，没变的课件不用再处理。只需要处理新材料。',False))
        s.push('c','这段话还没结束，',False)
        s.clear()
        self.assertFalse(any(t[0]=='c' for t in sent))


class Helper(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        mock=Path(self.tmp.name)/'helper'
        mock.write_text("""#!/usr/bin/env python3
import json, sys, struct, time
for line in sys.stdin:
    req=json.loads(line)
    s=req['text']
    if s=='stall':time.sleep(30)
    if s=='exit':sys.exit()
    n=6000
    value={'一':1000,'二':-400,'silent':0}.get(s,800)
    if s=='length':n=2
    sys.stdout.buffer.write(struct.pack('<II',24000,n*2)+struct.pack('<h',value)*n)
    sys.stdout.buffer.flush()
""")
        mock.chmod(0o700)
        self.voice=ResidentSpeech(mock)
    async def asyncTearDown(self):
        await self.voice.close()
        self.tmp.cleanup()
    async def test_rejects_invalid_input_before_start(self):
        for text,rate in [('',175),('语'*1600,190),('一',240)]:
            self.assertIsNone(await self.voice.render(text,rate))
        self.assertIsNone(self.voice.child)
    async def test_serial_pipe_and_close(self):
        import struct
        replies=await asyncio.gather(*(self.voice.render(t,200) for t in '一二一二'))
        self.assertEqual([struct.unpack_from('<h',r)[0] for r in replies],[1000,-400,1000,-400])
        p=self.voice.child
        await self.voice.close()
        self.assertIsNotNone(p.returncode)
        self.assertIsNone(self.voice.timer)
    async def test_cancel_then_fresh_result(self):
        task=asyncio.create_task(self.voice.render('stall',180))
        async with asyncio.timeout(2):
            while not self.voice.child:await asyncio.sleep(.005)
        p=self.voice.child
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):await task
        self.assertIsNotNone(p.returncode)
        self.assertIsNone(self.voice.child)
        self.assertTrue(await self.voice.render('一',180))
        self.assertIsNot(self.voice.child,p)
    async def test_missing_or_broken_helper_cools_down(self):
        for issue in ['exit','silent','length','stall','missing']:
            with self.subTest(issue=issue):
                self.voice.fail_until=0
                if issue=='missing':self.voice.path=Path(self.tmp.name)/'absent'
                self.assertIsNone(await self.voice.render(issue,200))
                self.assertIsNone(self.voice.child)
                self.assertIsNone(await self.voice.render('一',200))

    async def test_warm_restarts_after_last_client_closes(self):
        from realtime import RealtimeHub
        from types import SimpleNamespace as Record
        hub=Record(settings={"speechMode":"instant"},say_tts=Record(local=self.voice))
        for cycle in range(2):
            self.assertIsNone(self.voice.child)
            RealtimeHub.warm_tts_if_idle(hub)
            await asyncio.sleep(0)
            async with self.voice.lock:
                child=self.voice.child
                self.assertIsNotNone(child)
                self.assertIsNone(child.returncode)
            RealtimeHub.warm_tts_if_idle(hub)
            await asyncio.sleep(0)
            self.assertIs(child,self.voice.child)
            await self.voice.close()
            self.assertIsNotNone(child.returncode)

    async def test_original_voice_never_starts_system_speech_helper(self):
        from realtime import RealtimeHub
        from types import SimpleNamespace as Record
        for mode in ("natural","balanced"):
            hub=Record(settings={"speechMode":mode},say_tts=Record(local=self.voice),
                       breeze=Record(last_used=0.),_voice={})
            RealtimeHub.warm_tts_if_idle(hub)
            await asyncio.sleep(0)
            self.assertIsNone(self.voice.child)
