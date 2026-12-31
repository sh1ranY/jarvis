"""Bounded English spans in Mandarin. Use one voice pack and one continuous inference.
No network and no persistent text cache. On an unknown word reject BEFORE the first packet."""
import json, re, os
from pathlib import Path
from functools import lru_cache
from importlib import resources
class Unspoken(ValueError):pass
# CMU phones map to the phoneme alphabet in the installed Kokoro vocabulary.
ARP=dict(zip("AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH".split(),
             "ɑ æ ʌ ɔ W I b ʧ d ð ɛ ɜɹ A f ɡ h ɪ i ʤ k l m n ŋ O Y p ɹ s ʃ t θ ʊ u v w j z ʒ".split()))
def arpabet(value):
    out=''
    for token in value.split():
        root=token.rstrip('012')
        if root not in ARP:raise ValueError('phone')
        accent='ˈ' if token.endswith('1') else 'ˌ' if token.endswith('2') else ''
        out+=accent+{'ER0':'əɹ','AH0':'ə'}.get(token,ARP[root])
    return out
@lru_cache(maxsize=1)
def dictionary():
    folder=resources.files('misaki').joinpath('data')
    lex=json.loads(folder.joinpath('us_gold.json').read_text(encoding='utf-8'))
    backup={}
    root=os.environ.get('JARVIS_SPOKEN_MODELS')
    if root:
        # Only the optional bundled, public pronunciation data file.
        source=Path(root).parent/'private/pronunciation/cmudict/data/cmudict.dict'
        if source.is_file() and not source.is_symlink() and source.stat().st_size<=6_000_000:
            with source.open(encoding='utf-8') as f:
                for line in f:
                    word,_,phones=line.partition(' ')
                    if word not in lex and word.isalpha():
                        backup[word]=phones.split('#')[0].strip()
    return lex,backup

def say(word):
    if not re.fullmatch(r"[A-Za-z]{2,28}",word):raise ValueError('word')
    lex,backup=dictionary()
    for key in dict.fromkeys((word,word.lower(),word.title())):
        ps=lex.get(key)
        if isinstance(ps,dict):ps=ps.get('DEFAULT') or ps.get('default')
        if isinstance(ps,str) and ps:return ps
    value=backup.get(word.lower())
    if not value:raise ValueError('unknown word')
    return arpabet(value)

def combined(pipeline,text):
    words=re.findall('[A-Za-z]+',text)
    if not 1<=len(words)<=12 or not re.search('[一-龥]',text):raise ValueError('not mixed text')
    parts=[]
    for part in re.findall(r'[A-Za-z]+|[^A-Za-z]+',text):
        if not part.strip():continue
        if part[0].isascii() and part[0].isalpha():
            phones=say(part)
            if any(c not in pipeline.model.vocab for c in phones):raise ValueError('unknown phone')
        else:phones=pipeline.g2p(part.strip())[0]
        if not phones.strip():raise ValueError('no audio')
        parts.append(phones.strip())
    phrase=' '.join(parts)
    if len(phrase)>505:raise ValueError('long phrase')
    return phrase

def render(m,text,voice,speed):
    import types
    pipeline=getattr(m,'pipeline',None) or m._get_pipeline('z')
    try:tokens=combined(pipeline,text)
    except (OSError,ImportError,AttributeError,KeyError,ValueError) as e:
        # One unsupported address must not force a reload of all MLX weights.
        raise Unspoken('unsupported mixed text') from e
    for frame in pipeline.generate_from_tokens(tokens,voice=voice,speed=speed,model=pipeline.model):
        if frame.audio is None:raise ValueError('no speech')
        yield types.SimpleNamespace(audio=frame.audio[0],sample_rate=24000)
