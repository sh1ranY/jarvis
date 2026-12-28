"""打断的规则：回答出声前，一点声响只让它先别开口；听清是一句话才算打断。
识别和合成用假的，不加载模型。运行：python test_barge.py"""
from __future__ import annotations

import asyncio
import time
import types
from typing import Any, Dict, List

import numpy as np

import realtime
from realtime import FRAME, SR_OUT, RealtimeHub, RTSession

SOUND = (np.ones(FRAME) * 6000).astype(np.int16)
QUIET = np.zeros(FRAME, dtype=np.int16)


class FakeWS:
    def __init__(self) -> None:
        self.log: List[Dict[str, Any]] = []
        self.audio_ms = 0.0

    async def send_json(self, m: Dict[str, Any]) -> None:
        self.log.append(m)

    async def send_bytes(self, b: bytes) -> None:
        self.audio_ms += len(b) / 2 / SR_OUT * 1000
        self.log.append({"t": "audio"})


class FakeTTS:
    """每个字 100 毫秒，合成得比播放快一倍。"""

    name = "fake"
    streams = 0
    last_used = float("inf")

    async def healthy(self) -> bool:
        return True

    async def stream(self, text: str, voice: Dict[str, Any]):
        for _ in text:
            await asyncio.sleep(0.05)
            yield bytes(int(SR_OUT * 0.1) * 2)


