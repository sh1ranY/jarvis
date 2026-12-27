import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { count, stamp, useBranch } from './atlas';
import { AtlasExplorer } from './AtlasExplorer';
import type { AnalyticsSnapshot, AtlasCourse, AtlasFocus } from './types';

function AsOf({at}:{at:string}) {
  return <time className="atlas-asof" dateTime={at}>截至 {stamp(at)}</time>;
}

const reasons:Record<string,string> = {
  no_index:'没有邮件索引', deleted:'已删除邮件', junk_or_trash:'垃圾邮件或废纸篓', missing_emlx:'缺少邮件文件',
  not_downloaded:'邮件尚未下载', unreadable:'无法读取', parse_error:'解析失败',
};
function Missing({data,refresh}:{data:AnalyticsSnapshot;refresh:()=>void}) {
  const [open,setOpen] = useState(false);
  const [reason,setReason] = useState(0);
  const [offset,setOffset] = useState(0);
  const step=6, groups=data.missing;
  const page = useBranch<{source:string;name:string}>(data.generatedAt,open?{reason:String(reason),offset:String(offset),limit:String(step)}:null,refresh);
  const failed=groups.reduce((n,g)=>n+(/扫描件|Scan not|损坏|提取失败|文件太大|unreadable|parse_error|missing_emlx|not_downloaded/.test(g.reason)?g.count:0),0);
  return <div className="atlas-missing">
    <button className="missing-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>
      <span><b data-failed={failed>0||undefined}>该读却没读成的 {count(failed)} 项</b><br/>本来就不收的 {count(data.totals.missingCount-failed)} 项</span><span>{open?'收起':'查看原因'}</span>
    </button>
    {open && !!groups.length && <div className="missing-list">
      <div className="atlas-pills">{groups.map((g,i)=>
        <button key={g.reason} aria-pressed={i===reason} onClick={()=>{setReason(i);setOffset(0);}}>{reasons[g.reason] || g.reason} · {count(g.count)}</button>)}</div>
      {page?.error ? <p role="alert">明细暂时读不到。</p> : !page?.data ? <p>正在读取明细…</p> :
        <><ul>{page.data.items.map((item,i)=><li key={i}><span>{item.source}</span>{item.name}</li>)}</ul>
        {page.data.total>step && <div className="atlas-pages">
          <button className="glass-flat" disabled={!offset} onClick={()=>setOffset(offset-step)}>上一页</button>
          <span>{offset+1}–{offset+page.data.items.length} / {page.data.total}</span>
          <button className="glass-flat" disabled={offset+step>=page.data.total} onClick={()=>setOffset(offset+step)}>下一页</button>
        </div>}</>}
    </div>}
  </div>;
}

function CourseTile({course:c,go}:{course:AtlasCourse;go:(f:AtlasFocus)=>void}) {
  const parts=Object.entries(c.formats).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const study=c.study;
  return <article className="atlas-box atlas-course">
    <div className="atlas-heading">
      <button onClick={()=>go({view:'course',course:c.id})}>{c.name} <span aria-hidden>↗</span></button>
    </div>
    <h3>{count(c.files)} 份 <span>· {count(c.chunks)} 个按字查的小段</span></h3>
    {!!parts.length && <>
      <div className="format-strip" aria-hidden>{parts.map(([kind,n])=><i key={kind} data-kind={kind} style={{flex:n}}/>)}</div>
      <div className="format-key">{parts.map(([kind,n])=><span key={kind}><i data-kind={kind}/>{kind} {count(n)}</span>)}</div>
    </>}
    {!!c.topics.length && <div className="atlas-pills">{c.topics.map(t=><button key={t.id}
      onClick={()=>go({view:'topic',course:c.id,topic:t.id})}>{t.name} · {count(t.count)}</button>)}</div>}
    {(study || /^[A-Z]{2,}\d{3}$/.test(c.name)) && <div className="atlas-study">{study ? <>
      <p>学习台 {count(study.questions)} 题 · 已做 {count(study.done)} 题</p>
      <p>{study.attempts==null?'暂无作答数据':`作答 ${count(study.attempts)} 次`} · 正确率 {study.accuracy==null?'—':study.accuracy+'%'}</p>
      <p>{study.weakest ? <>最弱主题 <b>{study.weakest.name}</b> · {study.weakest.accuracy}%（{study.weakest.attempts} 次）</>:'最弱主题暂无记录'}</p>
    </>:<p>暂无学习台记录</p>}</div>}
  </article>;
}

