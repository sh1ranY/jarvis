import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { stamp, useMedia } from './atlas';
import { md } from './cards';
import { rt } from './rt';

type Entry={id:string;name:string;type:string;updated:string;aliases:string[];now:string;links:string[];refs:number;newer:number};
type Source={title:string;kind:string;date:string};
type Page=Pick<Entry,'id'|'name'|'type'|'updated'> & {markdown:string;refs:Record<string,Source>;newer:Source[];back:string[]};
type Go=(id:string)=>void;
const groups=['课程','项目','人','事务','关于他'];
const types:Record<string,string>={course:'课程',project:'项目',person:'人',task:'事务',affair:'事务',matter:'事务',self:'关于他',about:'关于他',profile:'关于他'};
const kind=(p:Entry|Page)=>Object.hasOwn(types,p.type)?types[p.type]:p.type;
const date=(at:string)=>md(stamp(at));
const fresh=(n:number)=>`写好之后又来了 ${n} 份资料`;

function useWiki<T>(path:string,key:string) {
  const [data,set]=useState<T|null>();
  const [attempt,retry]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    fetch('/api/wiki'+path,{signal:c.signal,cache:'no-store'}).then(async r=>{
      const json=await r.json();
      if (!c.signal.aborted) set(r.ok && json.ok ? json[key]??null : null);
    }).catch(()=>{if (!c.signal.aborted) set(null);});
    return ()=>c.abort();
  },[path,attempt]);
  return [data,data===null?<button className="glass-flat" onClick={()=>retry(attempt+1)}>没读到，点一下再试</button>:<p>正在读取…</p>] as const;
}

export function Wiki({command,close}:{command?:{page?:string};close:()=>void}) {
  const [pages,status]=useWiki<Entry[]>('','pages');
  const [id,go]=useState(command?.page);
  const [q,search]=useState('');
  const [local,setLocal]=useState(false);
  const narrow=useMedia('(width < 820px)') || rt.hud;
  const index=useRef<HTMLDivElement>(null);
  useEffect(()=>{if (command) {go(command.page);search('');}},[command]);
  useEffect(()=>{
    fetch('/api/devices',{cache:'no-store'}).then(async r=>setLocal(r.ok && Array.isArray((await r.json()).devices))).catch(()=>{});
  },[]);
  // 末页多留不到一项的空间，让最后一次吸附也能对齐搜索框。
  useLayoutEffect(()=>{
    const list=index.current?.querySelector<HTMLElement>(':scope > div');
    if (!list) return;
    const rows=Array.from(list.querySelectorAll('h3,button'));
    const measure=()=>{
      const origin=list.getBoundingClientRect().top-list.scrollTop;
      const bounds=rows.map(row=>{
        const rect=row.getBoundingClientRect();
        return {top:rect.top-origin,bottom:rect.bottom-origin};
      });
      const css=getComputedStyle(list);
      const start=parseFloat(css.scrollPaddingTop);
      const max=(bounds.at(-1)?.bottom??0)+parseFloat(css.paddingBottom)-list.clientHeight;
      const snap=bounds.find(r=>r.top-start>=max-.5);
      const extra=max>0 && snap?Math.max(0,snap.top-start-max):0;
      list.style.setProperty('--snap-extra',extra+'px');
    };
    measure();
    const resize=new ResizeObserver(measure);
    resize.observe(list);
    return ()=>resize.disconnect();
  },[pages,q,id,narrow]);
  useEffect(()=>{
    index.current?.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
  },[id,pages,narrow]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if (e.isComposing || document.querySelector('.board-inset')) return;
      if (e.key==='Escape') {
        e.preventDefault();e.stopPropagation();
        if (id) go(undefined); else close();
      }
      if (!index.current || !['ArrowDown','ArrowUp'].includes(e.key)) return;
      const rows=Array.from(index.current.querySelectorAll('button'));
      const i=rows.findIndex(b=>b===document.activeElement);
      e.preventDefault();
      const target=rows[i<0?0:Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1)))];
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'nearest'});
    };
    window.addEventListener('keydown',key,true);
    return ()=>window.removeEventListener('keydown',key,true);
  },[id,close]);
  if (!pages?.length) return <div className="atlas-feedback wiki-feedback">{pages?'还没有写好的页面':status}</div>;
  const visible=pages.filter(p=>[p.name,...p.aliases,p.now].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  return <div className="wiki">
    {(!narrow || !id) && <div className="wiki-index" ref={index}>
      <header className="glass"><input aria-label="搜索 Wiki" placeholder="搜索名字、别名或近况" value={q} onChange={e=>search(e.target.value)}
        onKeyDown={e=>{if (e.key==='Enter' && !e.nativeEvent.isComposing) index.current?.querySelector('button')?.click();}}/></header>
      <div>{groups.map(g=>{
        const rows=visible.filter(p=>kind(p)===g);
        return !!rows.length && <section key={g}><h3>{g}</h3>{rows.map(p=>
          <button key={p.id} aria-current={id===p.id?'page':undefined} onClick={()=>go(p.id)}>
            <span>{p.name}{p.newer>0 && <i title={fresh(p.newer)} aria-label={fresh(p.newer)}/>}</span>
            <small>更新到 {date(p.updated)}</small>
          </button>)}</section>;
      })}{!visible.length && <p>没有匹配的页面</p>}</div>
    </div>}
    {id && narrow && <button className="wiki-back glass" onClick={()=>go(undefined)}>‹ 返回目录</button>}
    {id ? <div className="wiki-body" key={id}>
      <Reader id={id} pages={pages} go={go} local={local}/>
    </div> : !narrow && <Graph pages={pages} go={go}/>}
  </div>;
}

