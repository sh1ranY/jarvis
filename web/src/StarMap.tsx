import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AnalyticsSnapshot, AtlasFocus, AtlasHit, AtlasNode } from './types';
import { count, stamp, useBranch, useMedia } from './atlas';

const turn=Math.PI*2;
const home:AtlasFocus={view:'overview'};
const initial={x:0,y:0,z:1};
const radius=(days:number)=>.29+.71*Math.min(1,Math.log1p(days)/Math.log(421));
function spans(weights:number[],start=0,end=turn,gap=.035) {
  const total=weights.reduce((a,b)=>a+b,0);
  let a=start+gap/2;
  return weights.map(w=>{
    const lo=a, hi=a+w/total*(end-start-gap*weights.length);
    a=hi+gap;
    return {lo,hi,mid:(lo+hi)/2};
  });
}
function layout(data:AnalyticsSnapshot,course?:string) {
  const groups=data.stars, now=Date.parse(data.generatedAt)/60000;
  const size=(g:typeof groups[number])=>g.topics.reduce((n,t)=>n+t.points.length,0);
  const outer=spans(groups.map(g=>Math.sqrt(size(g))));
  const sectors=[];
  let seed=17;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  for (const [i,g] of groups.entries()) {
    const slice=outer[i], weights=g.topics.map(t=>t.points.length);
    const boost=course?Math.min(1.65,Math.max(.2,Math.sqrt(1300/size(g)))):0;
    const narrow=spans(weights,slice.lo,slice.hi,0);
    const wide=spans(weights.map(Math.sqrt));
    const topics=g.topics.map((t,j)=>{
      const points=t.points.map(([time,chunks,fresh],position)=>{
        const days=time?Math.max(0,(now-time)/1440):200;
        const u=rand(), a=narrow[j].lo+(narrow[j].hi-narrow[j].lo)*u;
        const b=wide[j].lo+(wide[j].hi-wide[j].lo)*u;
        const r=Math.max(.26,radius(days)+(rand()+rand()-1)*.067);
        return {topic:t.id,position,days,a,b,r,fresh,s:Math.min(3,.55+Math.log1p(chunks)*.36)*(1+boost*.62),
          alpha:Math.min(1,(days<7?.96:days<30?.7:days<120?.46:.31)+boost*.14)};
      });
      return {...wide[j],id:t.id,name:t.name,course:g.id,points};
    });
    if (!course) sectors.push({...slice,id:g.id,name:g.name,course:g.id,points:topics.flatMap(t=>t.points)});
    else if (course===g.id) sectors.push(...topics);
  }
  return sectors;
}
type Props={data:AnalyticsSnapshot;course?:string;hits:AtlasHit[];arrival:boolean;go:(f:AtlasFocus)=>void;
  pick:(n:AtlasNode)=>void;refresh:()=>void};
