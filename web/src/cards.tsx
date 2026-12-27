import {useState} from 'react';
import { Jobs } from './Jobs';
import { rt } from './rt';
import type { AttentionCard, Card, ChatDigest, CourseStat, DeadlinesCard, Exam, Followup, JobsCard, MessagesCard, StudyCard, TodayCard } from './types';

const COURSE_NAME: Record<string, string> = {
  SYS310: 'Operating Systems',
  NET204: 'Networks',
  HCI112: 'Interaction Design',
};

const EN = import.meta.env.VITE_LANG !== 'zh';
export const MONTH = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function md(date?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return '';
  return EN ? `${+m[3]} ${MONTH[+m[2] - 1]}` : `${+m[2]}\u6708${+m[3]}\u65e5`;
}

export function mdw(date?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return `${EN ? WEEK[d.getUTCDay()] + ' ' : ''}${md(date)}${EN ? '' : ' ' + WEEK[d.getUTCDay()]}`;
}

function CourseLabel({ course }: { course: string }) {
  return (
    <span className="course">
      <b>{course}</b>
      {COURSE_NAME[course] && <i>{COURSE_NAME[course]}</i>}
    </span>
  );
}

const LONDON = 'Europe/London';
const ymd = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: LONDON }).format(at);
const hm = (at: number) => new Intl.DateTimeFormat('en-GB', { timeZone: LONDON, hour: '2-digit', minute: '2-digit' }).format(at);

/** 今天的只写几点，昨天写“昨天”，再早写日期 */
export function when(at: number, allDay = false): string {
  const days = Math.round((Date.parse(ymd(at)) - Date.parse(ymd(Date.now()))) / 86_400_000);
  const day = days === 0 ? '今天' : days === 1 ? '明天' : days === 2 ? '后天' : days === -1 ? '昨天' : md(ymd(at));
  if (allDay) return day;
  return days === 0 ? hm(at) : `${day} ${hm(at)}`;
}

const SOURCE: Record<string, string> = { wechat: '微信', mail: '邮件', teams: 'Teams', sms: '短信', feishu: '飞书', me: '你说的' };
const KIND: Record<Followup['kind'], string> = { ask: '要你做', owed: '答应你', event: '约好', promise: '你答应' };

