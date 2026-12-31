import { useNumberLink } from './numberLink';
import {useHandoff} from './handoff';
import { PromptMark, usePrompt } from './Response';
import { ActionReceipt, linkedText } from './ResultFigures';
import { useCallback, useEffect, useRef, useState } from 'react';
import { rt } from './rt';
import { Dictation } from './Dictation';
import { Orb } from './Orb';
import { Board } from './Board';
import { CardView } from './cards';
import { ResultFlow, type Cue } from './resultMotion';
import { MotionContext } from './useResultMotion';
import { Hush } from './Hush';
import {Workshop} from './Workshop';
import { Settings } from './Settings';
import type { BoardCard, BrainStatus, Card, MessagesCard, DataCardType, OrbState, RtSettings, TodayCard, Turn } from './types';

type Theme = 'auto' | 'light' | 'dark';

const CHIPS: [DataCardType, string][] = [
  ['today', '今天'],
  ['study', '学习'],
  ['deadlines', '接下来'],
  ['messages', '消息'],
  ['attention', '注意力'],
];
const SILENT_CARDS = new Set(['barge_in', 'briefing_offer', 'citations']);
const native = () => (window as any).jarvisNative || null;

const captionText = (text: string) => text.replace(/([。！？；…])\s+/g, '$1');

function toTurns(messages: { id: string; role: string; text: string }[]): Turn[] {
  const out: Turn[] = [];
  for (const m of messages) {
    const text = String(m.text || '').trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (m.role === 'user') out.push({ id: m.id, user: text, reply: '', done: true });
    else if (m.role === 'assistant') {
      if (last && !last.reply) last.reply = text;
      else out.push({ id: m.id, user: '', reply: text, done: true });
    }
  }
  return out;
}

