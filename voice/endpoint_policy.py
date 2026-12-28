"""
什么时候算“你说完了”（End-of-turn policy）。

实时对话里最影响手感的一个决定：停顿多久，贾维斯才开口。
太短会抢话，太长会显得迟钝。初版是固定等 1350 毫秒；这里按“这句话像不像说完了”来定。

流程（由 realtime.py 调用）：
  1. 你停顿 SOFT_MS 毫秒后，先在本机把已经说的话转成文字（约 0.1 秒）。
  2. 把文字交给 commit_silence_ms()，得到“总共停顿多少毫秒才算说完”。
  3. 在那之前你又开口，就当作同一句话接着说。
"""
from __future__ import annotations

import re

# 停顿多久后开始转写并让大脑“提前想”（毫秒）。7 帧 × 32ms。
SOFT_MS = 224

# 你的习惯：每一档都多等这么久（毫秒）。觉得它抢话就调大，觉得它慢就调小。
# 声音按 32 毫秒一帧处理，所以用 32 的倍数；96 = 约 0.1 秒（2026-12-25 试用后加的）。
EXTRA_MS = 96

# 三档等待时间（毫秒，指从你最后一个字算起的总停顿，不含上面的 EXTRA_MS）
FAST_MS = 352      # 明确的问句或指令：马上回答
NORMAL_MS = 576    # 普通陈述句
# 第三档是 patient_ms：来自设置里的 silenceMs（默认 1350），用于“话没说完”的情况

# 以这些词结尾，多半还没说完
_HESITATION_TAIL = re.compile(
    r"(然后|然后呢|就是|就是说|那个|这个|所以|所以说|但是|不过|因为|比如|比如说|还有|以及|而且|或者|如果|的话|"
    r"首先|其次|接着|另外|应该是|可能是|觉得是|觉得|我想|我又|嗯|呃|额|啊)[，,、\s…]*$",
    re.IGNORECASE,
)
# 以这些结尾，多半是在等回答
_QUESTION_TAIL = re.compile(
    r"(吗|呢|吧|么|没有|对不对|对吗|对吧|是不是|好不好|行不行|可以吗|怎么办|怎么样|为什么|是什么|[?？])[。！!\s]*$"
)
# 听写结果经常不带标点，所以也看句子里有没有疑问词
_QUESTION_WORD = re.compile(
    r"(什么|怎么|怎样|为什么|为啥|哪(个|件|些|里|儿|天|门|科|一)|多少|几(个|天|点|道|次|分)|谁|"
    r"是不是|能不能|可不可以|有没有|要不要|对不对|行不行|好不好|该不该|吗|呢$)"
)
_COMMAND_HEAD = re.compile(r"^(帮我|给我|替我|请|麻烦|调出|打开|看一下|查一下|算一下|记一下|播报|派给|切换|换成)")
_PUNCT = re.compile(r"[\s，。！？,.!?、…]+")


_INCOMPLETE = re.compile(
    r"(?:我还没[说讲]完|先别(?:回答|急着|着急)|我还要|我想让你|再一个(?:就是)?|"
    r"帮我(?:把|给|先|查一下那个)|我说的是|指的是|不(?:对|是)我说的?是|应该改成|改到|不是让你|"
    r"一方面|另一方面|包括|我的意思是|你看能不能|先把|比方说|分成|我在想|你等我想想|"
    r"呃+|嗯+|额+|(?:^|[^a-z])(?:and|so|but|because|then|or|um|uh|like))$", re.I)
_STOP = re.compile(r"^(?:嘿|嗨)?(?:贾维斯|jarvis)?(?:好吧?|那|你|请|先)*(?:停(?:一下|下来?|吧)?|暂停|打住|闭嘴|别说了|别念了|安静|stop)+$", re.I)

def incomplete(text):
    # 识别器常在半句话末自动补一个句号。判断停顿时不能把这个标点当成语义。
    clean = re.sub(r"[\s，。！？,.!?、…；;：:]+$", "", text or "")
    return bool(_HESITATION_TAIL.search(clean) or _INCOMPLETE.search(clean))


def stable_pause(previous, text, at):
    core = re.sub(r"[\W_]+", "", text)
    if not core or incomplete(text):
        return None, False
    if previous and previous[0] == core:
        return previous, at - previous[1] >= 1.2 - 1e-9
    return (core, at), False


def commit_silence_ms(text: str, speech_ms: float, patient_ms: int, *, interrupted: bool = False) -> int:
    """返回：从你最后一个字算起，总共停顿多少毫秒后，认定这句话说完了。"""
    wait = _base_silence_ms(text, speech_ms, patient_ms) + EXTRA_MS
    # 停声已由抢话分支完成。短促的“别念了，…”还可能带理由或下一项要求。
    # 保留本轮原音频到最后一个字后 24 帧，避免一句变成两个任务。
    if interrupted and _STOP.fullmatch(_PUNCT.sub("", text or "")):
        wait = max(wait, min(768, patient_ms + EXTRA_MS))
    return wait


def _base_silence_ms(text: str, speech_ms: float, patient_ms: int) -> int:
    """按“这句话像不像说完了”分档。

    text       本机转写出的这句话
    speech_ms  这句话已经说了多长（毫秒）
    patient_ms 你在设置里给的“耐心等待”时长（silenceMs）

    这个函数是可以按你自己的说话习惯调的：
    例如你讲题时经常说到一半停下来想，就把长段落那一档调大。
    """
    t = (text or "").strip()
    core = _PUNCT.sub("", t)

    if _STOP.fullmatch(core):
        return 160                             # 叫停不必再等 1.4 秒
    if len(core) <= 1:
        return patient_ms                      # 只有一个字，多半是“嗯”，继续等
    if incomplete(t):
        return patient_ms                      # 以“然后、就是、所以”结尾：还没说完
    if _QUESTION_TAIL.search(t) or (_COMMAND_HEAD.search(t) and len(core) >= 4):
        return FAST_MS                         # 问句或指令：马上回答
    if _QUESTION_WORD.search(core) and 5 <= len(core) <= 40 and speech_ms < 6000:
        return FAST_MS                         # 没有标点、但带疑问词的短句：也当问句
    if speech_ms >= 6000:
        return max(NORMAL_MS, int(patient_ms * 0.65))   # 长段落：你在边想边说，多等一会
    return NORMAL_MS
