![Memory Engine: citation-checked search and revision](assets/cover.jpg)

[中文说明](README.zh-CN.md)

# Jarvis Memory Engine

A bench log says **40 ms**. A later calibration says **25 ms**. Should an assistant replace the first number? This small Node.js library finds the source, checks the proposed edit and shows a reviewer what would change.

## Run a revision

With Node.js 24 and SQLite FTS5 available, run these commands from the repository root. No model, API key or package install is required.

```sh
npm run demo
npm run demo -- "脉冲校准"
npm test
npm run evaluate
```

[Try the example](examples/demo.js) with [eight fictional source records](examples/sources.js). A proposed **35 ms** is rejected as `unsupported-token`. **25 ms** produces a versioned candidate alongside the old sentence. The caller decides what to keep. Nothing is written back.

## How it works

| Stage | Decision |
| --- | --- |
| [Retrieve](src/search.js) | Split Han text into adjacent character pairs and index words in an in-memory SQLite FTS5 table. Rank titles, bodies and term coverage separately. |
| [Combine](src/search.js) | For each channel, add `weight / (10 + zero-based rank)`. The weights are 1, 0.8 and 0.6. Return one result per identical body and list its copies. |
| [Check](src/review.js) | Resolve citation IDs, compare dates, project codes and signed measurements, then reject stale revisions and excessive rewrites. |
| [Review](src/helpers.js) | Preserve at least 55% of prior character pairs for a replacement. A retained phrase can still change meaning. Inspect the source before accepting. |

## What the tests show

[26 automated tests](test/memory.test.js) cover retrieval, duplicates, source IDs, dates, measurements, stale edits and a known failure. A sentence with the word **never** can pass even when it reverses the source. The checker matches selected tokens, not meaning. It also cannot tell which subject a measurement belongs to across multiple citations.

In [12 small regression searches](examples/evaluate.js), the intended source family ranked first 12 times. The queries were written alongside the fixtures. There are seven distinct bodies. This is a wiring check with no held-out data or real-world accuracy estimate.

## Scope

I extracted the rank fusion rules, citation parsing and text-preservation checks from my local assistant. I adapted its source checks and built an in-memory index, proposal API and synthetic test set for this edition. It contains no personal archive, connectors, background indexing or generated answers. Use only data you are entitled to process. The checker provides no automatic redaction.
