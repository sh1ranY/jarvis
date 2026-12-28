"""Finite dictation from the local console. No files, message bus, or execution path."""
from __future__ import annotations

import numpy as np

from dictation import MAX_TIME, RATE, transcribe_note
from note_check import review_draft


def draft(engine, raw):
    """Transcribe at most three minutes of 16 kHz mono PCM16 supplied by the caller."""
    if len(raw) % 2 or not 8000 <= len(raw) <= MAX_TIME * RATE * 2:
        raise ValueError("Invalid PCM16 length")
    samples = np.frombuffer(raw, dtype='<i2').astype('float32') / 32768.
    draft = transcribe_note(engine, samples)
    review_draft(engine, samples, draft['segments'])
    hints = []
    for row in draft['segments']:
        notes = list(row.get('notes', ()))
        if row.get('uncertain'):
            notes.append('这段有些字没听清。' if row['text'] else '这一段没有可用的转写，请补充。')
        if notes:
            hints.append({'at': row['startMs'], 'notes': notes})
    return {'ok': True, 'text': draft['text'], 'hints': hints}
