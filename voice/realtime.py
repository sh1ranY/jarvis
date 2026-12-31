"""Session and playout logic for injected local recognizers, transports and synthesizers.
No HTTP listener, microphone capture or model service is started in this edition.
"""
from __future__ import annotations

import asyncio
import collections
import contextlib
import os
import re
import time
import uuid
from typing import Any, Callable, Deque, Dict, List, Optional, Set

import numpy as np
from typing import Protocol


class WebSocket(Protocol):
    async def send_json(self, data: dict) -> None: ...
    async def send_bytes(self, data: bytes) -> None: ...


from audio_engine import WakeWordDetector, normalize_stem_transcript
from endpoint_policy import SOFT_MS, commit_silence_ms, stable_pause
from words import Vocabulary
from first_sentence import FirstSentence, use_or_render
from speech_pipe import SpeechStream
from focus import Preview, after_correction, settle, terms, topic, reviewable, framed
from quick_voice import VoiceLines
from mic_users import recording_apps
from output_guard import OutputGuard, occupied
from stop_gate import StopOnly
from sentence_audio import Sentences, play_voice, edge_quiet_ms, paragraph_pause_ms
from local_asr import safe_repair

FRAME = 512            # 32ms @ 16kHz
FRAME_MS = 32
OWW_FRAME = 1280       # 80ms，唤醒词模型的帧长
SR_OUT = 24000
ONSET_FRAMES = 3       # 连续 3 帧（96ms）有人声才算开口
PAUSE_VOICED_FRAMES = 8  # 放轻后又听到 256 ms 人声，先停播放指针，结论要等整句
BARGE_FRAMES = 6       # 贾维斯说话时要连续 6 帧（192ms）人声，才当作有人开口
OVER_RMS = 0.013       # 贾维斯说话时低于这个音量（-38 分贝）的不听。实测它自己的声音从喇叭漏回来平均 -55 分贝，你说话在 -25 左右
PEEK_FRAMES = 8        # 贾维斯说话时你开了口：每 256ms 认一遍你说到哪了，喊停不用等你说完
ASR_GRACE_SEC = 4.0    # 实时语音等本地转写的最低上限，包含等待识别器空闲的时间
VERDICT_SEC = 1.2      # 判断在本机完成，网关断连时不能一直压着音量
PREROLL_FRAMES = 12    # 开口前保留 384ms，避免吃掉第一个字
MAX_UTT_SAMPLES = 16000 * 40
IDLE_TO_STANDBY_SEC = 60.0
BRIEF_LISTEN_SEC = 12.0       # 主动念完一条消息或提醒后，等你接话的时间
ECHO_TAIL_SEC = 0.4
BUSY_WAIT_SEC = 4.0       # 语音模型正忙时，最多等这么久再放弃这一句
TTS_IDLE_WARM_SEC = 20.0  # 语音模型闲置超过这么久，你一开口就先把它热好
MS_PER_CHAR = 185.0       # 估算一句话有多长的起始值（实测 5~6.5 字每秒），之后按实际更新
BLOCK = SR_OUT * 80 // 1000 * 2
STRETCH_VOICED = True  # 合成跟不上时延长有声段，试听对照时改为 False
# 它还在想的时候你应的一声、笑一声、清嗓子，不是在说新的事。识别会把“嗯”写成“恩”，“咳咳”写成“可可可”
BACKCHANNEL = re.compile(r"^(?:[嗯恩摁哦噢喔啊呃额唔哼哈呵嘿咳可克好行对是]|没错|okay|ok|h*m++|uh++|um++|[\s,，.。!！~、])+[的吧啊]?[\s,，.。!！~]*$", re.IGNORECASE)
DISMISS = re.compile(r"^(先这样|退下吧|退下|再见|休息吧|拜拜|不用了先这样)[。！!\s]*$")


