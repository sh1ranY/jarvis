#!/usr/bin/python3
"""把一个文件变成带页码标题的纯文本。由 library.mjs 常驻启动几份，一行一个任务。

输入（每行一个 JSON）：{"id": 1, "path": "/…/x.pdf"}
输出（每行一个 JSON）：{"id": 1, "ok": true, "text": "## 第 1 页\n…", "pages": 12, "needsOcr": false}

页码写成二级标题，切分之后每一段都知道自己在第几页。
"""
import html.parser
from calendar_fields import read_calendar
from offline_maps import embedded_notes
from timed_captions import anchors as caption_anchors
import hashlib
import sqlite3
import struct
from office_ocr import supplement, merge, words, large_word
from collections import Counter
import json
import os
import re
import subprocess
import sys
import zipfile
from xml.etree import ElementTree

MAX_CHARS = 1_500_000
MAX_PAGES = 900


def tidy(text):
    text = text.replace("\x00", "").replace("\u00ad", "")
    text = re.sub(r"[ \t\u00a0]+", " ", text)
    return re.sub(r"\n\s*\n\s*(\n\s*)+", "\n\n", text).strip()


def page_md(n, text, label="页"):
    # 正文里行首的 # 会被当成标题，先挪开
    body = re.sub(r"(?m)^\s*#+\s*", "", tidy(text))
    return f"## 第 {n} {label}\n\n{body}\n" if body else ""


def recognize_pages(path, numbers):
    binary = os.path.join(os.path.dirname(__file__), "ocr")
    # Swift emits one line per page. Keep one process per PDF and commit as it reads.
    with subprocess.Popen([binary,path,",".join(map(str,numbers))],stdout=subprocess.PIPE) as proc:
        for line in proc.stdout:
            row = json.loads(line)
            yield row["page"], row["text"]
        if proc.wait():
            raise subprocess.CalledProcessError(proc.returncode, proc.args)


def cached_pages(path, numbers, reader, cache):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1048576), b""):
            digest.update(block)
    key = digest.digest()
    db = sqlite3.connect(cache, isolation_level=None)
    try:
        db.execute("CREATE TABLE IF NOT EXISTS pdf_pages(doc BLOB,page INTEGER,text TEXT,PRIMARY KEY(doc,page))")
        found = dict(db.execute("SELECT page,text FROM pdf_pages WHERE doc=?", (key,)))
        missing = [n for n in numbers if n not in found]
        if missing:
            rows = reader(path, missing)
            for n,text in rows.items() if isinstance(rows,dict) else rows:
                db.execute("INSERT OR REPLACE INTO pdf_pages VALUES(?,?,?)", (key,n,text))
                found[n] = text
        return found
    finally:
        db.close()


