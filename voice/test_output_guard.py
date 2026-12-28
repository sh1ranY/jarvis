"""No microphone or model. Use fake CoreAudio, WebSocket & synthesis."""
import asyncio
import time
import unittest
from unittest.mock import patch
import struct
import mic_users
from test_barge import Rig
from output_guard import occupied, OutputGuard

class InputOwners(unittest.TestCase):
    def active(self, *extra):
        paths = [
            "/System/Library/PrivateFrameworks/CoreSpeech.framework/corespeechd",
            "/usr/libexec/historicalaudiod",
            "/Applications/贾维斯.app/Contents/MacOS/JarvisApp",
            *extra,
        ]
        def query(obj, prop):
            if prop == "prs#":
                return b"".join(struct.pack("<I", n) for n in range(len(paths)))
            return struct.pack("<i", 1 if prop == "piri" else obj)
        with patch.object(mic_users, "_ca", object()), patch.object(mic_users, "_get", side_effect=query), patch.object(mic_users, "_app_of", side_effect=paths.__getitem__):
            return mic_users.recording_apps()

    def test_transient_process_exit_does_not_hide_another_call(self):
        def get(obj, prop):
            if prop == "prs#":
                return struct.pack("<II", 22, 23)
            if prop == "ppid" and obj == 23:
                return b""
            return struct.pack("<I", 1)
        with patch.object(mic_users,"_ca",object()), patch.object(mic_users,"_get",side_effect=get), \
             patch.object(mic_users,"_app_of",return_value="/Applications/FaceTime.app/Contents/MacOS/FaceTime"):
            self.assertEqual(mic_users.recording_apps(),["FaceTime"])

    def test_idle_mac_can_listen_and_reply(self):
        apps = self.active()
        self.assertEqual(apps, ["贾维斯"])
        self.assertFalse(occupied("native", apps))

    def test_call_or_dictation_still_blocks(self):
        for name in ["WeChat", "Codex", "FaceTime", "corespeechd", "historicalaudiod"]:
            with self.subTest(app=name):
                apps = self.active(f"/Applications/{name}.app/Contents/MacOS/{name}")
                self.assertEqual(apps, ["贾维斯", name])
                self.assertTrue(occupied("native", apps))