function Sources({data}:{data:AnalyticsSnapshot}) {
  const [index,setIndex]=useState(29);
  const days=data.daily30;
  const selected=days[index];
  const top=Math.max(1,...days.map(d=>d.n));
  return <section className="atlas-box atlas-sources">
    <div>
      <div className="atlas-heading"><span>从哪来的</span><AsOf at={data.generatedAt}/></div>
      <h3>近 30 天新增 {count(data.added30)} 份</h3>
      <div className="daily-readout">{selected?.date} · 新增 {count(selected?.n)} 份</div>
      <svg viewBox="0 0 450 122" className="atlas-days" role="img" aria-label="按首次收录日期统计最近三十天新增份数">
        {days.map((d,i)=>{
          const height=116*d.n/top;
          return <g key={d.date} data-on={i===index||undefined} onPointerEnter={()=>setIndex(i)} onClick={()=>setIndex(i)}>
            <title>{`${d.date} · ${d.n} 份`}</title>
            <rect x={i*15} y="0" width="15" height="122" fill="transparent"/>
            <rect x={i*15+2} y={120-height} rx="2" width="11" height={height}/>
          </g>;
        })}
      </svg>
      <div className="atlas-axis"><span>{days[0]?.date}</span><span>{days.at(-1)?.date}</span></div>
      <input type="range" min="0" max={days.length-1} value={index} aria-label="查看每日新增"
        aria-valuetext={`${selected?.date} 新增 ${selected?.n} 份`} onChange={e=>setIndex(+e.target.value)}/>
      <p>按首次收录日统计，旧资料以可追溯的入库时间为准。</p>
    </div>
    <div className="atlas-origin">
      {data.sources.map(s=><div key={s.key}>
        <b>{s.name}</b>
        <span>{s.account!=null ? <>
          {count(s.total)} 封 · {count(s.unreadable)} 封读不到<br/>
          {s.total ? '最近一封 '+stamp(s.latest) : s.note || '“邮件”App 里还没同步下来'}
        </>:<>
          已读 {count(s.indexed)} 份{s.missing>0?` · 排除 ${count(s.missing)} 项`:''}
          {s.issues?.length ? <small> · {s.issues.map(i=>i.state==='missing'?'缺少来源表':'未能同步').filter((v,i,a)=>a.indexOf(v)===i).join('、')}</small> : null}
        </>}</span>
      </div>)}
    </div>
  </section>;
}

const home:AtlasFocus={view:'overview'};
export const AtlasPanel = memo(function AtlasPanel({version,command}:{version?:string;command?:AtlasFocus}) {
  const [data,setData]=useState<AnalyticsSnapshot|null>();
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [navigation,setNavigation]=useState<AtlasFocus>(command || home);
  const scroll=useRef<HTMLDivElement>(null);
  const refresh=useCallback(()=>setAttempt(n=>n+1),[]);
  const go=useCallback((f:AtlasFocus)=>{
    setNavigation(f);
    scroll.current?.querySelector('.atlas-explorer')?.scrollIntoView({block:'nearest'});
  },[]);
  useEffect(()=>{
    if (command) {
      setNavigation(command);
      if (scroll.current && command.view==='overview') scroll.current.scrollTop=0;
    }
  },[command]);
  useEffect(()=>{
    if (command && command.view!=='overview' && data)
      scroll.current?.querySelector('.atlas-explorer')?.scrollIntoView({block:'nearest'});
  },[command,!!data]);
  useEffect(()=>{
    const cancel=new AbortController();
    setFailed(false);
    fetch('/api/analytics',{signal:cancel.signal,cache:'no-store'}).then(async r=>{
      if (!r.ok) throw Error();
      const result=await r.json();
      if (!cancel.signal.aborted) setData(result.analytics || null);
    }).catch(()=>{if (!cancel.signal.aborted) setFailed(true);});
    return ()=>cancel.abort();
  },[version,attempt]);
  return <div className="atlas-scroll" ref={scroll}>
    {failed && <p className="atlas-feedback" role="alert">无法读取最新快照。<button className="glass-flat" onClick={refresh}>重试</button></p>}
    {!data && !failed && <p className="atlas-feedback" role="status">{data===null?'还没有分析快照，资料同步完成后会显示在这里。':'正在读取同步快照…'}</p>}
    {data && <div className="atlas-frame">
      <div className="atlas-upper">
        <AtlasExplorer data={data} navigation={navigation} refresh={refresh}/>
      </div>
      <div className="atlas-content">
      <Missing key={data.generatedAt} data={data} refresh={refresh}/>
      <div className="atlas-section-title"><h3>课程与项目</h3><span>按收录资料分组，重复内容只计一份</span><AsOf at={data.generatedAt}/></div>
      <div className="atlas-courses">
        {data.courses.map(c=><CourseTile key={c.id} course={c} go={go}/>)}
        {!data.courses.length && <p>暂无可归类的文件。</p>}
      </div>
      <Sources data={data}/>
      </div>
    </div>}
  </div>;
});
