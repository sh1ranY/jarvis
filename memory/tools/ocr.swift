// 本机认图（苹果自带的 Vision，不联网）。用法：ocr <文件>  → 每页一行 JSON：{"page":1,"text":"…"}
// 编译：swiftc -O ocr.swift -o ocr
import AppKit
import Foundation
import ImageIO
import Vision

func recognize(_ image: CGImage) -> String {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.recognitionLanguages = ["zh-Hans", "en-US"]
    req.usesLanguageCorrection = false
    try? VNImageRequestHandler(cgImage: image, options: [:]).perform([req])
    return (req.results ?? []).compactMap { $0.topCandidates(1).first }.filter { $0.confidence > 0.3 }.map(\.string).joined(separator: "\n")
}

func emit(_ page: Int, _ text: String) {
    guard let data = try? JSONSerialization.data(withJSONObject: ["page": page, "text": text]) else { return }
    FileHandle.standardOutput.write(data + Data([10]))
}

guard CommandLine.arguments.count > 1 else { exit(2) }
let url = URL(fileURLWithPath: CommandLine.arguments[1])
let selected: Set<Int>? = CommandLine.arguments.count > 2
    ? Set(CommandLine.arguments[2].split(separator: ",").compactMap { Int($0) }) : nil
if url.pathExtension.lowercased() == "pdf" {
    guard let doc = CGPDFDocument(url as CFURL) else { exit(1) }
    let pages = selected?.sorted() ?? Array(1...max(1, min(doc.numberOfPages, 400)))
    for n in pages where n > 0 && n <= doc.numberOfPages {
        autoreleasepool {
            guard let page = doc.page(at: n) else { return }
            let box = page.getBoxRect(.cropBox)
            let scale = min(3, 2200 / max(box.width, box.height, 1))
            let w = Int(box.width * scale), h = Int(box.height * scale)
            guard w > 0, h > 0, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
            ctx.setFillColor(.white)
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            ctx.scaleBy(x: scale, y: scale)
            ctx.translateBy(x: -box.minX, y: -box.minY)
            ctx.drawPDFPage(page)
            if let img = ctx.makeImage() { emit(n, recognize(img)) }
        }
    }
} else {
    let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 2400, kCGImageSourceCreateThumbnailWithTransform: true]
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil), let img = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { exit(1) }
    emit(1, recognize(img))
}
