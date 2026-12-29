from __future__ import annotations

import os
import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Dict, List, Optional, Tuple

if TYPE_CHECKING:
    import onnxruntime as ort
    from openwakeword.model import Model as OpenWakeWordModel

import numpy as np
from words import Vocabulary
from local_asr import InstalledSpeech, course_codes, confirm_terms, disputed_question, need_whisper, select_result, safe_repair, focused_prompt, retry_panel, confirms_panel
from focus import confirmed_call, corroborated, same_display, reviewable, reviewed_body, library_dispute, LIBRARY_PROMPT, compact


# Optional models are loaded only by their constructors. Unit tests inject recognizers.
STEM_NORMALIZATIONS = [
    (re.compile(r"(?<![A-Za-z])hey\s*jarvis(?![A-Za-z])", re.I), "Hey Jarvis"),
    (re.compile(r"(?<![A-Za-z])sqlite(?![A-Za-z])", re.I), "SQLite"),
    (re.compile(r"加维斯|嘉维斯|亚维斯|(?:假|佳)维斯(?=[，,。.\s]*(?:回来|你还在|帮我|继续|我问|刚才))"), "贾维斯"),
]

# Classic Whisper silence / echo / noise hallucinations (compact = lower-cased, punctuation & spaces removed)
WHISPER_HALLUCINATION_PHRASES = {
    "thankyou",
    "thankyouforwatching",
    "thanksforwatching",
    "thankyouverymuch",
    "thankyousomuch",
    "thanks",
    "pleasesubscribe",
    "subtitles",
    "subtitle",
    "you",
    "bye",
    "okay",
    "字幕",
    "谢谢观看",
    "感谢观看",
    "谢谢大家观看",
    "谢谢收看",
    "感谢收看",
    "字幕由amaraorg社区提供",
    "请不吝点赞订阅转发打赏支持明镜与点点栏目",
}

WHISPER_HALLUCINATION_REGEX = re.compile(
    r"(amara\.org|subtitles?\s*by|captions?\s*by|字幕(志愿者|由|组|制作|提供)|请(不吝)?(点赞|订阅)|明镜与点点|https?://|www\.)",
    re.IGNORECASE,
)

_PUNCT_STRIP = re.compile(r"[\s\.,!?;:'\"“”‘’、。，！？；：…\-—_~·]+")

PROMPT_GLOSSARY_COMPACT = {'heyjarvis', 'jarvis', '贾维斯', 'sqlite', 'qmd', '数据板'}