def from_pdf(path, reader=None, cache=None):
    try:
        import fitz
    except ImportError:
        return {"text":"", "needsOcr":True, "fallback":True}

    fitz.TOOLS.mupdf_display_errors(False)
    texts, images, repeated, frequency = {}, {}, Counter(), Counter()
    normalize = lambda line: re.sub(r"\d+", "#", line.strip())
    total = 0
    # The isolated review page passes a BytesIO. Neither preview nor OCR creates a local file.
    source = fitz.open(stream=path.read(), filetype='pdf') if hasattr(path, 'read') else fitz.open(path)
    with source as doc:
        if doc.needs_pass:
            return {"text":"", "pages":len(doc), "note":"有密码"}
        for i in range(min(len(doc),MAX_PAGES)):
            page = doc[i]
            text = page.get_text("text").strip()
            texts[i+1] = text
            repeated.update(set(map(normalize,text.splitlines())))
            parts = [((w,h,doc.xref_get_key(xref,"Length")[1]),w*h)
                     for xref,_,w,h,*_ in page.get_images(full=True)]
            images[i+1] = parts
            frequency.update(set(k for k,_ in parts))
            total += len(text)
            if total > MAX_CHARS:
                break
    count = len(texts)
    limit = 200 if hasattr(path, "read") or re.search(r"(?:CSCI|ENGR)\d{3}", str(path), re.I) else 40
    thin, selected = [], []
    for n,text in texts.items():
        own = "\n".join(line for line in text.splitlines() if count<4 or repeated[normalize(line)]*2<count)
        if len(own.strip())<25:
            thin.append(n)
        size = len(words(own))
        large = any(a>=60000 and (frequency[k]==1 or frequency[k]<count*.4) for k,a in images[n])
        if size<limit and (large or (size<12 and images[n])):
            selected.append(n)
    scan = bool(count and len(thin)/count>.6 and any(images.values()))
    if count >= 2 and not total:
        scan, selected = True, list(texts)
    if scan:
        selected = sorted(set(selected).union(n for n in thin if images[n]))
    result = {"pages":count,"needsOcr":scan,"pending":bool(selected),"ocrPages":selected}
    if selected and reader:
        result.update(ocr=True,pending=False,scan=scan)
        try:
            found = cached_pages(path, selected, reader, cache) if cache else dict(reader(path, selected))
            if any(n not in found for n in selected):
                result["retry"]=True
        except (OSError,subprocess.SubprocessError,ValueError):
            found = {}
            result["retry"]=True
        result["ocrChars"] = sum(len("".join(t.split())) for t in found.values())
        changed = False
        for n in selected:
            recognized = found.get(n,"").strip()
            # Scans can contain only a few symbols per page. Keep every line.
            if scan and recognized and recognized not in texts[n]:
                updated = (texts[n]+"\n\n图里的字：\n"+recognized).strip()
            else:
                updated = merge(texts[n],recognized)
            changed |= updated != texts[n]
            texts[n] = updated
        result["needsOcr"] = scan and not changed
        if result["needsOcr"]:
            result["note"]="扫描件未识别"
    result["text"] = "\n".join(page_md(n,t) for n,t in texts.items() if t.strip())
    return result


def from_xml(path, slides):
    pages = []
    with zipfile.ZipFile(path) as z:
        names = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide(\d+).xml", n)),
                       key=lambda n: int(re.search(r"\d+", n)[0])) if slides else ["word/document.xml"]
        if len(names)>2048 or sum(z.getinfo(n).file_size for n in names)>64_000_000:
            raise ValueError("XML budget exceeded")
        for i, name in enumerate(names, 1):
            if z.getinfo(name).file_size > 16000000:
                raise ValueError("XML too large")
            root = ElementTree.fromstring(z.read(name))
            text = " ".join(t.text or "" for t in root.iter() if t.tag.endswith("}t"))
            pages.append(page_md(i, text) if slides else text)
    return {"text": "\n".join(pages), "pages": len(pages)}


def from_docx(path):
    with zipfile.ZipFile(path) as z:
        if z.getinfo("word/document.xml").file_size > 16_000_000:
            return large_word(z, MAX_CHARS)
    try:
        import docx
    except ImportError:
        return from_xml(path, False)

    # 指向本文书签的内部链接没标 External，python-docx 会当成包里的文件去读，整份报错。
    from docx.opc.pkgreader import _SerializedRelationship as link
    link.is_external = property(lambda s: s._target_mode == "External" or s._target_ref.startswith("#"))
    try:
        d = docx.Document(path)
    except (KeyError, OSError, ValueError):
        # Broken Office relationship/manifest. Only recover text from the local content stream.
        return from_xml(path, False)
    out = []
    for p in d.paragraphs:
        t = p.text.strip()
        if not t:
            continue
        style = (p.style.name or "") if p.style is not None else ""
        m = re.match(r"(?:Heading|标题)\s*(\d)", style)
        out.append(f"{'#' * min(4, int(m.group(1)) + 1)} {t}" if m else t)
    for tbl in d.tables:
        for row in tbl.rows:
            cells = []
            for c in row.cells:
                t = c.text.strip().replace("\n", " ")
                if t and (not cells or cells[-1] != t):
                    cells.append(t)
            if cells:
                out.append("；".join(cells))
    return {"text": "\n\n".join(out), "pages": None}