function Graph({pages,go}:{pages:Entry[];go:Go}) {
  type Active=Entry & {left:number;top:number};
  const [pointer,point]=useState<Active>();
  const [focus,setFocus]=useState<Active>();
  const hover=pointer??focus;
  const map=useRef<HTMLDivElement>(null);
  const [{width,height},resize]=useState({width:0,height:0});
  useEffect(()=>{
    const observer=new ResizeObserver(([e])=>resize(e.contentRect));
    observer.observe(map.current!);
    return ()=>observer.disconnect();
  },[]);
  const entries=pages.slice(0,80);
  const step=2*Math.PI/(entries.length+groups.length);
  let angle=-Math.PI/2;
  const xy=(a:number,r:number)=>({x:320+r*Math.cos(a),y:320+r*Math.sin(a)});
  const arcs=groups.map(g=>{
    const list=entries.filter(p=>kind(p)===g).sort((a,b)=>a.id.localeCompare(b.id));
    const start=angle;
    angle+=step*(list.length+1);
    return {g,label:xy((start+angle)/2,282),start:xy(start+step*.25,252),end:xy(angle-step*.25,252),
      large:angle-start-step*.5>Math.PI?1:0,
      nodes:list.map((p,i)=>({...p,...xy(start+step*(i+1),[221,166,205,143][i%4])}))};
  });
  const nodes=arcs.flatMap(a=>a.nodes);
  const linked=(a:Entry,b:Entry)=>a.links.includes(b.id)||b.links.includes(a.id);
  const scale=Math.min(width,height)/640;
  const near=(p:Entry)=>!hover||hover.id===p.id||linked(hover,p);
  const box=({x,y}:{x:number;y:number},w:number)=>({
    x:width/2+(x-320)*scale-w/2,y:height/2+(y-320)*scale,w
  });
  const radius=(p:Entry)=>4+Math.min(8,Math.sqrt(p.refs));
  const gap=(p:Entry)=>Math.ceil((radius(p)+4)*scale)+5;
  const wide=(s:string)=>[...s].reduce((n,c)=>n+(c===' '?4:/[A-Z]/.test(c)?9:/[!-~]/.test(c)?7.5:12.5),0);
  const taken=[...nodes.map(p=>({...box(p,2*gap(p)),h:gap(p)})),...arcs.map(a=>({...box(a.label,56),h:12}))];
  const labels=width>=700 && nodes.filter(near).sort((a,b)=>b.refs-a.refs).map(p=>{
    let name=p.name;
    if (wide(name)>190) name=name.split(/（| 与 /)[0];
    if (wide(name)>190) {
      const full=name;
      while (wide(name)>177) name=name.slice(0,-1);
      if (/[!-~]$/.test(name) && /[!-~]/.test(full[name.length])) name=name.replace(/[!-~]+$/,'')||name;
      name=name.replace(/[\s和与]+$/,'')+'…';
    }
    const w=wide(name),center=box(p,0);
    const x=Math.max(0,Math.min(width-w,center.x+(p.x<320?-w-gap(p):gap(p))));
    const free=(y:number)=>y>=8 && y<=height-8 && !taken.some(t=>
      Math.abs(t.y-y)<t.h+8 && x<t.x+t.w && t.x<x+w);
    let y=center.y;
    if (!free(y)) {
      if (!hover) return null;
      for (let d=10;d<height;d+=10) {
        if (free(y-d)) {y-=d;break;}
        if (free(y+d)) {y+=d;break;}
      }
    }
    if (!free(y)) return null;
    taken.push({x,y,w,h:10});
    return <span key={p.id} data-label={p.id} style={{left:x,top:y,width:w,textAlign:p.x<320?'right':'left'}}>{name}</span>;
  });
  function active(p:Entry,el:SVGGElement) {
    const r=el.getBoundingClientRect(),area=map.current!.getBoundingClientRect();
    const right=r.right-area.left+8,left=r.left-area.left-288;
    return {...p,now:p.now.replace(/〔[^〕]*〕/g,''),left:right+280<=area.width?right:Math.max(0,left),
      top:Math.max(0,Math.min(area.height-90,r.top-area.top))};
  }
  return <div className="wiki-map" ref={map}>
    <svg viewBox="0 0 640 640" aria-label="页面关系图">
      {[85,160,230].map(r=><circle key={r} cx="320" cy="320" r={r} stroke="var(--line)" fill="none" strokeDasharray="2 5"/>)}
      {arcs.map(({g,label,start,end,large,nodes})=>!!nodes.length && <g key={g}>
        <path d={`M${start.x} ${start.y} A252 252 0 ${large} 1 ${end.x} ${end.y}`} stroke="var(--line-strong)" fill="none" strokeWidth="3"/>
        <text {...label} textAnchor="middle" dominantBaseline="central" fill="var(--text-2)">{g}</text>
      </g>)}
      {nodes.map((a,i)=>nodes.slice(i+1).filter(b=>linked(a,b)).map(b=>{
        const on=hover===undefined?false:[a.id,b.id].includes(hover.id);
        return <line key={a.id+'-'+b.id} x1={a.x} x2={b.x} y1={a.y} y2={b.y}
          stroke={on?'var(--jarvis)':'var(--you)'} opacity={on ? .85 : hover ? .015 : .065}/>;
      }))}
      {nodes.map(p=>{
        const r=radius(p);
        return <g key={p.id} data-page={p.id} transform={`translate(${p.x} ${p.y})`}
          opacity={near(p)?1:.18} tabIndex={0} role="button" aria-label={p.name}
          onFocus={e=>{point(undefined);setFocus(active(p,e.currentTarget));}} onBlur={()=>setFocus(undefined)}
          onKeyDown={e=>{if (e.key==='Enter'||e.key===' ') {e.preventDefault();go(p.id);}}}
          onPointerEnter={e=>point(active(p,e.currentTarget))} onPointerLeave={()=>point(undefined)} onClick={()=>go(p.id)}>
          <circle r="16" fill="transparent"/>
          <circle r={r+4} fill="currentColor" opacity=".13"/>
          <circle r={r} fill="currentColor"/>
        </g>;
      })}
    </svg>
    {labels}
    {hover && <div className="glass" data-thick role="tooltip" style={{left:hover.left,top:hover.top}}><b>{hover.name}</b><div>{hover.now}</div></div>}
  </div>;
}