def is_asr_hallucination(
    text: str,
    rms: float,
    duration_sec: float,
    no_speech_prob: float = 0.0,
    avg_logprob: float = 0.0,
    compression_ratio: float = 1.0,
    extra_glossary: Optional[List[str]] = None,
) -> bool:
    """Noise & loop gate for ASR output: True when `text` is a Whisper silence/echo/prompt-loop artefact."""
    stripped = (text or "").strip()
    compact = _PUNCT_STRIP.sub("", stripped.lower())
    if not compact:
        return True  # empty or punctuation-only
    if WHISPER_HALLUCINATION_REGEX.search(stripped):
        return True
    if compact in WHISPER_HALLUCINATION_PHRASES and not (rms >= 0.05 and duration_sec >= 0.8):
        return True
    if duration_sec < 0.65 and rms < 0.012:
        return True  # short low-energy filler noise
    if no_speech_prob > 0.6 and rms < 0.01:
        return True
    if avg_logprob < -1.3 and len(compact) <= 12 and rms < 0.02:
        return True
    if compression_ratio > 2.3:
        return True

    # 1. Single-token & multi-token contiguous or punctuated repetition loops
    #    e.g. "奇绩创坛, LivSURF, 奇绩创坛, LivSURF, 奇绩创坛, LivSURF" or "嗯嗯嗯嗯嗯"
    if re.fullmatch(r"(.{1,6})\1{3,}", compact):
        return True
    m_punct_loop = re.search(r"(.{2,40}?)(?:[\s,，、;；.。!！?？]+\1){2,}", stripped, re.IGNORECASE)
    if m_punct_loop and len(m_punct_loop.group(0)) >= len(stripped) * 0.45:
        return True
    m_compact_loop = re.search(r"(.{2,32}?)\1{2,}", compact)
    if m_compact_loop and len(m_compact_loop.group(0)) >= len(compact) * 0.45:
        return True

    # 2. Clause / comma-separated list repetition & initial_prompt glossary echo guard
    raw_clauses = [
        _PUNCT_STRIP.sub("", c.lower())
        for c in re.split(r"[,，、;；。！？\n]+", stripped)
    ]
    clauses = [c for c in raw_clauses if c]
    if len(clauses) >= 3:
        counts: Dict[str, int] = {}
        for c in clauses:
            counts[c] = counts.get(c, 0) + 1
        if max(counts.values()) >= 3 or len(counts) <= (len(clauses) // 2):
            return True
        if len(clauses) >= 4:
            bigrams: Dict[Tuple[str, str], int] = {}
            for idx in range(len(clauses) - 1):
                bg = (clauses[idx], clauses[idx + 1])
                bigrams[bg] = bigrams.get(bg, 0) + 1
            if max(bigrams.values()) >= 2 and (max(bigrams.values()) * 2) >= (len(clauses) * 0.5):
                return True

        glossary = set(PROMPT_GLOSSARY_COMPACT)
        if extra_glossary:
            for item in extra_glossary:
                g = _PUNCT_STRIP.sub("", (item or "").lower())
                if g:
                    glossary.add(g)
        glossary_hits = sum(1 for c in clauses if c in glossary)
        if glossary_hits >= 3 and glossary_hits >= int(len(clauses) * 0.75):
            return True  # Whisper echoed bare initial_prompt glossary terms on a non-speech hum/tone

    return False


def normalize_stem_transcript(text: str) -> str:
    cleaned = re.sub(r"<\|[^|>]+?\|>", "", text or "").strip()
    if not cleaned:
        return ""
    for pattern, repl in STEM_NORMALIZATIONS:
        cleaned = pattern.sub(repl, cleaned)
    # Collapse excess spaces while preserving single spaces around English tokens
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned).strip()
    return course_codes(cleaned)


class SileroVADModel:
    """Thread-safe Silero VAD ONNX factory; creates lightweight per-stream LSTM state."""

    def __init__(self, onnx_path: Path):
        self.onnx_path = onnx_path
        import onnxruntime as ort
        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = 1
        sess_opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(onnx_path),
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )

    def create_state(self) -> "SileroVADStream":
        return SileroVADStream(self.session)


class SileroVADStream:
    """Processes 512-sample (32ms @ 16kHz) frames and returns speech probability in [0, 1]."""

    FRAME_SAMPLES = 512  # 32ms @ 16kHz

    def __init__(self, session: ort.InferenceSession):
        self._session = session
        self._h = np.zeros((2, 1, 64), dtype=np.float32)
        self._c = np.zeros((2, 1, 64), dtype=np.float32)

    def reset(self) -> None:
        self._h.fill(0.0)
        self._c.fill(0.0)

    def step_512(self, samples_f32: np.ndarray) -> float:
        if len(samples_f32) < self.FRAME_SAMPLES:
            padded = np.zeros(self.FRAME_SAMPLES, dtype=np.float32)
            padded[: len(samples_f32)] = samples_f32
            x = padded.reshape(1, self.FRAME_SAMPLES)
        else:
            x = samples_f32[: self.FRAME_SAMPLES].astype(np.float32, copy=False).reshape(1, self.FRAME_SAMPLES)
        prob, self._h, self._c = self._session.run(
            None,
            {"x": x, "h": self._h, "c": self._c},
        )
        return float(prob[0, 0])


