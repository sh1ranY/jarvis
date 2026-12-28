"""Read only embedded OOXML image parts, in document and slide order."""
import json
import hashlib
import sqlite3
from collections import Counter
import os
import posixpath
import re
import subprocess
import tempfile
import zipfile
from xml.etree import ElementTree as ET


def xml(z, name):
    if z.getinfo(name).file_size > 16_000_000:
        raise ValueError("XML too large")
    return ET.fromstring(z.read(name))


def relationships(z, part):
    folder, name = posixpath.split(part)
    rels = posixpath.join(folder, "_rels", name + ".rels")
    if rels not in z.NameToInfo:
        return {}
    return {r.get("Id"): posixpath.normpath(posixpath.join(folder, r.get("Target", ""))).lstrip("/")
            for r in xml(z, rels) if r.get("TargetMode") != "External"}


def targets(z, part, tags):
    links = relationships(z, part)
    for node in xml(z, part).iter():
        if node.tag.split("}")[-1] in tags:
            for key, value in node.attrib.items():
                if key.endswith(("}embed", "}id")) and value in links:
                    yield links[value]


def recognize(file):
    binary = os.path.join(os.path.dirname(__file__), "ocr")
    result = subprocess.run([binary, file], capture_output=True, timeout=40, check=True)
    return "\n".join(json.loads(line)["text"] for line in result.stdout.splitlines() if line)



def words(text):
    return re.findall(r"[\u3400-\u9fff]|[^\W_一-鿿]+", text.casefold())


def merge(original, recognized):
    known = set(words(original))
    lines, added = [], set()
    for line in recognized.splitlines():
        tokens = words(line)
        fresh = [w for w in tokens if w not in known]
        if tokens and len(fresh)*2 >= len(tokens) and set(fresh)-added:
            lines.append(line.strip())
            added.update(fresh)
    if len(added) < 15:
        return original
    return (original + "\n\n图里的字：\n" + "\n".join(lines)).strip()


def page_parts(text):
    return {int(m[1]): m[2].strip() for m in re.finditer(
        r"(?ms)^## 第 (\d+) 页\n(.*?)(?=^## 第 \d+ 页\n|\Z)", text)}


def render(pages):
    return "\n".join(f"## 第 {n} 页\n\n{text}\n" for n, text in sorted(pages.items()) if text)


def large_word(z, limit=1_500_000):
    """Read text and the local picture references in one bounded streaming pass."""
    from xml.parsers import expat
    part = "word/document.xml"
    info = z.getinfo(part)
    if info.file_size > 64_000_000:
        raise ValueError("XML budget exceeded")
    links = relationships(z, part)
    pages, groups = [[]], [[]]
    state = {"intext": False, "skip": 0, "chars": 0, "para": [], "title": "", "pics": [], "count": 0, "depth": 0}

    def reject(*args):
        raise ValueError("XML declarations are unsupported")

    def start(full, attrs):
        state["count"] += 1
        state["depth"] += 1
        if state["count"] > 3_000_000 or state["depth"] > 160:
            raise ValueError("XML budget exceeded")
        name = full.split("}")[-1]
        if name in ("del","moveFrom"):
            state["skip"] += 1
        if state["skip"]:
            return
        if name=="t":
            state["intext"]=True
        elif name in ("tab","br"):
            state["para"].append(" ")
        elif name=="pStyle":
            v=next((v for k,v in attrs.items() if k.endswith("}val")),"")
            h=re.match(r"(?:Heading|标题)\s*(\d)",v,re.I)
            if h:
                state["title"]="#" * min(4,int(h[1])+1)+" "
        elif name in ("blip","imagedata"):
            for k,v in attrs.items():
                if k.endswith(("}embed","}id")) and v in links:
                    state["pics"].append(links[v])

    def chars(t):
        if state["intext"] and not state["skip"]:
            state["chars"]+=len(t)
            if state["chars"]>limit:
                raise ValueError("text budget exceeded")
            state["para"].append(t)

    def end(full):
        state["depth"]-=1
        name=full.split("}")[-1]
        if name in ("del","moveFrom"):
            state["skip"]-=1
        if state["skip"]:
            return
        if name=="t":
            state["intext"]=False
        if name=="p":
            t="".join(state["para"]).strip()
            if state["title"] and pages[-1] and t:
                pages.append([])
                groups.append([])
            if t:
                pages[-1].append(state["title"]+t)
            groups[-1].extend(state["pics"])
            state.update(para=[],pics=[],title="")
    parser=expat.ParserCreate(namespace_separator="}")
    parser.StartDoctypeDeclHandler=parser.EntityDeclHandler=parser.ExternalEntityRefHandler=reject
    parser.StartElementHandler,parser.EndElementHandler,parser.CharacterDataHandler=start,end,chars
    with z.open(info) as stream:
        parser.ParseFile(stream)
    sections={i+1:"\n\n".join(ps)+"\n\n" for i,ps in enumerate(pages)}
    return {"text":"".join(sections.values()).strip(), "pages":None, "_word":(groups,sections)}


