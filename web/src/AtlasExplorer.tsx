import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AnalyticsSnapshot, AtlasFocus, AtlasHit, AtlasNode } from './types';
import { PAGE, count, stamp, useBranch, useMedia } from './atlas';
import { StarMap } from './StarMap';
import { rt } from './rt';

const emptyTrail:Record<string,AtlasNode> = {};
const noHits:AtlasHit[]=[];
const home:AtlasFocus = {view:'overview'};

function FileActions({node,local,mobile,back,used}:{node:AtlasNode;local:boolean;mobile:boolean;back:()=>void;used:()=>void}) {
  const [note,setNote]=useState('');
  const [ask,setAsk]=useState(false);
  const [question,setQuestion]=useState('');
  const open=async (action:'open'|'reveal')=>{
    setNote('');
    try {
      const response=await fetch(`/api/analytics/${encodeURIComponent(node.id)}/${action}`,{method:'POST'});
      if (!response.ok) throw Error();
      used();
      setNote(action==='open'?'已请求在本机打开。':'已请求在访达中显示。');
    } catch { setNote('无法访问，请在本机确认文件仍在可用目录内。'); }
  };
  return <div className="atlas-file">
    {mobile && <button className="atlas-back glass-flat" onClick={back}>‹ 返回文件</button>}
    <h4>{node.name}</h4>
    <p>{node.format} · {count(node.chunks)} 个按字查的小段</p>
    <p>更新于 {stamp(node.updatedAt)}</p>
    {window.jarvisSample ? <p>这是演示数据，文件只显示索引信息。</p> : node.localFile===false ? <p>这是索引记录，可直接提问。</p> : local ? <div className="atlas-actions">
      <button className="glass-flat" onClick={()=>open('open')}>打开</button>
      <button className="glass-flat" onClick={()=>open('reveal')}>在访达里看</button>
    </div> : <p>打开文件和在访达里查看仅限本机。</p>}
    {window.jarvisSample ? null : !ask ? <button className="atlas-ask glass-flat" onClick={()=>{setAsk(true);setNote('');}}>拿这份问贾维斯</button> :
      <form onSubmit={e=>{
        e.preventDefault();
        if (!rt.connected) {setNote('连接已断开，请稍后重试。');return;}
        rt.unlock();
        rt.send({t:'text',text:question.trim() || '概括我选中这份资料的要点',fileId:node.id});
        setAsk(false);setQuestion('');setNote('已附上这份资料。');
      }}>
        <input autoFocus aria-label="针对这份文件提问" value={question} placeholder="概括这份资料的要点" onChange={e=>setQuestion(e.target.value)}/>
        <button className="atlas-ask glass-flat" type="submit">提问</button>
      </form>}
    {note && <p role="status">{note}</p>}
  </div>;
}