class WakeWordDetector:
    """Combines openWakeWord ('hey_jarvis' ONNX) + fuzzy custom Chinese/English wake-phrase matching."""

    def __init__(self, oww_dir: Path):
        self.oww_dir = oww_dir
        hey_models = sorted(oww_dir.glob("hey_jarvis*.onnx"))
        if not hey_models:
            raise FileNotFoundError(f"Missing hey_jarvis ONNX model in {oww_dir}")
        self.hey_model_path = str(hey_models[0])
        self.melspec_path = str(oww_dir / "melspectrogram.onnx")
        self.embedding_path = str(oww_dir / "embedding_model.onnx")
        # Verify model loads cleanly
        _test = self.create_oww_instance()
        _test.predict(np.zeros(1280, dtype=np.int16))
        self.ready = True

    def create_oww_instance(self) -> OpenWakeWordModel:
        from openwakeword.model import Model as OpenWakeWordModel
        return OpenWakeWordModel(
            wakeword_models=[self.hey_model_path],
            melspec_model_path=self.melspec_path,
            embedding_model_path=self.embedding_path,
            inference_framework="onnx",
        )

    @staticmethod
    def build_wake_patterns(wake_phrase: str, assistant_name: str) -> List[str]:
        candidates = []
        for raw in (wake_phrase, assistant_name):
            s = re.sub(r"[\s,，.。!！?？:：;；\-_]+", "", (raw or "").strip().lower())
            if s and s not in candidates:
                candidates.append(s)
        # Always include natural variants if assistant is Jarvis / 贾维斯
        joined = " ".join([wake_phrase or "", assistant_name or ""]).lower()
        if "jarvis" in joined or "贾维斯" in joined:
            for alias in ("heyjarvis", "jarvis", "贾维斯", "嗨贾维斯", "嘿贾维斯", "你好贾维斯"):
                if alias not in candidates:
                    candidates.append(alias)
        return candidates

    @classmethod
    def match_wake_in_text(
        cls,
        transcript: str,
        wake_phrase: str,
        assistant_name: str,
    ) -> Tuple[bool, str, str]:
        """
        Check whether `transcript` starts with or contains the configured wake phrase / assistant name.
        Returns (matched, matched_token, remaining_command_text).
        """
        if not transcript:
            return (False, "", "")
        norm_text = normalize_stem_transcript(transcript)
        compact = re.sub(r"[\s,，.。!！?？:：;；\-_]+", "", norm_text.lower())
        patterns = cls.build_wake_patterns(wake_phrase, assistant_name)

        matched_pat = ""
        for pat in patterns:
            if pat and pat in compact:
                matched_pat = pat
                break
        if not matched_pat:
            return (False, "", norm_text)

        # Strip leading wake phrase + greeting prefix so downstream command text is crisp
        escaped_phrases = sorted(
            set(
                filter(
                    None,
                    [
                        (wake_phrase or "").strip(),
                        (assistant_name or "").strip(),
                        "Hey Jarvis" if "jarvis" in matched_pat or "贾维斯" in matched_pat else "",
                        "Jarvis" if "jarvis" in matched_pat or "贾维斯" in matched_pat else "",
                        "贾维斯" if "jarvis" in matched_pat or "贾维斯" in matched_pat else "",
                    ],
                )
            ),
            key=len,
            reverse=True,
        )
        remainder = norm_text
        for phrase in escaped_phrases:
            pat_re = re.compile(
                rf"^\s*(?:(?:喂(?=那个|贾维斯)|嗯|呃|那个|行吧|行了|好吧|好的|好了|好啦|哎|诶|啊|哦|欸)[\s,，.。!！]*){{0,3}}(?:hey|hi|hello|嗨|嘿|你好|喂)?[\s,，.。!！]*{re.escape(phrase)}[\s,，.。!！:：]*",
                re.IGNORECASE,
            )
            new_rem = pat_re.sub("", remainder, count=1).strip()
            if new_rem != remainder:
                remainder = new_rem
                break

        return (True, matched_pat, remainder)


@dataclass
class ASRResult:
    text: str
    language: str
    latency_ms: int
    duration_sec: float
    engine: str
    uncertain: bool = False
    corroborated: bool = False