def word_sections(z, text):
    part = "word/document.xml"
    links = relationships(z, part)
    starts, groups = [0], [[]]
    root = xml(z, part)
    for para in root.iter():
        if para.tag.split("}")[-1] != "p":
            continue
        title = "".join(t.text or "" for t in para.iter() if t.tag.split("}")[-1]=="t").strip()
        if title:
            match = re.search(r"(?m)^#{2,4} "+re.escape(title)+r"$", text[starts[-1]:])
            if match and match.start():
                starts.append(starts[-1]+match.start())
                groups.append([])
        for node in para.iter():
            if node.tag.split("}")[-1] in ("blip", "imagedata"):
                groups[-1].extend(links[v] for k,v in node.attrib.items()
                                  if k.endswith(("}embed","}id")) and v in links)
    if not any(groups):
        groups[0] = list(targets(z, part, {"blip","imagedata"}))
    return groups, {i+1:text[a:b] for i,(a,b) in enumerate(zip(starts,starts[1:]+[len(text)]))}


def supplement(path, result, reader=recognize, cache=None, defer=False):
    slides = path.lower().endswith(".pptx")
    with zipfile.ZipFile(path) as z:
        if slides:
            parts = list(targets(z, "ppt/presentation.xml", {"sldId"})) if "ppt/presentation.xml" in z.NameToInfo else []
            if not parts:
                parts = sorted((n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+.xml", n)),
                               key=lambda n:int(re.search(r"\d+",n)[0]))
            groups = [list(targets(z, p, {"blip","imagedata"})) for p in parts]
            pages = page_parts(result["text"])
            if not pages:
                pages[1] = result["text"]
        else:
            groups, pages = result.pop("_word",None) or word_sections(z,result["text"])
        names, counts, refs = {}, Counter(), []
        total = 0
        for group in groups:
            keys = {}
            for name in group:
                if not name.startswith(("word/media/","ppt/media/")) or name not in z.NameToInfo:
                    continue
                # WMF、EMF 等矢量图系统认不了。算成“下次再试”会让整份永远存不下来。
                if not name.lower().endswith((".png",".jpg",".jpeg",".tif",".tiff",".gif",".bmp",".heic",".webp")):
                    continue
                size = z.getinfo(name).file_size
                if size < 15*1024:
                    continue
                if name not in names:
                    total += size
                    if size > 40_000_000 or total > 400_000_000:
                        raise ValueError("embedded image too large")
                    names[name] = hashlib.sha256(z.read(name)).hexdigest()
                keys[names[name]] = name
            counts.update(keys.keys())
            refs.append(keys)
        todo = [(n,k,v) for n,group in enumerate(refs,1) for k,v in group.items()
                if counts[k]==1 or counts[k]<len(groups)*.4]
        if not todo:
            if not result["text"].strip():
                result["note"]="空文件"
            return
        if defer:
            result["pending"]=True
            return
        result["ocr"]=True
        db = sqlite3.connect(cache or ":memory:")
        try:
            db.execute("CREATE TABLE IF NOT EXISTS images(digest TEXT PRIMARY KEY, text TEXT NOT NULL)")
            with tempfile.TemporaryDirectory() as folder:
                additions = {}
                for n,key,name in todo:
                    row = db.execute("SELECT text FROM images WHERE digest=?", (key,)).fetchone()
                    if row is None:
                        file = os.path.join(folder,"image"+posixpath.splitext(name)[1])
                        with open(file,"wb") as f:
                            f.write(z.read(name))
                        try:
                            value = reader(file).strip()
                        except (OSError, subprocess.SubprocessError, ValueError):
                            result["retry"]=True
                            continue
                        db.execute("INSERT OR REPLACE INTO images VALUES(?,?)",(key,value))
                        db.commit()
                    else:
                        value = row[0]
                    additions.setdefault(n,[]).append(value)
                changed = False
                for n,values in additions.items():
                    original = pages.get(n,"")
                    updated = merge(original,"\n".join(values))
                    if updated != original:
                        changed = True
                        pages[n] = updated if slides else updated+"\n\n"
                if changed:
                    result["text"] = render(pages) if slides else "".join(pages.values()).strip()
        finally:
            db.close()
