"""Read only an offline mind map's inlined document and typed topic list.
No browser, network, JavaScript evaluation or expansion of external frames.
"""
from html.parser import HTMLParser
import json
import re

_LIMIT = 1_400_000
_DECL = re.compile(r'(?:^|[\n;])\s*(?:const|let|var)\s+(?:data|mapData|topics)\s*=\s*(?=\[)', re.M)
_TOKEN = re.compile(r"""[ \n\r\t]+|[{}\[\],:]|[A-Za-z][A-Za-z_0-9]*|"(?:[^"\\\n\r]|\\.)*"|'(?:[^'\\\n\r]|\\.)*'""")
_KEYS = {'id', 'name', 'question', 'topics', 'en', 'original'}


def _unique(items):
    obj = dict(items)
    if len(obj) != len(items):
        raise ValueError('ambiguous')
    return obj


def _literal(s):
    # Convert just strings, object labels and delimiters into JSON. No calls or expressions.
    tokens, at, depth = [], 0, 0
    while at < min(len(s), 160_000) and len(tokens) < 15000:
        match = _TOKEN.match(s, at)
        if not match:
            return
        tok, at = match.group(), match.end()
        if at > 160_000:
            return
        if tok.isspace():
            continue
        if tok in ('[', '{'):
            depth += 1
            if depth > 7:
                return
        elif tok in (']', '}'):
            depth -= 1
        elif tok.startswith("'"):
            # The single-quoted format supports plain labels only.
            raw = tok[1:-1]
            if '\\' in raw.replace("\\'", ''):
                return
            tok = json.dumps(raw.replace("\\'", "'"))
        elif tok[0].isalpha():
            if tok not in _KEYS or not re.match(r'\s*:', s[at:at+128]):
                return
            tok = json.dumps(tok)
        tokens.append(tok)
        if depth == 0:
            if not re.match(r'\s*;', s[at:at+128]):
                return
            return json.loads(''.join(tokens), object_pairs_hook=_unique)


def _field(v):
    if not isinstance(v, str) or not v.strip() or len(v) > 1800 or re.search(
            r'[\x00-\x1f\ud800-\udfff]|<[/!a-zA-Z]|https?://', v):
        raise ValueError('unexpected field')
    return v.strip()


def _list(v, limit=40):
    if not isinstance(v, list) or not 0 < len(v) <= limit:
        raise ValueError('unexpected group')
    return v


def topics(body):
    found = _DECL.search(body)
    if not found:
        return ''
    out = []
    try:
        data = _literal(body[found.end():found.end()+160100])
        for branch in _list(data):
            if not isinstance(branch, dict) or not set(branch) <= _KEYS:
                return ''
            out.extend(['', '## '+_field(branch['name']), _field(branch['question'])])
            for item in _list(branch['topics']):
                key, title, lead, details = _list(item, 4)
                _field(key)
                out.extend(['', '### '+_field(title), _field(lead)])
                for detail in _list(details, 60):
                    label, idea = _list(detail, 2)
                    out.append('- '+_field(label)+' · '+_field(idea))
    except (TypeError, ValueError, KeyError, RecursionError):
        return ''
    return '\n'.join(out)


class _Frames(HTMLParser):
    def __init__(self):
        super().__init__()
        self.items, self.budget, self.skip = [], _LIMIT, 0

    def handle_starttag(self, tag, attrs):
        if tag in {'template', 'noscript', 'svg', 'head'}:
            self.skip += 1
        if self.skip or tag != 'iframe' or len(self.items) >= 6:
            return
        a = dict(attrs)
        if 'hidden' in a or a.get('src') not in (None, '', 'about:blank') or len(a) != len(attrs):
            return
        if a.get('aria-hidden') == 'true' or re.search(r'(display\s*:\s*none|visibility\s*:\s*hidden)', a.get('style') or '', re.I):
            return
        body = a.get('srcdoc') or a.get('data-srcdoc') or ''
        if 0 < len(body) <= self.budget and body not in self.items:
            self.items.append(body)
            self.budget -= len(body)

    def handle_endtag(self, tag):
        if tag in {'template', 'noscript', 'svg', 'head'}:
            self.skip = max(0, self.skip - 1)


class _Map(HTMLParser):
    blocked = {'script', 'style', 'svg', 'noscript', 'template', 'head', 'button', 'iframe'}
    void = {'br', 'meta', 'link', 'input', 'img', 'hr', 'source', 'area', 'wbr', 'col', 'base', 'embed', 'track', 'param'}
    blocks = {'p', 'div', 'li', 'tr', 'br', 'section', 'article', 'table', 'ul', 'ol', 'pre', 'blockquote', 'details'}

    def __init__(self):
        super().__init__()
        self.out, self.groups, self.skip = [], [], []
        self.script = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in self.blocked or 'hidden' in a or a.get('aria-hidden') == 'true' or re.search(
            r'(display\s*:\s*none|visibility\s*:\s*hidden)', a.get('style') or '', re.I):
            if tag not in self.void:
                self.script = not self.skip and tag == 'script' and 'src' not in a
                self.skip.append(tag)
            return
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.append(tag)
            return
        if re.fullmatch(r'h[1-4]', tag):
            self.out.append('\n\n'+'#'*int(tag[1])+' ')
        elif tag == 'summary':
            self.out.append('\n\n### ')
        elif tag in self.blocks:
            self.out.append('\n')
        elif tag in {'span', 'th', 'td', 'strong'}:
            self.out.append(' ')

    def handle_endtag(self, tag):
        if self.skip:
            if self.skip[-1] == tag:
                self.skip.pop()
                self.script = False
            return
        if tag in {'h1', 'h2', 'h3', 'h4', 'summary'}:
            self.out.append('\n\n')
        elif tag in {'span', 'th', 'td', 'strong'}:
            self.out.append(' ')

    def handle_data(self, data):
        if self.script and len(self.groups) < 4:
            body = topics(data)
            if body and body not in self.groups:
                self.groups.append(body)
        elif not self.skip:
            self.out.append(data)


def embedded_notes(src):
    outer = _Frames()
    outer.feed(src)
    outer.close()
    parts = []
    for inner in outer.items:
        m = _Map()
        m.feed(inner)
        m.close()
        part = '\n'.join([''.join(m.out)]+m.groups)
        if len(re.findall(r'[A-Za-z\u4e00-\u9fff]', part)) >= 35 and part not in parts:
            parts.append(part)
    return '\n\n'.join(parts)[:_LIMIT]
