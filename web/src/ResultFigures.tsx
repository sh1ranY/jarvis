import type {ReactNode} from 'react';
import {figures,value} from './numberLink';
import type { ChatDigest, MessagesCard } from './types';
import { completeCounts } from './resultMotion';

export type ChatFilter = 'person'|'group'|'all';
type Digest=Omit<MessagesCard,'type'>;
export function messageScope(c:Digest) {
  switch (c.scope) {
    case 'wechat_matches': return '本机相关片段';
    case 'wechat_history': return '本机已同步';
    case 'wechat_notifications': return '微信通知';
    case 'mail': return '收件箱';
    case 'inbox': return '通知与邮件';
  }
  // 兼容旧网关。截短列表不能证明完整范围，也不能用前 40 个会话反推收发总数。
  if (c.chats?.some(r=>r.items?.some(i=>i.direction))) return '本机已同步';
  return '已收录';
}

export function Directions({card:c}:{card:Digest}) {
  if (c.scope!=='wechat_history' && c.scope!=='wechat_matches') return null;
  const {sent,received,total}=c;
  if (sent==null || received==null || !Number.isSafeInteger(sent) || !Number.isSafeInteger(received)
    || sent<0 || received<0 || sent+received>total || !total) return null;
  const unknown=total-sent-received;
  return <div className="directions">
    <div className="direction-rail" aria-hidden>
      <i style={{width:100*sent/total+'%'}}/><i style={{width:100*received/total+'%'}}/>
    </div>
    <div className="direction-key">
      <span>我发出 <b>{sent.toLocaleString()}</b> 条</span>
      <span>收到 <b>{received.toLocaleString()}</b> 条</span>
      {unknown>0 && <span>方向未知 {unknown} 条</span>}
    </div>
  </div>;
}

function SymbolOf({kind}:{kind:ChatFilter}) {
  return <svg className="tally-icon" width="17" height="17" viewBox="0 0 20 20" fill="none"
    stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {kind==='person' ?
      <><circle cx="10" cy="6" r="3.15"/><path d="M3.7 16.8v-1.4c0-2.6 2.8-4.1 6.3-4.1s6.3 1.5 6.3 4.1v1.4Z"/></> :
      kind==='group' ?
      <><circle cx="7.4" cy="6.5" r="2.9"/><path d="M1.7 16.7v-1.3c0-2.25 2.45-3.8 5.7-3.8s5.7 1.55 5.7 3.8v1.3Z"/>
      <path d="M12.2 3.55a2.91 2.91 0 0 1 0 5.8m2.15 2.33c2.47.57 3.95 1.98 3.95 3.82v1.2h-2.7"/></> :
      <><path d="M6.5 3h7a4 4 0 0 1 4 4v3.9a4.1 4.1 0 0 1-4.1 4.1H9l-4.5 2.5.6-2.85A4 4 0 0 1 2.5 11V7a4 4 0 0 1 4-4Z"/><path d="M6 7.7h8M6 10.8h5.2"/></>}
  </svg>;
}

export function Tallies({card,main,view,onChange}:{card:Digest;main:ChatDigest[];view:ChatFilter;onChange:(v:ChatFilter)=>void}) {
  if (!completeCounts(card)) return <p className="lead">消息统计暂不完整</p>;
  if (!card.total) return <p className="lead">没有收到消息</p>;
  const scope=messageScope(card);
  const choices:[ChatFilter,number,string][]=[
    ['person',card.people,'个人'],['group',card.groups,'群聊'],
    ['all',card.total,scope==='微信通知'?'条通知':scope==='收件箱'?'封邮件':'条记录']
  ];
  const canFilter=main.some(r=>r.kind==='group') && main.some(r=>r.kind==='person' && !r.helper);
  return <div className="tallies" role="group" aria-label={canFilter?'筛选会话':'会话统计'}>
    {choices.map(([kind,n,plural])=>{
      const label=import.meta.env.VITE_LANG!=='zh' && n===1 ? plural.replace(/s$/,'') : plural;
      const detail=<><b className="tally-number">{n.toLocaleString('zh-CN')}</b>
        <span className="tally-label"><SymbolOf kind={kind}/>{label}</span></>;
      return canFilter ?
        <button key={kind} type="button" className="tally" aria-pressed={view===kind}
          aria-label={n.toLocaleString()+' '+label+' · '+(kind==='all'?'显示全部会话':kind==='person'?'只看个人':'只看群聊')}
          onClick={()=>onChange(view===kind?'all':kind)}>{detail}</button> :
        <div key={kind} className="tally" data-empty={!n||undefined}>{detail}</div>;
    })}
  </div>;
}