export function App() {
  const [state, setState] = useState<OrbState>('offline');
  const [turns, setTurns] = useState<Turn[]>([]);
  const receipts = useRef(new Map<string, { token: string; sent: boolean }>());
  const [earlier, setEarlier] = useState<Turn[]>([]);
  const [showEarlier, setShowEarlier] = useState(false);
  const [ignored, setIgnored] = useState<{ text: string } | null>(null);
  useEffect(() => {
    if (!ignored) return;
    const timer = setTimeout(() => setIgnored(null), 8000);
    return () => clearTimeout(timer);
  }, [ignored]);
  const [partial, setPartial] = useState('');
  const [cards, setCards] = useState<Card[]>([]);
  const [inset, setInset] = useState<string>();
  const previousCards=useRef(cards);
  previousCards.current=cards;
  const opened=useRef<{turn:string;type:string;before:Card[]}|undefined>(undefined);
  useEffect(()=>{
    const forget=()=>{opened.current=undefined};
    const keys=['pointerdown','wheel','keydown'];
    keys.forEach(key=>window.addEventListener(key,forget,true));
    return ()=>keys.forEach(key=>window.removeEventListener(key,forget,true));
  },[]);
  const prompt=usePrompt();
  const [flow] = useState(()=>new ResultFlow());
  const linkedCard=useRef<MessagesCard|undefined>(undefined);
  const linked=useRef<string|undefined>(undefined);
  const [cue, setCue] = useState<Cue>();
  const handoff=useHandoff(prompt,cue);
  const dismiss = useCallback((type:string) => {
    flow.close(type);
    setCue(c=>c?.type===type ? undefined : c);
    setInset(current=>current===type ? undefined : current);
    setCards(list=>list.filter(c=>c.type!==type));
  }, [flow]);
  const [board, setBoard] = useState<BoardCard | null>(null);
  const [brain, setBrain] = useState<BrainStatus | null>(null);
  const [voice, setVoice] = useState('');
  const [settings, setSettings] = useState<RtSettings>({ idleSec: 180, bargeIn: 'auto' });
  const [latency, setLatency] = useState<{ ms: number; held: boolean } | null>(null);
  const [micOn, setMicOn] = useState(false);
  const [address, setAddress] = useState<'name'|'direct'|'tap'|'paused'>('name');
  const [aec, setAec] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);
  const [toast, setToast] = useState('');
  const [openSettings, setOpenSettings] = useState(false);
  const [ambient, setAmbient] = useState<TodayCard | null>(null);
  const [dictating, setDictating] = useState(false);
  const closeNote = useCallback(() => setDictating(false), []);
  const [draft, setDraft] = useState('');
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('jarvis.theme') as Theme) || 'auto');

  const stateRef = useRef(state);
  stateRef.current = state;
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const toastTimer = useRef(0);
  const maxCards = rt.hud ? 1 : 3;

  const closeSettings = useCallback(() => setOpenSettings(false), []);

  const closeBoard = useCallback(() => {
    flow.close('board');
    setCue(c=>c?.type==='board' ? undefined : c);
    rt.setBoardOpen(false);
    setInset(undefined);
    setBoard(null);
  }, [flow]);
  const wikiRequest = useRef<string | undefined>(undefined);
  const boardRef = useRef(board);
  boardRef.current = board;

  const toggleBoard = useCallback(() => {
    if (boardRef.current) closeBoard();
    else {
      flow.request('board');
      rt.requestCard('board');
    }
  }, [closeBoard,flow]);

  const say = useCallback((text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 4200);
  }, []);

  // ── 主题 ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (theme === 'auto') {
      delete document.documentElement.dataset.theme;
      localStorage.removeItem('jarvis.theme');
    } else {
      document.documentElement.dataset.theme = theme;
      localStorage.setItem('jarvis.theme', theme);
    }
  }, [theme]);

  // ── 实时通道 ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const patch = (id: string, fn: (t: Turn) => Turn) =>
      setTurns((list) => {
        const i = list.findIndex((t) => t.id === id);
        if (i < 0) return [...list, fn({ id, user: '', reply: '', done: false })];
        const next = list.slice();
        next[i] = fn(next[i]);
        return next;
      });

    const off = rt.on((m) => {
      if (['speech_start', 'partial', 'final', 'user', 'wake'].includes(m.t)) setIgnored(null);
      switch (m.t) {
        case 'asr_error':
          setPartial('');
          setIgnored(null);
          say(m.paused ? '这句没听清，已停止播报。叫我的名字再继续。' : '这句没听清，请再说一次。');
          break;
        case 'ignored':
          setPartial('');
          setIgnored(m.text ? { text: m.text } : null);
          break;
        case '_conn':
          if (receipts.current.size) {
            const pending = new Set(receipts.current.keys());
            setTurns(list => list.filter(t => !pending.has(t.id)));
            receipts.current.clear();
          }
          if (!m.connected) {
            flow.cancel();
            setCue(undefined);
            setState('offline');
            setAddress('name');
          }
          break;
        case '_surface':
          if (!m.active) setCue(undefined);
          break;
        case 'flush':
          // A typed question cancels the previous sound asynchronously. The
          // new answer may already be on screen when that receipt comes back.
          if (m.reason==='typed' && (!m.turn || m.turn!==linked.current)) break;
          if (m.turn && linked.current && m.turn!==linked.current) break;
          setCue(undefined);
          break;
        case 'address_hint':
          setAddress(m.mode);
          break;
        case '_mic':
          setMicOn(!!m.on);
          setAec(rt.aec);
          if (m.error) say(m.error);
          break;
        case '_audio':
          setNeedsGesture(!!m.needsGesture);
          break;
        case 'ready':
          setBrain(m.brain);
          setVoice(m.voice || '');
          if (m.settings) setSettings(m.settings);
          break;
        case 'hello':
        case 'state':
          setState(m.state);
          if (m.state === 'standby' || m.state === 'thinking') setPartial('');
          break;
        case 'speech_start':
          setPartial('…');
          break;
        case 'partial':
        case 'final':
          if (stateRef.current !== 'standby') setPartial(m.text || '');
          break;
        case 'user':
          flow.begin(m.turn, m.text || '');
          setCue(undefined);
          setPartial('');
          stick.current = true;
          setTurns((list) => [...list.filter((t) => t.id !== m.turn), { id: m.turn, user: m.text, reply: '', done: false }]);
          break;
        case 'reply_delta':
          patch(m.turn, (t) => ({ ...t, reply: t.reply + m.text }));
          break;
        case 'notice_state':
          if (receipts.current.get(m.turn)?.token !== m.ticket) break;
          receipts.current.delete(m.turn);
          if (!m.keep) setTurns(list => list.filter(t => t.id !== m.turn));
          break;
        case 'reply_done':
          if (m.interrupted && flow.cancel(m.turn)) setCue(undefined);
          if (m.proactive && m.receipt) {
            if (!rt.surfaceActive || document.visibilityState !== 'visible') break;
            receipts.current.set(m.turn, { token: m.receipt, sent: false });
          }
          // 刚开口就被你接着说的话打断：这一轮作废，随后会收到合并后的一句
          if (m.interrupted && !m.text) setTurns((list) => list.filter((t) => t.id !== m.turn));
          else patch(m.turn, (t) => ({ ...t, reply: m.text || t.reply, done: true, cut: !!m.interrupted,
            receipt: !m.interrupted && m.intent==='mac_control' ?
              (m.confirmed===true?'verified':'unverified') : undefined }));
          break;
        case 'reply_cut':
          if (flow.cancel(m.turn)) setCue(undefined);
          patch(m.turn, (t) => ({ ...t, reply: m.text || '', done: true, cut: true }));
          break;
        case 'card': {
          if (!m.card || SILENT_CARDS.has(m.card.type)) break;
          // Only an explicit panel request may cover the graph. Passive updates
          // and answers that happen to include a card must not move the view.
          const deliberate = m.openedBy || (!m.turn && flow.requested(m.card.type));
          const requested = !!(deliberate && boardRef.current && !m.refresh && CHIPS.some(([kind])=>kind===m.card.type));
          const visible = rt.surfaceActive && !document.hidden && (!boardRef.current || m.card.type==='board' || requested);
          const result = flow.accept({card:m.card, turn:m.turn, refresh:m.refresh}, visible, performance.now());
          if (result.skip) break;
          if(!m.refresh){
            const wasOpen=m.card.type==='board'?!!boardRef.current:previousCards.current.some(x=>x.type===m.card.type);
            if(requested)setInset(m.card.type);
            else if(m.card.type==='board')setInset(undefined);
            opened.current=m.openedBy && (!wasOpen || requested) ?
              {turn:m.openedBy,type:m.card.type,before:previousCards.current} : undefined;
          }
          if (result.cue) {
            handoff.current=m.originUtt;
            linked.current=m.turn;
            linkedCard.current=m.turn && m.card.type==='messages' ? m.card : undefined;
            setCue(result.cue);
          }
          if (m.card.type === 'board') {
            if (m.refresh && !boardRef.current) break; // 刚关掉，晚到的更新不要再弹出来
            if (!boardRef.current) rt.setBoardOpen(true);
            const page=wikiRequest.current;
            wikiRequest.current=undefined;
            setBoard(page ? {...m.card,analyticsFocus:{view:'wiki',page}} : m.card);
            break;
          }
          setCards((list) => {
            const at = list.findIndex((c) => c.type === m.card.type);
            if (m.refresh) return at < 0 ? list : list.map((c, i) => (i === at ? m.card : c));
            return [m.card, ...list.filter((_, i) => i !== at)].slice(0, maxCards);
          });
          break;
        }
        case 'card_close':
          if(m.ifOpenedBy){
            const last=opened.current;
            if(!last || last.turn!==m.ifOpenedBy || last.type!==m.type)break;
            opened.current=undefined;
            if(m.type==='board')closeBoard();
            else {
              flow.close(m.type);
              setInset(current=>current===m.type ? undefined : current);
              setCue(undefined);
              setCards(current=>last.before.map(old=>current.find(x=>x.type===old.type)||old));
            }
            break;
          }
          opened.current=undefined;
          if (m.type === 'board' || m.type === 'all') closeBoard();
          if (m.type === 'all') { flow.cancel(); setCue(undefined); setCards([]); }
          else if (m.type !== 'board') dismiss(m.type);
          break;
        case 'settings':
          setSettings(m.settings);
          break;
        case 'metrics':
          if (typeof m.speechEndToFirstAudioMs === 'number') setLatency({ms:m.speechEndToFirstAudioMs,held:!!m.firstAudioIsFiller});
          break;
        case 'turn_metrics':
          if (typeof m.speechEndToContentPacketMs === 'number') setLatency({ms:m.speechEndToContentPacketMs,held:false});
          else if(typeof m.speechEndToFirstAudioMs==='number')setLatency({ms:m.speechEndToFirstAudioMs,held:!!m.heldPhrase});
          break;
        case 'brain':
          setBrain(m as any);
          break;
        case 'voice':
          setVoice(m.current || '');
          break;
        case 'tts_error':
          say('本地语音模型出错，这一句改用系统声音');
          break;
      }
    });
    const visibility = () => {
      if (document.hidden) setCue(undefined);
      rt.sendSurface();
    };
    document.addEventListener('visibilitychange', visibility);
    rt.connect();

    // 打开就开始收音，待机里听“贾维斯”三个字。没授权过时系统会问一次；
    // 悬浮窗除外，它只在唤起时收音
    if (!rt.hud && rt.surfaceActive) void rt.startMic();
    const unlockOnce = () => rt.unlock();
    window.addEventListener('pointerdown', unlockOnce, { once: true });
    window.addEventListener('keydown', unlockOnce, { once: true });

    fetch('/api/conversations?limit=24')
      .then((r) => r.json())
      .then((d) => setEarlier(toTurns(d.messages || [])))
      .catch(() => {});
    fetch('/api/cards/today')
      .then((r) => r.json())
      .then((d) => d.card && setAmbient(d.card))
      .catch(() => {});

    return () => {
      off();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, [say, maxCards, closeBoard,flow,dismiss]);

  // 只有消息已提交到当前可用窗口的对话列表，才发单次回执。回执不代表人看过。
  useEffect(() => {
    for (const [turn, pending] of receipts.current) {
      if (pending.sent || !turns.some(t => t.id === turn && t.done && t.reply)) continue;
      if (rt.surfaceActive && document.visibilityState === 'visible') {
        pending.sent = true;
        rt.send({ t: 'notice_ack', turn, receipt: pending.token });
      }
    }
  }, [turns]);

  // ── Mac 外壳的接口（悬浮窗、快捷键唤起）───────────────────────────────────
  useEffect(() => {
    const w = window as any;
    const start = async () => {
      rt.setSurfaceActive(true);
      await rt.unlock();
      if (await rt.startMic()) rt.summon();
    };
    w.__jarvisStartAutoVoice = start;
    w.__jarvisStopAutoVoice = () => {
      rt.stopSpeaking();
      rt.standby();
      if (rt.hud) rt.stopMic();
    };
    w.__jarvisSetSurfaceActive = (a: boolean) => rt.setSurfaceActive(!!a);
    const onSummon = () => start();
    const onSurface = (e: Event) => rt.setSurfaceActive(!!(e as CustomEvent).detail?.active);
    const onScreen = () => say('屏幕已截取');
    window.addEventListener('jarvis:summon', onSummon);
    window.addEventListener('jarvis:surface-active', onSurface);
    window.addEventListener('jarvis:screen-captured', onScreen);
    return () => {
      window.removeEventListener('jarvis:summon', onSummon);
      window.removeEventListener('jarvis:surface-active', onSurface);
      window.removeEventListener('jarvis:screen-captured', onScreen);
    };
  }, [say]);

  // ── 操作 ────────────────────────────────────────────────────────────────
  const onOrb = useCallback(async () => {
    if (window.jarvisSample) return rt.send({t:'sample_preview'});
    await rt.unlock();
    const st = stateRef.current;
    if (st === 'speaking' || st === 'thinking') rt.stopSpeaking();
    else if (!rt.micOn) {
      if (await rt.startMic()) rt.summon();
    } else if (st === 'standby') rt.summon();
    else rt.standby();
  }, []);

  const toggleCard = useCallback((type: DataCardType) => {
    if (boardRef.current ? inset===type : cards.some(c=>c.type===type)) dismiss(type);
    else { flow.request(type); rt.requestCard(type); }
  }, [cards, inset, dismiss, flow]);

  const quiet = !!settings.quiet;
  const quietRef = useRef(quiet);
  quietRef.current = quiet;
  const toggleQuiet = useCallback(() => {
    const on = !quietRef.current;
    rt.unlock();
    rt.setQuiet(on);
    setSettings((s) => ({ ...s, quiet: on }));
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    rt.unlock();
    rt.sendText(text);
    setDraft('');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dictating || document.querySelector('dialog.workshop[open]')) return;
      const typing = document.activeElement instanceof HTMLInputElement;
      if (e.key === 'Escape') {
        if (openSettings) return;
        if (stateRef.current === 'speaking' || stateRef.current === 'thinking') rt.stopSpeaking();
        else if (boardRef.current && inset) { e.preventDefault(); dismiss(inset); }
        else if (typing) (document.activeElement as HTMLInputElement).blur();
        else if (boardRef.current) closeBoard();
        else { flow.cancel(); setCue(undefined); setCards([]); }
        return;
      }
      if (typing || openSettings || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        input.current?.focus();
      } else if (e.key === '0') toggleBoard();
      else if (e.key === 'm' || e.key === 'M') toggleQuiet();
      else if (/^[1-5]$/.test(e.key)) toggleCard(CHIPS[+e.key - 1][0]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dictating, openSettings, toggleCard, toggleBoard, toggleQuiet, closeBoard, inset, dismiss]);

  // ── 字幕滚动：你没往上翻，就一直跟着最新的一句 ──────────────────────────────
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [turns, partial, ignored, showEarlier, cards.length]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const shown = showEarlier ? [...earlier.filter((e) => !turns.some((t) => t.id === e.id)), ...turns] : turns;
  const talking = shown.length > 0 || !!partial || !!ignored;
  const insetCard = board && inset ? cards.find(c=>c.type===inset) : undefined;
  const renderCard = (c:Card) => <CardView openWiki={page=>{wikiRequest.current=page;rt.requestCard('board');}} key={c.type} card={c} onClose={()=>dismiss(c.type)}/>;
  const hasCards = cards.length > 0;
  const currentCounts=cue?.type==='messages' && linkedCard.current && cards.includes(linkedCard.current) ? linkedCard.current : undefined;
  useNumberLink(cue,turns.at(-1),linked.current,!!(board||openSettings||partial||dictating||!currentCounts));

  const canBarge = micOn && settings.bargeIn !== 'off' && (aec || settings.bargeIn === 'on');
  const direct = address==='direct' && native() && settings.addressMode!=='called';
  const busy = state==='thinking' || state==='speaking';
  const paused = state==='standby' && address==='paused';
  const label = window.jarvisSample ? '演示模式 · 不使用麦克风' :
    state === 'offline'
      ? '正在连接'
      : state === 'thinking'
        ? '想一下'
        : state === 'speaking'
          ? canBarge
            ? '跟我说话我就停'
            : '点一下打断'
          : paused ? '语音暂不可用'
          : !micOn
            ? '点一下，开始说话'
            : state === 'standby'
              ? direct ? '可以直接说“打开数据板”，或叫贾维斯' : address==='tap' ? '点一下，开始说话' : '叫一声“贾维斯”，或点一下'
              : quiet
                ? '在听，只出字'
                : '在听';
  const boardLabel = window.jarvisSample ? '演示模式' : state==='offline' ? '正在连接' : paused ? '暂不可用' : busy ? '点此打断' :
    !micOn ? '开麦说话' : state==='standby' ? direct ? '直接说话' : '点此唤回' : quiet ? '在听，只出字' : '在听';
  const notice = toast && <div className="toast glass" data-thick role="status">{toast}</div>;
  const hush = <Hush quiet={quiet} speaking={state === 'speaking'} onToggle={toggleQuiet} />;

  return (
    <MotionContext.Provider value={cue}>
    <div className="app" data-talking={talking ? '1' : undefined} data-cards={hasCards ? '1' : undefined} data-state={state} data-board={board ? '1' : undefined}>
      <header className="top">
        <div className="brand">
          <span className="dot" data-state={state} />
          <span className="name">贾维斯{window.jarvisSample && <> · 演示</>}</span>
        </div>
        <div className="top-actions glass">
          {window.jarvisSample && !rt.hud && <Workshop/>}
          {latency && (
            <button className="latency" data-held={latency.held ? '1' : undefined} onClick={(e) => { e.currentTarget.focus(); setOpenSettings(true); }} title={latency.held ? '上一句过渡语音频到达' : '上一句说完到正文音频到达'}>
              {(latency.ms / 1000).toFixed(1)}
              <small>秒</small>
            </button>
          )}
          {window.jarvisSample ? (
            <button className="icon-btn sample-play" title="预览一次对话" aria-label="预览一次对话" onClick={onOrb}>
              <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden>
                <path d="M6 4.7q0-1.3 1.2-.6l8.4 5.2q1.1.7 0 1.4l-8.4 5.2Q6 16.6 6 15.3Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
              </svg>
            </button>
          ) : (
          <button className="icon-btn" aria-pressed={micOn} onClick={() => micOn ? rt.stopMic() : void onOrb()}
            title={micOn ? '关掉麦克风' : '打开麦克风'} aria-label={micOn ? '关掉麦克风' : '打开麦克风'}>
            <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden>
              <rect x="7.2" y="2.5" width="5.6" height="9.5" rx="2.8" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M4.5 9.5a5.5 5.5 0 0011 0M10 15v2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              {!micOn && <path d="M3 3l14 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
            </svg>
          </button>
          )}
          {rt.hud && native() && (
            <button className="icon-btn" onClick={() => native().openMainConsole?.()} title="打开主界面" aria-label="打开主界面">
              <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
                <path d="M11.5 4H16v4.5M16 4l-5.5 5.5M8.5 16H4v-4.5M4 16l5.5-5.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
          <button className="icon-btn" onClick={(e) => { e.currentTarget.focus(); setOpenSettings(true); }} title="设置" aria-label="设置">
            <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden>
              <path d="M3.5 6h6m4 0h3m-13 8h3m4 0h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              <circle cx="11.5" cy="6" r="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="8.5" cy="14" r="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>
          {rt.hud && native() && (
            <button className="icon-btn" onClick={() => native().dismissHUD?.()} title="收起" aria-label="收起">
              <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
                <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
      </header>

      <main className="stage">
        <div className="voice-col">
          <div className="orb-wrap" data-heard={prompt?.phase}>
            <Orb state={state} themeKey={theme} onClick={onOrb} label={label} />
            <p className="state-label" aria-live="polite">
              {needsGesture && !quiet && state !== 'offline' ? '点一下页面，让声音出来' :
                prompt?<><PromptMark prompt={prompt}/><span className="intent-sr">{label}</span></>:label}
            </p>
            {hush}
          </div>

          {!talking && ambient && (
            <div className="ambient">
              <div className="ambient-exams">
                {ambient.exams.slice(0, 3).map((e) => (
                  <span key={e.course}>
                    <b>{e.daysLeft}</b>天 · {e.course}
                  </span>
                ))}
              </div>
              {ambient.insights?.[0] && <p>{ambient.insights[0].text}</p>}
            </div>
          )}

          <div className="transcript" ref={scroller} onScroll={onScroll}>
            {earlier.length > 0 && !showEarlier && (
              <button className="earlier" onClick={() => setShowEarlier(true)}>
                {talking ? '看之前聊的' : '接着上次聊'}
              </button>
            )}
            {shown.map((t, i) => (
              <article key={t.id} className="turn" data-latest={i === shown.length - 1 && !partial ? '1' : undefined}>
                {t.user && <p className="you">{t.user}</p>}
                {(t.reply || !t.done) && (
                  <p className="jarvis" data-cut={t.cut ? '1' : undefined}>
                    <ActionReceipt state={t.receipt}/>
                    {currentCounts && !partial && !t.cut && t.done && t.id===linked.current && i===shown.length-1
                      ? linkedText(captionText(t.reply),currentCounts) : captionText(t.reply)}
                    {!t.done && <span className="caret" />}
                    {t.cut && <span className="cut">被打断</span>}
                  </p>
                )}
              </article>
            ))}
            {ignored && (
              <div className="ignored" data-speaking={state === 'speaking' || undefined}>
                <span title={ignored.text}>没当成跟我说的：{ignored.text}</span>
                <button onClick={() => { rt.sendText(ignored.text); setIgnored(null); }}>是跟你说的</button>
              </div>
            )}
            {partial && <p className="you live">{partial}</p>}
          </div>
        </div>

        {hasCards && (
          <aside className="cards">
            {cards.filter(c=>c!==insetCard).map(renderCard)}
          </aside>
        )}
      </main>

      {board && !openSettings && <Board inset={insetCard && renderCard(insetCard)} receipt={!partial?shown[shown.length-1]?.receipt:undefined} notice={notice} card={board} onClose={closeBoard} caption={captionText(partial || shown[shown.length - 1]?.reply || '')} live={!!partial} label={boardLabel} hint={label} onVoice={window.jarvisSample || paused || state==='offline' ? undefined : onOrb} state={state} hush={hush} />}

      <footer className="dock">
        <nav className="chips" aria-label="调出数据">
          <button className="chip-board glass" data-pending={prompt?.kind==="board"||undefined} data-on={board ? '1' : undefined} aria-haspopup="dialog" onClick={(e) => { e.currentTarget.focus(); toggleBoard(); }} title="也可以直接说“把数据板调出来”，或按 0">
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
              <path d="M2 2h12v12H2zM2 7h12M7 7v7" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" fill="none" />
            </svg>
            数据板
          </button>
          <div className="toggles glass">{CHIPS.map(([type, name], i) => (
            <button key={type} data-pending={prompt?.kind===type||undefined} aria-pressed={cards.some((c) => c.type === type)} onClick={() => toggleCard(type)} title={`也可以直接说“看看${name}”，或按 ${i + 1}`}>
              {name}
            </button>
          ))}</div>
        </nav>
        <form className="ask glass" onClick={(e) => { if (e.target === e.currentTarget) input.current?.focus(); }} onSubmit={submit}>
          <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={window.jarvisSample?'试试输入消息、学习或星图':'不方便说话时，在这里打字'} aria-label="打字提问" enterKeyHint="send" />
          {!rt.hud && (window.jarvisSample || ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) &&
            <button type="button" className="note-open" aria-haspopup="dialog" title={window.jarvisSample ? '用虚构转写体验编辑，不录音' : '长段听写，转写后再编辑'}
              onClick={e => { e.currentTarget.focus(); setDictating(true); }}>听写</button>}
          <button type="submit" disabled={!draft.trim()} aria-label="发送">
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
              <path d="M10 15.5v-11m0 0L5.5 9M10 4.5L14.5 9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>
      </footer>

      {!board && !openSettings && notice}
      {dictating && <Dictation onClose={closeNote} onKeep={note => {
        setDraft(old => (old.trim() ? old.trim() + ' ' : '') + note.trim().replace(/[\r\n]+/g, ' '));
        closeNote();
        requestAnimationFrame(() => input.current?.focus());
      }} />}
      {openSettings && (
        <Settings
          notice={notice}
          hush={<Hush flat quiet={quiet} speaking={state === 'speaking'} onToggle={toggleQuiet} />}
          onClose={closeSettings}
          brain={brain}
          currentVoice={voice}
          settings={settings}
          onSettings={setSettings}
          theme={theme}
          onTheme={setTheme}
          aec={aec}
          micOn={micOn}
        />
      )}
    </div>
    </MotionContext.Provider>
  );
}