def shape_text(shape, out):
    if getattr(shape, "shape_type", None) == 6:  # 组合
        for s in shape.shapes:
            shape_text(s, out)
        return
    if getattr(shape, "has_text_frame", False) and shape.text_frame.text.strip():
        out.append(shape.text_frame.text.strip())
    if getattr(shape, "has_table", False):
        for row in shape.table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells if c.text.strip()]
            if cells:
                out.append("；".join(cells))


def from_pptx(path):
    try:
        import pptx
    except ImportError:
        return from_xml(path, True)

    try:
        prs = pptx.Presentation(path)
    except (KeyError, OSError, ValueError):
        return from_xml(path, True)
    out = []
    n = 0
    for n, slide in enumerate(prs.slides, 1):
        parts = []
        for shape in slide.shapes:
            shape_text(shape, parts)
        if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
            note = slide.notes_slide.notes_text_frame.text.strip()
            if note:
                parts.append("讲者备注：" + note)
        out.append(page_md(n, "\n".join(parts)))
    return {"text": "\n".join(x for x in out if x), "pages": n}


def from_xlsx(path):
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    rel = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    out = []
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        shared = []
        if "xl/sharedStrings.xml" in names:
            for si in ElementTree.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(t.text or "" for t in si.iter("{%s}t" % ns["m"])))
        rels = {r.get("Id"): r.get("Target") for r in ElementTree.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
        for sheet in ElementTree.fromstring(z.read("xl/workbook.xml")).find("m:sheets", ns):
            target = rels.get(sheet.get(rel), "")
            name = target.lstrip("/") if target.startswith("/") else "xl/" + target
            if name not in names:
                continue
            out.append(f"## 工作表：{sheet.get('name')}\n")
            rows = 0
            for row in ElementTree.fromstring(z.read(name)).iter("{%s}row" % ns["m"]):
                cells = []
                for c in row.findall("m:c", ns):
                    v = c.find("m:v", ns)
                    inline = c.find("m:is", ns)
                    if c.get("t") == "s" and v is not None and v.text:
                        cells.append(shared[int(v.text)].strip().replace("\n", " "))
                    elif inline is not None:
                        cells.append("".join(t.text or "" for t in inline.iter("{%s}t" % ns["m"])))
                    elif v is not None and v.text:
                        cells.append(v.text)
                cells = [c for c in cells if c]
                if cells:
                    out.append("；".join(cells))
                    rows += 1
                if rows >= 5000:
                    out.append("（后面的行省略）")
                    break
    return {"text": "\n".join(out), "pages": None}


class Html(html.parser.HTMLParser):
    SKIP = {"script", "style", "svg", "noscript", "template", "head"}
    BLOCK = {"p", "div", "li", "tr", "br", "section", "article", "table", "ul", "ol", "pre", "blockquote", "td", "th"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip, self.h = [], 0, 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skip += 1
        elif re.fullmatch(r"h[1-4]", tag):
            self.out.append("\n\n" + "#" * int(tag[1]) + " ")
            self.h = 1
        elif tag in self.BLOCK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIP:
            self.skip = max(0, self.skip - 1)
        elif re.fullmatch(r"h[1-4]", tag):
            self.out.append("\n\n")
            self.h = 0

    def handle_data(self, data):
        if not self.skip:
            self.out.append(re.sub(r"\s+", " ", data) if self.h else data)


def from_html(path):
    p = Html()
    source = read_text(path)
    p.feed(source)
    p.close()
    raw = tidy("".join(p.out))
    if re.search(r"思维导图|知识导图|脑图|概念图|(?:mind|concept)[ _-]?map", os.path.basename(path), re.I) and "srcdoc" in source.lower():
        embedded = tidy(embedded_notes(source))
        if embedded and embedded not in raw:
            raw = tidy(raw + "\n\n" + embedded)
    return {"text": raw, "pages": None}


def from_ipynb(path):
    nb = json.loads(read_text(path))
    out = []
    for cell in nb.get("cells", []):
        src = "".join(cell.get("source", []))
        out.append(src if cell.get("cell_type") == "markdown" else f"```\n{src}\n```")
    return {"text": "\n\n".join(out), "pages": None}


def from_subtitle(path):
    lines = []
    for line in read_text(path).splitlines():
        line = re.sub(r"<[^>]+>", "", line).strip()
        if not line or line == "WEBVTT" or "-->" in line or line.isdigit() or (lines and lines[-1] == line):
            continue
        lines.append(line)
    return {"text": "\n".join(lines), "pages": None}


def from_textutil(path):
    r = subprocess.run(["/usr/bin/textutil", "-convert", "txt", "-stdout", path], capture_output=True, timeout=60)
    return {"text": tidy(r.stdout.decode("utf-8", "replace")), "pages": None}


def read_text(path):
    raw = open(path, "rb").read(8_000_000)
    for enc in ("utf-8-sig", "gb18030", "utf-16"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


HANDLERS = {
    ".ics": read_calendar, ".pdf": from_pdf, ".docx": from_docx, ".pptx": from_pptx, ".xlsx": from_xlsx,
    ".html": from_html, ".htm": from_html, ".ipynb": from_ipynb, ".vtt": from_subtitle, ".srt": from_subtitle,
    ".doc": from_textutil, ".rtf": from_textutil,
}



def incomplete_file(path, ext):
    """A tail fragment cannot be fixed by retrying OCR. Recheck on file changes.

    Require both a missing header and a valid footer pointing past EOF.
    Nonstandard, password-protected and unrecognised files use the normal parser.
    """
    if ext not in (".pdf", ".docx", ".pptx"):
        return False
    with open(path, "rb") as source:
        size = os.fstat(source.fileno()).st_size
        header = source.read(1024)
        if ext == ".pdf":
            if b"%PDF-" in header:
                return False
            source.seek(max(0, size - 8192))
            tail = source.read()
            marker = re.search(rb"startxref\s+([0-9]{1,12})\s+%%EOF\s*\Z", tail)
            return bool(marker and int(marker[1]) >= size and
                        re.search(rb"[\r\n]xref\s+[0-9]+\s+[0-9]+\s", tail))
        if header.startswith((b"PK\x03\x04", b"\xd0\xcf\x11\xe0")) or size < 22:
            return False
        source.seek(-22, 2)
        magic, disk, first, entries, total, length, offset, comment = struct.unpack("<4s4H2IH", source.read(22))
        if (magic != b"PK\x05\x06" or disk or first or comment or not 0 < total == entries < 65535
                or length < 46 or length > size - 22 or offset == 0xffffffff or offset + length + 22 <= size):
            return False
        source.seek(size - length - 22)
        return source.read(4) == b"PK\x01\x02"


def main():
    for line in sys.stdin:
        if not line.strip():
            continue
        job = json.loads(line)
        try:
            ext = os.path.splitext(job["path"])[1].lower()
            fragment = incomplete_file(job["path"], ext)
            if fragment:
                res = {"text": "", "pages": None, "note": "文件开头缺失，等待完整原件"}
            elif ext in (".srt", ".vtt") and job.get("timed"):
                text=caption_anchors(read_text(job["path"]))
                res={"text":text,"pages":None} if text else from_subtitle(job["path"])
            elif ext == ".pdf":
                res = from_pdf(job["path"],recognize_pages if job.get("ocr") else None, job.get("cache"))
            else:
                res = HANDLERS[ext](job["path"]) if ext in HANDLERS else {"text": read_text(job["path"]), "pages": None}
            if ext in (".docx", ".pptx") and not fragment:
                supplement(job["path"], res, cache=job.get("cache"), defer=not job.get("ocr"))
            res["text"] = res["text"][:MAX_CHARS]
            res.update(id=job["id"], ok=True)
        except Exception as exc:  # 坏文件只影响它自己
            res = {"id": job["id"], "ok": False, "error": f"{type(exc).__name__}: {exc}"[:300]}
        sys.stdout.write(json.dumps(res) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
