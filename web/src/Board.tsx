import { ActionReceipt } from './ResultFigures';
import { Slider } from './Glass';
import { Wiki } from './Wiki';
import { useModal } from './useModal';
import { AtlasPanel } from './AtlasPanel';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Attention, Countdown, Deadlines, Followups, Messages, Study, mdw, when } from './cards';
import type { BoardCard, OrbState } from './types';

/**
 * 完整数据板：平时不出现，说“把数据板调出来”或按 0 才打开。
 * 开着的时候，来了消息、记了事、做了题，网关会把新数据推过来，不用刷新。
 */
export function Board({ inset, receipt, card, onClose, caption, live, label, hint, onVoice, state, hush, notice }: { inset?: ReactNode; receipt?: 'verified'|'unverified'; card: BoardCard; onClose: () => void; caption: string; live: boolean; label: string; hint?: string; onVoice?: () => void; state: OrbState; hush: ReactNode; notice: ReactNode }) {
  const root = useModal(onClose);
  const { library, sources } = card;
  const focus=card.analyticsFocus;
  const target=focus?.view==='wiki'?'Wiki':'数据分析';
  const defaultTab = card.initialTab==='daily' || !(library?.generatedAt || library?.error) ? '日常' : '数据分析';
  const [tab,setTab]=useState(focus ? target : defaultTab);
  useEffect(()=>{ if (focus) setTab(target); },[focus]);
  const wechat = sources?.sources.notifications;
  const mail = sources?.sources.mail;
  const vectorPct = library?.vectorPct ?? (library?.vectorTotal ? Math.floor(((library.vectorDocs || 0) / library.vectorTotal) * 100) : null);
  const [date,weekday] = mdw(card.date).split(' ');
  const notes = card.today.insights.filter((i) => i.kind !== 'followup').slice(0, 3);

  const rows: [string, boolean, ReactNode][] = [
    ['微信', !!wechat?.ok, wechat?.ok ? `实时，从 ${sources?.since ? when(sources.since) : '现在'} 开始记` : wechat ? '读不到系统通知，要给“完全磁盘访问权限”' : '正在连接'],
    ...(library?.accounts?.length ? library.accounts.map((a,i): [string, boolean, ReactNode] => [
      '邮箱 '+(i+1), !!a.total && !a.unreadable && !!mail?.ok,
      <span className="source-account">{a.account}<br />{a.note || <>{a.total} 封，最近 {when(a.latest)}，{a.unreadable ? a.unreadable+' 封读不到' : '可读'}</>}{mail && !mail.ok && a.total>0 ? '，实时采集未连接' : ''}</span>
    ]) : [['邮件', !!mail?.ok, mail?.ok ? '实时，来自“邮件”App' : '还没接上：先在“邮件”App 里登录邮箱'] as [string, boolean, ReactNode]]),
    ['资料库', !!library && !library.error, library && !library.error ? (
      <>
        {(library.files || 0).toLocaleString()} 份文件，{(library.chunks || 0).toLocaleString()} 个按字查的小段
        <br />
        {vectorPct == null ? '向量覆盖率暂不可用' : `向量覆盖 ${vectorPct}%`}
        {library.waitingOcr ? `，${library.waitingOcr} 份扫描件等认字` : ''}
        {library.lastSync ? `，${when(Date.parse(library.lastSync))} 同步` : ''}
      </>
    ) : '读不到'],
  ];
  const diagnostics = (ok: boolean) => {
    const items = rows.filter(([, connected]) => connected === ok);
    return items.length ? (
      <dl className={ok ? undefined : 'issues'}>
        {items.map(([name, , detail]) => (
          <Fragment key={name}>
            <dt data-ok={ok || undefined}>{name}</dt>
            <dd>{detail}</dd>
          </Fragment>
        ))}
      </dl>
    ) : null;
  };

  return (
    <dialog ref={root} aria-modal="true" onCancel={(e) => e.preventDefault()} className="board" role="dialog" aria-label="数据板">
      <div className="board-bar">
        <header className="board-top">
          <h2 tabIndex={-1}>数据板</h2>
          <span className="dim">
            {date}<span> {weekday} · {when(card.now)} 更新</span>
          </span>
          <button type="button" className="board-state" data-state={state} disabled={!onVoice} onClick={onVoice}
            title={state==='listening' ? '点一下回到待机' : state==='standby' ? hint : label}>
            {label}
          </button>
          {hush}
          <button className="icon-btn" onClick={onClose} title="收起（Esc）" aria-label="收起数据板">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
              <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <nav className="board-switch glass" aria-label="数据板视图">
          <Slider value={tab} />
          {['数据分析','日常','Wiki'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}
        </nav>
      </div>
      {tab==='Wiki' ? <Wiki command={focus?.view==='wiki'?focus:undefined} close={onClose}/> :
       tab==='数据分析' ? <AtlasPanel version={library?.generatedAt} command={focus?.view==='wiki'?undefined:focus} /> :
      <div className="board-grid">
        <div className="board-col">
          <article>
            <h3>要跟进的事</h3>
            <Followups items={card.followups} empty="没有。别人在微信里托你办的事、你说“提醒我……”的事，会出现在这里。" />
          </article>
          <article>
            <h3>接下来</h3>
            <Deadlines card={{ ...card.deadlines, followups: [] }} />
          </article>
        </div>

        <div className="board-col">
          <article>
            <h3>过去 24 小时的消息</h3>
            {card.messages ? <Messages card={card.messages} limit={12} /> : <p className="dim small">还没有接上消息。</p>}
          </article>
        </div>

        <div className="board-col">
          <article>
            <h3>学习</h3>
            {card.study.focus && (
              <p className="board-focus">
                <span className="dim">先补</span> {card.study.focus.title}
              </p>
            )}
            <Study card={card.study} />
            {!card.study.courses.length && <Countdown exams={card.today.exams} />}
          </article>
          {notes.length > 0 && (
            <article>
              <h3>值得注意</h3>
              <ul className="insights">
                {notes.map((i, k) => (
                  <li key={k}>{i.text}</li>
                ))}
              </ul>
            </article>
          )}
        </div>

        <div className="board-col">
          <article>
            <h3>注意力去向</h3>
            <Attention card={card.attention} />
          </article>
          <article className="board-sources">
            <details>
              <summary>这些数据从哪来</summary>
              {diagnostics(true)}
            </details>
            {diagnostics(false)}
          </article>
        </div>
      </div>}

      {inset && <aside className="board-inset" aria-label="刚调出的面板" aria-live="polite">{inset}</aside>}
      {caption && (
        <footer className="caption-wrap glass" data-thick>
          <p className="board-caption" data-live={live ? '1' : undefined} aria-live="polite">
            <ActionReceipt state={receipt}/>{caption}
          </p>
        </footer>
      )}
      {notice}
    </dialog>
  );
}
