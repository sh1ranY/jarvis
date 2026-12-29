"""听写提示和同音修正。词表切换时一次建好索引，逐帧识别不再遍历整张表。"""
from __future__ import annotations

import ctypes as ct
import functools
import importlib.util
from pathlib import Path
import re

import sys


# CoreFoundation is optional. Never guess homophones without a tokenizer.
if sys.platform != "darwin":
    def cuts(text):
        return set()

    def syllable(char):
        return char
else:
    _CF = ct.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    _PTR = ct.c_void_p
    _UTF8 = 0x08000100
    _CF.CFStringCreateMutable.restype = _PTR
    _CF.CFStringCreateMutable.argtypes = [_PTR, ct.c_long]
    _CF.CFStringAppendCString.argtypes = [_PTR, ct.c_char_p, ct.c_uint32]
    _CF.CFStringTransform.argtypes = [_PTR, _PTR, _PTR, ct.c_bool]
    _CF.CFStringTransform.restype = ct.c_bool
    _CF.CFStringGetCString.argtypes = [_PTR, ct.c_char_p, ct.c_long, ct.c_uint32]
    _CF.CFStringGetCString.restype = ct.c_bool
    _CF.CFRelease.argtypes = [_PTR]
    _LATIN = _PTR.in_dll(_CF, "kCFStringTransformMandarinLatin")
    _STRIP = _PTR.in_dll(_CF, "kCFStringTransformStripCombiningMarks")


    class Range(ct.Structure):
        _fields_ = [("start", ct.c_long), ("length", ct.c_long)]


    _CF.CFStringCreateWithCString.argtypes = [_PTR, ct.c_char_p, ct.c_uint32]
    _CF.CFStringCreateWithCString.restype = _PTR
    _CF.CFLocaleCreate.argtypes = [_PTR, _PTR]
    _CF.CFLocaleCreate.restype = _PTR
    _CF.CFStringTokenizerCreate.argtypes = [_PTR, _PTR, Range, ct.c_ulong, _PTR]
    _CF.CFStringTokenizerCreate.restype = _PTR
    _CF.CFStringTokenizerAdvanceToNextToken.argtypes = [_PTR]
    _CF.CFStringTokenizerAdvanceToNextToken.restype = ct.c_ulong
    _CF.CFStringTokenizerGetCurrentTokenRange.argtypes = [_PTR]
    _CF.CFStringTokenizerGetCurrentTokenRange.restype = Range
    _name = _CF.CFStringCreateWithCString(None, b"zh_CN", _UTF8)
    _ZH = _CF.CFLocaleCreate(None, _name)
    _CF.CFRelease(_name)


    def cuts(text):
        # 只传连续汉字，UTF-16 偏移和 Python 下标一致。
        s = _CF.CFStringCreateWithCString(None, text.encode(), _UTF8)
        t = _CF.CFStringTokenizerCreate(None, s, Range(0, len(text)), 0, _ZH)
        spans = set()
        try:
            while _CF.CFStringTokenizerAdvanceToNextToken(t):
                r = _CF.CFStringTokenizerGetCurrentTokenRange(t)
                spans.add((r.start, r.start + r.length))
            return spans
        finally:
            _CF.CFRelease(t)
            _CF.CFRelease(s)


    @functools.lru_cache(20000)
    def syllable(char):
        s = _CF.CFStringCreateMutable(None, 0)
        try:
            _CF.CFStringAppendCString(s, char.encode(), _UTF8)
            for transform in (_LATIN, _STRIP):
                _CF.CFStringTransform(s, None, transform, False)
            buf = ct.create_string_buffer(64)
            return buf.value.decode() if _CF.CFStringGetCString(s, buf, len(buf), _UTF8) else char
        finally:
            _CF.CFRelease(s)