class AudioBoundary(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.apps = ["贾维斯"]
        self.mic = patch('realtime.recording_apps', side_effect=lambda:list(self.apps))
        self.probe = self.mic.start()
        self.r = Rig()
        self.r.s._output_guard.period = .05
    async def asyncTearDown(self):
        await self.r.s.close()
        self.mic.stop()
    async def waitFor(self, kind):
        async with asyncio.timeout(3):
            while not self.r.to_brain(kind):
                await asyncio.sleep(.01)
        return self.r.to_brain(kind)[0]
    async def test_scope(self):
        self.assertFalse(occupied('browser',['贾维斯','Google Chrome Helper','Safari']))
        self.assertTrue(occupied('native',['Safari']))
        self.assertFalse(occupied('native',['jarvis']))
        self.assertFalse(occupied(None,['通话']))
        self.assertTrue(occupied('browser',['Safari','通话']))
        self.apps.append('视频会议')
        await self.r.tell("say", text="好")
        await self.r.tell("turn_end")
        await self.waitFor("spoke")
        self.assertGreater(self.r.ws.audio_ms,0)
        self.probe.assert_not_called()
    async def test_call_before_speech(self):
        self.apps.append("保密应用名")
        await self.r.tell("say", text="这句话不应播报",micScope='native')
        await self.r.tell("turn_end")
        event = await self.waitFor("other_input")
        self.assertEqual(event,{'t':'other_input','session':'c1','turn':'T2'})
        self.assertEqual(self.r.s.state,"standby")
        self.assertFalse(self.r.to_brain("spoke"))
        self.assertEqual(self.r.ws.audio_ms,0)
        self.assertNotIn("保密应用名",repr(self.r.ws.log+self.r.brain.log))
        self.assertIsNone(self.r.s._output_guard.watcher)
    async def test_call_while_playing(self):
        await self.r.tell("say",text="请在水沸腾后再继续下一步",micScope="browser")
        await self.r.tell("say",text="剩下的也要静默",micScope="browser")
        await self.r.tell("turn_end")
        async with asyncio.timeout(2):
            while not self.r.ws.audio_ms:await asyncio.sleep(.01)
        self.apps.append("通话")
        await self.waitFor("other_input")
        at = self.r.ws.audio_ms
        await asyncio.sleep(.2)
        self.assertEqual(self.r.ws.audio_ms,at)
        self.assertLess(at,1000)
        self.assertIn("flush",[v["t"] for v in self.r.ws.log])
        self.assertFalse(self.r.to_brain("spoke"))
        self.assertEqual(len(self.r.to_brain("other_input")),1)
        self.assertIsNone(self.r.s._output_guard.watcher)
    async def test_measure_first_content_after_filler(self):
        self.r.s._metric_origin=time.monotonic()-.67
        self.r.s._commit_at=time.monotonic()
        self.r.s._await_first_audio=True
        await self.r.tell("say", text="我看一下",filler=True,micScope="native")
        await self.r.tell("say", text="三点",micScope="native")
        await self.r.tell("say", text="整",micScope="native")
        await self.r.tell("turn_end")
        first=await self.waitFor("metrics")
        self.assertTrue(first['firstAudioIsFiller'])
        self.r.s._speech_end=time.monotonic()  # e.g. an unrelated sound
        answer=await self.waitFor("answer_audio")
        self.assertGreater(answer["speechEndToContentPacketMs"],first["speechEndToFirstAudioMs"]+100)
        self.assertGreaterEqual(answer["queuedAheadMs"],0)
        self.assertNotIn("text",answer)
        await self.waitFor("spoke")
        self.assertEqual(len(self.r.to_brain('answer_audio')),1)
        self.assertIsNone(self.r.s._output_guard.watcher)
        self.assertEqual(self.r.s._scopes,{})
    async def test_silent_gap_rechecks_and_cancellation(self):
        await self.r.tell("say", text="好",micScope="native")
        await asyncio.sleep(.38)
        self.assertGreater(self.r.ws.audio_ms,0)
        self.assertIsNone(self.r.s._output_guard.watcher)
        self.apps.append("通话")
        await self.r.tell("say", text="正文",micScope="native")
        await self.waitFor("other_input")
        self.assertLessEqual(self.r.ws.audio_ms,100)
        stopped=[]
        async def silence(t):stopped.append(t)
        def slow():
            time.sleep(.08)
            return ['通话']
        guard=OutputGuard(slow,silence)
        task=asyncio.create_task(guard.permit('old','native'))
        await asyncio.sleep(.02)
        guard.stop()
        self.assertFalse(await task)
        self.assertEqual(stopped,[])
    async def test_no_audio_does_not_credit_previous_playback(self):
        await self.r.tell("say","A",text="好")
        await self.r.tell("turn_end","A")
        await self.waitFor("spoke")
        self.r.brain.log.clear()
        await self.r.tell("turn_end","B")
        self.assertEqual((await self.waitFor("spoke"))["audioMs"],0)

if __name__=="__main__":unittest.main()

class DeviceOwnership(unittest.TestCase):
    """CoreAudio 上看到活动标记，但该系统服务并没有列出设备的情况。"""
    daemon = "/usr/libexec/replayd"

    def owners(self, *, devices=(0,0,0), own=1, actual=None, owner=None, call=False, output=0):
        paths = [owner or self.daemon, "/Applications/贾维斯.app/Contents/MacOS/JarvisApp"]
        if call:
            paths.append("/Applications/FaceTime.app/Contents/MacOS/FaceTime")
        def query(obj, prop):
            if prop == "prs#":
                return b"".join(struct.pack("<I", n) for n in range(len(paths)))
            if prop == "ppid":
                return struct.pack("<i", obj)
            return struct.pack("<I", output if prop == "piro" else 1)
        class Audio:
            def AudioObjectGetPropertyDataSize(self, obj, addr, n, data, size):
                import ctypes
                key = ctypes.cast(addr, ctypes.POINTER(mic_users._Addr)).contents
                if key.sel != mic_users._code("pdv#"):
                    raise AssertionError("unexpected property")
                scope = ["inpt","outp","glob"].index(key.scope.to_bytes(4,"big").decode())
                count = devices[scope] if obj.value == 0 else own
                if count is None:
                    return -1
                ctypes.cast(size,ctypes.POINTER(ctypes.c_uint32))[0] = count*4
                return 0
        class Sys:
            def proc_pidpath(self,pid,buf,size):
                buf.value=(actual or paths[pid]).encode()
                return len(buf.value)
        with patch.object(mic_users, "_ca", Audio()), patch.object(mic_users, "_sys", Sys()), \
             patch.object(mic_users, "_get", side_effect=query), patch.object(mic_users, "_app_of", side_effect=paths.__getitem__):
            return mic_users.recording_apps()

    def test_only_verified_device_free_system_process_does_not_stop_playback(self):
        self.assertEqual(self.owners(),['贾维斯'])
        self.assertFalse(occupied('native',self.owners()))
        self.assertEqual(self.owners(call=True),['贾维斯','FaceTime'])
        self.assertTrue(occupied('native',self.owners(call=True)))

    def test_any_device_or_unavailable_or_shared_identity_stays_guarded(self):
        for params in [dict(devices=(1,0,0)),dict(devices=(0,1,0)),dict(devices=(0,0,1)),
                       dict(devices=(None,0,0)),dict(devices=(0,None,0)),dict(devices=(0,0,None)),
                       dict(own=0),dict(own=None),dict(output=1),dict(actual='/tmp/replayd'),
                       dict(owner='/tmp/replayd'),dict(owner='/Applications/replayd.app/Contents/MacOS/replayd')]:
            with self.subTest(params=params):
                self.assertTrue(occupied('native',self.owners(**params)))
