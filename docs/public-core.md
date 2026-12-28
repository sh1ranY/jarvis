# Running the public Jarvis components

Start with [the browser demo](https://sh1rany.github.io/jarvis/demo/) or run the examples in [the README](../README.md#run-the-public-parts). The demo uses fictional messages and a sample transcript. It provides no live gateway, account integration, microphone input or task execution.

## What happens during a turn

1. [Dictation](../web/src/Dictation.tsx) gives the editor exclusive use of a draft. The local client exchanges `draft` and `draft_ready` before capturing audio. A host can pass 16 kHz mono PCM16 to [the draft function](../voice/note_route.py). Review hints stay separate from the text. In the demo, **Insert sample** skips capture and transcription.
2. [The session controller](../voice/session.mjs) keeps microphone ownership separate from typed turns. When the active window changes, an old recognition result cannot finish a new utterance. A host supplies a trusted local flag to `attachClient`, delivers decoded control messages to `receive`, and calls `close` on disconnect.
3. [The turn policy](../voice/turn-policy.mjs) handles wake words, follow-ups, quoted speech, interruptions and silence. **Name first** requires an explicit address. The repository omits the private classifier coefficients. The rules run without them.
4. [The sentence streamer](../voice/sentence-streamer.mjs) filters markup before narration. [Sentence buffering](../voice/sentence_audio.py) and [playout](../voice/realtime.py) separate synthesis from the browser's [audio worklet](../web/public/rt-worklet.js). A host supplies the recognizer, transport and synthesizer. No voice models are bundled.
5. [Notification rules](../inbox/notify-policy.mjs) filter supplied events. [Receipt checks](../voice/notice-receipt.mjs) tie each acknowledgment to its turn and visible client. A hidden or replaced client cannot confirm an outstanding message. Receipt support is negotiated by the host.

## Following a source

Run `npm run demo:library` to index two fictional documents, repeat the scan without changes, and search by project and year. The example erases its own temporary folder on exit.

- [Ingestion](../memory/ingest.mjs) requires explicit input and scratch directories. It writes extracted text, source paths and an SQLite index to the scratch directory. Use trusted fixtures and an empty, dedicated folder. Never publish the index. There is no default home-directory scan.
- [The coordinator](../memory/library-keeper.mjs) batches file changes supplied by the caller. A worker must send its result and exit cleanly. A host may pass an `idleGate` callback to `runIngestion` to defer work during speech. The standalone example has no voice connection.
- [Retrieval](../memory/fusion.mjs) works with SQLite FTS5 alone. Vector ranking requires a supplied adapter. [Edition checks](../memory/document-purpose.mjs) distinguish plans from completion records. [Wiki checks](../memory/wiki/freshness.mjs) flag changed evidence, and [move detection](../memory/wiki/moved-files.mjs) only reconnects matching sources.
- [Study tests](../memory/study-units.test.mjs) use an in-memory fixture. Stale or ambiguous sources cannot stand in for current material. No live question bank, student content or credentials are included.

## Optional macOS helpers

The default tests do not require these executables. With the macOS SDK and Swift toolchain installed, build from the repository root.

```sh
mkdir -p voice/bin
xcrun swiftc -O -parse-as-library voice/src/apple_listen.swift -o voice/bin/apple_listen
xcrun swiftc -O voice/src/sentence_vector.swift -o voice/bin/sentence_vector
xcrun swiftc -O memory/tools/ocr.swift -o memory/tools/ocr
```

Recognition and sentence vectors depend on installed language resources. The document reader can use PyMuPDF, python-docx and python-pptx for their respective formats. Tests here use synthetic inputs. Compiling the helpers alone does not verify recognition quality or live device behavior.

## Rebuilding the demo

From `web/` run `npm ci` and `npm run build`. The default English output in `web/dist/` matches the static site in [docs/demo](demo). Use `VITE_LANG=zh npm run demo` for the Chinese interface. Both languages use the same fictional fixtures.
