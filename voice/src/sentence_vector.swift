// 仅使用系统已装的自然语言向量。输入/输出通过本机匿名管道。没有资源时调用方回退。
import Foundation
import NaturalLanguage

struct Request: Decodable { let id:Int; let text:String }
struct Output: Encodable {
    let id:Int
    let revision:Int
    let dimension:Int
    let vector:Data?
    func send() {
        if var data=try? JSONEncoder().encode(self) {
            data.append(10)
            FileHandle.standardOutput.write(data)
        }
    }
}

guard let table=NLEmbedding.sentenceEmbedding(for:.simplifiedChinese) else { exit(2) }
let dimension=table.dimension
let revision=table.revision
Output(id:0,revision:revision,dimension:dimension,vector:nil).send()
while let line=readLine() {
    autoreleasepool {
        guard line.utf8.count<16384,
            let q=try? JSONDecoder().decode(Request.self,from:Data(line.utf8)) else { return }
        let x=table.vector(for:String(q.text.prefix(256))) ?? []
        let vector=x.map(Float.init).withUnsafeBytes { Data($0) }
        Output(id:q.id,revision:revision,dimension:dimension,vector:vector).send()
    }
}