/** 要跟进的事。点左边的圈就是办完了 */
export function Followups({ items, empty }: { items: Followup[]; empty?: string }) {
  if (!items.length) return empty ? <p className="dim small">{empty}</p> : null;
  return (
    <ul className="followups">
      {items.map((f) => (
        <li key={f.id} data-late={f.due && f.due + (f.allDay ? 86_400_000 : 0) < Date.now() ? '1' : undefined}>
          <button className="tick" onClick={() => rt.finishFollowup(f.id)} title="办完了" aria-label={`办完了：${f.what}`}>
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
              <path d="M2.5 6.3l2.4 2.4 4.6-5.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <span className="followup-what" title={f.quote || undefined}>
            {f.what}
            <small>
              {KIND[f.kind]}
              {f.person ? ` · ${f.person}` : ''}
              {f.source !== 'me' ? ` · ${SOURCE[f.source] || f.source}` : ''}
            </small>
          </span>
          {f.due ? <span className="followup-due">{when(f.due, f.allDay)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function ChatRow({ c, all }: { c: ChatDigest; all: boolean }) {
  const last = c.items[c.items.length - 1];
  return (
    <li className="chat" data-kind={c.kind}>
      <div className="chat-head">
        <b>{c.name}</b>
        <span className="chat-n">{c.n}</span>
        <span className="dim">{when(c.lastAt)}</span>
      </div>
      {(all ? c.items : last ? [last] : []).map((m, i) => (
        <p key={i} data-mentioned={m.mentioned ? '1' : undefined}>
          {c.kind === 'group' && m.sender ? `${m.sender}：` : ''}
          {m.text}
        </p>
      ))}
    </li>
  );
}

export function Messages({ card, limit = 40 }: { card: Omit<MessagesCard, 'type'>; limit?: number }) {
  const main = card.chats.filter((c) => c.kind !== 'official');
  return (
    <>
      <p className="lead">
        {card.total ? (
          <>
            <b>{card.people}</b> 个人、<b>{card.groups}</b> 个群，一共 <b>{card.total}</b> 条
          </>
        ) : (
          '没有收到消息'
        )}
      </p>
      {card.followups && card.followups.length > 0 && <Followups items={card.followups} />}
      <ul className="chats">
        {main.slice(0, limit).map((c) => (
          <ChatRow key={`${c.source}:${c.name}`} c={c} all={main.length <= 2} />
        ))}
      </ul>
      {main.length > limit && <p className="dim small">还有 {main.length - limit} 个会话</p>}
      {card.note && <p className="dim small">{card.note}</p>}
    </>
  );
}

/** 作答太少时，正确率说明不了问题：不画数字，直接说“样本少” */
const ENOUGH = 5;

export function Countdown({ exams }: { exams: Exam[] }) {
  if (!exams?.length) return null;
  return (
    <div className="countdown">
      {exams.slice(0, 3).map((e) => (
        <div key={e.course} className="countdown-item" data-near={e.daysLeft <= 21 ? '1' : undefined}>
          <div className="num">
            {e.daysLeft}
            <small>天</small>
          </div>
          <CourseLabel course={e.course} />
          <span className="dim">{md(e.date)}考</span>
        </div>
      ))}
    </div>
  );
}

export function Today({ card }: { card: Omit<TodayCard, 'type'> }) {
  return (
    <>
      {card.focus && (
        <div className="focus">
          <span className="eyebrow">先做这件</span>
          <p className="focus-title">{card.focus.title}</p>
          <CourseLabel course={card.focus.course} />
        </div>
      )}
      <Countdown exams={card.exams} />
      {card.awaitingApproval && (
        <p className="notice">
          有件事等你点头：<b>{card.awaitingApproval.title}</b>
        </p>
      )}
      {card.insights?.length > 0 && (
        <div className="block">
          <span className="eyebrow">值得注意</span>
          <ul className="insights">
            {card.insights.slice(0, 4).map((i, k) => (
              <li key={k} data-kind={i.kind}>
                {i.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function CourseRow({ c }: { c: CourseStat }) {
  const enough = c.attempts >= ENOUGH;
  return (
    <div className="course-row">
      <div className="course-head">
        <CourseLabel course={c.course} />
        {c.daysLeft != null && <span className="dim">{c.daysLeft} 天后考</span>}
      </div>
      {enough && (
        <div className="meter" role="img" aria-label={`正确率 ${c.accuracy}%`}>
          <div className="meter-fill" style={{ width: `${c.accuracy}%` }} />
        </div>
      )}
      <div className="course-facts">
        <span className="big">{enough ? `${c.accuracy}%` : '—'}</span>
        <span>{enough ? `做了 ${c.attempts} 次，对 ${c.ok ?? 0} 次` : `只做过 ${c.attempts} 次，还看不出水平`}</span>
        {c.questions != null && <span className="dim">题库 {c.questions} 题</span>}
      </div>
    </div>
  );
}

export function Study({ card }: { card: Omit<StudyCard, 'type'> }) {
  return (
    <>
      <div className="course-rows">
        {card.courses.map((c) => (
          <CourseRow key={c.course} c={c} />
        ))}
      </div>
      {card.weakTopics?.length > 0 && (
        <div className="block">
          <span className="eyebrow">最近没做对的</span>
          <ul className="weak">
            {card.weakTopics.slice(0, 5).map((w, k) => (
              <li key={k}>
                <span className="tag" data-result={w.result}>
                  {w.result === 'no' ? '错' : '半对'}
                </span>
                <span className="weak-title">{w.title}</span>
                <span className="dim">
                  {w.course} · {md(w.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function Deadlines({ card }: { card: Omit<DeadlinesCard, 'type'> }) {
  const span = Math.max(42, ...card.exams.map((e) => e.daysLeft));
  return (
    <>
      {card.exams.length > 0 && (
        <div className="timeline">
          {card.exams.map((e) => (
            <div key={e.course} className="timeline-row">
              <CourseLabel course={e.course} />
              <div className="track">
                <div className="track-fill" style={{ width: `${(e.daysLeft / span) * 100}%` }} />
                <span className="track-dot" style={{ left: `${(e.daysLeft / span) * 100}%` }} />
              </div>
              <span className="when">
                <b>{e.daysLeft}</b> 天 · {md(e.date)}
              </span>
            </div>
          ))}
        </div>
      )}
      {card.followups && card.followups.length > 0 && (
        <div className="block">
          <span className="eyebrow">要跟进的</span>
          <Followups items={card.followups.slice(0, 8)} />
        </div>
      )}
      <div className="block">
        <span className="eyebrow">两周内要交的</span>
        {card.upcoming.length ? (
          <ul className="tasks">
            {card.upcoming.slice(0, 6).map((t, k) => (
              <li key={k}>
                <span>{t.title}</span>
                <span className="dim">
                  {t.project} · {md(t.due)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dim small">工作台里没有登记。</p>
        )}
      </div>
      {card.overdueCount > 0 && (
        <details className="stale">
          <summary>
            工作台上次核对是 {md(card.lastChecked)}（{card.staleDays} 天前），有 {card.overdueCount} 项显示逾期——多半是数据过期，不是真没做
          </summary>
          <ul className="tasks">
            {card.overdue.map((t, k) => (
              <li key={k}>
                <span>{t.title}</span>
                <span className="dim">
                  {t.project} · {md(t.due)} · {t.status}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function Attention({ card }: { card: Omit<AttentionCard, 'type'> }) {
  const max = Math.max(1, ...card.byProject.map((p) => p.n));
  const dayMax = Math.max(1, ...card.days.map((d) => d.n));
  const isCourse = (p: string) => /^(COMP|ELEC)\d+/.test(p);
  const courseN = card.byProject.filter((p) => isCourse(p.project)).reduce((a, p) => a + p.n, 0);
  const share = card.total ? Math.round((courseN / card.total) * 100) : 0;
  return (
    <>
      <p className="lead">
        过去 {card.windowDays} 天 <b>{card.total}</b> 条对话，榜上几门课合计 <b>{courseN}</b> 条，占 <b>{share}%</b>
      </p>
      <div className="bars">
        {card.byProject.slice(0, 8).map((p) => (
          <div key={p.project} className="bar-row" data-course={isCourse(p.project) ? '1' : undefined}>
            <span className="bar-name">{p.project === 'General' ? '闲聊与杂项' : p.project}</span>
            <div className="bar-track">
              <div className="bar-fill" style={{ width: `${(p.n / max) * 100}%` }} />
            </div>
            <span className="bar-n">{p.n}</span>
          </div>
        ))}
      </div>
      <div className="days" role="img" aria-label="每天的对话条数">
        {card.days.map((d) => (
          <i key={d.date} style={{ height: `${Math.max(4, (d.n / dayMax) * 100)}%` }} title={`${md(d.date)}：${d.n} 条`} />
        ))}
      </div>
      <div className="days-axis dim">
        <span>{md(card.days[0]?.date)}</span>
        <span>每天条数</span>
        <span>{md(card.days[card.days.length - 1]?.date)}</span>
      </div>
      <p className="dim small">{card.note ? `${card.note}。` : ''}有颜色的是课程。</p>
    </>
  );
}

const OTHER_TITLE: Record<string, string> = {
  saved_memory: '记下了',
  prompt_coach: '提示词建议',
  screen_vision: '看了屏幕',
  briefing: '简报',
};

export function CardView({ card, onClose, openWiki }: { openWiki:(page:string)=>void; card: Card; onClose: () => void }) {
  let body: React.ReactNode = null;
  let meta = '';
  if (card.type === 'references') {
    body = (card.items as ReferenceItem[]).map((item,i)=>item.kind==='Wiki' && item.page ?
      <button className="reference wiki-link" key={item.page} onClick={()=>openWiki(item.page!)}><strong>{item.title}</strong> · Wiki</button> :
      <Reference key={item.id||i} item={item}/>);
  } else if (card.type === 'today') {
    body = <Today card={card as TodayCard} />;
    meta = mdw(card.date);
  } else if (card.type === 'study') {
    body = <Study card={card as StudyCard} />;
    meta = '学习台';
  } else if (card.type === 'deadlines') {
    body = <Deadlines card={card as DeadlinesCard} />;
    meta = mdw(card.date);
  } else if (card.type === 'task') {
    body = <Jobs card={card as JobsCard} />;
  } else if (card.type === 'messages') {
    body = <Messages card={card as MessagesCard} />;
  } else if (card.type === 'attention') {
    body = <Attention card={card as AttentionCard} />;
    meta = (card as AttentionCard).latest ? `数据到 ${md((card as AttentionCard).latest)}` : '';
  } else {
    const c = card as any;
    const text = c.text || c.summary || c.message || c.detail || '';
    if (!text && !c.title) return null;
    body = <p className="other-text">{String(text)}</p>;
  }
  return (
    <section className="card" data-type={card.type}>
      <header>
        <h3>{card.title || OTHER_TITLE[card.type] || '提示'}</h3>
        <span className="dim">{meta}</span>
        <button className="icon-btn" onClick={onClose} aria-label="收起这张卡片">
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      {body}
    </section>
  );
}

type ReferenceItem = {kind?:string; page?:string; id:string; title:string; meta:string; snippet:string; copies:number; mail:boolean; local:boolean};
function Reference({item}:{item:ReferenceItem}) {
  const [status,setStatus]=useState('');
  async function act(action:'open'|'reveal') {
    setStatus('');
    try {
      const response=await fetch('/api/library/'+encodeURIComponent(item.id)+'/'+action,{method:'POST'});
      if (!response.ok) return setStatus(response.status===404?'资料不在原来的位置了':'无法打开这份资料');
      if ((await response.json()).action==='reveal') setStatus('已在访达里指出');
    } catch { setStatus('无法打开这份资料'); }
  }
  return <div className="reference">
    <strong>{item.title}</strong>
    <div className="dim">{item.meta}{item.copies>0 && ' · 副本 '+item.copies+' 处'}</div>
    <div className="reference-summary dim">{item.snippet}</div>
    {item.local && <div className="job-actions">
      <button className="job-btn glass-flat" onClick={()=>act('open')}>{item.mail?'在邮件里打开':'打开'}</button>
      {!item.mail && <button className="job-btn glass-flat" onClick={()=>act('reveal')}>在访达里看</button>}
    </div>}
    {status && <span role="status">{status}</span>}
  </div>;
}