export function StarMap({data,course,hits,arrival,go,pick,refresh}:Props) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const [size,setSize]=useState({w:0,h:0,d:1,control:32});
  const [view,setView]=useState(initial);
  // Coalesce wheel and drag events too. No recurring timer while at rest.
  const pending=useRef(initial);
  const timerId=useRef(0);
  const move=(next:typeof initial)=>{
    pending.current=next;
    if (!timerId.current) timerId.current=window.setTimeout(()=>{
      timerId.current=0;setView(pending.current);
    },67);
  };
  const reset=()=>{
    clearTimeout(timerId.current);timerId.current=0;
    pending.current=initial;setView(initial);setHover(undefined);
  };
  const drag=useRef<{x:number;y:number;before:typeof initial}|undefined>(undefined);
  const [hover,setHover]=useState<{topic:string;position:number;x:number;y:number}>();
  const [theme,setTheme]=useState(0);
  const darkSystem=useMedia('(prefers-color-scheme: dark)');
  const reduce=useMedia('(prefers-reduced-motion: reduce)');
  const sectors=useMemo(()=>layout(data,course),[data,course]);
  const active=data.courses.find(c=>c.id===course);
  const {w,h,d}=size;
  const reserve=hits.length && w<1150 ? Math.min(230,w*.21)+16 : 0;
  const cx=(w-reserve)/2+view.x,cy=h/2+view.y,R=Math.min((w-reserve-212)/2.2,(h-105)/2.2)*view.z;
  const files=useBranch<AtlasNode>(data.generatedAt,hits.length?{files:hits.map(h=>h.file).join(',')}:null,refresh);
  const tip=useBranch<AtlasNode>(data.generatedAt,hover?{parent:hover.topic,offset:String(hover.position),limit:'1'}:null,refresh)?.data?.items[0];
  const prior=useRef(course);
  useLayoutEffect(()=>{
    const el=canvas.current!;
    const measure=()=>setSize({w:el.clientWidth,h:el.clientHeight,d:window.devicePixelRatio||1,control:parseFloat(getComputedStyle(el).getPropertyValue("--control"))});
    const resize=new ResizeObserver(measure);
    resize.observe(el);measure();
    const observer=new MutationObserver(()=>setTheme(t=>t+1));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();setHover(undefined);
      const rect=el.getBoundingClientRect();
      const v=pending.current;
      const z=Math.max(.75,Math.min(6,v.z*Math.exp(-e.deltaY*.002)));
      move({z,x:v.x+(e.clientX-rect.left-(rect.width-reserve)/2-v.x)*(1-z/v.z),
          y:v.y+(e.clientY-rect.top-rect.height/2-v.y)*(1-z/v.z)});
    };
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>{clearTimeout(timerId.current);timerId.current=0;resize.disconnect();observer.disconnect();el.removeEventListener('wheel',wheel);};
  },[reserve]);
  useLayoutEffect(reset,[course,data,hits]);
  const points=useMemo(()=>sectors.flatMap(t=>t.points.map(p=>{
    const angle=(course?p.b:p.a)-Math.PI/2;
    return {...p,x:cx+Math.cos(angle)*R*p.r,y:cy+Math.sin(angle)*R*p.r};
  })),[sectors,cx,cy,R,course]);
  const found=useRef<HTMLDivElement>(null);
  const marked=useMemo(()=>hits.flatMap(hit=>{
    const p=points.find(p=>p.topic===hit.topic && p.position===hit.position);
    return p?[{...p,hit}]:[];
  }),[points,hits]);
  const labels=marked.flatMap(p=>{
    const node=files?.data?.items.find(n=>n.id===p.hit.file);
    return node?[{node,p}]:[];
  }).slice(0,Math.floor(h*.6/size.control)).sort((a,b)=>a.p.y-b.p.y);
  const layer=useMemo(()=>document.createElement('canvas'),[]);
  const from=useRef<string|undefined>(undefined);
  const started=useRef(0);
  const animation=useRef('');
  useLayoutEffect(()=>{
    if (!w || R<=0) return;
    const el=canvas.current!,ctx=el.getContext('2d')!,base=layer.getContext('2d')!;
    layer.width=el.width=Math.round(w*d);layer.height=el.height=Math.round(h*d);
    const css=getComputedStyle(el),color=(k:string)=>css.getPropertyValue('--'+k).trim();
    const dark=color('is-dark')==='1',ink=color('text'),cold=color('you'),gold=color('jarvis');
    const key=[course,arrival?data.generatedAt:'',...hits.map(h=>h.file)].join('/');
    if (key!==animation.current) {
      animation.current=key;started.current=performance.now();from.current=prior.current;prior.current=course;
    }
    const change=from.current!==course;
    const ends=new Map<string,{x:number;y:number}>();
    const box=found.current!;
    for (const button of box.querySelectorAll('button')) {
      if (button.offsetTop+button.offsetHeight>box.clientHeight) break;
      ends.set(button.dataset.hit!,{x:box.offsetLeft,y:box.offsetTop+button.offsetTop+button.offsetHeight/2});
    }
    const circle=(r:number)=>{base.beginPath();base.arc(cx,cy,r,0,turn);};
    const rings=[.6,7,30,180];
    function paint(t:number) {
      base.setTransform(d,0,0,d,0,0);base.clearRect(0,0,w,h);
      base.strokeStyle=ink;base.globalAlpha=.1;
      for (const days of rings) {circle(R*radius(days));base.stroke();}
      base.globalAlpha=.28;
      for (const r of [.2,.22]) {circle(R*r);base.stroke();}
      const glow=base.createRadialGradient(cx,cy,0,cx,cy,R*.2);
      glow.addColorStop(0,ink);glow.addColorStop(.38,cold+'77');glow.addColorStop(1,cold+'00');
      base.globalAlpha=1;base.fillStyle=glow;circle(R*.2);base.fill();
      base.globalCompositeOperation=dark?'lighter':'source-over';
      for (const p of points) {
        let x=p.x,y=p.y;
        const moving=change && !!course;
        if (t<1 && (moving || (arrival && p.fresh))) {
          const a=course?p.a+(p.b-p.a)*t:p.a;
          const r=R*(arrival && p.fresh?1.12+(p.r-1.12)*t:p.r);
          x=cx+Math.sin(a)*r;y=cy-Math.cos(a)*r;
        }
        base.globalAlpha=p.alpha;
        base.fillStyle=p.days<7?ink:cold;
        const s=p.s*Math.sqrt(view.z);
        if (s<1.65) base.fillRect(x-s/2,y-s/2,s,s);
        else {base.beginPath();base.arc(x,y,s/2,0,turn);base.fill();}
      }
      base.globalCompositeOperation='source-over';
      for (const sector of sectors) {
        const {lo,hi}=sector,n=Math.max(1,Math.round((hi-lo)*300/turn));
        const lit=Math.round(n*sector.points.filter(p=>p.days<30).length/sector.points.length);
        base.strokeStyle=ink;base.globalAlpha=.26;base.beginPath();base.arc(cx,cy,R*1.08,lo-Math.PI/2,hi-Math.PI/2);base.stroke();
        for (let i=0;i<n;i++) {
          const a=lo+(hi-lo)*(i+.5)/n,x=Math.sin(a),y=-Math.cos(a);
          base.globalAlpha=i<lit?.9:.16;base.beginPath();base.moveTo(cx+x*(R*1.08+4),cy+y*(R*1.08+4));
          base.lineTo(cx+x*(R*1.08+(i<lit?14:9)),cy+y*(R*1.08+(i<lit?14:9)));base.stroke();
        }
      }
      base.font='12px '+color('sans');base.textAlign='center';
      rings.forEach((days,i)=>{
        const y=cy-radius(days)*R;
        base.globalAlpha=.85;base.fillStyle=color('bg');base.fillRect(cx-19,y-8,38,16);
        base.globalAlpha=1;base.fillStyle=color('text-2');base.fillText(['今天','7 天','30 天','半年'][i],cx,y+4);
      });
    }
    let timer=0,frame=0,cached=false;
    const draw=()=>{
      const ms=reduce?1000:performance.now()-started.current;
      const t=Math.min(1,ms/(arrival?700:500)),u=Math.min(1,ms/700);
      if (!cached) {paint(1-(1-t)**3);cached=!((change && course)||arrival)||t===1;}
      ctx.globalAlpha=1;ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,el.width,el.height);ctx.drawImage(layer,0,0);
      ctx.setTransform(d,0,0,d,0,0);ctx.strokeStyle=ctx.fillStyle=gold;
      marked.forEach(p=>{
        const dx=p.x-cx,dy=p.y-cy;
        ctx.globalAlpha=.88;ctx.beginPath();ctx.moveTo(cx,cy);
        ctx.quadraticCurveTo(cx+dx*u/2-dy*.17*u,cy+dy*u/2+dx*.17*u,cx+dx*u-dy*.34*u*(1-u),cy+dy*u+dx*.34*u*(1-u));ctx.stroke();
        ctx.globalAlpha=u*(p.hit.used?1:.72);ctx.beginPath();ctx.arc(p.x,p.y,p.hit.used?7:5,0,turn);ctx.fill();
        ctx.beginPath();ctx.arc(p.x,p.y,8,0,turn);ctx.stroke();
        const end=ends.get(p.hit.file);
        if (!end) return;
        ctx.globalAlpha=u*(p.hit.used ? .85 : .48);ctx.beginPath();ctx.moveTo(p.x,p.y);
        ctx.lineTo(end.x-48,p.y);ctx.lineTo(end.x-8,end.y);ctx.lineTo(end.x,end.y);ctx.stroke();
      });
      if (!cached || (hits.length && u<1)) timer=window.setTimeout(()=>{frame=requestAnimationFrame(draw);},67);
    };
    draw();
    return ()=>{clearTimeout(timer);cancelAnimationFrame(frame);};
  },[size,theme,darkSystem,reduce,points,hits,marked,files,arrival,data,course,layer,sectors,cx,cy,R]);
  const choose=(s:typeof sectors[number])=>go(course?{view:'topic',course,topic:s.id}:{view:'course',course:s.id});
  const t=data.totals;
  return <div className="sky">
    <div className="sky-stats">
      <div><strong>{count(active?.files??t.files)}</strong>份资料{active?'在 '+active.name:''}<small>{count(t.ftsChunks)} 段可以按字查</small></div>
      <div><strong>{count(t.vectorChunks)}</strong>段做了向量，按意思查<small>{t.vectorPct===100?'全部做完，':''}{t.lastSyncAt?stamp(t.lastSyncAt).slice(-5)+' 同步':'暂无同步记录'}</small></div>
    </div>
    <div className="sky-field" data-search={hits.length>0||undefined}>
      <canvas ref={canvas} className="star-map" data-count={points.length} data-view={[view.x,view.y,view.z].join(',')}
        aria-label="资料星图" onPointerDown={e=>{
          drag.current={x:e.clientX,y:e.clientY,before:view};e.currentTarget.setPointerCapture(e.pointerId);setHover(undefined);
        }} onPointerLeave={()=>setHover(undefined)} onPointerCancel={()=>{drag.current=undefined;}}
        onPointerMove={e=>{
          const g=drag.current;
          if (g) {move({...g.before,x:g.before.x+e.clientX-g.x,y:g.before.y+e.clientY-g.y});return;}
          const x=e.nativeEvent.offsetX,y=e.nativeEvent.offsetY;
          let best=36,near;
          for (const p of points) {
            const dist=(x-p.x)**2+(y-p.y)**2;
            if (dist<best) {best=dist;near=p;}
          }
          setHover(near?{topic:near.topic,position:near.position,x:near.x,y:near.y}:undefined);
        }} onPointerUp={e=>{
          const g=drag.current;drag.current=undefined;
          if (!g || Math.hypot(e.clientX-g.x,e.clientY-g.y)>5) return;
          const x=e.nativeEvent.offsetX-cx,y=e.nativeEvent.offsetY-cy,r=Math.hypot(x,y);
          if (r<R*.23) {reset();go(home);return;}
          const a=(Math.atan2(x,-y)+turn)%turn,s=sectors.find(s=>a>=s.lo&&a<=s.hi);
          if (s && r<R*1.2) choose(s);
        }}/>
      {w>0 && sectors.map(s=>{
        const x=Math.sin(s.mid),y=-Math.cos(s.mid);
        return <button key={s.id} className="sky-label" data-node={s.id}
          data-dim={hits.length>0 && !hits.some(h=>h.course===s.course)||undefined}
          style={{left:cx+x*(R*1.08+24),top:cy+y*(R*1.08+30),transform:'translate('+(x>.25?0:x<-.25?-100:-50)+'%,-50%)'}}
          title={s.name} onClick={()=>choose(s)}><b>{s.name}</b><small>{count(s.points.length)} 份</small></button>;
      })}
      {hover && tip && <div className="sky-tip" style={{left:Math.max(0,Math.min(w-250,hover.x+12)),top:Math.max(0,hover.y-70)}}>{tip.name}<small>{stamp(tip.updatedAt)}</small></div>}
      <div ref={found} className="sky-found">{labels.map(({node:n,p})=><button key={n.id} data-hit={n.id} data-used={p.hit.used||undefined} title={n.name} onClick={()=>pick(n)}>{n.name}</button>)}</div>
    </div>
    <div className="sky-foot"><div>{hits.length>0 && <b>查到 {count(hits.length)} 份</b>}<small>每个点是一份资料。越靠近中心，改动越新。点越大，内容越多。</small></div>
      <div>{course || view!==initial || hits.length ? <button className="glass" onClick={()=>{reset();go(home);}}>全部资料</button>:'点一块展开，滚轮放大，拖动平移'}<small>外圈亮的刻度表示最近 30 天改动过的占比</small></div>
    </div>
  </div>;
}