export function AtlasExplorer({data,navigation,refresh}:{data:AnalyticsSnapshot;navigation:AtlasFocus;refresh:()=>void}) {
  const mobile=useMedia('(width < 820px)') || rt.hud || !data.stars;
  const pageSize=mobile?PAGE:48;
  const [nav,setNav]=useState(navigation);
  const [offset,setOffset]=useState(0);
  const [file,setFile]=useState<AtlasNode>();
  const [opened,setOpened]=useState<string[]>([]);
  const [pulse,setPulse]=useState<{kind:'查到'|'新收录';hits:AtlasHit[]}|null>(null);

  const previous=useRef(data.generatedAt);
  const go=useCallback((next:AtlasFocus)=>{
    setFile(undefined);
    setNav(next);
    setOffset(Math.floor((next.position || 0)/pageSize)*pageSize);
  },[pageSize]);
  // A narrower window changes the page length, not the user's destination.
  // Re-open only for an actual navigation command. Preserve a picked file and
  // center its parent page on the same immutable topic offset.
  const previousLayout=useRef<{navigation:AtlasFocus;pageSize:number}|undefined>(undefined);
  useLayoutEffect(()=>{
    const prior=previousLayout.current;
    previousLayout.current={navigation,pageSize};
    if (prior?.navigation!==navigation) { go(navigation);return; }
    if (prior.pageSize===pageSize) return;
    const anchored=nav.view!=='filter' && file?.parent && file.course ? file : undefined;
    if (mobile && anchored) setNav({view:'topic',course:anchored.course,topic:anchored.parent});
    setOffset(start=>Math.floor((anchored?.position ?? start)/pageSize)*pageSize);
  },[navigation,pageSize,go,mobile,file,nav.view]);
  useEffect(()=>{
    if (previous.current===data.generatedAt) return;
    previous.current=data.generatedAt;
    setFile(undefined);
    setOffset(0);
    if (!data.arrivals.length || pulse?.kind==='查到' || nav.view==='filter') return;
    setPulse({kind:'新收录',hits:data.arrivals});
    if (!mobile) go(home);
  },[data,mobile,go]);
  useEffect(()=>rt.on(m=>{
    if (m.t==='user' && !m.localAction) {setOpened([]);setPulse(null);if (nav.view==='filter') go(home);}
    if (m.t!=='analytics_hits' || !m.hits?.length) return;
    const hits:AtlasHit[]=m.hits;
    setPulse({kind:'查到',hits});
    const first=hits[0];
    go(mobile?{view:'topic',...first}:home);
    document.querySelector('.atlas-scroll')?.scrollTo({top:0});
  }),[go,mobile,nav.view]);
  useEffect(()=>{
    if (pulse?.kind!=='新收录') return;
    const id=window.setTimeout(()=>setPulse(null),900);
    return ()=>clearTimeout(id);
  },[pulse]);

  const reset=useCallback((f:AtlasFocus)=>{setOpened([]);setPulse(null);go(f);},[go]);
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if (e.key!=='Escape' || document.querySelector('.board-inset')) return;
      const back=document.querySelector<HTMLButtonElement>('.sky-foot [data-reset-map]');
      const recent=document.querySelector<HTMLButtonElement>('.sky-recent[aria-pressed="true"]');
      if (nav.view!=='overview' || pulse || file || back || recent) {
        e.preventDefault();e.stopPropagation();
        if (file) { setFile(undefined); if (pulse || nav.view==='filter') reset(home); return; }
        if (nav.view==='topic') { reset({view:'course',course:nav.course}); return; }
        if (recent) { recent.click();return; }
        if (back) back.click();else reset(home);
      }
    };
    window.addEventListener('keydown',onKey,true);
    return ()=>window.removeEventListener('keydown',onKey,true);
  },[nav,pulse,file,reset]);
  const course=data.courses.find(c=>c.id===nav.course);
  const filter=nav.view==='filter', recent=nav.view==='recent';
  const parent=filter ? undefined : nav.topic || (mobile && course?.files ? course.id : undefined);
  const params:Record<string,string>={offset:String(offset),limit:String(pageSize)};
  if (filter) { params.term=nav.term!;params.kind=nav.kind!; }
  if (parent) params.parent=parent;
  const page=useBranch<AtlasNode>(data.generatedAt,filter||parent?params:null,refresh);
  const trail=page?.data?.trail || emptyTrail;
  const topic=nav.topic ? trail[nav.topic] || course?.topics.find(t=>t.id===nav.topic) : undefined;

  const all=useMemo(()=>data.courses.filter(c=>c.files).map(c=>({
    id:c.id,name:c.name,updatedAt:c.updatedAt,type:'course' as const,chunks:c.chunks,count:c.files,
  })),[data]);
  const rows=useMemo<AtlasNode[]>(()=>{
    if (!parent && !filter) return course && !course.files ? [] : all.slice(offset,offset+pageSize);
    return page?.data?.items || [];
  },[page,parent,filter,offset,all,course,pageSize]);
  const total=parent || filter ? page?.data?.total || 0 : all.length;
  const pick=useCallback((n:AtlasNode)=>{
    if (n.type==='file') setFile(n);
    else go(n.type==='topic'?{view:'topic',course:n.course,topic:n.id}:{view:'course',course:n.id});
  },[go]);

  const highlights=useMemo(()=>{
    const hits:AtlasHit[]=pulse?.kind==='查到'?pulse.hits:filter?
      rows.slice(0,10).map(n=>({course:n.course!,topic:n.parent!,file:n.id,position:n.position})):noHits;
    return opened.length?hits.map(h=>opened.includes(h.file)?{...h,used:true}:h):hits;
  },[pulse,filter,rows,opened]);
  const high=new Set(highlights.flatMap(h=>[h.file,h.topic,h.course]));
  const selected=file && data.stars?.find(g=>g.id===file.course);
  const topicName=selected?.topics.find(t=>t.id===file?.parent)?.name;
  const heading=selected&&topicName ? selected.name+' · '+topicName : filter?`${nav.term} · ${nav.kind}${page?.data?'，共 '+count(total)+' 份':''}` :
    recent?data.recent.length ? `近 ${data.recentDays} 天，${data.recent[0].name} 的发言片段最多` : `近 ${data.recentDays} 天暂无可归类的对话` :
    topic ? `${topic.name} · ${count(topic.count)} 份` :
    course ? `${course.name} 有 ${count(course.files)} 份资料` :
    all.length ? `${all[0].name} 最多，共 ${count(all[0].count)} 份` : '暂无可展开的文件';
  const inspect=mobile || !!nav.topic || filter || !!file;
  return <article className={mobile?'atlas-box atlas-explorer':'atlas-explorer'}>
    {(mobile || recent) && <>
    <div className="atlas-heading"><span>{mobile?'资料目录':'资料星图'}</span><time className="atlas-asof" dateTime={data.generatedAt}>截至 {stamp(data.generatedAt)}</time></div>
    <h3>{heading}</h3>
    {mobile && <p>{count(data.totals.files)} 份资料 · 按字查 {count(data.totals.ftsChunks)} 段 · 向量 {count(data.totals.vectorChunks)} 段</p>}
    {recent && !!data.recent.length && <div className="atlas-recent">
      <span>本人发言片段</span>{data.recent.slice(0,4).map(r=><b key={r.name}>{r.name} · {count(r.n)}</b>)}
    </div>}
    <div className="atlas-trail">
      {nav.view==='overview' ? <span>{mobile?'点课程查看主题和文件':'点节点展开，拖动平移，滚轮缩放'}</span> :
        <button className={mobile?'glass-flat':'glass'} onClick={()=>reset(home)}>‹ 全部资料</button>}
      {course && !filter && <button className={mobile?'glass-flat':'glass'} onClick={()=>go({view:'course',course:course.id})}>{course.name}</button>}
      {topic && !filter && <span>{topic.name}</span>}
      {pulse && <b role="status">{pulse.kind} {count(pulse.kind==='新收录'?data.arrivalCount:pulse.hits.length)} 份</b>}
    </div>
    </>}
    <div className="atlas-workspace" data-inspect={inspect||undefined}>
      {!mobile && <StarMap data={data} selected={file} course={filter?undefined:course?.id} hits={highlights}
        arrival={pulse?.kind==='新收录'} go={reset} pick={pick} refresh={refresh}/>}
      {inspect && <div className="atlas-inspector">
        {!mobile && <div className="atlas-trail">
          {file ? <button className="glass" onClick={()=>setFile(undefined)}>{parent||filter?'‹ 返回文件':'‹ 返回星图'}</button> :
            <button className="glass" onClick={()=>reset(home)}>‹ 全部资料</button>}
          <b>{heading}</b>
        </div>}
        {file ? <FileActions mobile={mobile} key={file.id} node={file} local={data.local} back={()=>setFile(undefined)} used={()=>setOpened(ids=>ids.includes(file.id)?ids:[...ids,file.id])}/> : <>
          <div className="atlas-list-heading"><b>{filter||nav.topic?'文件':course?'主题':'课程与项目'}</b><span>按字查的小段</span></div>
          {(parent||filter) && !page ? <p>正在读取…</p> : page?.error ? <p role="alert">读不到这一组，<button onClick={()=>go(home)}>返回总览</button></p> :
          !rows.length ? <p>{filter?'没有匹配的文件。':'暂无本地资料。'}</p> :
          <ul key={offset} className="atlas-nodes">
            {rows.map(n=><li key={n.id}><button data-hit={high.has(n.id)||undefined} onClick={()=>pick(n)}>
              <span>{n.name}{n.type!=='file' && <small>{count(n.count)} 份</small>}
                {filter && <small>{data.courses.find(c=>c.id===n.course)?.name} · {trail[n.parent!]?.name}</small>}</span>
              <b>{count(n.chunks)}</b><i aria-hidden>›</i>
            </button></li>)}
          </ul>}
          {total>pageSize && <div className="atlas-pages">
            <button className="glass-flat" disabled={!offset} onClick={()=>{setOffset(offset-pageSize);}}>上一页</button>
            <span>{1+offset/pageSize} / {Math.ceil(total/pageSize)}</span>
            <button className="glass-flat" disabled={offset+pageSize>=total} onClick={()=>{setOffset(offset+pageSize);}}>下一页</button>
          </div>}
        </>}
      </div>}
    </div>
  </article>;
}
