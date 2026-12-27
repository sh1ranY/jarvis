"""“什么时候算说完”的规则检查。运行：python3 voice/test_endpoint_policy.py"""
from endpoint_policy import EXTRA_MS, FAST_MS, NORMAL_MS, commit_silence_ms, stable_pause

PATIENT = 1350
CASES = [
    # (转写文字, 说了多久 ms, 期望等待 ms, 说明)
    ("帮我调出学习数据", 1800, FAST_MS, "指令：马上回答"),
    ("两阶段锁是什么意思？", 2000, FAST_MS, "带问号的问句"),
    ("数据库里的两阶段锁是什么意思", 2600, FAST_MS, "听写没标点，但有疑问词"),
    ("今天有点累先做哪件事比较好", 2800, FAST_MS, "没标点的问句"),
    ("我刚才问的那个概念你能再举个例子吗", 3200, FAST_MS, "以“吗”结尾"),
    ("我觉得这个方案可以", 1500, NORMAL_MS, "普通陈述句"),
    ("我想先复习数据库然后", 2000, PATIENT, "以“然后”结尾：还没说完"),
    ("这道题我是这么想的就是", 2500, PATIENT, "以“就是”结尾：还没说完"),
    # 试用时被抢话的三句
    ("那最印查出来应该是", 2600, PATIENT, "以“应该是”结尾：答案还没说出来"),
    ("那个NOT EXISTS的话我觉得是", 3800, PATIENT, "以“我觉得是”结尾：答案还没说出来"),
    ("我觉得", 700, PATIENT, "以“我觉得”结尾：刚开头"),
    ("嗯", 300, PATIENT, "只有一个字：继续等"),
    ("", 200, PATIENT, "没听清：继续等"),
]


def main() -> None:
    # 背景人声反复打断静音时，同一句话连续不变 1.2 秒就算说完。
    line = "好啦暂停暂停好帮我看…我的邮件里面有没有谁给我发邮件"
    first, done = stable_pause(None, line, 12)
    assert not done
    same, done = stable_pause(first, line + "。", 12.8)
    assert not done
    assert stable_pause(same, line.replace("…", "，"), 13.2)[1]
    assert not stable_pause(first, line + "了", 14)[1]
    for tail in ["然后", "就是", "所以"]:
        prior, _ = stable_pause(None, line + tail, 12)
        assert not stable_pause(prior, line + tail + "。", 26)[1]
    bad = 0
    for text, speech_ms, want, why in CASES:
        want += EXTRA_MS
        got = commit_silence_ms(text, speech_ms, PATIENT)
        ok = got == want
        bad += not ok
        print(f"{'✓' if ok else '✗'} {got:>5} ms（期望 {want}） {why}：「{text}」")
    # 长段落（边想边说）要比普通句等得久，但不超过耐心上限
    long_wait = commit_silence_ms("我先说一下我的思路这道题先要把关系模式分解", 7000, PATIENT)
    ok = NORMAL_MS + EXTRA_MS < long_wait <= PATIENT + EXTRA_MS
    bad += not ok
    print(f"{'✓' if ok else '✗'} {long_wait:>5} ms  长段落介于普通句和耐心上限之间")
    if bad:
        raise SystemExit(f"{bad} 条不符合")
    print("全部通过")


if __name__ == "__main__":
    main()