export function SourceMark({kind}:{kind:'file'|'wiki'|'mail'}) {
  return <svg className="source-symbol" viewBox="0 0 32 36" width="32" height="36" aria-hidden
    stroke="currentColor" strokeWidth="1.45" fill="none" strokeLinejoin="round" strokeLinecap="round">
    {kind==='mail'?<>
      <rect x="2.75" y="8.5" width="26.5" height="19" rx="3"/>
      <path d="m4.3 10.6 10.1 7.75q1.6 1.24 3.2 0l10.1-7.75" className="source-fold" pathLength="1"/>
    </>:kind==='wiki'?<>
      <path d="M16 9Q10 5 2.5 6.6v21Q10 26 16 30q6-4 13.5-2.4v-21Q22 5 16 9v21Z"/>
      <path d="M6.5 12h3l2.3.7M6.5 16h3l2.3.7m8.4-4 2.3-.7h3m-5.3 4.7 2.3-.7h3" className="source-fold" pathLength="1"/>
    </>:<>
      <path d="M8 3.5h11l8 8v18a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-23a3 3 0 0 1 3-3Z"/>
      <path d="M19 4v6a2 2 0 0 0 2 2h5" className="source-fold" pathLength="1"/>
      <path d="M10 16.5h12M10 21h12M10 25.5h7"/>
    </>}
  </svg>;
}

export function ActionReceipt({state}:{state?:'verified'|'unverified'}) {
  if(!state) return null;
  return <svg aria-label={state==='verified'?'已核对':'未确认'} role="img" className="action-receipt" data-state={state}
    width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="10" cy="10" r="8.2" opacity=".6"/>
    {state==='verified'?<path pathLength="1" d="m6 10 2.7 2.8L14 7"/>:<path d="M10 6v4m0 3.2v.2"/>}
  </svg>;
}

// A link needs an exact number with its unit in this turn's completed answer.
// Do not infer counts from a subset of conversations or a previous reply.
const chineseAmounts=[/(\d+(?:[,，]\d{3})*)\s*(?:个)?人(?=联系|[，。、\s]|找|给|发|$)/g,/(\d+(?:[,，]\d{3})*)\s*(?:个)?群(?:聊)?/g,/(\d+(?:[,，]\d{3})*)\s*(?:条|封)(?:消息|记录|微信|通知|邮件|信息)/g];
const amounts=[
  ...chineseAmounts,
  /\b(\d+(?:,\d{3})*)\s+contacts?\b/gi,
  /\b(\d+(?:,\d{3})*)\s+groups?\b/gi,
  /\b(\d+(?:,\d{3})*)\s+(?:notifications and emails|messages|records)\b/gi,
];
const labels=['只看个人','只看群聊','显示全部会话'];
export function linkedText(text:string,c:MessagesCard):ReactNode{
  if(!completeCounts(c)||!c.total||!c.chats?.some(x=>x.kind==='group')||!c.chats.some(x=>x.kind==='person'&&!x.helper))return text;
  const totals=[c.people,c.groups,c.total];
  const links: {start:number;i:number;phrase:string;number:string}[]=[];
  for(const [index,pattern] of amounts.entries()){
    const i=index%totals.length;
    const matches=[...text.matchAll(pattern)].filter(m=>value(m[1])===totals[i] &&
      !/[\d.%－+\-]/.test(text[m.index!-1]||'') && !/\d[,，]$/.test(text.slice(0,m.index)));
    if(matches.length!==1)continue;
    const m=matches[0];
    links.push({start:m.index!,i,phrase:m[0],number:m[1]});
  }
  if(!links.length || new Set(links.map(link=>link.i)).size!==links.length)return text;
  const result:ReactNode[]=[];
  let at=0;
  for(const {start,i,phrase,number} of links.sort((a,b)=>a.start-b.start)){
    const select=()=>{
      const targets=figures();
      const button=targets[i]?.closest('button');
      if(!button || targets.length!==3 || targets.some((el,j)=>value(el.textContent||'')!==totals[j]))return;
      if(button.getAttribute('aria-pressed')!=='true')button.click();
      button.scrollIntoView({block:'nearest'});
    };
    result.push(text.slice(at,start),
      <button type="button" key={i} className="amount-in-reply" onClick={select}
        data-tally={i} aria-label={phrase+' · '+labels[i]} title={labels[i]}>
        <span>{number}</span>{phrase.slice(number.length)}
      </button>);
    at=start+phrase.length;
  }
  return [...result,text.slice(at)];
}
