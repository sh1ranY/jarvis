// 只接收来自本机识别进程的单声道 16 kHz PCM16。不开麦克风，不保存语音，也不申请语言包。
import Foundation
import AVFAudio
import Speech

private struct Request: Decodable {
    let id: Int
    let audio: Data
    let hints: [String]
}

private struct Reply: Encodable {
    let id: Int
    var text: String = ""
    var error: String? = nil
    func send() {
        if var line = try? JSONEncoder().encode(self) {
            line.append(10)
            FileHandle.standardOutput.write(line)
        }
    }
}

private enum LocalError: Error { case format, input }

@main struct LocalSpeech {
    @available(macOS 26.0, *)
    private static func listen(_ request: Request, locale: Locale) async throws -> String {
        let speech = SpeechTranscriber(locale: locale, preset: .transcription)
        let analyzer = SpeechAnalyzer(modules: [speech], options: .init(priority: .userInitiated, modelRetention: .lingering))
        let samples = request.audio.count / 2
        guard samples >= 800, samples <= 40 * 16000 + 512, request.audio.count.isMultiple(of: 2),
              let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
              let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples)),
              let target = pcm.int16ChannelData?[0] else { throw LocalError.input }
        pcm.frameLength = pcm.frameCapacity
        _ = request.audio.copyBytes(to: UnsafeMutableBufferPointer(start: target, count: samples))
        guard await speech.availableCompatibleAudioFormats.contains(where: {
            $0.sampleRate == format.sampleRate && $0.channelCount == 1 && $0.commonFormat == format.commonFormat
        }) else { throw LocalError.format }
        if !request.hints.isEmpty {
            let context = AnalysisContext()
            context.contextualStrings[.general] = Array(request.hints.prefix(40))
            try await analyzer.setContext(context)
        }
        let result = Task {
            var output = ""
            for try await segment in speech.results where segment.isFinal {
                output += String(segment.text.characters)
            }
            return output
        }
        let stream = AsyncStream<AnalyzerInput>.makeStream()
        stream.continuation.yield(AnalyzerInput(buffer: pcm))
        stream.continuation.finish()
        do {
            let end = try await analyzer.analyzeSequence(stream.stream)
            if let end { try await analyzer.finalizeAndFinish(through: end) }
            else { await analyzer.cancelAndFinishNow() }
            return try await result.value
        } catch {
            result.cancel()
            await analyzer.cancelAndFinishNow()
            throw error
        }
    }

    static func main() async {
        guard #available(macOS 26.0, *), SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.installedLocales.first(where: {
                  $0.identifier.replacingOccurrences(of: "-", with: "_") == "zh_CN"
              }) else {
            Reply(id: -1, error: "unavailable").send()
            return
        }
        Reply(id: -1, text: "ready").send()
        while let line = readLine() {
            guard line.utf8.count < 1_800_000,
                  let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else {
                Reply(id: -1, error: "bad_input").send()
                continue
            }
            do {
                let text = try await listen(request, locale: locale)
                Reply(id: request.id, text: text).send()
            } catch {
                Reply(id: request.id, error: (error as? LocalError) == .format ? "format" : "transcription").send()
            }
        }
    }
}
