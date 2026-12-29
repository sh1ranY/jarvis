import { Slider } from './Glass';
import { useModal } from './useModal';
import { useEffect, useRef, useState } from 'react';
import { Devices } from './Devices';
import type { BrainStatus, RtSettings, TurnMetrics, VoiceInfo } from './types';

type Theme = 'auto' | 'light' | 'dark';

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg glass-flat" role="radiogroup" onKeyDown={(e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const buttons = Array.from(e.currentTarget.querySelectorAll('button'));
      const index = buttons.indexOf(e.target as HTMLButtonElement);
      const next = buttons[(index + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
      next.focus();
      next.click();
    }}>
      <Slider value={value} />
      {options.map(([v, label]) => (
        <button key={String(v)} role="radio" tabIndex={v === value ? 0 : -1} aria-checked={v === value} data-on={v === value ? '1' : undefined} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

const sec = (ms?: number | null) => (ms == null ? '—' : `${(ms / 1000).toFixed(1)} 秒`);

export function Settings({
  notice,
  hush,
  onClose,
  brain,
  currentVoice,
  settings,
  onSettings,
  theme,
  onTheme,
  aec,
  micOn,
}: {
  notice: React.ReactNode;
  hush: React.ReactNode;
  onClose: () => void;
  brain: BrainStatus | null;
  currentVoice: string;
  settings: RtSettings;
  onSettings: (s: RtSettings) => void;
  theme: Theme;
  onTheme: (t: Theme) => void;
  aec: boolean;
  micOn: boolean;
}) {
  const root = useModal(onClose);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [selected, setSelected] = useState(currentVoice);
  const [playing, setPlaying] = useState('');
  const [metrics, setMetrics] = useState<{ median: number | null; recent: TurnMetrics[] }>({ median: null, recent: [] });
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => setSelected(currentVoice), [currentVoice]);

  useEffect(() => {
    if (!window.jarvisSample) fetch('/api/voices')
      .then((r) => r.json())
      .then((d) => {
        setVoices(d.voices || []);
        if (d.current) setSelected(d.current);
      })
      .catch(() => {});
    if (!window.jarvisSample) fetch('/api/rt/metrics')
      .then((r) => r.json())
      .then((d) => setMetrics({ median: d.medianSpeechEndToFirstAudioMs ?? null, recent: (d.recent || []).filter((m: TurnMetrics) => m.source === 'voice').slice(-5).reverse() }))
      .catch(() => {});
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      audio.current?.pause();
    };
  }, [onClose]);

  const preview = (id: string) => {
    audio.current?.pause();
    if (playing === id) return setPlaying('');
    const a = new Audio(`/api/voices/sample/${id}`);
    audio.current = a;
    a.onended = () => setPlaying('');
    a.play().then(() => setPlaying(id), () => setPlaying(''));
  };

  const choose = async (id: string) => {
    setSelected(id);
    await post('/api/voices/select', { id }).catch(() => {});
  };

  const [addressStatus,setAddressStatus] = useState('');
  const [savingAddress,setSavingAddress] = useState(false);
  const selectAddress = async (addressMode:'auto'|'called') => {
    if(savingAddress || addressMode===(settings.addressMode??'auto')) return;
    setSavingAddress(true);setAddressStatus('正在切换…');
    const data=await post('/api/rt/settings',{addressMode}).catch(()=>null);
    setSavingAddress(false);
    if(data?.ok&&data.settings?.addressMode===addressMode){
      onSettings(data.settings);
      setAddressStatus(window.jarvisSample ? '演示模式已切换，不采集声音。' : '已切换。再叫一声贾维斯开始对话。');
    }else setAddressStatus('没有切换成功。请在运行贾维斯的 Mac 上重试。');
  };

  const update = async (patch: Partial<RtSettings>) => {
    const next = { ...settings, ...patch };
    onSettings(next);
    const d = await post('/api/rt/settings', patch).catch(() => null);
    if (d?.settings) onSettings(d.settings);
  };

  const [glass, setGlass] = useState(document.documentElement.dataset.glass || 'glass');
  const groups = Array.from(new Set(voices.map((v) => v.group)));

  return (
    <dialog ref={root} aria-modal="true" aria-label="设置" onCancel={(e) => e.preventDefault()} className="sheet-wrap" onClick={onClose}>
      <aside className="sheet" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 tabIndex={-1}>设置</h2>
          {hush}
          <button className="icon-btn" onClick={onClose} aria-label="关闭设置">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
              <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {!window.jarvisSample && <section>
          <h4>声音</h4>
          <p className="hint">点左边试听，点名字选用。选完下一句话就换。</p>
          {groups.map((g) => (
            <div key={g} className="voice-group">
              <span className="eyebrow">{g}</span>
              <div className="voices">
                {voices
                  .filter((v) => v.group === g)
                  .map((v) => (
                    <div key={v.id} className="voice glass-flat" data-on={v.id === selected ? '1' : undefined}>
                      <button className="play" onClick={() => preview(v.id)} aria-label={`试听${v.label}`}>
                        {playing === v.id ? (
                          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
                            <rect x="2" y="2" width="3" height="8" rx="1" fill="currentColor" />
                            <rect x="7" y="2" width="3" height="8" rx="1" fill="currentColor" />
                          </svg>
                        ) : (
                          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
                            <path d="M3 1.8v8.4L10 6z" fill="currentColor" />
                          </svg>
                        )}
                      </button>
                      <button className="pick" onClick={() => choose(v.id)} aria-pressed={v.id === selected}>
                        {/^\d+$/.test(v.label.replace(g, '').trim()) ? `${v.label.replace(g, '').trim()} 号` : v.label}
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          ))}
          {!voices.length && <p className="hint">本地语音模型没在运行，现在用的是系统自带声音。</p>}
        </section>}

        <section>
          <h4>回答的声音</h4>
          {window.jarvisSample && <p className="hint">仅预览本机设置。网页不会录音或播放合成语音。</p>}
          <Seg value={settings.speechMode ?? 'natural'} options={[['balanced','原声提速'],['natural','整句原声'],['instant','系统快读']]} onChange={v=>update({speechMode:v})}/>
          <p className="hint">{settings.speechMode==='instant'? '用 Mac 自带的中文声音，整句准备好再播。' : settings.speechMode==='balanced'
            ? '沿用所选音色，按合成速度决定何时开口。电脑忙时可能停顿，可切到整句原声。'
            : '沿用所选音色。常用短句提前备好，其余回答按完整句子播放。'}</p>
        </section>
        <section>
          <h4>本机什么时候接话</h4>
          <Seg value={settings.addressMode ?? 'auto'} options={[['auto','自然对话'],['called','每句先点名']]} onChange={selectAddress} />
          <p className="hint">{settings.addressMode==='called'
            ? '身边有人时，把称呼和要求放在同一句，例如“贾维斯，明天几点上课”。没点名的追问也会放过。主动消息不朗读。麦克风仍会听，不能识别说话人身份。'
            : '本机可直接说“打开数据板”。判断你转向旁人时会停声，叫名字即可回来。多人同处时建议每句点名。'}</p>
          {addressStatus && <p className="hint" role="status">{addressStatus}</p>}
        </section>

        <section>
          <h4>我说话时打断你</h4>
          <Seg value={settings.bargeIn} options={[['auto', '自动'], ['on', '总是可以'], ['off', '关闭']]} onChange={(v) => update({ bargeIn: v })} />
          <p className="hint">
            {settings.bargeIn === 'auto'
              ? micOn
                ? aec
                  ? '已开启回声消除。说“停一下”可打断。听出你在和别人说话时，贾维斯会安静待机。再叫它或点光球就能继续。'
                  : '这个环境没有回声消除，外放时它分不清是你还是它自己的声音，所以要点光球或按 Esc 打断；戴耳机可以选“总是可以”。'
                : '开了麦克风后按环境自动决定。'
              : settings.bargeIn === 'on'
                ? '贾维斯说话时一直听着你。外放且没有回声消除时，它可能把自己的声音当成你。'
                : '贾维斯说话时不听你说，只能点光球或按 Esc 打断。'}
          </p>
        </section>

        <section>
          <h4>思考强度</h4>
          <Seg value={settings.thinkLevel ?? 'fast'} options={[['fast', '快'], ['balanced', '均衡'], ['deep', '详细']]} onChange={(v) => update({ thinkLevel: v })} />
          <p className="hint">
            {settings.thinkLevel === 'deep'
              ? '详细档：把来龙去脉讲清楚，话最多。'
              : settings.thinkLevel === 'balanced'
                ? '均衡档：关键点讲清楚，问自己的资料会讲得比较全。'
                : '快档：先说结论，再挑两三点，出字快。想听全就说“详细讲”，或往右调。'}
          </p>
        </section>

        <section>
          <h4>来消息时念出来</h4>
          <Seg value={settings.msgVoice ?? 'people'} options={[['people', '私聊和@我'], ['all', '群消息也念'], ['off', '不念']]} onChange={(v) => update({ msgVoice: v })} />
          <p className="hint">不念的也会记下来，问“谁找我了”就能查到。伦敦时间 0 点到 8 点只记不念。</p>
        </section>

        <section>
          <h4>多久不说话就回到待机</h4>
          <Seg value={settings.idleSec} options={[[60, '1 分钟'], [180, '3 分钟'], [600, '10 分钟'], [1800, '30 分钟']]} onChange={(v) => update({ idleSec: v })} />
          <p className="hint">待机时要先叫一声“贾维斯”，或者点一下光球。</p>
        </section>

        {!window.jarvisSample && <Devices />}

        <section>
          <h4>外观</h4>
          <Seg value={theme} options={[['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']]} onChange={onTheme} />
          <h4>按钮质感</h4>
          <Seg value={glass} options={[['glass', '玻璃'], ['solid', '实色']]} onChange={value => {
            document.documentElement.dataset.glass = value;
            setGlass(value);
            try { localStorage.setItem('jarvis.glass', value); } catch { /* 仅本次生效 */ }
          }} />
        </section>

        {!window.jarvisSample && <section>
          <h4>反应速度</h4>
          <div className="brain" data-direct={brain?.direct ? '1' : undefined}>
            <b>{brain?.direct ? '直连快模型' : '本机与会员通道'}</b>
            <span>{brain?.model || '—'}</span>
          </div>
          {!brain?.direct && (
            <p className="hint">
              常用指令由本机处理。需要问模型时，等待时间也包括模型生成和语音合成。
            </p>
          )}
          {metrics.recent.length > 0 && (
            <details>
              <summary>最近几句</summary>
              <table className="metrics">
                <thead>
                  <tr>
                    <th>最近几句</th>
                    <th>判断说完</th>
                    <th>想出第一句</th>
                    <th>正文音频到达</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.recent.map((m, i) => (
                    <tr key={i}>
                      <td>{m.at ? new Date(m.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''}</td>
                      <td>{sec(m.speechEndToCommitMs)}</td>
                      <td>{sec(m.commitToFirstSentenceMs)}</td>
                      <td>
                        {sec(m.speechEndToContentPacketMs ?? (!m.heldPhrase?m.speechEndToFirstAudioMs:null))}
                        {m.preparedLine && <small> 整句</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </section>}
      </aside>
      {notice}
    </dialog>
  );
}
