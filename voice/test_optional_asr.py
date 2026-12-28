"""Asset visibility and counterfactual tests. No network or model needed."""
from pathlib import Path
from unittest import TestCase, mock
import os, tempfile, types, sys
from concurrent.futures import Future
import numpy as np
from audio_engine import LocalASREngine
from words import Vocabulary, clipped_prompt

class OptionalModel(TestCase):
    def test_unavailable_pkg_does_not_break_dictionary(self):
        with mock.patch("words.tokenizer", return_value=None):
            item=Vocabulary(["电子工程","贾维斯"],["向量"],[])
            self.assertFalse(item.prompt)
            self.assertIn("电子工程", item.glossary)
        with mock.patch("words.tokenizer", side_effect=ImportError):
            self.assertEqual(clipped_prompt(["课程"]),"")
    def test_missing_directory_never_requests_inference(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ,{"JARVIS_LOCAL_WHISPER":"on"}):
            p=Path(tmp)
            a=object.__new__(LocalASREngine)
            a.whisper_dir=p/'missing'
            self.assertFalse(a._prepare_whisper(None))
            a.whisper_dir=p
            (p/'config.json').write_text('{}')
            self.assertFalse(a._prepare_whisper(None))
            with self.assertRaises(FileNotFoundError):
                a._whisper(None,{})
            (p/'weights.npz').write_bytes(b'fixture')
            self.assertTrue(a._whisper_files(p))
            with mock.patch.dict(os.environ,{"JARVIS_LOCAL_WHISPER":"off"}):
                self.assertFalse(a._prepare_whisper(None))
    def test_partial_weights_do_not_block_sensevoice(self):
        import threading
        broken=types.SimpleNamespace(transcribe=mock.Mock(side_effect=ValueError("incomplete")))
        with mock.patch.dict(os.environ,{"JARVIS_LOCAL_WHISPER":"on"}),mock.patch.dict(sys.modules,{'mlx_whisper':broken}):
            a=object.__new__(LocalASREngine)
            a._mlx_lock=threading.Lock()
            a._whisper_files=lambda p:True
            a.whisper_dir=Path("synthetic")
            self.assertFalse(a._prepare_whisper(None))
            broken.transcribe.assert_called_once()
    def test_lite_engine_preserves_disagreement(self):
        a=object.__new__(LocalASREngine)
        a.words=Vocabulary(); a._vad_guard=None
        a.primary_engine_name=a.fast_engine_name="sensevoice"
        a.whisper_ready=False
        a._whisper=mock.Mock(side_effect=AssertionError("disabled"))
        a._transcribe_sensevoice_sync=lambda x:("提醒我周四八点发邮件","zh")
        f=Future(); f.set_result("提醒我周四九点发邮件")
        a._installed=types.SimpleNamespace(submit=lambda x:f)
        x=np.full(16000,.03,dtype=np.float32)
        r=a.transcribe_sync(x,preferred_engine='adaptive')
        self.assertTrue(r.uncertain)
        self.assertIn(r.engine,('adaptive/sensevoice','adaptive/apple'))
        self.assertEqual(a.transcribe_sync(x,preferred_engine='mlx').engine,"sensevoice")
        a._whisper.assert_not_called()

    def test_speed_change_is_not_an_extra_vote(self):
        a=object.__new__(LocalASREngine)
        a.words=Vocabulary()
        a._vad_guard=None
        a.primary_engine_name=a.fast_engine_name="sensevoice"
        a.whisper_ready=False
        # 第一次只有 Apple 明确听到“打开”，轻微变速时依然只有 Apple。
        a._transcribe_sensevoice_sync=mock.Mock(return_value=("你把我的数据带下开","zh"))
        f=Future();f.set_result("你把我的数据板打开")
        a._installed=types.SimpleNamespace(submit=lambda x:f)
        x=np.full(16000,.03,dtype=np.float32)
        r=a.transcribe_sync(x,preferred_engine='adaptive')
        self.assertEqual(a._transcribe_sensevoice_sync.call_count,2)
        self.assertTrue(r.uncertain)
        self.assertEqual(r.text,'你把我的数据板打开')

import unittest

@unittest.skipUnless(sys.platform == "darwin", "uses CoreFoundation Mandarin transliteration")
class PanelWords(TestCase):
    def test_panel_noun_survives_learned_spelling_without_changing_editions(self):
        # 常用写法来自实际笔记，可能已经把听错的“数据版”学入保护表。
        for keep in ([], ['数据版', '学习版']):
            terms = Vocabulary(fix=['数据板', '学习板'], keep=keep)
            self.assertEqual(terms.repair('数据版'), '数据版' if keep else '数据板')
            self.assertEqual(terms.repair('学习版'), '学习版' if keep else '学习板')
            for raw, wanted in [('学习版，数据版', '学习板，数据板'),
                                ('你把我的数据版打开。', '你把我的数据板打开。'),
                                ('贾维斯请打开学习版', '贾维斯请打开学习板')]:
                self.assertEqual(terms.repair(raw), wanted)
            for text in ['打开数据版本', '学习版本说明', 'APP学习版', '下载软件学习版', '打开应用的数据版',
                         '打开学习版软件', '我的数据版面', '这是学习版的安装包', '编辑数据表']:
                self.assertEqual(terms.repair(text), text)
