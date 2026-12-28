import { SpeechMarkup, cleanSpokenChunk } from './spoken-text.mjs';

export function cleanForSpeech(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/\/Users\/[^\s，。！？；)]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class SentenceStreamer {
  /**
   * Fast first-clause split: the very first spoken chunk (index 0) is flushed on the first
   * comma/pause once >= 8 chars have streamed, so TTS starts ~0.4s after the first tokens.
   * Later chunks split on sentence ends, or on a comma once the chunk has >= 22 chars.
   */
  constructor(onSentence, { firstClauseMinChars = 8, laterClauseMinChars = 22 } = {}) {
    this.onSentence = onSentence;
    this.buffer = '';
    this.index = 0;
    this.sentences = [];
    this.markup = new SpeechMarkup();
    this.firstMin = firstClauseMinChars;
    this.laterMin = laterClauseMinChars;
  }

  push(delta) {
    if (!delta) return;
    const text=this.markup.read(delta);
    if(!text)return;
    this.buffer += text;
    this._drain(false);
  }

  flush() {
    this.buffer+=this.markup.read('',true);
    this._drain(true);
    return this.sentences;
  }

  _findSplit() {
    const buf = this.buffer;
    const isFirst = this.index === 0;
    for (let i = 0; i < buf.length; i++) {
      const ch = buf[i];
      const next = buf[i + 1] || '';
      const prev = buf[i - 1] || '';
      const isCjkEnd = ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '\n';
      const isEnEnd =
        (ch === '.' || ch === '!' || ch === '?') && (next === ' ' || next === '\n') && !/\d/.test(prev);
      if ((isCjkEnd || isEnEnd) && i >= 5) return i + 1;

      const isCjkComma = ch === '，' || ch === '、' || (ch === '：' && !/\d/.test(prev));
      const isEnComma = (ch === ',' || ch === ':') && next === ' ' && !/\d/.test(prev);
      if (isCjkComma || isEnComma) {
        const minLen = isFirst ? this.firstMin : this.laterMin;
        if (i + 1 >= minLen) return i + 1;
      }
    }
    return -1;
  }

  _drain(force) {
    while (this.buffer.length > 0) {
      const splitAt = this._findSplit();

      if (splitAt === -1) {
        if (force) {
          const cleaned = cleanSpokenChunk(this.buffer);
          this.buffer = '';
          if (cleaned) {
            this.sentences.push(cleaned);
            this.onSentence?.(cleaned, this.index++);
          }
        }
        break;
      }

      const rawChunk = this.buffer.slice(0, splitAt);
      this.buffer = this.buffer.slice(splitAt);
      const cleaned = cleanSpokenChunk(rawChunk);
      if (cleaned) {
        this.sentences.push(cleaned);
        this.onSentence?.(cleaned, this.index++);
      }
    }
  }
}