class Rig:
    """一个窗口的会话，加上假的耳朵、嘴和网关。"""

    opened: List[RTSession] = []

    def __init__(self, hears: str = "") -> None:
        self.hears = hears  # 识别会听成什么
        self.engines = []
        self.asr_sec = 0  # 转写要多久
        self.mine = True
        def recognize(*a):
            self.engines.append(a[3])
            said = self.hears
            time.sleep(self.asr_sec)
            return types.SimpleNamespace(text=said)
        asr = types.SimpleNamespace(transcribe_sync=recognize)
        state = types.SimpleNamespace(
            vad_model=types.SimpleNamespace(create_state=lambda: types.SimpleNamespace(step_512=lambda f: 0.95 if f.max() > 0 else 0.0, reset=lambda: None)),
            wake_detector=types.SimpleNamespace(create_oww_instance=lambda: None),
            asr_engine=asr,
            config={"wakeEnabled": False, "assistantName": "贾维斯", "wakePhrase": "hey jarvis", "silenceMs": 1350},
        )
        self.hub = RealtimeHub(lambda: state)
        self.hub.breeze = FakeTTS()
        self.brain = self.hub.brain = FakeWS()
        async def gateway(m):
            self.brain.log.append(m)
            if m["t"] == "heard" and self.mine is not None and (m["final"] or m["text"] in ("停", "贾维斯")):
                await self.tell("verdict", utt=m["utt"], n=m["n"], mine=self.mine)
        self.brain.send_json = gateway
        self.ws = FakeWS()
        self.s = RTSession(self.hub, self.ws, "c1", True, "listening")
        self.hub.sessions["c1"] = self.s
        Rig.opened.append(self.s)

    async def mic(self, ms: int, frame: np.ndarray = QUIET) -> None:
        for _ in range(ms // realtime.FRAME_MS):
            await self.s.feed(frame)
            await asyncio.sleep(realtime.FRAME_MS / 1000)

    async def tell(self, t: str, turn: str = "T2", **k: Any) -> None:
        await self.hub.on_brain_message({"t": t, "session": "c1", "turn": turn, **k})

    def to_brain(self, t: str) -> List[Dict[str, Any]]:
        return [m for m in self.brain.log if m["t"] == t]

    def order(self, *kinds: str) -> List[str]:
        return [m["t"] for m in self.brain.log if m["t"] in kinds]

    async def thinking(self) -> None:
        """上一轮 T1 说完了，这一轮 T2 刚问完、还在想。"""
        await self.tell("say", "T1", text="上一轮说过的话")
        await self.tell("turn_end", "T1")
        await self.mic(1000)
        await self.s.set_state("thinking", "commit")
        self.brain.log.clear()
        self.ws.log.clear()
        self.ws.audio_ms = 0


async def noise_while_thinking() -> None:
    for ms, hears in ((192, ""), (480, ""), (480, "好。")):
        r = Rig(hears)
        await r.thinking()
        await r.mic(ms, SOUND)
        assert r.s.state == "listening", "你一出声，界面就该显示在听"
        await r.tell("say", text="第五周讲的是建模")  # 这时候回答来了
        await r.tell("turn_end")
        await r.mic(1600)
        assert not r.to_brain("barge_in"), f"{hears!r}：只是一声响，不算打断"
        assert not r.to_brain("commit")
        assert r.ws.audio_ms == 800, f"{hears!r}：回答要整句说出来，实际 {r.ws.audio_ms} 毫秒"


async def words_while_thinking() -> None:
    r = Rig("WEEK 5")
    await r.thinking()
    await r.mic(200, SOUND)
    await r.tell("say", text="第五周讲的是建模")
    await r.mic(600, SOUND)
    assert r.ws.audio_ms == 0, "你还在说，它不能开口"
    await r.mic(1100)
    assert r.order("barge_in", "soft_end", "commit") == ["barge_in", "soft_end", "commit"], r.order("barge_in", "soft_end", "commit")
    assert r.to_brain("barge_in")[0]["turn"] == "T1"
    # 网关的叫停晚到一步：这时已经在想下一句了，不能把状态退回去
    await r.tell("cancel", reason="barge_in")
    assert r.s.state == "thinking"
    await r.tell("say", text="迟到的半句")
    await r.mic(300)
    assert r.ws.audio_ms == 0, "作废的那一轮不能再出声"


async def noise_during_filler() -> None:
    r = Rig("")
    await r.thinking()
    await r.tell("say", text="嗯，我看一下。稍等稍等稍等", filler=True)
    await r.mic(320)
    said = r.ws.audio_ms
    assert said > 0
    await r.mic(480, SOUND)
    assert any(m["t"] == "flush" for m in r.ws.log), "“稍等”要马上收声"
    await r.tell("say", text="第五周讲的是建模")
    await r.tell("turn_end")
    await r.mic(1800)
    assert not r.to_brain("barge_in")
    assert 800 <= r.ws.audio_ms - said < 1200, "接着说正式回答，剩下的“稍等”不用补"
    assert r.s.state == "listening"


async def words_after_filler() -> None:
    r = Rig("看到我桌面的文件吗")
    await r.thinking()
    await r.tell("say", text="稍等。", filler=True)
    await r.mic(600)
    await r.mic(480, SOUND)
    await r.mic(1100)
    b = r.to_brain("barge_in")
    assert len(b) == 1 and b[0]["turn"] == "T2" and b[0]["spokenText"] == "稍等。", b


async def words_during_answer() -> None:
    r = Rig("等一下")
    await r.thinking()
    await r.tell("say", text="稍等。", filler=True)
    await r.mic(1000)  # 稍等说完了，隔了半秒多才有回答
    await r.tell("say", text="两阶段锁分成加锁和放锁两段先加后放")
    await r.mic(640)
    await r.mic(320, SOUND)
    assert not r.to_brain("barge_in") and r.s._ducked
    await r.mic(900)
    assert r.order("barge_in", "soft_end", "commit") == ["barge_in", "soft_end", "commit"]
    assert 7 <= len(r.to_brain("barge_in")[0]["spokenText"].removeprefix("稍等。")) <= 14
    assert r.engines[-2:] == ["sensevoice", r.hub.asr_pref]
    for t in ("heard", "soft_end", "commit"):
        assert r.to_brain(t)[-1]["apps"] == ["测试"] and not r.to_brain(t)[-1]["named"]


async def during(mode):
    r = Rig({"stop": "停", "name": "贾维斯"}.get(mode, "晚饭吃什么"))
    answer = "两阶段锁分成加锁和放锁两段先加后放"
    r.mine = None if mode in ("timeout", "resume", "finish") else mode in ("stop", "name")
    await r.tell("say", text=answer)
    await r.tell("turn_end")
    await r.mic(192)
    await r.mic(576, SOUND // 30 if mode == "low" else SOUND)
    if mode == "low":
        assert not any(m["t"] in ("duck", "flush") for m in r.ws.log)
        return
    if mode in ("stop", "name"):
        assert len(r.to_brain("barge_in")) == 1 and not r.to_brain("commit")
        await r.mic(480)
        if mode == "name":
            assert r.to_brain("heard")[0]["named"] and r.to_brain("wake")[0]["source"] == "wake_phrase"
            assert r.s.state == "listening"
        return
    assert r.s._ducked
    if mode == "switch":
        await r.tell("standby")
        assert not r.s._ducked and not r.s._in_speech
        return
    if mode == "disconnect":
        await r.hub.disconnected(r.brain)
        assert not r.s._ducked and not r.s._unsure
        return
    if mode == "off":
        await asyncio.sleep(1.1)
        assert not r.s._ducked and not r.s._in_speech
        return
    await r.mic(320)
    if mode == "resume":
        old = r.to_brain("heard")[-1]
        r.hears += "，我问你呢"
        await r.mic(224, SOUND)
        await r.mic(320)
        new = r.to_brain("heard")[-1]
        assert new["final"] and new["text"] == r.hears and new["n"] > old["n"]
        await r.tell("verdict", utt=old["utt"], n=old["n"], mine=False)
        assert r.s._unsure
        await r.tell("verdict", utt=new["utt"], n=new["n"], mine=True)
        await r.mic(576)
        assert len(r.to_brain("commit")) == 1
        return
    await r.mic(1152)
    assert not r.s._ducked and r.ws.audio_ms == 100 * len(answer) and r.to_brain("spoke")
    assert not r.order("commit", "barge_in") and r.hub.asr_pref not in r.engines
    if mode == "other":
        assert any(m["t"] == "ignored" and m["text"] == r.hears for m in r.ws.log)


async def ignored(woke):
    r = Rig("贾维斯还挺好用的" if woke else "你吃饭了吗")
    if woke:
        r.s.state = "standby"
    before = r.s._engaged
    await r.mic(512, SOUND)
    await r.mic(864)
    await r.tell("ignored", utt=r.to_brain("commit")[0]["utt"])
    assert not any(m["t"] in ("partial", "final") for m in r.ws.log)
    assert r.ws.log[-1]["t"] == "ignored" and r.ws.log[-1]["text"] == r.hears
    assert r.s._last_voice == before
    if woke:
        assert r.to_brain("wake")[0]["source"] == "wake_sentence"
    else:
        r.hub.settings["idleSec"] = 1
        await r.mic(64)
    assert r.s.state == "standby"


async def mic_off_midway() -> None:
    r = Rig("")
    await r.thinking()
    await r.mic(320, SOUND)
    await r.tell("say", text="第五周讲的是建模")
    await asyncio.sleep(1.8)  # 麦克风关了，再也没有下一帧
    assert r.ws.audio_ms == 800, "不能一直等下去"


async def stop_button() -> None:
    r = Rig()
    await r.thinking()
    await r.tell("say", text="第五周讲的是建模")
    await r.s._barge_in(realtime.time.monotonic(), by="stop")
    await r.mic(500)
    assert r.to_brain("barge_in")[0]["by"] == "stop"
    assert r.ws.audio_ms == 0 and r.s.state == "listening"


async def unchanged_pause():
    r = Rig("好啦暂停暂停好帮我看…我的邮件里面有没有谁给我发邮件")
    await r.mic(640, SOUND)
    await r.mic(320)
    assert not r.to_brain("commit")
    await r.mic(960, SOUND)
    r.hears += "。"
    await r.mic(320)
    assert len(r.to_brain("commit")) == 1


async def broken_pauses(same: bool) -> None:
    # 旁边断断续续有人声：每次停顿 288 毫秒，转写要 200 毫秒，还没回来就又有声音了
    r = Rig("什么样的事务是可恢复的你详细讲一下")
    r.asr_sec = 0.2
    await r.mic(1600, SOUND)
    for i in range(7):
        await r.mic(288)
        if not same:
            r.hears += "一二三四五六七"[i]  # 他真的又说了新字
        await r.mic(320, SOUND)
        if r.to_brain("commit"):
            break
    assert bool(r.to_brain("commit")) == same


async def main() -> None:
    realtime.recording_apps = lambda: ["测试"]
    realtime.VERDICT_SEC = 0.8
    await asyncio.gather(
        unchanged_pause(), broken_pauses(True), broken_pauses(False), ignored(True), ignored(False), *(during(m) for m in ("other", "low", "stop", "name", "timeout", "resume", "off", "disconnect", "switch")),
        noise_while_thinking(), words_while_thinking(), noise_during_filler(), words_after_filler(),
        words_during_answer(), mic_off_midway(), stop_button(),
    )
    for s in Rig.opened:
        await s.close()
    await asyncio.sleep(0)
    # 附和、笑、清嗓子不是新的一句；识别常把“嗯”写成“恩”，“咳咳”写成“可可可”
    for text in ["嗯", "恩.", "好的", "好啊", "可可可", "咳，咳咳", "哈哈哈", "对对对", "是的", "没错", "OK", "Mm hmm", "行吧"]:
        assert realtime.BACKCHANNEL.match(text), f"「{text}」只是应一声"
    for text in ["还有第六周", "可以", "不是", "好像不对", "对了，作业呢", "行程呢", "WEEK 5", "停", "是什么意思", "human"]:
        assert not realtime.BACKCHANNEL.match(text), f"「{text}」是在说话"
    print("全部通过")


if __name__ == "__main__":
    asyncio.run(main())
