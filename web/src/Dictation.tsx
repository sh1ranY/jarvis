import { useLayoutEffect, useRef, useState } from 'react';
import { useModal } from './useModal';
import { Note, type Hint } from './note';
import { rt } from './rt';

const time = (s: number) => Math.floor(s / 60) + '∶' + String(s % 60).padStart(2,'0');

export function Dictation({ onClose, onKeep }: { onClose: () => void; onKeep: (value: string) => void }) {
  const dialog = useModal(onClose);
  const recording = useRef<Note | null>(null);
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'working' | 'edit'>('idle');
  const [text, setText] = useState('');
  const [hints, setHints] = useState<Hint[]>([]);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const ready = phase === 'idle' || phase === 'edit';

  useLayoutEffect(() => {
    const resume = rt.micOn;
    rt.drafting = true;
    rt.stopMic();
    return () => {
      recording.current?.cancel();
      rt.drafting = false;
      if (resume && rt.surfaceActive && !document.hidden) void rt.startMic();
    };
  }, []);

  function start() {
    if (recording.current) return;
    // The browser demo goes straight to the editor. It never opens an audio stream.
    if (window.jarvisSample) {
      const sample = window.jarvisSample;
      setText(t => (t.trim() ? t.trim() + '\n' : '') + sample.text);
      setHints(sample.hints);
      setPhase('edit');
      return;
    }
    setPhase('starting');
    setError('');
    setSeconds(0);
    const note = new Note(s => {
      setPhase(s < 0 ? 'working' : 'listening');
      if (s >= 0) setSeconds(s);
    }, value => {
      if (recording.current !== note) return;
      recording.current = null;
      if (typeof value === 'string') {
        setPhase(text ? 'edit' : 'idle');
        setError(value);
      } else {
        setText(t => (t.trim() ? t.trim() + '\n' : '') + value.text.trim());
        setHints(value.hints);
        setPhase('edit');
      }
    });
    recording.current = note;
    void note.begin();
  }

  return <dialog className="sheet-wrap" aria-label="长段听写" ref={dialog} onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="sheet note-sheet">
      <header>
        <h2 tabIndex={-1}>长段听写</h2>
        <button className="note-back" onClick={onClose}>{ready ? text ? '放弃草稿' : '返回' : '取消听写'}</button>
      </header>
      <section>
        <p className="note-status" role="status">{phase === 'listening' ? '正在听写' : phase === 'starting' ? '正在准备麦克风…' :
          phase === 'working' ? '正在本机转写…' : phase === 'edit' ? '核对草稿' : window.jarvisSample ? '试着编辑一段听写' : '慢慢说，停顿也没关系。'}</p>
        {phase === 'listening' && <p className="note-clock">{time(seconds)} / 3∶00</p>}
        <p className="hint">{window.jarvisSample ? '示例转写。不会打开麦克风，也不会把内容发送到服务器。' : '每段最多 3 分钟。录音只在本机转写，放入输入框后由你发送。'}</p>
        {error && <p role="alert" className="note-warning">{error}</p>}
        {phase === 'listening' && <button className="note-main" onClick={() => void recording.current?.finish()}>结束并转写</button>}
        {ready && <button className={phase === 'edit' ? 'note-back' : 'note-main'} onClick={start}>{window.jarvisSample ? '插入示例' : text ? '再说一段' : '开始听写'}</button>}
      </section>
      {(phase === 'edit' || text) && <section>
        <label htmlFor="note-editor">听写草稿</label>
        <textarea id="note-editor" value={text} disabled={!ready} tabIndex={0} autoComplete="off" spellCheck={false}
          onChange={e => setText(e.target.value)} />
        <p className="hint">请检查课号、数字和“别发”等限制条件。</p>
        {hints.length > 0 && <details open>
          <summary>最后一段有 {hints.length} 处值得核对</summary>
          {hints.map(h => <p className="hint" key={h.at}>{time(Math.floor(h.at / 1000))}　{h.notes.join(' ')}</p>)}
        </details>}
        <button className="note-main" disabled={!ready || !text.trim()} onClick={() => onKeep(text)}>放入输入框</button>
      </section>}
    </div>
  </dialog>;
}