function Reader({id,pages,go,local}:{id:string;pages:Entry[];go:Go;local:boolean}) {
  const [page,status]=useWiki<Page>('/page/'+encodeURIComponent(id),'page');
  const [more,expand]=useState(false);
  const [error,report]=useState('');
  const [tip,show]=useState<{source:Source;x:number;y:number;above:boolean}>();
  useEffect(()=>{
    const hide=()=>show(undefined);
    document.addEventListener('scroll',hide,true);
    return ()=>document.removeEventListener('scroll',hide,true);
  },[]);
  if (!page) return status;
  const {refs,markdown,newer,back}=page;
  async function open(n:string,alt:boolean) {
    report('');
    try {
      const r=await fetch('/api/wiki/ref/'+encodeURIComponent(id)+'/'+n+'/'+(alt?'reveal':'open'),{method:'POST'});
      if (!r.ok || !(await r.json()).ok) throw Error();
    } catch { report('无法打开这份资料'); }
  }
  function cite(n:string) {
    const source=refs[n];
    if (!source) return '〔'+n+'〕';
    const display=(el:HTMLElement)=>{
      const r=el.getBoundingClientRect();
      show({source,x:Math.max(8,Math.min(innerWidth-288,r.left)),above:r.top>innerHeight/2,y:r.top>innerHeight/2?r.top-4:r.bottom+4});
    };
    const props={className:'wiki-ref','aria-label':n+' '+source.title+' '+source.kind+' '+source.date,
      onFocus:(e:React.FocusEvent<HTMLElement>)=>display(e.currentTarget),onBlur:()=>show(undefined),
      onMouseEnter:(e:React.MouseEvent<HTMLElement>)=>display(e.currentTarget),onMouseLeave:()=>show(undefined)};
    return local ? <button {...props} onClick={e=>open(n,e.altKey)}>{n}</button> : <span {...props} tabIndex={0}>{n}</span>;
  }
  const link=(p:Entry,label=p.name,action=false)=><button className={action?'wiki-link glass-flat':'wiki-link'} key={p.id} onClick={()=>go(p.id)}>{label}</button>;
  const lookup=(name:string)=>pages.find(p=>p.name===name||p.aliases.includes(name)||p.id===name);
  function inline(line:string):React.ReactNode {
    return line.split(/(`[^`]+`|\*\*.+?\*\*|\*[^*]+\*|(?<!\w)_[^_]+_(?!\w)|\[\[.+?\]\]|(?:〔[A-Za-z]+\d+〕)+[。，！？；：、,.!?;:]*)/g).map((t,i)=>{
      if (!(i%2)) return t;
      if (t.startsWith('**')) return <strong key={i}>{inline(t.slice(2,-2))}</strong>;
      if (t.startsWith('*')||t.startsWith('_')) return <em key={i}>{inline(t.slice(1,-1))}</em>;
      if (t.startsWith('`')) return <code key={i}>{t.slice(1,-1).split(/(?<=[/_-])/).map((part,j)=>
        <span key={j}>{j>0 && <wbr/>}{part}</span>)}</code>;
      if (t.startsWith('[[')) {
        const name=t.slice(2,-2),p=lookup(name);
        return p?<span key={i}>{link(p,name)}</span>:name;
      }
      const parts=t.slice(1).split('〕'),end=parts.pop();
      return <span className="wiki-refs" key={i}>{parts.map((n,j)=>
        <span key={j}>{cite(n.replace('〔',''))}{j===parts.length-1 && end}</span>)}</span>;
    });
  }
  const sections:{title:string;lines:string[]}[]=[];
  for (const line of markdown.split(/\r?\n/)) {
    const title=line.match(/^#{1,6}\s+(.+?)\s*$/)?.[1];
    if (title) {
      if (title!==page.name) sections.push({title,lines:[]});
    } else if (line.trim()) {
      if (!sections.length) sections.push({title:'现在',lines:[]});
      sections.at(-1)!.lines.push(line);
    }
  }
  const links=pages.find(x=>x.id===id)?.links || [];
  const clean=(s:string)=>s.trim().replace(/^(?:[-*+]|\d+[.)])\s+/,'');
  const related=sections.filter(s=>s.title==='相关').flatMap(s=>s.lines).map(line=>{
    const text=clean(line).replace(/〔[A-Za-z]+\d+〕/g,'').trim();
    const [,name='',why=text]=text.match(/^\[\[(.+?)\]\]\s*(.*)$/)||[];
    return {p:lookup(name),name,why};
  });
  if (!related.length) for (const p of pages) if (links.includes(p.id)) related.push({p,name:p.name,why:''});
  const incoming=pages.filter(p=>back.includes(p.id) && !related.some(r=>r.p===p));
  return <article>
    <h1>{page.name}</h1>
    <div className="wiki-meta">{kind(page)} · 更新到 {date(page.updated)} · {Object.keys(refs).length} 处出处</div>
    {!!newer.length && <details><summary>{fresh(newer.length)}</summary>{newer.map((s,i)=><p key={i}>{s.title} · {s.date}</p>)}</details>}
    {error && <div role="alert">{error}</div>}
    {sections.filter(s=>s.title!=='相关').map(({title,lines},i)=>{
      const now=title==='现在',timeline=title==='时间线';
      const events=timeline?lines.map(line=>{
        const [,day='',body='']=clean(line).match(/^(?:\*\*)?(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)?(?:\*\*)?[\s：:—·-]*(.*)$/)!;
        return {day,body};
      }).sort((a,b)=>b.day.localeCompare(a.day,'zh',{numeric:true})):[];
      return <section key={i} className={now?lines.join('').length>120?'wiki-now wiki-long':'wiki-now':title==='没定的和对不上的'?'wiki-warn':''}>
        {!now && <h4>{inline(title)}</h4>}
        {timeline ? <>
          {events.slice(0,more?undefined:12).map(({day,body},j)=><div className="wiki-event" key={j}><time>{day}</time><div>{inline(body)}</div></div>)}
          {!more && events.length>12 && <button className="wiki-link glass-flat" onClick={()=>expand(true)}>再看 {events.length-12} 条</button>}
        </> : lines.map((line,j)=><p key={j} className={/^\s/.test(line)?'wiki-indent':undefined}>{inline(now && !j?clean(line).replace(/^\*{0,2}(?:现在|Now)\*{0,2}[:：]\s*/,''):clean(line))}</p>)}
      </section>;
    })}
    {(related.length>0 || incoming.length>0 || sections.some(s=>s.title==='相关')) && <section className="wiki-related">
      <h4>相关</h4>
      {related.map(({p,name,why},i)=><div className="wiki-relation" key={i}>
        {p?link(p,name,true):name}<span>{inline(why)}</span>
      </div>)}
      {!!incoming.length && <div>也提到这一页的　{incoming.map(p=>link(p,p.name,true))}</div>}
    </section>}
    {tip && createPortal(<div className="wiki-tip glass" data-thick role="tooltip" style={{left:tip.x,top:tip.y,transform:tip.above?'translateY(-100%)':'none'}}>
      <b>{tip.source.title}</b><div>{tip.source.kind} · {tip.source.date}</div>
    </div>, document.querySelector('.board')!)}
  </article>;
}
