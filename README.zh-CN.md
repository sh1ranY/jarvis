![贾维斯：从我自己的资料里回答问题的语音助手](assets/cover.jpg)

**[在线看界面](https://sh1rany.github.io/jarvis/demo/)** · [English](README.md) · [架构](#架构) · [为什么这样选](#为什么这样选) · [运行公开部分](#运行公开部分) · [限制与隐私](#限制与隐私)

# 贾维斯

我对着 Mac 说话，它从我自己的 18,902 份资料里找答案。问同事上次说了什么、项目到哪一步了，它会报出日期，并打开原件。它也能把活派给 Codex、Claude 或 Gemini，遇到删除和对外发送会先停下来问我。

完整系统留在我的 Mac 上。公开版提供可运行的界面，以及语音、检索、Wiki 和命令护栏的实现与虚构样例。下文的性能数据来自各节注明的本机系统或独立实验。

**[拖动电容曲线](https://sh1rany.github.io/jarvis/demo/?scene=lesson) · [做一道采样题](https://sh1rany.github.io/jarvis/demo/?scene=practice) · [预演校园路线](https://sh1rany.github.io/jarvis/demo/?scene=route)**。把时间滑到 100 ms，看看电压为什么是 3.16 V。例题可以先看提示，再叠加两条波形。路线可以逐段点开，全程使用虚构地图。

**[看一轮对话](https://sh1rany.github.io/jarvis/demo/?scene=preview)**。先看它听到了什么，再看学习卡片展开。按 Esc 可以取消，点右上角播放键可以再试一次。在[消息页](https://sh1rany.github.io/jarvis/demo/?scene=messages)点回答里的人数或群数，就能筛选会话。在星图里点「Recent only」，只看最近七天有改动的文件。网页使用虚构事件，演示节奏不代表实际语音识别速度。

**试试听写草稿。** 打开[在线演示](https://sh1rany.github.io/jarvis/demo/)，点 **Dictate → Insert sample**，把浮标采样间隔改成另一个数，再点 **Add to input**。文字会停在输入框里，等你手动发送。也可以直接丢弃草稿。演示使用虚构转写，麦克风保持关闭，编辑内容留在当前标签页。

**打开[资料星图](https://sh1rany.github.io/jarvis/demo/?scene=map)。** 一点对应一份文件，黄光标记样例快照前七天有改动的文件。悬停看名称，单击看详情，滚轮缩放，拖动平移。选中分区后，文件数和按字检索的分段数随之切换，向量数仍是全库统计。窄屏用分级目录查看同一批资料。

**试八类回答。** 在输入框里输入 `消息`、`来源`、`今天`、`日程`、`学习`、`注意力`、`任务` 或 `星图`。可以对照[通知与邮件](https://sh1rany.github.io/jarvis/demo/?scene=messages)和[同步聊天记录](https://sh1rany.github.io/jarvis/demo/?scene=history)，后者区分发出、收到和方向未知。点[示例任务](https://sh1rany.github.io/jarvis/demo/?scene=jobs)里的操作按钮，只更新对应那一行。所有操作都留在网页里。开启系统的“减少动态效果”后直接显示结果。

| ![对话和旁边的“今天”卡片](docs/screens/talk.jpg) | ![资料星图，查到六份文件](docs/screens/search.jpg) |
| :--- | :--- |
| 对话，旁边是今天最该做的事 | 资料星图。金线连到答案用到的文件。 |
| ![一页浮标的 Wiki，每句后面都有出处](docs/screens/page.jpg) | ![三件活，其中一件在等删除许可](docs/screens/jobs.jpg) |
| 一页 Wiki，每句话都带出处 | 手头的活。要删文件时等我点头。 |

## 架构

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/architecture-dark.svg">
  <img src="docs/figures/architecture-light.svg" alt="语音引擎、网关、界面、资料库和 Wiki 都在 Mac 上运行，云端模型负责回答、干活和起草 Wiki 改动。" width="100%">
</picture>

| 部分 | 用什么做的 | 负责什么 |
| --- | --- | --- |
| 语音引擎 | Python、MLX、Silero VAD、Whisper small、Breeze TTS 2、可选 Kokoro | 在本机听、转写和朗读，不按分钟收费 |
| 网关 | Node.js、WebSocket | 调度每一轮对话，也是其他设备唯一能连的端口 |
| 资料库 | SQLite FTS5、[QMD](https://github.com/tobi/qmd)、Qwen3-Embedding 0.6B | 按字和按意思找到对的文件 |
| Wiki | Markdown、JSON、Gemini | 记住每门课、每个项目和每个人的现状 |
| 界面 | React、Canvas、Swift | 光球、字幕、卡片、资料星图和 Wiki |
| 干活 | Codex、Claude、Gemini 的命令行工具 | 在命令护栏后面做耗时的活 |

### 一句话的路径

公开源码还支持可选的 [Kokoro 本机语音和首句预合成](docs/public-core.md#optional-local-speech)。听到半句话时可以先准备声音，只有最后确认的原句才能播出。切换窗口、取消请求或改口时会丢弃旧音频。下文的延迟和音质数据来自较早的语音配置，不能用来估算新引擎的对话速度。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/turn-dark.svg">
  <img src="docs/figures/turn-light.svg" alt="从说完话到第一句回答的时间线。" width="100%">
</picture>

这些时间是在 MacBook Pro M5 的测试实例上用录音回放测的。它等多久才开口，取决于你说的话：问句和指令后等 0.45 秒，普通陈述句 0.67 秒，以“然后”“就是”这类词收尾时最多 1.45 秒。规则在 [`voice/endpoint_policy.py`](voice/endpoint_policy.py)。

我的 Mac 在实时会话中持续收音，需要先判断一句话是不是对它说的。[`voice/addressing.mjs`](voice/addressing.mjs) 处理明确的情况：叫名字、叫停、喇叭漏回来的自己的声音，以及对刚才内容的追问。完整系统还会用一个小模型判断难以区分的情况。

## 为什么这样选

### 向量模型

我的资料中英混杂，常常一句话里两种都有。QMD 默认的 EmbeddingGemma 300M [对中文覆盖有限](https://github.com/tobi/qmd)，所以我按[官方公布的检索分数](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)比较了 Qwen3 系列。

| 模型 | 中文检索（C-MTEB） | 英文检索（MTEB） | 维度 | 文件大小 |
| --- | ---: | ---: | ---: | ---: |
| **Qwen3-Embedding 0.6B** | 71.03 | 61.83 | 1,024 | 0.6 GB |
| Qwen3-Embedding 4B | 77.03 | 68.46 | 2,560 | 约 2.5 GB（4 位） |
| Qwen3-Embedding 8B | 78.21 | 69.44 | 4,096 | 没有考虑 |

4B 分数更高，我还是先用 0.6B，因为 24 GB 内存里朗读模型已经占了 7.6 GB。我定了一条规则：确认是小模型找不到，才换大的。

结果不是它的问题。86 道测试题里，有 83 道的正确文件至少出现在三路结果中的一路，但排进前五的只有 62 道。文件找到了，只是没排好，所以我改了排序，没有换模型。

### 检索

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/search-dark.svg">
  <img src="docs/figures/search-light.svg" alt="检索从 103,503 段缩小到 20 份。两段式检索 4.6 毫秒，float32 全量扫描 87.9 毫秒。" width="100%">
</picture>

三路结果合并：标题向量、正文向量和按字检索。每份文件从每一路得到 `权重 / (10 + 名次)`，权重是 1、0.8、0.6。标题权重最高，因为人通常按“讲什么的”来要一份文件。

正文向量查两遍。每维只留一个符号位，就足够挑出 1,500 段候选，再用 8 位数值排序。只把向量存成 8 位能省内存，不能提速，真正快的是符号位这一步。在 280 段公开文字上，8 位排序保留了精确前十的 99.8%，两段式检索在候选数为 56 时保留 98.1%。

QMD 还提供重排模型。它加载要约 4.5 秒，所以没有放进语音对话这条路。

### Wiki

检索能找到文件，但不知道两份文件里哪份还算数。问“浮标多久采一次样”，写着 30 分钟的旧记录和写着 10 分钟的新记录会一起出来。

我用同样的 81 道题比较了四种做法，题目都关于我自己的资料：24 道问现状，由 Claude 照我的问法出；57 道由 Gemini 随机抽记录来出。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/figures/wiki-dark.svg">
  <img src="docs/figures/wiki-light.svg" alt="只用检索答对 37 题，BM25 加判断模型 49 题，20 份带正文的检索 49 题，检索加 Wiki 62 题，上线版 66 题。" width="100%">
</picture>

- **判断模型**：仿照 [SAG2](https://arxiv.org/abs/2610.22588)，让模型读候选段落再继续搜。我仿的版本和改进后的检索一样准，但每题要约 25 秒，对话等不起。
- **LLM Wiki** 的想法来自 [Andrej Karpathy](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)：让模型读原始资料，维护一组互相链接的页面。提问时读一页几乎不花时间，答错从 10 题降到 3 题。

最后 Wiki 和检索都留下。Wiki 回答“现在到哪一步了”，检索负责打开原件。点到名字，或相似度达到 0.41，才会用上一页。测试里闲聊最高 0.37，真正相关的最低 0.42。

出过问题以后，又加了三条规则：

1. **每句话都要有出处，并由程序核对。** 日期、数字和名称必须出现在引用的原文里。见 [`wiki/check.mjs`](wiki/check.mjs)。
2. **页面逐行修订。** 每晚整页重写会丢掉已经核对过的事实。现在模型只交一份改动清单，每条都再对一遍原文，没点到的行一字不动。见 [`wiki/revise.mjs`](wiki/revise.mjs)。
3. **矛盾单独列出来。** 页面写明哪些还没定，不替我选一边。

### 听和说

两个语音模型都在本机运行。每次改动都用同一批录音来量。

| 识别：20 句话，两个合成声音，加回响和底噪 | 中文 | 夹英文 |
| --- | ---: | ---: |
| Whisper small | 错字率 7.2% | 26.3% |
| 加课程术语提示 | 3.4% | 26.3% |
| **术语提示加同音字改回** | **2.4%** | 26.3% |

术语取自我的课程笔记和当前话题。中文里夹的英文单词没有改善，要换识别模型才行。

| 朗读：每秒声音要花几秒合成 | 长句 | 第一声 | 内存 |
| --- | ---: | ---: | ---: |
| 原始权重 | 1.16–1.25 | 244 毫秒 | 9.1 GB |
| **主干 8 位** | 0.93–1.08 | 209 毫秒 | 7.6 GB |
| 主干 4 位 | 0.84–0.92 | 194 毫秒 | 7.1 GB |

超过 1.0 就会追不上播放，声音一卡一卡。4 位更快，但我没有依据说明音质一样好，所以用 8 位。

### 让 AI 动手

查看、修改和新建文件直接做。删除、对外发送、花钱、改权限、改规则文件都要等我点头。证件只有我点名才打开，密钥任何时候都不碰。[`guard/work-guard.mjs`](guard/work-guard.mjs) 会解析整条命令，包括管道、子命令、内嵌脚本和 `find -exec`，所以 `grep "rm -rf"` 能通过，`ls | xargs rm` 会被拦下。动手前先存原件，同意删除的文件进废纸篓。

它防的是手滑，不是安全边界。私人版另外用系统沙箱运行这些活。

## 出过的问题

- **没有意义的满分。** 检索曾经在我的考题上拿到 42/42。审代码时发现，它是照着这些题调的。那一版被退回，之后改用写代码的 AI 没见过的新题。
- **看到的太少。** 文件找对了，却只把一小段交给模型。放宽正文以后，36 道细节题从答对 26 道升到 34 道。
- **接错了话。** 一次演示中，它有五次接了我对朋友说的话。之后收紧了 `voice/addressing.mjs` 里的规则，重放三句这样的话，一句都没有接。

## 运行公开部分

使用 Node.js 24 和 Python 3.12。下面的命令可以直接运行，无需账号、模型或网关。

```sh
npm run demo           # 检索、选页、带核对的修订和命令护栏
npm run demo:library   # 用两份虚构的同名计划验证版本检索
npm run demo:lesson    # 更新一张课件，检查全文检索指向新页码
npm test               # Node、浏览器音频、断句规则和文档读取
npm run evaluate       # 对比关键词检索和三路合并排序
```

[资料库示例](examples/library.mjs)在临时目录创建 ATLAS2028 和 ATLAS2029 两份同名的 `validation_plan.md`。查 2029 只返回对应年份，查 2030 返回空结果。找到验证计划只能说明有这份方案，是否做过实验还要查完成记录。示例使用 SQLite FTS5，结束时清理临时目录。

在 16 道虚构题上，只按字查有 6 题的正确笔记排进前三，三路合并有 15 题。题目和笔记是一起写的，只用来说明各部分怎么配合，不代表准确率。

Python 语音回归需要在虚拟环境中安装 NumPy。测试使用合成音频、模拟设备状态和替代识别器，其中普通话转写拼音的检查需要 macOS。

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install numpy
npm run test:voice
```

从仓库根目录运行下面的命令，可以用虚构数据打开中文界面。

```sh
cd web && npm ci && VITE_LANG=zh npm run demo
```

演示内容是英文。去掉 `VITE_LANG=zh`，界面也是英文。

<details>
<summary>给自己的文字做向量，或重做测量</summary>

```sh
npm install --no-save node-llama-cpp     # 首次使用会下载 0.6 GB 模型
node tools/embed-examples.mjs            # 重新生成 examples/vectors.json
node eval/quantisation.mjs <文件夹>       # 用你的 Markdown 看压缩后保留多少排序
npm run latency                          # 103,503 条向量的查找时间，约需 1 GB 内存
npm run figures                          # 按 eval/*.json 重画图表
```

</details>

| 位置 | 内容 |
| --- | --- |
| [`memory/`](memory) | 指定目录入库、版本匹配、向量压缩和出处核对 |
| [`wiki/`](wiki) | 选页、事实核对和逐行修订 |
| [`voice/`](voice) | [窗口交接与草稿](voice/session.mjs)、[本地识别](voice/local_asr.py)、[连续播音](voice/sentence_audio.py)和[打断处理](voice/realtime.py) |
| [`inbox/`](inbox) | 对传入的示例消息做播报筛选和活动变更判断 |
| [`guard/`](guard) | 给 AI 用的命令护栏 |
| [`web/`](web) | 界面和纯浏览器演示 |
| [`eval/`](eval) | 图表背后的测量数据 |

## 限制与隐私

- **81 道题是私人的，样本也小。** 答案由模型判分：对比用 Gemini，上线版用 Codex。重复运行会有两题左右的浮动。
- **仍然会漏掉正确的文件。** 215 道找文件的题里，正确文件排第一的有 130 道，进前二十的有 204 道。
- **语音时间是用录音测的。** 没有测过真人在嘈杂房间里说话。
- **我的完整系统使用云端模型。** 问题、选中的段落和 Wiki 页会发过去。新消息通知也会交给一个没有工具权限的模型挑出待办。资料库、向量、语音和旧聊天记录留在 Mac 上。
- **公开范围。** 网页演示不接麦克风、账号和模型服务。消息与邮件采集、网关服务、Mac 应用、分类参数、模型权重和签名程序留在本机。缺少分类参数时，[接话策略](voice/turn-policy.mjs)使用规则判断。[通知回执](voice/notice-receipt.mjs)能确认可见窗口已更新，无法证明本人已读。
- **验证范围。** [播放器测试](web/test-player.mjs)在 24、44.1 和 48 kHz 下模拟暂停、续播和清空。真实麦克风准确率、蓝牙时序和端到端延迟均未在公开版验证。另见[本地组件编译与测试说明](docs/public-core.md)。

## 致谢

我提需求，根据测量结果选方案，并在实际使用中检验。大部分代码和评测由 Claude、Codex 和 Gemini 完成。

贾维斯用到了 [QMD](https://github.com/tobi/qmd)、[Qwen3-Embedding](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B)、[Silero VAD](https://github.com/snakers4/silero-vad)、Whisper、MLX 和 Breeze TTS 2。界面最初的灵感来自博主 dontbesilent 的视频。

[MIT](LICENSE) · [杨沛轩](https://github.com/sh1ranY)