class LocalASREngine:
    """
    Local recognizer adapters. The public tests do not install models or request microphone access.
    """

    def __init__(self, models_dir: Path):
        self.models_dir = models_dir
        self.whisper_dir = models_dir / "whisper-small-mlx"
        sv_candidates = sorted(models_dir.glob("sherpa-onnx-sense-voice*"))
        if not sv_candidates:
            raise FileNotFoundError(f"Missing SenseVoiceSmall directory in {models_dir}")
        self.sensevoice_dir = sv_candidates[-1]

        self.words = Vocabulary()
        self._mlx_lock = threading.Lock()
        self._sv_lock = threading.Lock()
        self._installed = InstalledSpeech()
        self.primary_engine_name = "mlx-whisper/whisper-small-mlx"
        self.fast_engine_name = f"sherpa-onnx/{self.sensevoice_dir.name}"
        vad_onnx = models_dir / "silero_vad.onnx"
        self._vad_guard: Optional[SileroVADModel] = SileroVADModel(vad_onnx) if vad_onnx.exists() else None

        # Load SenseVoiceSmall int8 on CPU
        sv_model = self.sensevoice_dir / "model.int8.onnx"
        if not sv_model.exists():
            sv_model = self.sensevoice_dir / "model.onnx"
        import sherpa_onnx
        self._sensevoice = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(sv_model),
            tokens=str(self.sensevoice_dir / "tokens.txt"),
            num_threads=4,
            language="zh",
            use_itn=True,
            debug=False,
        )

        # SenseVoice is always available. Whisper is an optional local verifier.
        dummy = np.zeros(8000, dtype=np.float32)
        self._transcribe_sensevoice_sync(dummy)
        self.whisper_ready = self._prepare_whisper(dummy)
        if not self.whisper_ready:
            self.primary_engine_name = self.fast_engine_name
        self.ready = True

    @staticmethod
    def _whisper_files(folder: Path) -> bool:
        # Require a complete local directory. Never use a model identifier
        # as a replacement for a missing path.
        return ((folder / "config.json").is_file() and
                any((folder / n).is_file() for n in ("weights.npz", "weights.safetensors")))

    def _prepare_whisper(self, dummy) -> bool:
        if os.environ.get("JARVIS_LOCAL_WHISPER", "").lower() in {"0", "false", "off"}:
            return False
        if not self._whisper_files(self.whisper_dir):
            return False
        try:
            with self._mlx_lock:
                import mlx_whisper
                mlx_whisper.transcribe(
                    dummy,
                    path_or_hf_repo=str(self.whisper_dir),
                    condition_on_previous_text=False,
                    language="zh",
                )
                import mlx.core as mx
                mx.set_cache_limit(256 * 1024 * 1024)
            return True
        except (ImportError, OSError, RuntimeError, ValueError, KeyError, TypeError, EOFError):
            return False

    def build_domain_prompt(self, assistant_name: str = "贾维斯", wake_phrase: str = "Hey Jarvis") -> str:
        if self.words.prompt:
            return self.words.prompt
        return f"{wake_phrase}, {assistant_name}, SQLite, CSCI, ENGR, 数据板."


    def _transcribe_sensevoice_sync(self, samples_16k: np.ndarray) -> Tuple[str, str]:
        if len(samples_16k) < 800:
            return ("", "zh")
        stream = self._sensevoice.create_stream()
        stream.accept_waveform(16000, samples_16k)
        with self._sv_lock:
            self._sensevoice.decode_stream(stream)
        # SenseVoice 没有给出英文概率，按中文主语言处理，保留夹着的英文原文。
        return (normalize_stem_transcript(stream.result.text), "zh")

    @staticmethod
    def language_for(prob_en: float, text: str) -> str:
        return "en" if prob_en > 0.85 and not re.search("[一-龥]", text) else "zh"

    def _whisper(self, samples, kwargs):
        if not self._whisper_files(self.whisper_dir):
            raise FileNotFoundError('Local Whisper weights unavailable')
        import mlx.core as mx
        import mlx_whisper
        from mlx_whisper.transcribe import ModelHolder
        from mlx_whisper.audio import log_mel_spectrogram, pad_or_trim, N_FRAMES

        # 复用已加载的模型，只取英文的置信度，避免短句被自动分到第三种语言。
        model = ModelHolder.get_model(str(self.whisper_dir), mx.float16)
        mel = log_mel_spectrogram(samples, n_mels=model.dims.n_mels)
        _, probs = model.detect_language(pad_or_trim(mel, N_FRAMES, axis=-2).astype(mx.float16))
        prob = probs.get("en", 0)
        lang = self.language_for(prob, "")
        res = mlx_whisper.transcribe(samples, language=lang, **kwargs)
        if lang == "en" and self.language_for(prob, res.get("text", "")) != lang:
            lang = "zh"
            res = mlx_whisper.transcribe(samples, language=lang, **kwargs)
        return res, lang

    def transcribe_fast_wake_sync(self, samples_16k: np.ndarray) -> str:
        """Ultra-fast ~45-80ms CPU transcription used for sliding-window wake-word verification."""
        text, _ = self._transcribe_sensevoice_sync(samples_16k)
        return text

    def parallel_check(self, samples):
        # InstalledSpeech itself bounds concurrency and never fetches a model.
        return self._installed.submit(samples)

    def transcribe_sync(
        self,
        samples_16k: np.ndarray,
        assistant_name: str = "贾维斯",
        wake_phrase: str = "Hey Jarvis",
        preferred_engine: str = "mlx",
        language: Optional[str] = None,
        defer_fix: bool = False,
        prior_fast: Optional[str] = None,
        prior_check = None,
        library_hint: bool = False,
        returning: bool = False,
        *, _retry_panel: bool = True,
    ) -> ASRResult:
        t0 = time.perf_counter()
        duration_sec = round(len(samples_16k) / 16000.0, 3)
        if len(samples_16k) < 800:
            return ASRResult("", "zh", 1, duration_sec, self.primary_engine_name)

        # Silence energy guard to prevent Whisper silence hallucinations
        rms = float(np.sqrt(np.mean(np.square(samples_16k))))
        if not np.isfinite(rms) or rms < 0.0012:
            return ASRResult("", "zh", 2, duration_sec, self.primary_engine_name)

        # Neural Silero VAD speech-formant pre-check (~1-2ms CPU): rejects pure non-speech periodic hums / sine tones
        # before they ever reach Whisper's decoder (preventing initial_prompt token loops on non-speech tones!)
        if self._vad_guard is not None and len(samples_16k) >= 1536:
            vad_st = self._vad_guard.create_state()
            max_speech_prob = 0.0
            speech_frames = 0
            for idx in range(0, len(samples_16k) - 511, 512):
                p = vad_st.step_512(samples_16k[idx : idx + 512])
                if p > max_speech_prob:
                    max_speech_prob = p
                if p >= 0.25:
                    speech_frames += 1
            if max_speech_prob < 0.18 or speech_frames == 0:
                ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
                return ASRResult("", "zh", ms, duration_sec, self.primary_engine_name)

        vocab = self.words
        extra_gloss = [assistant_name, wake_phrase, *vocab.glossary]

        adaptive = preferred_engine == "adaptive"
        fast = apple = ""
        question_only = False
        dispute = ""
        review = adaptive and assistant_name=="贾维斯" and prior_fast and reviewable(prior_fast)

        def finish(text, lang, ms, engine):
            uncertain = False
            if question_only and not disputed_question(fast, apple, text):
                text = ""  # Reject a new target, action, number, negation, quotation or name.
            votes = (fast, apple, text)
            if returning:
                elapsed=max(1,round((time.perf_counter()-t0)*1000))
                if review and confirmed_call(votes):
                    return ASRResult(apple, "zh", elapsed, duration_sec, "adaptive-recall", False, True)
                return ASRResult("", "zh", elapsed, duration_sec, "adaptive-recall", True)
            if dispute and compact(text)==dispute:
                # Adopt the third transcript in full. This never grants direct action authority.
                return ASRResult(text,"zh",max(1,round((time.perf_counter()-t0)*1000)),
                                 duration_sec,"adaptive-topic",False,False)
            if review and (body:=reviewed_body(votes)):
                elapsed=max(1,round((time.perf_counter()-t0)*1000))
                return ASRResult(body,"zh",elapsed,duration_sec,"adaptive-review",False,True)
            if adaptive:
                result = select_result(fast, apple, text, extra_gloss)
                result = confirm_terms(result, fast, apple, text, vocab)
                target = (retry_panel((fast, apple, text)) if _retry_panel and result.uncertain
                          and duration_sec <= 5 and time.perf_counter()-t0 < 1.25 else "")
                engine, uncertain, text = "adaptive/" + result.source, result.uncertain, result.text
                if result.source != "mlx":
                    lang = "zh"
                if target:
                    # 一次轻微变速的本机复核。不能把同一引擎重复运行算成独立支持。
                    # 复核仍走完整多路投票并检查对象和动作。原片段不落盘。
                    try:
                        count=len(samples_16k)
                        probe=np.interp(np.arange(0,count,1.10),np.arange(count),samples_16k).astype(np.float32)
                        check=self.transcribe_sync(probe,assistant_name,wake_phrase,"adaptive",language,True,
                                                   _retry_panel=False)
                        if confirms_panel(check,target):
                            engine,uncertain,text,lang=check.engine,False,check.text,check.language
                    except (ValueError, RuntimeError, OSError, TimeoutError):
                        pass
                ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
            proof = adaptive and not uncertain and corroborated(text, votes)
            return ASRResult(text if defer_fix else safe_repair(text, vocab), lang, ms, duration_sec, engine, uncertain, proof)

        if adaptive:
            job = prior_check or self.parallel_check(samples_16k)
            # The standby gate has just decoded exactly this bounded snapshot.
            # Never substitute a partial decode or a previous utterance.
            if prior_fast is not None:
                fast = prior_fast
            else:
                try:
                    fast, _ = self._transcribe_sensevoice_sync(samples_16k)
                except (RuntimeError, ValueError):
                    fast = ""
            if job:
                try:
                    apple = normalize_stem_transcript(job.result(timeout=min(.8, .32+duration_sec*.035)))
                except (TimeoutError, OSError, RuntimeError, ValueError):
                    apple = ""
            if is_asr_hallucination(fast,rms,duration_sec,extra_glossary=extra_gloss):
                fast = ""
            if is_asr_hallucination(apple,rms,duration_sec,extra_glossary=extra_gloss):
                apple = ""
            if library_hint:
                dispute=library_dispute(fast,apple)
            if not getattr(self, "whisper_ready", True):
                return finish("", "zh", 0, "")
            if not (review or dispute):
                if same_display(fast, apple):
                    return finish("", "zh", 0, "")
                if not need_whisper(fast, apple):
                    question_only = disputed_question(fast, apple)
                    if not question_only:
                        return finish("", "zh", 0, "")

        if preferred_engine == "sensevoice" or not getattr(self, "whisper_ready", True):
            text, lang = self._transcribe_sensevoice_sync(samples_16k)
            if is_asr_hallucination(text, rms, duration_sec, extra_glossary=extra_gloss):
                text = ""
            ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
            return finish(text, "zh", ms, self.fast_engine_name)

        try:
            focus = focused_prompt(fast, apple, assistant_name) if adaptive else ""
            prompt = (LIBRARY_PROMPT if dispute else focus) or self.build_domain_prompt(assistant_name=assistant_name, wake_phrase=wake_phrase)
            kwargs = {
                "path_or_hf_repo": str(self.whisper_dir),
                "initial_prompt": prompt,
                "condition_on_previous_text": False,
                "temperature": 0.0,
                "compression_ratio_threshold": 2.2,
            }
            with self._mlx_lock:
                res, detected_lang = self._whisper(samples_16k, kwargs)

            raw_text = (res.get("text") or "").strip()
            segments = res.get("segments") or []
            avg_no_speech = 0.0
            avg_logprob = 0.0
            max_csci_ratio = 1.0
            if segments:
                avg_no_speech = sum(float(s.get("no_speech_prob", 0.0)) for s in segments) / len(segments)
                avg_logprob = sum(float(s.get("avg_logprob", 0.0)) for s in segments) / len(segments)
                max_csci_ratio = max(float(s.get("compression_ratio", 1.0)) for s in segments)
            text = normalize_stem_transcript(raw_text)
            if is_asr_hallucination(
                text,
                rms,
                duration_sec,
                avg_no_speech,
                avg_logprob,
                max_csci_ratio,
                extra_glossary=extra_gloss + (focus.rstrip("。").split("、") if focus else []),
            ):
                text = ""
            ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
            return finish(text, detected_lang, ms, self.primary_engine_name)
        except Exception:
            if adaptive:
                return finish("", "zh", 0, "")
            text, lang = self._transcribe_sensevoice_sync(samples_16k)
            if is_asr_hallucination(text, rms, duration_sec, extra_glossary=extra_gloss):
                text = ""
            ms = max(1, int(round((time.perf_counter() - t0) * 1000)))
            return finish(text, "zh", ms, self.fast_engine_name)


def resample_pcm16(pcm16: np.ndarray, orig_sr: int, target_sr: int = 16000) -> np.ndarray:
    if orig_sr == target_sr or len(pcm16) == 0:
        return pcm16.astype(np.int16, copy=False)
    from scipy.signal import resample_poly
    gcd = int(np.gcd(orig_sr, target_sr))
    up = target_sr // gcd
    down = orig_sr // gcd
    flt = pcm16.astype(np.float32) / 32768.0
    out = resample_poly(flt, up, down)
    return np.clip(out * 32768.0, -32768, 32767).astype(np.int16)