# ----------------------------------------------------------------------------
# 语音合成后端：统一输出 24kHz 单声道 PCM16 的流
# ----------------------------------------------------------------------------
def stretch(pcm: bytes, extra_ms: float) -> bytes:
    """只有下一包赶不上时才延长有声段。在相似波形处重叠相加，保留采样率和音高。"""
    if extra_ms < 2 or len(pcm) != BLOCK:
        return pcm
    x = np.frombuffer(pcm, np.int16).astype(np.float32)
    # 在目标回退点前后各找 4ms，让拼接处的 8ms 尽量相似。
    width = SR_OUT * 8 // 1000
    end = len(x) - width * 2
    target = end - round(min(52, extra_ms) * SR_OUT / 1000)
    lo, hi = max(0, target - width // 2), min(end - 1, target + width // 2)
    left = x[end:end + width]
    window = x[lo:hi + width]
    energy = np.cumsum(np.r_[0., window * window])
    score = 2 * np.correlate(window, left) - (energy[width:] - energy[:-width])
    start = lo + int(np.argmax(score))
    ramp = np.linspace(0, 1, width, dtype=np.float32)
    cross = left * (1 - ramp) + x[start:start + width] * ramp
    return np.concatenate((x[:end], cross, x[start + width:])).astype(np.int16).tobytes()


class NoSynthesizer:
    """An unavailable backend signals a missing adapter without starting a service."""
    name = "unconfigured"
    last_used = 0
    streams = 0

    async def healthy(self):
        return False

    async def stream(self, text, voice):
        raise RuntimeError("Inject a local synthesizer before starting playback")
        yield b""


class RTSession:
    def __init__(self, hub: "RealtimeHub", ws: WebSocket, sid: str, aec: bool, state: str) -> None:
        self.hub = hub
        self.ws = ws
        self.sid = sid
        self.aec = aec
        self.state = state  # standby | listening | thinking | speaking
        self.vad = hub.vad_model.create_state()
        self.oww = hub.wake_detector.create_oww_instance()

        self._rem = np.zeros(0, dtype=np.int16)
        self._oww_rem = np.zeros(0, dtype=np.int16)
        self._preroll: Deque[np.ndarray] = collections.deque(maxlen=PREROLL_FRAMES)
        self._chunks: List[np.ndarray] = []
        self._in_speech = False
        self._sealed = False
        self._cut_quiet: Optional[int] = None
        self._onset = 0
        self._silence = 0
        self._soft: Optional[Dict[str, Any]] = None
        self._soft_started = False
        self._soft_token = 0
        self._pause = None
        self._utt = ""
        self.preview = Preview()
        self._first_sentence = FirstSentence()
        self._stop_gate = StopOnly()
        self._level_n = 0
        self._last_voice = time.monotonic()
        self._speech_end = 0.0      # 最后一帧人声的时刻
        self._commit_at = 0.0
        self._await_first_audio = False

        self._q: "asyncio.Queue[tuple[str, Optional[str], bool]]" = asyncio.Queue()
        self._cancelled: Set[str] = set()
        self._turn = ""             # 最后出过声的那一轮
        self._next_turn = ""        # 最后送来要说的那一轮，可能还没出声
        self._held: Optional[str] = None    # 听到声响先收着没说，记下原来的状态，确认是杂音就回去
        self._unsure = False        # 你开口时它正在说或正在想，还没弄清是不是在跟它说
        self._ducked = False        # 放轻了，等弄清
        self.can_pause = False      # 只对支持暂停播放指针的客户端启用
        self._frozen_at = 0.0
        self._overlap_frames = 0
        self._peek_at = 0
        self._asked = 0             # 只允许最新一次的判定生效
        self._private_ignore = True
        self._answer: Optional["asyncio.Future[bool]"] = None
        self._engaged = time.monotonic()    # 上一次真的在跟它打交道的时刻。旁边有人聊天不算，到点照样回待机
        self._acoustic_wake = False
        self._woke_utt = ""                 # 是哪一句话把它从待机叫醒的
        self._pending = None
        self._watch = None
        self._during = ""
        self._frame_at = 0.0        # 最近一帧麦克风声音到的时刻
        self._play_until = 0.0      # 估算客户端播完的时刻
        self._gate_until = 0.0
        self._sent_ms = 0.0
        self._segs: List[Dict[str, Any]] = []   # 这一轮每句话在音频里的起止位置，用来算“实际说到哪”
        self._underrun_ms = 0.0                 # 这一轮里声音断续的总时长
        self._underruns = 0
        self._body_units = 0
        self._between_units_ms = 0.0
        self._output_mode = None
        self._scopes: Dict[str,str] = {}
        self._synth_turn = None
        self._render_task = None
        self._sentences = Sentences(self._q.put_nowait, first_ready=self._ready_line)
        self._output_guard = OutputGuard(lambda: recording_apps(), self._other_input,
            active=lambda turn: not self._closed and (self._synth_turn == turn or self._frozen_at > 0 or self._play_until > time.monotonic()))
        self._metric_origin = 0.
        self._metric_waiting = None
        self._speaker_task = asyncio.create_task(self._speaker())
        self._closed = False
        self._from_standby = False              # 这一轮是不是从待机里主动开口的（来消息、到点提醒）
        self._brief: Set[str] = set()           # 主动念完只等一小会儿的那几轮
        self._idle_sec: Optional[float] = None  # 主动念完后的短等待；你一开口就恢复正常

    # ---- 基础 ----
    @property
    def barge_ok(self) -> bool:
        mode = str(self.hub.settings.get("bargeIn", "auto"))
        if mode == "on":
            return True
        if mode == "off":
            return False
        return self.aec  # auto：客户端有回声消除才允许插话

    async def send(self, payload: Dict[str, Any]) -> None:
        if self._closed:
            return
        try:
            await self.ws.send_json(payload)
        except Exception:
            self._closed = True

    async def set_state(self, state: str, reason: str = "") -> None:
        self._held = None
        if state != 'speaking':
            self._stop_gate.reset()
        if state == "standby":
            self._acoustic_wake = False
            self.preview.invited_until = 0.
        if state == "standby" and reason == "manual":
            # A pending render may have no audible turn yet. It must never wake
            # the player again after a manual change to standby.
            if (self._sentences.pending or not self._q.empty() or self._play_until > time.monotonic() or
                    (self._synth_turn and self._synth_turn not in self._cancelled)):
                await self.cancel(self._synth_turn or self._next_turn or self._turn, reason="standby")
            self._reset_utt()
            self._cut_quiet = None
            self.preview.library_until=0.
            self._pending = None
        if state == self.state:
            return
        if self.state == "speaking":
            await self._duck(False)
        self.state = state
        msg = {"t": "state", "session": self.sid, "state": state, "reason": reason}
        await self.send(msg)
        await self.hub.to_brain(msg)

    def _reset_utt(self, *, committed=False) -> None:
        if not committed:
            self._first_sentence.clear()
        self.preview.clear()
        if self._watch:
            self._watch.cancel()
            self._watch = None
        if self._answer and not self._answer.done():
            self._answer.cancel()
        self._answer = None
        self._chunks = []
        self._sealed = False
        self._in_speech = False
        self._onset = 0
        self._silence = 0
        self._soft = None
        self._soft_started = False
        self._soft_token += 1
        self._unsure = False
        self._private_ignore = True

    # ---- 上行音频 ----
    async def feed(self, pcm16: np.ndarray) -> None:
        if len(pcm16) == 0:
            return
        buf = np.concatenate([self._rem, pcm16]) if len(self._rem) else pcm16
        n = len(buf) // FRAME
        self._rem = buf[n * FRAME :].copy()
        for i in range(n):
            await self._frame(buf[i * FRAME : (i + 1) * FRAME])

    async def _frame(self, frame: np.ndarray) -> None:
        now = self._frame_at = time.monotonic()
        f32 = frame.astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(np.square(f32))))

        speaking = self.state == "speaking"
        gated = (speaking or now < self._gate_until) and not self.barge_ok

        self._level_n += 1
        if self._level_n >= 2:  # 约 15 次/秒，给界面上的光球用
            self._level_n = 0
            lvl = {"t": "level", "session": self.sid, "rms": 0.0 if gated else min(1.0, round(rms * 4.8, 3))}
            await self.send(lvl)

        if gated:
            # Without echo cancellation, the visible host can accept a near-field
            # stop in auto mode. Never send these samples to the dialogue path.
            if (speaking and self.hub.settings.get('bargeIn', 'auto') == 'auto'
                    and self.preview.enabled and self._turn and not self._frozen_at):
                self._stop_gate.watch(self, f32, rms)
            else:
                self._stop_gate.reset()
            if self._in_speech or self._chunks:
                await self._ignore()
            self._preroll.clear()
            return

        # 截断后的连读尾巴仍是原来那句话，例如“不要 | 打开数据板”。
        # 认完前半句也不能让后半句变成新命令。只计连续静音，不缓存声音。
        if self._cut_quiet is not None:
            speech = self.vad.step_512(f32) >= .32 and rms >= .0018
            self._cut_quiet = 0 if speech else self._cut_quiet + 1
            if self._cut_quiet * FRAME_MS >= SOFT_MS:
                self._cut_quiet = None
            elif self.state == "listening" and not self._sealed:
                idle = self._idle_sec or float(self.hub.settings.get("idleSec", IDLE_TO_STANDBY_SEC))
                if now - self._last_voice > idle:
                    await self.set_state("standby","idle_timeout")
            return

        # 已封口的音频不能再因一个短停顿被撤回、追加和重跑。
        # 手动退出、超时、错误和正常提交都会经过 _reset_utt。
        if self._sealed:
            return
        prob = self.vad.step_512(f32)

        if self.state == "standby":
            await self._wake_feed(frame)

        # 它在说话时，喇叭漏回来的声音也像人声：不够响的不算，不然你说完了它还以为你没停
        is_speech = (prob >= (0.6 if speaking else 0.45) and rms >= (OVER_RMS if speaking else 0.0025)) or (
            self._in_speech and prob >= 0.32 and rms >= (OVER_RMS * 0.6 if speaking else 0.0018)
        )

        if not self._in_speech:
            self._preroll.append(f32)
            if is_speech:
                self._onset += 1
                if self._onset >= (BARGE_FRAMES if speaking else ONSET_FRAMES):
                    self._in_speech = True
                    self._chunks = list(self._preroll)
                    # 预录帧只属于这句话。快速接话时不能把上句的开头再送进识别器。
                    self._preroll.clear()
                    self._silence = 0
                    self._first_sentence.clear()
                    self._soft = None
                    self._soft_started = False
                    self._soft_token += 1
                    self._pause = None
                    self._utt = uuid.uuid4().hex[:10]
                    self.preview.start(time.monotonic())
                    if self._acoustic_wake:
                        self._woke_utt = self._utt
                        self._acoustic_wake = False
                    self._last_voice = self._speech_end = now
                    self._during = self.state
                    self._watch = asyncio.get_running_loop().call_later(1, self._check_mic)
                    over = speaking and self._answering(self._turn) and now < self._play_until + 0.4
                    if self.state in ("speaking", "thinking"):
                        self._unsure = True
                        self._peek_at = len(self._chunks) + PEEK_FRAMES
                        if over:
                            await self._duck(True)
                        else:
                            await self._hold(now)
                    if self.state != "standby":
                        self.hub.warm_tts_if_idle()
                        ev = {"t": "speech_start", "session": self.sid, "utt": self._utt}
                        if not over:
                            await self.send(ev)
                        await self.hub.to_brain(ev)
            else:
                self._onset = 0
                idle = self._idle_sec or float(self.hub.settings.get("idleSec", IDLE_TO_STANDBY_SEC))
                if self.state == "listening" and (now - self._last_voice) > idle:
                    await self.set_state("standby", "idle_timeout")
            return

        # ---- 正在说话 ----
        self._chunks.append(f32)
        if len(self._chunks) * FRAME >= MAX_UTT_SAMPLES:
            # 强制收尾只允许一个在途版本。短暂停顿发出的旧结果全部失效。
            self._sealed = self._soft_started = True
            self._cut_quiet = 0
            self._soft_token += 1
            self._first_sentence.clear()
            self._soft = None
            if self._answer and not self._answer.done():
                self._answer.cancel()
            self._answer = None
            self._preroll.clear()
            asyncio.create_task(self._soft_pass(self._soft_token, force=True))
            return
        if is_speech:
            self.preview.consider(self, recording_apps)
        if self._unsure and len(self._chunks) >= self._peek_at:
            self._peek_at += PEEK_FRAMES * (1 if len(self._chunks) < 100 else 4)
            asyncio.create_task(self._peek(self._utt, list(self._chunks)))
        if is_speech:
            self._last_voice = now
            self._speech_end = now
            if speaking and self.can_pause and self._ducked and self._unsure and not self._frozen_at:
                self._overlap_frames += 1
                if self._overlap_frames >= PAUSE_VOICED_FRAMES:
                    self._frozen_at = now
                    await self.send({"t":"duck","on":True,"hold":True})
            if self._silence and (self._soft is not None or self._soft_started):
                # 停了一下又接着说：之前“提前想”的内容作废
                had_soft = self._soft is not None or self._answer is not None
                if self._answer and not self._answer.done():
                    self._answer.cancel()
                self._answer = None
                self._first_sentence.clear()
                self._soft = None
                self._soft_started = False
                self._soft_token += 1
                if had_soft and (self.state != "standby" or self.preview.direct):
                    await self.hub.to_brain({"t": "resume", "session": self.sid, "utt": self._utt})
            self._silence = 0
        else:
            self._silence += 1
            sil_ms = self._silence * FRAME_MS
            soft_ms = SOFT_MS
            if self.preview.enabled and not self._unsure:
                # This launches inference only. Silence still has to satisfy the
                # end-of-turn policy, and a resumed phrase cancels this snapshot.
                reading = self.preview.current in ("board","today","study","deadlines","attention")
                named = self._woke_utt == self._utt or self.preview.invited
                soft_ms = 64 if reading or named else 160
            if sil_ms >= soft_ms and not self._soft_started:
                self._soft_started = True
                asyncio.create_task(self._soft_pass(self._soft_token))
            if self._soft is not None and sil_ms >= self._soft["commitMs"]:
                await self._commit(now)
                return

    def busy_for_indexing(self) -> bool:
        # 刚结束的问答留出一小段追问时间。静静等下一句时不占用整段空闲期。
        if self._synth_turn or self._sentences.pending or not self._q.empty():
            return True
        if self.state != "listening":
            return self.state != "standby"
        return bool(self._in_speech or self._sealed or self._held or self._pending or
                    time.monotonic() - max(self._last_voice, self._engaged) < 12.0)

    def _check_mic(self) -> None:
        # 切窗、关麦后没有静音帧，不能靠下一次停顿恢复音量。
        left = self._frame_at + 1 - time.monotonic()
        if left > 0:
            self._watch = asyncio.get_running_loop().call_later(left, self._check_mic)
        elif not self._closed:
            asyncio.create_task(self._ignore())

    async def _wake_feed(self, frame: np.ndarray) -> None:
        cfg = self.hub.get_config()
        if not cfg.get("wakeEnabled", True):
            return
        joined = f"{cfg.get('wakePhrase', '')} {cfg.get('assistantName', '')}".lower()
        if "jarvis" not in joined and "贾维斯" not in joined:
            return
        buf = np.concatenate([self._oww_rem, frame]) if len(self._oww_rem) else frame
        n = len(buf) // OWW_FRAME
        for i in range(n):
            scores = self.oww.predict(buf[i * OWW_FRAME : (i + 1) * OWW_FRAME])
            if max((float(v) for v in scores.values()), default=0.0) >= 0.42:
                self.oww.reset()
                await self.wake("wake_word")
                break
        self._oww_rem = buf[n * OWW_FRAME :].copy()

    async def wake(self, source: str, named: bool = False, *, exact_name: bool = False) -> None:
        if source == "wake_phrase" and exact_name and named:
            # Timing hint for ONE follow-up after an exact name spoken alone.
            # Does not enter the attention decision and carries no audio or text.
            self.preview.invited_until = time.monotonic() + 2.0
        if source == "summon":
            self._cut_quiet = None
        if source == "wake_word":
            # 声学唤醒可能发生在一句话中间。等整句转写后才能知道是不是只喊了名字。
            self._acoustic_wake = not self._in_speech
            self._woke_utt = self._utt if self._in_speech else ""
            self._last_voice = time.monotonic()
        elif source != "wake_sentence":
            self._last_voice = self._engaged = time.monotonic()
            self._idle_sec = None
        if self.state == "standby":
            await self.set_state("listening", source)
        self.hub.warm_tts_if_idle()
        ev = {"t": "wake", "session": self.sid, "source": source}
        await self.send(ev)
        apps = await asyncio.to_thread(recording_apps)
        # Only the recognition of a standalone configured name can bridge
        # a natural pause. Do not send wake transcripts, audio or speaker data.
        proof = {}
        if source == "wake_phrase" and exact_name and named and self._speech_end:
            proof["nameAgeMs"] = int(max(0, time.monotonic() - self._speech_end) * 1000)
        await self.hub.to_brain({**ev, "apps": apps, "named": named, **proof})

    def _repair(self, text: str) -> str:
        vocab = getattr(self.hub.asr, "words", None)
        return terms(safe_repair(text, vocab))

    def _match(self, text):
        cfg = self.hub.get_config()
        matched, _, rest = WakeWordDetector.match_wake_in_text(
            text, str(cfg.get("wakePhrase", "hey jarvis")), str(cfg.get("assistantName", "贾维斯")))
        return matched, matched and rest != normalize_stem_transcript(text), matched and not re.sub(r"[\s,，.。!！?？]+", "", rest)

    async def _soft_pass(self, token: int, force: bool = False) -> None:
        try:
            await self._recognize_pause(token, force)
        except Exception:
            if token != self._soft_token or self._closed:
                return
            # 没有听清插话对象时，恢复音量前先清空播报。不能自动重播私信。
            overlap = self._unsure and bool(self._held or self._ducked or self.state in ("speaking", "thinking"))
            if overlap:
                self._reset_utt()
                self._preroll.clear()
                self._await_first_audio = False
                self._pending = None
                await self._barge_in(time.monotonic(), by="asr_error")
                await self.set_state("standby", "asr_error")
            else:
                await self._ignore()
            if self.state != "standby" or overlap:
                await self.send({"t": "asr_error", "paused": overlap})

    async def _drop_fragment(self, token: int, text: str, force: bool, disclose: bool = False) -> None:
        """A comma must not turn the next clause of a phone call into a new instruction.
        Keep only the current utterance in RAM and wait for its existing soft token.
        If the user continues, _frame invalidates it and recognizes the entire sentence.
        """
        prefix = re.sub(r"[\s，。！？,.!?、…]+", "", text).lower()
        gap = .72 if len(prefix) <= 2 or prefix.startswith(("喂", "哈喽", "hello")) else .56
        # Keep a dropped introductory clause in *this* utterance a little longer.
        # Otherwise “他说，打开数据板” can re-enter standby as “打开数据板”.
        if self.state == "standby" and (self.preview.direct or self.preview.returning):
            gap = max(gap, 1.28)
        delay = self._speech_end + gap - time.monotonic()
        if not force and delay > 0 and not self._closed:
            await asyncio.sleep(delay)
        if token == self._soft_token and not self._closed:
            if self.state == "standby" and self.preview.direct and prefix:
                self.preview.hold(self._speech_end)
            await self._ignore(text if disclose else "")

    async def _recognize_pause(self, token: int, force: bool) -> None:
        """停顿刚出现时先转写一遍，决定还要等多久，整句确认后才问大脑。"""
        cfg = self.hub.get_config()
        tail = max(0, self._silence - 5)  # 留 160ms 尾巴，其余静音不送去识别
        chunks = self._chunks[: len(self._chunks) - tail] if tail and len(self._chunks) > tail else list(self._chunks)
        samples = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)
        if len(samples) < 5600:  # 不到 0.35 秒，当作杂音
            if token == self._soft_token:
                await self._ignore()
            return
        if self.preview.enabled and not force and self.hub.asr_pref=="adaptive":
            samples = framed(samples, self._silence, self.preview.invited)
        t0 = time.perf_counter()
        utt, at = self._utt, self._speech_end
        standby = self.state == "standby"

        uncertain = verified = False
        prior = check = None
        async def recognize(engine: str) -> str:
            nonlocal uncertain, verified, prior
            library = not standby and time.monotonic() < self.preview.library_until
            reuse = (prior, check, library) if (prior or library) and self.preview.enabled and engine == "adaptive" else ()
            res = await self.hub.recognize_once(samples,
                str(cfg.get("assistantName", "贾维斯")), str(cfg.get("wakePhrase", "hey jarvis")), engine, None, True, *reuse)
            uncertain = bool(getattr(res, "uncertain", False))
            verified = bool(getattr(res, "corroborated", False))
            value = (res.text or "").strip()
            if engine == "sensevoice":
                prior = value
            return value

        recovered_name = False
        quick = standby or self._unsure
        async with asyncio.timeout(max(ASR_GRACE_SEC, len(samples) / 16000 * .22)):
            if quick:
                async with self.hub.quick_asr:
                    if token != self._soft_token or self._closed:
                        return
                    if (self.preview.current and self.preview.enabled and not self._unsure
                            and self.hub.asr_pref == "adaptive"):
                        launch = getattr(getattr(self.hub,"asr",None),"parallel_check",None)
                        if launch:
                            check = launch(samples)
                    text = await recognize("sensevoice")
                    # 只复核很短的近音独立称呼，不扩大唤醒别名，不从句中截取。
                    # 只补静音，要求两次均听到原名。不能凭复核本身授权后续请求。
                    if (standby and cfg.get("assistantName","贾维斯")=="贾维斯" and len(samples)<=32000
                            and re.fullmatch(r"[小叫蒋佳假家]维斯[。！？，,.!?]*",text)):
                        for tail_ms in (100,200):
                            padded = np.pad(samples,(3200,16*tail_ms))
                            confirmed=await self.hub.recognize_once(padded,"贾维斯",
                                str(cfg.get("wakePhrase","hey jarvis")),"sensevoice",None,True)
                            if token != self._soft_token or self._closed:
                                return
                            if not re.fullmatch(r"贾维斯[。！？，,.!?]*",(confirmed.text or "").strip()):
                                break
                        else:
                            recovered_name=True
                            text=confirmed.text.strip()
            else:
                text = await recognize(self.hub.asr_pref)
        # 背景人声把停顿打得很碎，常常没等转写完就“又开口了”。字没变就说明那不是他，照样算停顿。
        if self._closed or (self._sealed and token != self._soft_token):
            return
        stable = False
        if text and not standby and utt == self._utt:
            self._pause, stable = stable_pause(self._pause, text, at)
        done = stable and not self._unsure
        if token != self._soft_token and not done:
            return
        if done:
            token = self._soft_token = self._soft_token + 1
            self._soft_started = True
        if not text:
            if self._unsure or (standby and (self.preview.direct or self.preview.returning)):
                await self._drop_fragment(token, "", force)
            else:
                await self._ignore()
            return
        matched, named, only_name = self._match(text)
        # A side conversation disables implicit commands and visual previews.
        # Preserve the *whole* utterance across a comma and only accept an
        # explicit, independently repeated call. Do not wake on a near name.
        if standby and self.preview.returning and not named and not force:
            if (cfg.get("wakeEnabled",True) and not matched and self.hub.asr_pref=="adaptive"
                    and cfg.get("assistantName","贾维斯")=="贾维斯" and reviewable(text)):
                busy = occupied('native',await asyncio.to_thread(recording_apps))
                if token != self._soft_token or self._closed or not self.preview.returning:
                    return
                if busy:
                    await self._ignore()
                    return
                async with asyncio.timeout(ASR_GRACE_SEC):
                    called = await self.hub.recognize_once(samples, "贾维斯", str(cfg.get("wakePhrase","hey jarvis")),
                                                          "adaptive",None,True,text,None,False,True)
                if token != self._soft_token or self._closed or not self.preview.returning:
                    return
                if called.engine=="adaptive-recall" and not called.uncertain and called.corroborated:
                    text = called.text
                    matched, named, only_name = self._match(text)
                    quick, verified, uncertain = False, True, False
            if not named:
                await self._drop_fragment(token,text,force)
                return
        direct = standby and not named
        if direct:
            # Do not wake, surface transcripts, or consult a language model yet.
            if (not self.preview.direct or self.preview.is_tail or not cfg.get("wakeEnabled", True) or self._sealed
                    or self.hub.asr_pref != "adaptive" or matched or not (topic(text,standby=True,final=True) or
                    cfg.get("assistantName","贾维斯")=="贾维斯" and reviewable(text))):
                if self.preview.direct:
                    await self._drop_fragment(token,text,force)
                else:
                    self._reset_utt()
                return
            before = await asyncio.to_thread(recording_apps)
            if token != self._soft_token or self._closed:
                return
            if occupied('native',before):
                await self._ignore()
                return
        if not only_name:
            text = self._repair(text)
        if self._unsure:
            if BACKCHANNEL.match(text) and not re.search(r"ok", text, re.I):
                await self._drop_fragment(token, text, force)
                return
            # 听/停混淆和否定句的短停顿，等下一小节。明确“停、打住”仍有快速通道。
            if not force and re.search(r"(?:别听|不要听|不用听|没让你|不是让你|不想让你|我没说|别急|我说的是|别以为|你刚才说的)(?:啊|吧|呀|了|我的)?[，,。！？!?.…\s]*$", text):
                await asyncio.sleep(max(0, at + .55 - time.monotonic()))
                if token != self._soft_token or self._closed or not self._unsure:
                    return
            # 短引语前缀“书里说，…”和“他刚才说”经常被误认成正在招呼他人。
            # 只有引用前缀多等一小段，避免刚听到“说”就切换为旁聊。
            if not force and re.fullmatch(r"(?:[\u4e00-\u9fff]{1,5})(?:在|又|刚|刚才|刚刚)?(?:说|问|讲|喊|写着)[，,。！？!?.…\s]*", text) and not re.match(r"^(?:你|接着|快|先|继续|别|不要|不用|等|喂)", text):
                await asyncio.sleep(max(0, at + .57 - time.monotonic()))
                if token != self._soft_token or self._closed or not self._unsure:
                    return
            mine = await self._for_me(text, named)
            if token != self._soft_token:
                return
            if not mine:
                await self._drop_fragment(token, text, force, disclose=not self._private_ignore)
                return
            if self._held or self.state == "speaking":
                await self._barge_in(time.monotonic())
            self._unsure = False
        if only_name and named:
            await self._ignore()
            cfg = self.hub.get_config()
            def compact(s):
                return re.sub(r"[\s,，.。!！?？、…]+", "", str(s or "").lower())
            alias = compact(cfg.get("assistantName") or "贾维斯")
            accepted = {alias, compact(cfg.get("wakePhrase") or "hey jarvis")}
            if alias in ("贾维斯", "jarvis"):
                accepted.update(("贾维斯", "jarvis", "嘿贾维斯", "你好贾维斯"))
            exact = compact(text)
            await self.wake("wake_phrase", named, exact_name=not recovered_name and len(exact)>=2 and exact in accepted)
            return
        if not direct and (standby or (self._woke_utt == self._utt and matched)):
            self._woke_utt = self._utt
            await self.wake("wake_sentence", named)
        # 待机时先用小模型筛唤醒，命中后同样复核整句。复核文本仍由网关重新判断。
        if quick and self.hub.asr_pref != "sensevoice":
            # 唤醒事件和复核都可能跨过下一次开口。过期的否决与过期的肯定一样，
            # 既不能清掉续句，也不能令已取消的窗口重新开始听。
            if token != self._soft_token or self._closed:
                return
            async with asyncio.timeout(max(ASR_GRACE_SEC, len(samples) / 16000 * .22)):
                accurate = await recognize(self.hub.asr_pref)
            if token != self._soft_token or self._closed:
                return
            if accurate:
                verified_name = self._match(accurate)[1]
                if direct and (verified_name or not verified or uncertain or not self.preview.direct
                               or not topic(accurate, standby=True, final=True)):
                    await self._drop_fragment(token,accurate,force)
                    return
                if standby and not direct and not verified_name:
                    await self._ignore()
                    await self.set_state("standby", "not_addressed")
                    return
                named = verified_name
                text = self._repair(accurate)
            elif self.hub.asr_pref == "adaptive":
                # 快速转写仅用于抢话，不单独授权动作。
                uncertain = True
        # 持续人声到达硬上限时可能截掉否定、时间或对象，不能凭半句话执行。
        if self._sealed:
            uncertain = True
        asr_ms = int((time.perf_counter() - t0) * 1000)
        apps = await asyncio.to_thread(recording_apps)
        if token != self._soft_token:
            return
        if direct and (uncertain or not verified or occupied('native',apps) or not self.preview.direct):
            await self._ignore()
            return
        speech_ms = len(samples) / 16.0
        patient = int(cfg.get("silenceMs", 1350))
        force = force or stable
        commit_ms = FRAME_MS if force else commit_silence_ms(
            text, speech_ms, patient, interrupted=self._during in ("speaking", "thinking"))
        if self.preview.enabled:
            commit_ms = settle(text,commit_ms,safe=verified and not uncertain,automatic=direct,
                               interrupted=self._during in ("speaking","thinking"),
                               addressed=named or self._woke_utt == self._utt or self.preview.invited)
            # Unlike a deck of cards, an external action cannot be withdrawn
            # reliably. Let a correction join the instruction before dispatch.
            if direct and not force and topic(text,standby=True,final=True) in ("desktop","media"):
                commit_ms=max(commit_ms,1120)
        if self.preview.enabled and not force:
            commit_ms = after_correction(text, commit_ms)
        self._soft = dict(apps=apps,named=named,uncertain=uncertain,during=self._during,
                          text=text,commitMs=commit_ms,asrMs=asr_ms,speechMs=int(speech_ms),
                          direct=direct,corroborated=verified)
        ev = dict(self._soft,t="soft_end",session=self.sid,utt=self._utt,
                  sinceSpeechEndMs=int((time.monotonic()-self._speech_end)*1000))
        await self.hub.to_brain(ev)
        if force or self._silence * FRAME_MS >= commit_ms:
            await self._commit(time.monotonic())

    async def _commit(self, now: float) -> None:
        soft = self._soft
        if not soft:
            return
        # 软停顿之后，等用户说完之前，另一个通话应用可能已经打开麦克风。
        # 两次都没看到录音才能沿用原先的许可，并防止重入时重复提交。
        current = await asyncio.to_thread(recording_apps)
        if self._soft is not soft or self._closed:
            return
        apps = list(dict.fromkeys([*soft["apps"], *current]))
        text, utt = soft["text"], self._utt
        self._first_sentence.commit(utt, occupied("native", apps))
        self._reset_utt(committed=True)
        self.vad.reset()
        self._pending = (utt, text)
        self._commit_at = now
        self._metric_origin = self._speech_end
        self._metric_waiting = None
        self._await_first_audio = True
        # A standby request becomes visible only after the gateway accepts the final turn.
        if not soft.get("direct"):
            await self.set_state("thinking", "commit")
        ev = dict(soft,t="commit",session=self.sid,utt=utt,apps=apps,dismiss=bool(DISMISS.match(text)),
                  speechEndToCommitMs=int((now-self._speech_end)*1000))
        await self.hub.to_brain(ev)
        if self.hub.brain is None:
            await self.not_mine(utt, private=True)

    # ---- 打断 ----
    # 正式回答正在出声时你开口：先放轻、接着说，边听边认（_peek）。
    # 正式回答还没出声（在想、在说“稍等”、两句之间的空档）时听到声响：先收着不说，等转写出来。
    # 回声、咳嗽、附和都恢复原音量。转向别人时清空播放并回到待机，不把旁聊交给大脑。
    def _answering(self, turn: str) -> bool:
        """这一轮的正式回答已经出声了（“稍等”这类过渡语不算）。"""
        return turn == self._turn and any(not s["filler"] for s in self._segs)

    async def _duck(self, on: bool) -> None:
        if on != self._ducked:
            self._ducked = on
            self._overlap_frames = 0
            if not on and self._frozen_at:
                # 台词没有继续播放，保留剩余时长。取消时先清队列，不能闪回旧声音。
                now = time.monotonic()
                self._play_until = now + max(0.0, self._play_until - self._frozen_at)
                self._gate_until = self._play_until + ECHO_TAIL_SEC
                self._frozen_at = 0.0
            await self.send({"t": "duck", "on": on})

    async def _peek(self, utt: str, chunks: List[np.ndarray]) -> None:
        """你还没说完，先认一遍已经说出来的报给网关。是喊停、是在跟它说，网关会马上回 verdict。"""
        cfg = self.hub.get_config()
        # 中途预听失败不决定本轮去留，只有整句的结果可以接话。
        try:
            async with asyncio.timeout(ASR_GRACE_SEC), self.hub.quick_asr:
                if utt != self._utt or not self._unsure or self._soft_started or self._closed:
                    return
                res = await self.hub.recognize_once(
                    np.concatenate(chunks),
                    str(cfg.get("assistantName", "贾维斯")), str(cfg.get("wakePhrase", "hey jarvis")), "sensevoice", None, True,
                )
        except Exception:
            return
        text = (res.text or "").strip()
        if text and utt == self._utt and self._unsure and not self._soft_started and not BACKCHANNEL.match(text):
            named = self._match(text)[1]
            await self._ask(self._repair(text), final=False, named=named)

    async def _ask(self, text: str, final: bool, named: bool) -> None:
        token = self._soft_token
        apps = await asyncio.to_thread(recording_apps)
        if token != self._soft_token or not self._unsure or (not final and self._soft_started):
            return
        self._asked += 1
        await self.hub.to_brain({
            "t": "heard", "session": self.sid, "utt": self._utt, "n": self._asked, "text": text, "final": final,
            "during": self._during, "apps": apps, "named": named,
        })

    async def _for_me(self, text: str, named: bool) -> bool:
        """整句说完了，等网关说是不是在跟它说。网关失联时不接话。"""
        answer = self._answer = asyncio.get_running_loop().create_future()
        await self._ask(text, final=True, named=named)
        try:
            if self.hub.brain is None:
                return False
            return await asyncio.wait_for(answer, VERDICT_SEC)
        except asyncio.TimeoutError:
            return False

    async def on_verdict(self, utt: str, n: int, mine: bool, away: bool = False, private: bool = False) -> None:
        if utt != self._utt or not self._unsure or n != self._asked:
            return
        if away and not mine and self._answer is not None and not self._answer.done():
            # 不是一次用户提问。清理待处理的旧句，保留实际念过的位置。
            self._reset_utt()
            self._pending = None
            self._await_first_audio = False
            self._preroll.clear()
            if self._held or self.state in ("speaking", "thinking"):
                await self._barge_in(time.monotonic(), by="side")
            await self.set_state("standby", "side")
            return
        if self._answer is not None:
            if not self._answer.done():
                self._private_ignore = private
                self._answer.set_result(mine)
        elif mine and (self._held or self.state == "speaking"):
            await self._barge_in(time.monotonic())  # 你还没说完就认出来了：马上停
            await self.send({"t": "speech_start", "session": self.sid, "utt": self._utt})

    async def _ignore(self, text: str = "") -> None:
        """只是一声响，或者不是在跟它说：当没听见，该说的接着说。"""
        self._reset_utt()
        await self._duck(False)
        await self._unhold()
        self._last_voice = self._engaged
        if text:
            await self.send({"t": "ignored", "text": text})

    async def not_mine(self, utt: str, private: bool = False) -> None:
        """它在听的时候收下了一句，网关说不是跟它说的：回到原来的样子，待机的计时也接着原来的走。"""
        if not self._pending or self._pending[0] != utt:
            return
        _, text = self._pending
        self._first_sentence.clear()
        self._pending = None
        self._await_first_audio = False
        self._last_voice = self._engaged
        if self._held == "thinking":
            self._held = None
        if self.state == "thinking":
            woke = utt and utt == self._woke_utt
            await self.set_state("standby" if woke else "listening", "ignored")

        if not self._in_speech and not private:
            await self.send({"t": "ignored", "text": text})

    async def _hold(self, now: float) -> None:
        before = self.state
        if now < self._play_until:  # “稍等”说到一半：不说了
            self._segs[-1]["cut"] = True
            self._play_until = now
            await self.send({"t": "flush", "turn": self._turn, "reason": "hold"})
        await self.set_state("listening", "hold")
        self._held = before

    async def _unhold(self) -> None:
        if self._held:
            await self.set_state(self._held, "noise")

    def _he_is_talking(self) -> bool:
        # 麦克风中途关掉时不会再有下一帧，别一直等
        return self._in_speech and self.state != "standby" and time.monotonic() - self._frame_at < 1.0

    async def _barge_in(self, now: float, by: str = "voice") -> None:
        if by == "stop":
            self._reset_utt()
            self._pending = None
        self._unsure = False
        self._last_voice = self._engaged = now
        turn = self._turn
        # 送出去的，减去客户端还没放的
        played_ms = int(max(0.0, self._sent_ms - max(0.0, self._play_until - (self._frozen_at or now)) * 1000))
        spoken = ""
        for seg in self._segs:
            end = seg["end"]
            if end is not None and end <= played_ms:
                spoken += seg["text"]
                continue
            if seg["start"] < played_ms:
                dur = (end if end is not None else max(self._sent_ms, seg["start"] + len(seg["text"]) * 190.0)) - seg["start"]
                frac = (played_ms - seg["start"]) / max(1.0, dur)
                spoken += seg["text"][: int(len(seg["text"]) * min(1.0, frac))]
            break
        await self.cancel(turn, reason="barge_in")
        await self.hub.to_brain({
            "t": "barge_in", "session": self.sid, "turn": turn, "playedMs": played_ms, "sentMs": int(self._sent_ms),
            "spokenText": spoken, "by": by,
            "sinceCommitMs": int((now - self._commit_at) * 1000) if self._commit_at else None,
        })
        await self.set_state("listening", "barge_in")

    async def _other_input(self, turn: str) -> None:
        # Stop before synthesizing the first phrase, or flush audio already queued.
        if self._closed or turn in self._cancelled or turn not in self._scopes:
            return
        self._await_first_audio = False
        self._preroll.clear()
        await self.cancel(turn, reason="side")
        await self.set_state("standby", "manual")
        await self.hub.to_brain({"t": "other_input", "session": self.sid, "turn": turn})

    async def cancel(self, turn: str, reason: str = "cancel") -> None:
        self._first_sentence.clear()
        self._stop_gate.reset()
        self._output_guard.stop()
        self._scopes.clear()
        self._metric_waiting = None
        # 排着队还没出声的那一轮也一起停，不然它会接着开口
        self._cancelled.update(t for t in (turn, self._next_turn, self._synth_turn) if t)
        self._sentences.clear()
        if self._render_task and self._render_task is not asyncio.current_task() and not self._render_task.done():
            self._render_task.cancel()
        while not self._q.empty():
            with contextlib.suppress(asyncio.QueueEmpty):
                self._q.get_nowait()
        self._play_until = time.monotonic()
        self._gate_until = self._play_until + (0.0 if self.barge_ok else ECHO_TAIL_SEC)
        self._frozen_at = 0.0
        await self.send({"t": "flush", "turn": turn, "reason": reason})
        await self._duck(False)

    # ---- 下行语音 ----
    def _ready_line(self, text):
        if self.hub.settings.get("speechMode") == "dialogue" and self.hub.speaker:
            return text in self.hub.speaker.lines or self._first_sentence.line == text
        return (self.hub.settings.get("speechMode") == "instant" or
                self.hub.voice_lines.lookup(text,self.hub.voice_config()) is not None)

    def say(self, turn: str, text: Optional[str], filler: bool = False, mic_scope=None) -> None:
        if turn in self._cancelled:
            return
        if text and mic_scope in ("native", "browser"):
            self._scopes[turn]=mic_scope
        self._next_turn = turn
        if self.hub.sentence_playback:
            self._sentences.push(turn, text, filler)
        else:
            self._q.put_nowait((turn, text, filler))

    async def _speaker(self) -> None:
        pending = None
        while not self._closed:
            turn, text, filler = pending or await self._q.get()
            pending = None
            if turn in self._cancelled:
                continue
            try:
                if text is None:
                    await self._finish_turn(turn)
                else:
                    # 不为并句多等一刻，也不越过过渡语或轮次边界。
                    while not self.hub.sentence_playback and turn == self._turn and not filler and len(text) < 12 and not self._q.empty():
                        item = self._q.get_nowait()
                        if item[0] != turn or not item[1] or item[2] or len(text) + len(item[1]) > 40:
                            pending = item
                            break
                        text += item[1]
                    self._synth_turn = turn
                    try:
                        if await self._output_guard.permit(turn, self._scopes.get(turn)):
                            if not self._closed and turn not in self._cancelled:
                                await self._speak_one(turn, text, filler)
                    finally:
                        self._synth_turn = None
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # 合成失败不应该让整个会话挂掉
                await self.send({"t": "tts_error", "turn": turn, "error": str(exc)[:200]})
                await self.hub.to_brain({"t": "tts_error", "session": self.sid, "turn": turn, "error": str(exc)[:200]})

    async def _speak_one(self, turn: str, text: str, filler: bool) -> None:
        t0 = time.monotonic()
        voice = self.hub.voice_config()
        instant = self.hub.settings.get("speechMode") == "instant"
        dialogue = self.hub.speaker if self.hub.settings.get("speechMode") == "dialogue" else None
        if dialogue:
            prepared = self.hub.sentence_playback and dialogue.lines.get(text)
            tts = await self.hub.pick_tts()
        else:
            prepared = not instant and self.hub.sentence_playback and self.hub.voice_lines.lookup(text,voice)
            tts = self.hub.breeze if prepared else await self.hub.pick_tts()
        if self._closed or turn in self._cancelled:
            return
        first = True
        seg: Optional[Dict[str, Any]] = None

        whole = self.hub.sentence_playback and (tts.name == "breeze" or instant or dialogue is not None)
        buffered = (whole and not prepared and not filler and tts.name == "breeze" and
                    self.hub.settings.get("speechMode") == "balanced")
        clauses = [len(c) * self.hub.ms_per_char for c in re.split(r"[，,。；;：:！？!?、]+", text) if c.strip()]
        clause = 0
        peak = 0.
        quiet_frames = 0
        buffering = tts.name == "breeze" and not whole
        held = bytearray()
        first_audio = turn != self._turn
        gen_start = 0.0
        gen_end = 0.0
        audio_ms = 0.0
        first_chunk_ms = 0.0
        sent_any = False
        waited = False
        wait_seconds = 0.

        async def emit(pcm: bytes, now: float) -> bool:
            nonlocal first, seg, sent_any, waited, wait_seconds
            # 你正在说话：不开口。已经说到一半的不停，除非正收着等结果
            while (self._frozen_at or (self._he_is_talking() and (self._held or not self._answering(turn)))) and turn not in self._cancelled and not self._closed:
                waited = True
                await asyncio.sleep(0.02)
            if turn in self._cancelled or self._closed or (seg is not None and seg["cut"]):
                return False
            if waited:
                resumed = time.monotonic()
                wait_seconds += resumed - now
                now = resumed
                await self._unhold()
            if turn != self._turn:
                self._turn = turn
                self._sent_ms = 0.0
                self._segs = []
                self._play_until = now
                self._underrun_ms = 0.0
                self._underruns = 0
                self._body_units = 0
                self._between_units_ms = 0.0
                self._output_mode = None
                self._from_standby = self.state == "standby"
                await self.set_state("speaking", "tts")
                await self.send({"t": "speak_begin", "turn": turn, "sampleRate": SR_OUT, "engine": tts.name})
            if seg is None:
                gap = 0
                if whole and not filler and self._segs:
                    gap = paragraph_pause_ms(self._segs[-1], pcm, (now - self._play_until) * 1000)
                seg = {"text": text, "start": self._sent_ms + gap, "end": None, "filler": filler, "cut": False}
                if whole:
                    seg["tail_ms"] = edge_quiet_ms(pcm, tail=True)
                if gap:
                    # Padding belongs to neither word. A stop in this gap must
                    # not credit text the listener has not heard yet.
                    pcm = bytes(gap * (2 * SR_OUT // 1000)) + pcm
                self._segs.append(seg)
            if first:
                first = False
                if self._await_first_audio:
                    self._await_first_audio = False
                    self._metric_waiting = turn
                    m = {
                        "firstAudioIsFiller": bool(filler),
                        "t": "metrics", "session": self.sid, "turn": turn, "engine": tts.name,
                        "preparedLine": bool(prepared),
                        "speechEndToFirstAudioMs": int((now - self._metric_origin) * 1000) if self._metric_origin else None,
                        "commitToFirstAudioMs": int((now - self._commit_at) * 1000) if self._commit_at else None,
                        "ttsFirstAudioMs": int((now - t0) * 1000),
                    }
                    await self.send(m)
                    await self.hub.to_brain(m)
            if turn in self._cancelled or self._closed:
                return False
            try:
                await self.ws.send_bytes(pcm)
            except Exception:
                self._closed = True
                return False
            if not sent_any and not filler:
                # This is a sender-side estimate. It excludes the pause after a
                # filler and never treats a new paragraph as a word underrun.
                self._output_mode = "buffered" if buffered else "sentence" if whole else ("stream" if tts.name == "breeze" else "system")
                if self._body_units:
                    self._between_units_ms += max(0.0, now - self._play_until) * 1000
                self._body_units += 1
            if not filler and self._metric_waiting == turn and self._metric_origin:
                # This timestamps the server's first packet with actual reply content.
                # Queued audio, device latency and hardware output are separate.
                self._metric_waiting = None
                sent_at=time.monotonic()
                await self.hub.to_brain({"t":"answer_audio", "session":self.sid, "turn":turn,
                    "speechEndToContentPacketMs":max(0,int((sent_at-self._metric_origin)*1000)),
                    "queuedAheadMs":max(0,int((self._play_until-sent_at)*1000))})
            # 句子中途，这一块到的时候上一块已经放完了：客户端那边断了一下
            if sent_any and not buffering and now > self._play_until + 0.012:
                self._underrun_ms += (now - self._play_until) * 1000
                self._underruns += 1
            sent_any = True
            dur = len(pcm) / 2 / SR_OUT
            # 句尾没攒到播放器的门槛，它会在最后一包后再等 150ms。
            threshold = .06 if not self._sent_ms else .30
            self._sent_ms += dur * 1000
            tail_wait = .15 if buffering and now >= self._play_until and dur < threshold else 0.
            self._play_until = max(now + tail_wait, self._play_until) + dur
            self._gate_until = self._play_until + ECHO_TAIL_SEC
            return True

        async def block(pcm, now):
            nonlocal peak, clause, quiet_frames, buffering
            if tts.name != "breeze":
                return await emit(pcm, now)
            # 80ms 是传输粒度。闭塞音可能占满一包，要跨包连续安静 12 格才允许重攒。
            samples = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768
            step = SR_OUT // 100
            frames = samples[:len(samples) // step * step].reshape(-1, step)
            pause = False
            for rms in np.sqrt(np.mean(frames * frames, axis=1)):
                peak = max(peak, float(rms))
                quiet_frames = quiet_frames + 1 if rms < min(.006, peak * .03) else 0
                if quiet_frames == 12:
                    # 本包最多 8 格，上一包末尾必有至少 40ms 安静。只在这里等一次。
                    pause = True
            silent = quiet_frames >= 8
            measured = (gen_end - gen_start - wait_seconds) * 1000 / (audio_ms - first_chunk_ms) if audio_ms > first_chunk_ms else 1.
            rate = max(self.hub.rtf, measured)
            reserve = max(0., (self._play_until - now) * 1000)
            if pause:
                clause += 1
                # 合成跟得上而且仍有一包余量，就不用特意把逗号拖长。
                buffering = buffering or measured > 1.01 or reserve < 75
            if buffering:
                held.extend(pcm)
                estimate = clauses[min(clause, len(clauses)-1)] if clauses else self.hub.ms_per_char
                lead = max(0., rate - 1) * estimate * 1.3 + 100
                # 首声至多多等一包。句间一旦会放空，凑足播放器重启所需的 300ms。
                cap = 160 if first_audio and first else 320
                target = min(cap, max(lead - reserve, 300 if cap == 320 and reserve < 80 * rate else 0))
                if len(held) * 1000 / (2 * SR_OUT) < target:
                    return True
                data = bytes(held)
                held.clear()
                ok = await emit(data, now)
                buffering = False
                return ok
            # 长时间合成比播放慢，有限的句首余量迟早会耗尽。只补下一包的缺口。
            if STRETCH_VOICED and not silent and measured > 1.01:
                pcm = stretch(pcm, min(measured, 1.6) * 80 + 55 - reserve - 80)
            return await emit(pcm, now)

        if whole:
            # Keep receiving mic frames while the synthesizer works. A stop
            # closes the HTTP stream immediately, even if no new packet arrives.
            async def publish(pcm):
                if self._closed or turn in self._cancelled:return False
                if first and not await self._output_guard.recheck(turn, self._scopes.get(turn)):
                    return False
                if seg is not None:seg["tail_ms"]=edge_quiet_ms(pcm,tail=True)
                return await emit(pcm,time.monotonic())

            try:
                if prepared:
                    await publish(prepared)
                    return
                pending, _ = self._first_sentence.take(turn, text, tts)
                stream = use_or_render(pending, tts, text, voice, lambda: None)
                self._render_task=asyncio.create_task(play_voice(
                    stream, text if buffered else None, publish, time.monotonic, t0,
                    continuing=self._q.qsize()>1 or self._sentences.pending is not None))
                try:
                    async with asyncio.timeout(100):
                        duration=await self._render_task
                except asyncio.CancelledError:
                    if not self._closed and turn in self._cancelled and not asyncio.current_task().cancelling():
                        return
                    raise
                if duration>0 and tts.name=="breeze" and not waited:
                    self.hub.rtf=(time.monotonic()-t0)/duration
            finally:
                self._render_task = None
                if seg is not None:
                    seg["end"] = self._sent_ms
            return

        carry = bytearray()
        try:
            async for pcm in tts.stream(text, voice):
                if turn in self._cancelled or self._closed:
                    return
                now = time.monotonic()
                dur_ms = len(pcm) / 2 / SR_OUT * 1000
                if not gen_start:
                    gen_start = now
                    first_chunk_ms = dur_ms
                gen_end = now
                audio_ms += dur_ms
                carry.extend(pcm)
                size = BLOCK if tts.name == "breeze" else len(carry)
                while size and len(carry) >= size:
                    data = bytes(carry[:size])
                    del carry[:size]
                    if not await block(data, time.monotonic()):
                        return
            if carry and not await block(bytes(carry), time.monotonic()):
                return
            if held:
                await emit(bytes(held), time.monotonic())
        finally:
            if seg is not None:
                seg["end"] = self._sent_ms
        # 记下这次合成有多快，下一句据此决定句首攒多少
        if tts.name == "breeze" and not waited and audio_ms - first_chunk_ms > 800 and gen_end > gen_start:
            rtf = (gen_end - gen_start) * 1000 / (audio_ms - first_chunk_ms)
            self.hub.rtf = max(0.8, min(1.6, 0.7 * self.hub.rtf + 0.3 * rtf))
            if len(text) >= 6:
                self.hub.ms_per_char = max(120.0, min(320.0, 0.7 * self.hub.ms_per_char + 0.3 * audio_ms / len(text)))

    async def _finish_turn(self, turn: str) -> None:
        # 合成比播放快，所以要等客户端大致播完再回到“在听”
        while not self._closed and turn not in self._cancelled:
            if self._frozen_at:
                await asyncio.sleep(.02)
                continue
            left = self._play_until - time.monotonic()
            if left <= 0:
                break
            await asyncio.sleep(min(left, 0.05))
        if turn in self._cancelled or self._closed:
            return
        self._scopes.pop(turn,None)
        if self._metric_waiting == turn:
            self._metric_waiting = None
        if self._output_guard.turn == turn:
            self._output_guard.stop()
        await self.send({"t": "speak_end", "turn": turn})
        await self.hub.to_brain({
            "t": "spoke", "session": self.sid, "turn": turn, "audioMs": int(self._sent_ms) if turn == self._turn else 0,
            "underrunMs": int(self._underrun_ms) if turn == self._turn else 0,
            "underruns": self._underruns if turn == self._turn else 0,
            "rtf": round(self.hub.rtf, 3) if turn == self._turn else None,
            "playbackMode": self._output_mode if turn == self._turn else None,
            "bodyUnits": self._body_units if turn == self._turn else 0,
            "betweenUnitsMs": round(self._between_units_ms) if turn == self._turn else 0,
        })
        self._last_voice = self._engaged = time.monotonic()
        # 待机时主动念的一句：只留一小会儿给你接话，免得把屋里别的声音当成在跟它说话
        self._idle_sec = BRIEF_LISTEN_SEC if turn in self._brief and self._from_standby else None
        self._brief.discard(turn)
        self._held = None
        if self.state in ("speaking", "thinking"):
            await self.set_state("listening", "spoke")

    async def close(self) -> None:
        self.preview.clear()
        await self._duck(False)
        self._closed = True
        self._stop_gate.reset()
        self._reset_utt()
        self._output_guard.stop()
        self._scopes.clear()
        self._sentences.clear()
        self._speaker_task.cancel()


# ----------------------------------------------------------------------------
# 中枢
# ----------------------------------------------------------------------------
class RealtimeHub:
    def __init__(self, get_state: Callable[[], Any], *, synthesizer=None, fallback=None, voice_lines=None, speaker=None) -> None:
        self._get_state = get_state
        self.sessions: Dict[str, RTSession] = {}
        self.brain: Optional[WebSocket] = None
        # 待机筛唤醒词只用快速转写。正式接话时优先本机双路核对，可用 JARVIS_RT_ASR 指定单引擎。
        self.asr_pref = os.environ.get("JARVIS_RT_ASR", "adaptive")
        # Explicit host injection only. The caller owns this optional worker
        # and closes it after the last session, including failed startups.
        self.speaker = speaker
        self.breeze = synthesizer or NoSynthesizer()
        self.say_tts = fallback or NoSynthesizer()
        # Default to continuous sentences. "stream" is the explicit legacy mode.
        self.sentence_playback = os.getenv("JARVIS_TTS_PLAYBACK", "sentence").strip().lower() != "stream"
        self.voice_lines = voice_lines or VoiceLines()
        self._voice: Dict[str, Any] = {}
        self.settings: Dict[str, Any] = {"idleSec": 180, "bargeIn": "auto"}
        self.quick_asr = asyncio.Lock()  # 边听边认用的小模型，一次只认一段
        self._asr_slots = asyncio.BoundedSemaphore(2)
        self._asr_jobs: Set[asyncio.Task] = set()
        self._asr_warmed = False
        self._warming = False
        self.rtf = 1.06  # 语音合成的实时率（合成用时 ÷ 声音时长），每句话后更新
        self.ms_per_char = MS_PER_CHAR

    @property
    def st(self) -> Any:
        return self._get_state()

    @property
    def vad_model(self) -> Any:
        return self.st.vad_model

    @property
    def wake_detector(self) -> Any:
        return self.st.wake_detector

    @property
    def asr(self) -> Any:
        return self.st.asr_engine

    async def recognize_once(self, *args: Any) -> Any:
        # 超时只放弃等待，底层推理无法被 asyncio 强行结束。即使它卡住，
        # 直到真实线程结束才释放名额，以免更多录音堵住共用线程池。
        await self._asr_slots.acquire()
        try:
            job = asyncio.create_task(asyncio.to_thread(self.asr.transcribe_sync, *args))
        except BaseException:
            self._asr_slots.release()
            raise
        self._asr_jobs.add(job)
        def done(t: asyncio.Task) -> None:
            self._asr_slots.release()
            self._asr_jobs.discard(t)
            if not t.cancelled():
                t.exception()  # 外层超时后，回收延迟到达的异常
        job.add_done_callback(done)
        return await asyncio.shield(job)

    def get_config(self) -> Dict[str, Any]:
        return self.st.config

    def voice_config(self) -> Dict[str, Any]:
        return self._voice

    async def pick_tts(self) -> Any:
        if self.settings.get("speechMode") == "instant": return self.say_tts
        if self.speaker and self.settings.get("speechMode") == "dialogue" and self.speaker.ready:
            return SpeechStream(self.speaker, self.say_tts, self.speaker.persona)
        return self.breeze if await self.breeze.healthy() else self.say_tts

    async def _prewarm_voice(self, voice: Dict[str, Any]) -> None:
        """空跑一句，把语音模型和这个声音的参考前缀热好。
        实测：换声音后、或闲置一分钟以上，第一句话的首包从约 0.2 秒变成约 0.8 秒。"""
        if self.speaker and self.settings.get("speechMode") == "dialogue":
            self.speaker.warm()
            return
        if self.settings.get("speechMode") == "instant" or self._warming or self.breeze.streams:  # 正在说话就不用预热，免得抢语音模型
            return
        self._warming = True
        try:
            if await self.breeze.healthy():
                async for _ in self.breeze.stream("嗯。", voice):
                    pass
        except Exception:
            pass
        finally:
            self._warming = False

    def warm_tts_if_idle(self) -> None:
        """你一开口就调用：语音模型闲了 20 秒以上，就趁你说话的这一两秒把它热好。"""
        if self.settings.get("speechMode") == "instant":
            local = getattr(self.say_tts, "local", None)
            if local is not None:
                asyncio.create_task(local.warm())
            return
        if time.monotonic() - getattr(self.breeze, "last_used", 0.0) > TTS_IDLE_WARM_SEC and self._voice.get("voiceId"):
            asyncio.create_task(self._prewarm_voice(self._voice))

    async def warm_asr(self) -> None:
        """识别模型是第一次用到才加载的（实测要 3~4 秒）。开机就先跑一遍，别让第一句话等它。"""
        if self._asr_warmed:
            return
        self._asr_warmed = True
        try:
            noise = (np.random.default_rng(0).standard_normal(16000) * 0.01).astype(np.float32)
            # Random noise is rejected by VAD before any decoder is run.
            # A fixed installation asset exercises the three cold paths locally,
            # without a microphone, logged transcript or session delivery.
            sample = self.voice_lines.lines.get("数据板打开了。")
            if sample and self.asr_pref == "adaptive":
                recorded = np.frombuffer(sample,dtype="<i2").astype(np.float32) / 32768
                noise = np.interp(np.arange(0,len(recorded),1.5),np.arange(len(recorded)),recorded).astype(np.float32)
            cfg = self.get_config()
            await asyncio.to_thread(
                self.asr.transcribe_sync, noise, str(cfg.get("assistantName", "贾维斯")), str(cfg.get("wakePhrase", "hey jarvis")), self.asr_pref
            )
        except Exception:
            self._asr_warmed = False

    async def to_brain(self, payload: Dict[str, Any]) -> None:
        ws = self.brain
        if ws is None:
            return
        try:
            await ws.send_json(payload)
        except Exception:
            await self.disconnected(ws)

    async def disconnected(self, ws: WebSocket) -> None:
        if self.brain is not ws:
            return
        self.brain = None
        for s in list(self.sessions.values()):
            if s._unsure:
                await s._ignore()
            if s._pending:
                await s.not_mine(s._pending[0], private=True)
            if s.state in ("speaking", "thinking"):
                # 断线后收不到 turn_end，已送来的声音照常放完。
                s.say(s._next_turn or s._turn, None)

    async def on_brain_message(self, msg: Dict[str, Any]) -> None:
        t = msg.get("t")
        if t == "words":
            self.asr.words = await asyncio.to_thread(Vocabulary, msg.get("prompt", []), msg.get("fix", []), msg.get("keep", []))
            return
        if t == "voice":
            new_voice = dict(msg.get("voice") or {})
            changed = new_voice.get("voiceId") != self._voice.get("voiceId")
            self._voice = new_voice
            # 用嘴换声音时紧接着就要用新声音说话，这时预热反而占着语音模型
            if changed and new_voice.get("voiceId") and msg.get("prewarm", True):
                asyncio.create_task(self._prewarm_voice(new_voice))
            return
        if t == "settings":
            if "bargeIn" in msg and msg["bargeIn"] != self.settings.get("bargeIn"):
                for session in self.sessions.values():
                    session._stop_gate.reset()
            mode = msg.get("speechMode")
            if mode and mode != self.settings.get("speechMode"):
                for session in self.sessions.values():
                    session._first_sentence.clear()
                if mode == "dialogue" and self.speaker:
                    self.speaker.warm()
            if msg.get("speechMode")=="instant" and self.settings.get("speechMode")!="instant":
                local = getattr(self.say_tts, "local", None)
                if local is not None:
                    asyncio.create_task(local.warm())
            self.settings.update({k: msg[k] for k in ("idleSec", "bargeIn", "speechMode") if k in msg})
            return
        sid = msg.get("session")
        targets = [self.sessions[sid]] if sid in self.sessions else ([] if sid else list(self.sessions.values()))
        for s in targets:
            if t == "focus":
                if not sid or sid != s.sid:
                    continue
                was_returning = s.preview.returning
                s.preview.enabled = msg.get("enabled") is True
                s.preview.direct = s.preview.enabled and msg.get("direct") is True
                s.preview.returning = not s.preview.enabled and msg.get("returning") is True
                if was_returning and not s.preview.returning and s.state == "standby":
                    # A result for a previous visible window cannot survive hide/show.
                    s._reset_utt()
                    s._preroll.clear()
                if not s.preview.enabled:
                    s._stop_gate.reset()
                    s._first_sentence.clear()
                    s.preview.library_until=0.
                    s.preview.clear()
            elif t == "prepare_first" and sid and self.speaker is not None:
                s._first_sentence.start(s, msg)
            elif t == "say":
                if sid:
                    s._first_sentence.confirm(msg)
                else:
                    s._first_sentence.clear()
                text = str(msg.get("text") or "").strip()
                if text:
                    s.say(str(msg.get("turn") or ""), text, filler=bool(msg.get("filler")), mic_scope=msg.get("micScope"))
            elif t == "turn_end":
                if msg.get("brief"):
                    s._brief.add(str(msg.get("turn") or ""))
                s.say(str(msg.get("turn") or ""), None)
            elif t == "cancel":
                reason = str(msg.get("reason") or "cancel")
                await s.cancel(str(msg.get("turn") or s._turn), reason=reason)
                # 被你的话打断的，状态这边早就换好了；这时可能已经在想你的下一句
                if s.state in ("speaking", "thinking") and reason != "barge_in":
                    await s.set_state("listening", "cancel")
            elif t == "verdict":
                await s.on_verdict(str(msg.get("utt") or ""), int(msg.get("n") or 0), bool(msg.get("mine")),
                                   away=bool(msg.get("away")), private=bool(msg.get("private")))
            elif t == "ignored":
                await s.not_mine(str(msg.get("utt") or ""), private=bool(msg.get("private")))
            elif t == "accepted":
                if s._pending and s._pending[0] == msg.get("utt"):
                    if s.state == "standby" and msg.get("direct") and s.preview.direct:
                        await s.set_state("thinking","addressed")
                    s.preview.accepted(s._pending[1],time.monotonic())
                    s._pending = None
                    s._idle_sec = None
                    s._last_voice = s._engaged = time.monotonic()
            elif t == "idle":
                # 这一轮不需要说话（比如只是记了一条笔记）
                s._held = None
                if not s._pending:
                    s._last_voice = s._engaged = time.monotonic()
                if s.state == "thinking":
                    await s.set_state("listening", "idle")
            elif t == "summon":
                await s.wake("summon")
            elif t == "standby":
                if msg.get("reason") == "side":
                    await s.cancel(s._turn, reason="side")
                    s._preroll.clear()
                    s._await_first_audio = False
                await s.set_state("standby", "manual")