@functools.cache
def tokenizer():
    # 只读本机 Whisper 自带的分词器。导入整个包会连带初始化 Metal。
    pkg = importlib.util.find_spec("mlx_whisper")
    if pkg is None or not pkg.origin:
        return None
    root = Path(pkg.origin).parent
    spec = importlib.util.spec_from_file_location("whisper_tokens", root / "tokenizer.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.get_encoding("multilingual", 99)


def clipped_prompt(words):
    items = list(dict.fromkeys(words))
    if not items:
        return ""
    # 网关按「课程、固定名词、最近提过的词」排序。先从课程尾部裁。
    n = items.index("贾维斯") if "贾维斯" in items else len(items)
    try:
        enc = tokenizer()
    except (ImportError, OSError, ValueError):
        return ""
    if enc is None:
        return ""
    while items:
        prompt = "、".join(items) + "。"
        if len(enc.encode_ordinary(" " + prompt)) <= 215:
            return prompt
        if n:
            n -= 1
            items.pop(n)
        else:
            items.pop()
    return ""


# 这些日常词也和固定名词或课程术语同音，尤其“十五”不能被改成“事务”。
PROTECTED = {"是一", "十五", "食物", "实物", "可见", "课间"}


# 常见写法可能来自以前的识别错误。一个受保护的同音词本身仍按原文保留，
# 只有明确的面板指令或并列的功能名才能提供额外语境。
_PANEL_LABEL = re.compile(
    r"(?:贾维斯)?(?:请你?|麻烦你?|你|帮我|给我|能不能|可以|先|再|现在){0,5}"
    r"(?:(?:打开|显示|调出(?:来)?|展示|收起|关掉|关闭)(?:一下)?(?:我的)?(?:学习|数据)版"
    r"|(?:把|将)?(?:我的)?(?:学习|数据)版(?:打开|显示|调出(?:来)?|展示|收起|关掉|关闭))"
    r"(?:一下|吧|吗|啊|谢谢){0,2}"
)


# 只根据同一句里的课程线索补齐数据库术语，不加入唤醒和提示。文件名和原话不猜。
_DB_TOPIC = re.compile(r"CSCI\s*207|数据库|事务|脏读|串行化|两阶段锁|级联回滚|隔离级别|并发控制|不可重复读|(?<![a-z])SQL(?![a-z])", re.I)
_DB_PAIR = re.compile(r"事物\s*(?:[Tt]?\d|[一二三四五六七八九十甲乙丙])|脏毒|级联|回滚|提交顺序|调度序列")
_LITERAL = re.compile(
    r"""[.\\/《》「」‘’“”"'`]|文件|命名|名字|姓名|原文|原样|照抄|写下|转发|消息|复制|发给|联系"""
    r"|新建|创建|切换|删除|修改|撤回|运行|打开|关闭|调出|播放|发送|保存|查找|搜索|下载|上传|支付|转账|购买"
)


class Vocabulary:
    def __init__(self, prompt=(), fix=(), keep=()):
        self.prompt = clipped_prompt(prompt)
        self.glossary = list(prompt)
        self.index = {}
        self.known = set(fix)
        self.keep = PROTECTED.union(keep)
        # 一句里出现明确的数据库概念也算数据库语境，首问可能还没报课号。
        self.database = "事务" in self.known
        self.db_course = self.database or "级联回滚" in self.known
        self.db_words = {tuple(map(syllable, w)): w for w in ("级联", "事务", "脏读", "可恢复")} if self.known else {}
        for word in fix:
            if not re.fullmatch("[一-龥]{2,6}", word) or word in {"时移", "事物"}:
                continue
            key = tuple(map(syllable, word))
            # 同一读音有多种术语时不猜。
            if self.index.setdefault(key, word) != word:
                self.index[key] = None

    def repair(self, text):
        if sys.platform != "darwin":
            return text
        literal = _LITERAL.search(text)
        db = not literal and (self.database or _DB_TOPIC.search(text)
                              or ("可恢复" in text and (self.db_course or _DB_PAIR.search(text))))

        # 同一行列举两块面板时，有明确的对照。正文里的“软件学习版”等不算。
        panels = {part.strip()[:2] for part in re.split(r"[、,，;；]", text)
                  if re.fullmatch(r"(?:学习|数据)[板版]", part.strip())} if "版" in text else set()

        def replace(match):
            src = match.group()
            sounds = tuple(map(syllable, src))
            spans = cuts(src)
            starts = {a for a, _ in spans}
            ends = {b for _, b in spans}
            out = []
            i = 0
            while i < len(src):
                for n in range(min(6, len(src) - i), 1, -1):
                    key = sounds[i:i+n]
                    word = self.index.get(key, self.db_words.get(key) if db else None)
                    if not word:
                        continue
                    old = src[i:i+n]
                    if old != word:
                        if i not in starts or i+n not in ends:
                            continue
                        if word == "事务" and old == "事物":
                            if not db or (old in self.keep and not self.db_course):
                                continue
                            if re.search(r"(?:一件|许多|一切|各种|新鲜|所有|美好|身边的|可恢复的)$", src[:i]):
                                continue
                        else:
                            # macOS 把“剪报”视为完整词，只在单独喊功能名或听简报时放行。
                            briefing = old == "剪报" and word == "简报" and re.fullmatch(
                                r"(?:听听?|播报|播放|念一下)?(?:今天的?)?剪报", src)
                            if old in self.known:
                                continue
                            if old in {"数据版", "学习版"} and word == old[:-1] + "板":
                                # 正则按汉字片段分词，不能把 APP学习版 的后缀当作单独面板名。
                                if match.start() and text[match.start()-1].isalnum():
                                    continue
                                if match.end() < len(text) and text[match.end()].isalnum():
                                    continue
                                if src == old:
                                    if old in self.keep and len(panels) < 2:
                                        continue
                                elif not _PANEL_LABEL.fullmatch(src):
                                    continue
                            elif old in self.keep or ((i, i+n) in spans and not briefing):
                                continue
                    out.append(word)
                    i += n
                    break
                else:
                    out.append(src[i])
                    i += 1
            return "".join(out)

        return re.sub("[一-龥]{2,}", replace, text)
