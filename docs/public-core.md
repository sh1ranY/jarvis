# Running the public Jarvis components

Start with [the browser demo](https://sh1rany.github.io/jarvis/demo/) or run the examples in [the README](../README.md#run-the-public-parts). The demo uses fictional messages and a sample transcript. It provides no live gateway, account integration, microphone input or task execution.

## What happens during a turn

1. [Dictation](../web/src/Dictation.tsx) gives the editor exclusive use of a draft. The local client exchanges `draft` and `draft_ready` before capturing audio. A host can pass 16 kHz mono PCM16 to [the draft function](../voice/note_route.py). Review hints stay separate from the text. In the demo, **Insert sample** skips capture and transcription.
2. [The session controller](../voice/session.mjs) keeps microphone ownership separate from typed turns. When the active window changes, an old recognition result cannot finish a new utterance. A host supplies a trusted local flag to `attachClient`, delivers decoded control messages to `receive`, and calls `close` on disconnect.
3. [The turn policy](../voice/turn-policy.mjs) handles wake words, follow-ups, quoted speech, interruptions and silence. **Name first** requires an explicit address. The repository omits the private classifier coefficients. The rules run without them.
4. [The sentence streamer](../voice/sentence-streamer.mjs) filters markup before narration. [Sentence buffering](../voice/sentence_audio.py) and [playout](../voice/realtime.py) separate synthesis from the browser's [audio worklet](../web/public/rt-worklet.js). A host supplies the recognizer, transport and synthesizer. No voice models are bundled.
5. [Notification rules](../inbox/notify-policy.mjs) filter supplied events. [Receipt checks](../voice/notice-receipt.mjs) tie each acknowledgment to its turn and visible client. A hidden or replaced client cannot confirm an outstanding message. Receipt support is negotiated by the host.

## Preview and playback

The browser [sample](demo/?scene=preview) uses a local sequence of display events. Try typing a different request or pressing Escape before the card arrives. The sample drops the pending result. Reduced motion skips the transition. The chart plots counts for the listed conversations. Arrow keys move between values. Reply links appear only if the unit and count match the current card.

In the voice source, [focus.py](../voice/focus.py) produces short-lived topic hints. A hint contains no action. Full recognition and the [turn policy](../voice/turn-policy.mjs) decide whether to continue. Tests cover reported speech, cancellation, a change of active window and a second recording app. These rules do not identify the speaker.

A host can select adaptive buffering, full sentences or its system voice. For the optional local phrase bank, inject a [VoiceLines](../voice/quick_voice.py) instance into RealtimeHub with explicit voice and asset directories. It checks the profile, sample rate, phrase and audio digest before accepting a clip. Missing or mismatched clips fall back to the supplied synthesizer. The repository supplies no recordings, profiles or generated voice assets.

## Three interactive examples

Open **Explore** in the [demo](demo/) or go straight to a scene.

| Scene | Try it | What to check |
| --- | --- | --- |
| [RC charging](demo/?scene=lesson) | Drag the marker or use the arrow keys on the time slider. | With 10 kΩ, 10 µF and a 5 V supply, the voltage reaches 3.16 V at 100 ms and 99.3% of its final value at 500 ms. |
| [Sampling](demo/?scene=practice) | Ask for a hint, then choose a second frequency. | At 5 samples per second, 2 Hz and 3 Hz cosines with the same amplitude and zero initial phase agree at every sample, yet differ between samples. |
| [Walking route](demo/?scene=route) | Select a landmark or step through the directions. | The solid path ends at the selected landmark. The dashed path shows the remaining walk. The campus is fictional. |

The [sample controller](../web/demo/boot.mjs) accepts `show RC charging`, `show an example` and `campus route` in the text box. It maps complete phrases to [three fixed views](../web/src/workshopView.ts). A page parameter cannot supply an external destination. The examples need no account, location, microphone, file picker or model. No answers go to a gradebook.

For host applications, [studioCommand](../voice/studio-intent.mjs) parses a complete request into a proposed view. The host owns authorization, context and execution. A mention inside quoted or cancelled speech must not trigger a command.

## Optional local speech

The default tests use generated inputs. Run `npm run test:voice` with Python 3.12 and NumPy. The [session integration tests](../voice/test_first_sentence.py) inject a small synthesizer, including a case where another application is using the microphone. They exercise actual queue and cancellation code. The tests do not measure the time a listener waits.

A host can supply [Speaker](../voice/speech_pipe.py) to [RealtimeHub](../voice/realtime.py) under the keyword `speaker`. Select `speechMode="dialogue"` via the settings message. The worker prepares speech in memory. A preview cannot authorize output. [FirstSentence](../voice/first_sentence.py) checks the session, utterance, source, ticket, confirmed text and turn before consuming a buffer once. Cancellation or loss of focus discards it. During playback with automatic interruption and no echo cancellation, a focused session can recognise an isolated stop. That audio cannot start another request.

To run the optional Apple Silicon worker, supply a trusted Python environment and compatible local model files. The Kokoro path was exercised with MLX 0.33.0, MLX Audio 0.6.13 and Misaki 0.9.4. Follow the licenses for [MLX Audio](https://github.com/Blaizzy/mlx-audio) and [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M). Keep weights and generated voice files outside this checkout.

| Variable | Value for the Kokoro worker |
| --- | --- |
| `JARVIS_STREAM_SPEECH` | Absolute path to the worker’s Python executable |
| `JARVIS_SPOKEN_MODELS` | Parent directory containing the complete `Kokoro-82M-bf16` model and voice pack |
| `JARVIS_SPEAKER` | `yunxi` for the supported first-sentence path |
| `JARVIS_STATIC_SPEECH` | Optional. Set to `0` to use the stock layers when diagnosing model compatibility. |

Run this check from `voice/` after setting the paths. It renders one sentence without playing or saving audio.

```python
import asyncio
from speech_pipe import Speaker

async def smoke():
    speaker = Speaker()
    try:
        speaker.warm()
        if speaker.starting:
            await speaker.starting
        if not speaker.ready:
            raise RuntimeError("Check the local executable, model files and dependencies")
        pcm = b"".join([part async for part in speaker.chunks("先看电容两端的电压。", speaker.persona)])
        assert pcm and len(pcm) % 2 == 0
        print(f"{len(pcm) / 48000:.2f} seconds of mono 24 kHz audio")
    finally:
        await speaker.close()

asyncio.run(smoke())
```

[Optional transcription](../voice/hearing.py) uses a separate local reader configured by `JARVIS_LISTEN_PYTHON` and `JARVIS_LISTEN_MODEL`. It can compare readings for a question the host already accepted. A second transcript cannot authorize a desktop action. No recognizer or account starts when the browser demo opens.

## Finding a page after a revision

Run [`npm run demo:lesson`](../examples/lesson.mjs). It creates an in-memory SQLite database, finds “primary key” from a Chinese query, then changes a slide from page 12 to page 14. The same query must cite page 14. A request specifically for page 12 must return no match.

[Chunk updates](../memory/db.mjs) preserve the SQLite row ID used by the full-text index. [Catalog refresh](../memory/catalog.mjs) tracks changed first passages and mail, then repairs missing and orphaned directory entries during migration. The transaction updates the derived directory without rewriting the source files. [Tests](../memory/course-pages.test.mjs) cover repeated edits, stale entries, missing pages and course boundaries.

[Page lookup](../memory/course-lookup.mjs) starts with FTS5 and filters candidates by course, page and source. Call [locate](../memory/course-match.mjs) with `null` as its third argument to stay lexical. A host with its own local embedding and reranking models can supply a dense reader for incomplete matches. The CLI example does not download models or create a second question bank.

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
xcrun swiftc -O voice/src/system_speech.swift -o voice/bin/system_speech
xcrun swiftc -O voice/src/sentence_vector.swift -o voice/bin/sentence_vector
xcrun swiftc -O memory/tools/ocr.swift -o memory/tools/ocr
```

The optional system speech helper renders a local Mandarin voice to a pipe. A host can call it through [ResidentSpeech](../voice/quick_voice.py) on macOS with the Tingting voice installed. For sample rates other than 24 kHz, install SciPy in the host environment with `python3 -m pip install scipy`. The helper does not play sound or start a server.

Recognition and sentence vectors depend on installed language resources. The document reader can use PyMuPDF, python-docx and python-pptx for their respective formats. Tests here use synthetic inputs. Compiling the helpers alone does not verify recognition quality or live device behavior.

## Rebuilding the demo

From `web/` run `npm ci` and `npm run build`. The default English output in `web/dist/` matches the static site in [docs/demo](demo). Use `VITE_LANG=zh npm run demo` for the Chinese interface. Both languages use the same fictional fixtures.
