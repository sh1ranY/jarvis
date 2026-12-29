// Resident macOS voice for the optional fast setting. Write PCM into a pipe, never speak directly.
// Build: swiftc -O -target arm64-apple-macos14.0 src/system_speech.swift -o bin/system_speech
import AVFoundation
import Foundation

struct Request: Decodable {let text:String; let rate:Int}
let selectedVoice=AVSpeechSynthesisVoice(identifier:"com.apple.voice.compact.zh-CN.Tingting")
if selectedVoice == nil {exit(68)}
let synth=AVSpeechSynthesizer()
let output=FileHandle.standardOutput
let input=DispatchQueue(label:"local.voice.pipe")
func next() {
    input.async {
        guard let line=readLine(),line.utf8.count<16384,
              let req=try? JSONDecoder().decode(Request.self,from:Data(line.utf8)),
              !req.text.isEmpty,req.text.utf8.count<=4608 else{exit(0)}
        DispatchQueue.main.async {render(req)}
    }
}
final class Written {
    var data=Data()
    var hz:UInt32=0
    var ended=false
    func consume(_ raw:AVAudioBuffer) {
        guard !ended,let b=raw as? AVAudioPCMBuffer else{return}
        let length=Int(b.frameLength)
        if length==0 {
            ended=true
            var header=[hz.littleEndian,UInt32(data.count).littleEndian]
            header.withUnsafeMutableBytes{output.write(Data($0))}
            output.write(data)
            next()
            return
        }
        let rate=UInt32(b.format.sampleRate.rounded())
        guard b.format.channelCount==1,(hz==0 || hz==rate),rate>=8000,rate<=48000,
              data.count+2*length<=Int(rate)*120 else {exit(65)}
        hz=rate
        if let samples=b.int16ChannelData {
            data.append(Data(bytes:samples[0],count:2*length))
        } else if let samples=b.floatChannelData {
            let frame=UnsafeBufferPointer(start:samples[0],count:length)
            let pcm=frame.map{Int16(min(32767,max(-32768,Int(($0*32767).rounded()))))}
            pcm.withUnsafeBytes{data.append(contentsOf:$0)}
        } else {exit(66)}
    }
}
func render(_ request:Request) {
    let sentence=AVSpeechUtterance(string:request.text)
    sentence.voice=selectedVoice
    sentence.rate=min(0.60,max(0.33,AVSpeechUtteranceDefaultSpeechRate*Float(request.rate)/193))
    let output=Written()
    synth.write(sentence){ buffer in output.consume(buffer) }
}
next()
RunLoop.main.run()
