import { useResultMotion } from './useResultMotion';
import { isRecent, starIndex, placeStarLabels } from './starIndex';
import { useStarDetail, type Aim } from './useStarDetail';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
        return {topic:t.id,position,dayMinute:time,chunks,days,a,b,r,fresh,recent:isRecent(time,now),s:Math.min(3,.55+Math.log1p(chunks)*.36)*(1+boost*.62),
          alpha:Math.min(1,(days<7?.96:days<30?.7:days<120?.46:.31)+boost*.14)};
      });
      return {...wide[j],id:t.id,name:t.name,course:g.id,points};
    });
    if (!course) sectors.push({...slice,id:g.id,name:g.name,course:g.id,points:topics.flatMap(t=>t.points)});
    else if (course===g.id) sectors.push(...topics);
  }
  return sectors;
}
type Props={data:AnalyticsSnapshot;course?:string;selected?:AtlasNode;hits:AtlasHit[];arrival:boolean;go:(f:AtlasFocus)=>void;
  pick:(n:AtlasNode)=>void;refresh:()=>void};
export function StarMap({data,course,selected,hits,arrival,go,pick,refresh}:Props) {
  const stats=useResultMotion<HTMLDivElement>('board');
  const canvas=useRef<HTMLCanvasElement>(null);
  const [size,setSize]=useState({w:0,h:0,d:1,control:32});
  const [view,setView]=useState(initial);
  // During direct manipulation move the existing pixels with the pointer. Commit one
  // crisp redraw when a gesture settles. Long pans periodically refill the viewport.
  const plane=useRef<HTMLDivElement>(null);
  const pending=useRef(initial), painted=useRef(initial);
  const timerId=useRef(0), firstMove=useRef(0);
  const commit=()=>{
    clearTimeout(timerId.current);timerId.current=0;
    firstMove.current=0;
    setView(pending.current);
  };
  const move=(next:typeof initial)=>{
    pending.current=next;
    const surface=plane.current;
    if(!surface) return;
    const last=painted.current;
    const z=next.z/last.z;
    const ox=(geometry.current.w-reserve)/2, oy=geometry.current.h/2;
    const tx=ox+next.x-(ox+last.x)*z, ty=oy+next.y-(oy+last.y)*z;
    surface.style.transform='matrix('+z+',0,0,'+z+','+tx+','+ty+')';
    const now=performance.now();
    if (!firstMove.current) firstMove.current=now;
    clearTimeout(timerId.current);
    timerId.current=window.setTimeout(commit,Math.max(0,Math.min(76,160-(now-firstMove.current))));
  };
  useLayoutEffect(()=>{
    painted.current=view;
    if(plane.current) plane.current.style.transform='';
  },[view]);
  const reset=()=>{
    pending.current=initial;commit();setHover(undefined);
    if(plane.current) plane.current.style.transform='';
  };
  const drag=useRef<{x:number;y:number;before:typeof initial;moved:boolean}|undefined>(undefined);
  const [hover,setHover]=useState<Aim>();
  const [recentOnly,showRecent]=useState(false);
  const [aimed,aimSector]=useState('');
  const focused=recentOnly && !hits.length && !selected;
  useLayoutEffect(()=>{ if(hits.length||selected)showRecent(false); },[hits,selected]);
  const inspect=useCallback((file:AtlasNode)=>{setHover(undefined);pick(file);},[pick]);
  const [theme,setTheme]=useState(0);
  const darkSystem=useMedia('(prefers-color-scheme: dark)');
  const reduce=useMedia('(prefers-reduced-motion: reduce)');
  const sectors=useMemo(()=>layout(data,course),[data,course]);
  const active=data.courses.find(c=>c.id===course);
  const {w,h,d}=size;
  const geometry=useRef(size);
  geometry.current=size;
  const reserve=hits.length && w<1150 ? Math.min(230,w*.21)+16 : 0;
  const cx=(w-reserve)/2+view.x,cy=h/2+view.y,R=Math.min((w-reserve-212)/2.2,(h-105)/2.2)*view.z;
  const files=useBranch<AtlasNode>(data.generatedAt,hits.length?{files:hits.map(h=>h.file).join(',')}:null,refresh);
  const {node:tip,missing,ready}=useStarDetail(data.generatedAt,hover,refresh,inspect);
  useLayoutEffect(()=>{
    if (hover?.inspect && missing) setHover({...hover,inspect:false});
  },[hover,missing]);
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
      const rect=el.closest('.sky-field')!.getBoundingClientRect();
      const v=pending.current;
      const z=Math.max(.75,Math.min(6,v.z*Math.exp(-e.deltaY*.002)));
      move({z,x:v.x+(e.clientX-rect.left-(rect.width-reserve)/2-v.x)*(1-z/v.z),
          y:v.y+(e.clientY-rect.top-rect.height/2-v.y)*(1-z/v.z)});
    };
    const field=el.closest('.sky-field') as HTMLElement;
    field.addEventListener('wheel',wheel,{passive:false});
    return ()=>{clearTimeout(timerId.current);timerId.current=0;resize.disconnect();observer.disconnect();field.removeEventListener('wheel',wheel);};
  },[reserve]);
  useLayoutEffect(()=>{reset();aimSector('')},[course,data,hits]);
  useLayoutEffect(()=>setHover(undefined),[focused]);
  useLayoutEffect(()=>{
    if (!hover?.inspect) return;
    const guard=setTimeout(()=>setHover(old=>old===hover ? undefined:old),3500);
    return ()=>clearTimeout(guard);
  },[hover]);
  useLayoutEffect(()=>setHover(undefined),[size,view]);
  const points=useMemo(()=>sectors.flatMap(t=>t.points),[sectors]);
  const {xy,near}=useMemo(()=>starIndex(points,!!course),[points,course]);
  const pinned=useMemo(()=>selected && selected.position!=null ?
    points.findIndex(p=>p.topic===selected.parent && p.position===selected.position) : -1,
    [points,selected]);
  // Existing cyclic layout is unchanged. Where many files share a timestamp,
  // normalize their halo against density in a small, bounded spatial histogram.
  const diffusion=useMemo(()=>{
    const bins=new Uint16Array(96*96),cell=new Uint16Array(points.length);
    for(let i=0;i<points.length;i++){
      if(!points[i].recent)continue;
      const j=Math.floor((xy[2*i]+1.1)*43)+96*Math.floor((xy[2*i+1]+1.1)*43);
      bins[j]++;cell[i]=j;
    }
    return Float32Array.from(cell,k=>Math.sqrt(6/(5+Math.max(1,bins[k]))));
  },[points,xy]);
  const recentCount=useMemo(()=>points.reduce((n,p)=>n+Number(p.recent),0),[points]);
  const sectorStats=useMemo(()=>sectors.map(s=>({
    recent:s.points.reduce((n,p)=>n+Number(p.recent),0),
    month:s.points.reduce((n,p)=>n+Number(p.days<30),0),
  })),[sectors]);
  const aimAt=(x:number,y:number,touch=false)=>{
    if (R<=0) return;
    const i=near((x-cx)/R,(y-cy)/R,(touch?12:6)/R,focused);
    if (i<0) return;
    return {point:points[i],x:cx+xy[2*i]*R,y:cy+xy[2*i+1]*R};
  };
  const found=useRef<HTMLDivElement>(null);
  const matches=useMemo(()=>hits.flatMap(hit=>{
    const i=points.findIndex(p=>p.topic===hit.topic && p.position===hit.position);
    return i<0 ? [] : [{i,hit}];
  }),[points,hits]);
  const marked=useMemo(()=>matches.map(({i,hit})=>({hit,x:cx+xy[2*i]*R,y:cy+xy[2*i+1]*R})),[matches,xy,cx,cy,R]);
  const labels=marked.flatMap(p=>{
    const node=files?.data?.items.find(n=>n.id===p.hit.file);
    return node?[{node,p}]:[];
  }).slice(0,Math.floor(h*.6/size.control)).sort((a,b)=>a.p.y-b.p.y);
  const layer=useMemo(()=>document.createElement('canvas'),[]);
  // 一枚共享光晕给所有近期改动复用，不为每个文件分配渐变或 DOM。
  const lamp=useMemo(()=>{
    const dot=document.createElement('canvas');
    dot.width=dot.height=32;
    const g=dot.getContext('2d')!,a=g.createRadialGradient(16,16,0,16,16,16);
    const light=getComputedStyle(document.documentElement).getPropertyValue('--recent').trim();
    a.addColorStop(0,light);a.addColorStop(.32,light+'a8');a.addColorStop(1,light+'00');
    g.fillStyle=a;g.fillRect(0,0,32,32);
    return dot;
  },[theme,darkSystem]);
  const from=useRef<string|undefined>(undefined);
  const started=useRef(0);
  const animation=useRef<string|undefined>(undefined);
  const entry=useRef(true);
  const recentTransition=useRef(0);
  const wasFocused=useRef(false);
  useLayoutEffect(()=>{
    if (!w || R<=0) return;
    const el=canvas.current!,ctx=el.getContext('2d')!,base=layer.getContext('2d')!;
    if (el.width!==Math.round(w*d) || layer.width!==el.width) layer.width=el.width=Math.round(w*d);
    if (el.height!==Math.round(h*d) || layer.height!==el.height) layer.height=el.height=Math.round(h*d);
    const css=getComputedStyle(el),color=(k:string)=>css.getPropertyValue('--'+k).trim();
    const dark=color('is-dark')==='1',ink=color('text'),cold=color('you'),gold=color('jarvis');
    const key=[course,arrival?data.generatedAt:'',...hits.map(h=>h.file)].join('/');
    if (key!==animation.current) {
      entry.current=animation.current===undefined && !hits.length && !course && !arrival;
      animation.current=key;started.current=performance.now();from.current=prior.current;prior.current=course;
    }
    const change=from.current!==course;
    if(wasFocused.current!==focused) {
      recentTransition.current=performance.now();
      wasFocused.current=focused;
    }
    const opening=entry.current && view===initial && !focused;
    const quiet=reduce || document.hidden;
    const recent=color('recent');
    const illuminated=base.createRadialGradient(cx,cy,R*.22,cx,cy,R*1.15);
    illuminated.addColorStop(0,cold+'00');
    illuminated.addColorStop(.30,gold+(dark?'0a':'08'));
    illuminated.addColorStop(.67,cold+(dark?'0b':'0e'));
    illuminated.addColorStop(1,cold+'00');
    const ends=new Map<string,{x:number;y:number}>();
    const box=found.current!;
    for (const button of box.querySelectorAll('button')) {
      if (button.offsetTop+button.offsetHeight>box.clientHeight) break;
      ends.set(button.dataset.hit!,{x:box.offsetLeft,y:box.offsetTop+button.offsetTop+button.offsetHeight/2});
    }
    // Group DOM reads before writes. Labels move with the buffered surface during a gesture.
    const buttons=Array.from(plane.current!.querySelectorAll<HTMLButtonElement>('.sky-label'));
    const boxes=buttons.map((b,i)=>({mid:sectors[i].mid,width:b.offsetWidth,height:b.offsetHeight}));
    const rim=R*1.08;
    const zoom=Math.max(1,view.z);
    const coords=placeStarLabels(boxes,rim,(w-reserve)*zoom,h*zoom);
    buttons.forEach((b,i)=>{
      b.style.left=(cx+coords[i].x)+'px';b.style.top=(cy+coords[i].y)+'px';
    });
    const circle=(r:number)=>{base.beginPath();base.arc(cx,cy,r,0,turn);};
    const rings=[.6,7,30,180];
    function paint(t:number,phase:number,dim:number) {
      base.setTransform(d,0,0,d,0,0);base.clearRect(0,0,w,h);
      base.globalAlpha=1;base.fillStyle=illuminated;
      base.fillRect(cx-R*1.18,cy-R*1.18,R*2.36,R*2.36);
      base.strokeStyle=ink;base.globalAlpha=.1;
      for (const days of rings) {circle(R*radius(days));base.stroke();}
      base.globalAlpha=.28;
      for (const r of [.2,.22]) {circle(R*r);base.stroke();}
      const glow=base.createRadialGradient(cx,cy,0,cx,cy,R*.2);
      glow.addColorStop(0,ink);glow.addColorStop(.38,cold+'77');glow.addColorStop(1,cold+'00');
      base.globalAlpha=1;base.fillStyle=glow;circle(R*.2);base.fill();
      base.globalCompositeOperation='source-over';
      const magnify=Math.sqrt(view.z);
      const intensity=Math.min(dark?.34:.58,(dark?9:15)/Math.sqrt(Math.max(1,recentCount)));
      const amber=recent;
      const reach=phase*1.22;
      if(opening && phase<1) {
        base.strokeStyle=cold;base.globalAlpha=.17*Math.sin(Math.PI*phase);
        circle(R*(.23+.84*(1-(1-phase)**1.7)));base.stroke();
      }
      for(let i=0;i<points.length;i++) {
        const p=points[i];
        let x=cx+xy[i*2]*R,y=cy+xy[i*2+1]*R;
        const moving=change && !!course;
        if (t<1 && (moving || (arrival && p.fresh))) {
          const a=course?p.a+(p.b-p.a)*t:p.a;
          const r=R*(arrival && p.fresh?1.12+(p.r-1.12)*t:p.r);
          x=cx+Math.sin(a)*r;y=cy-Math.cos(a)*r;
        }
        if(x < -16 || x > w+16 || y < -16 || y > h+16) continue;
        // The hit test stays truthful during the reveal. The point itself never
        // moves with a decorative wave, only its light and apparent diameter change.
        const light=opening&&phase<1?Math.max(.04,Math.min(1,(reach-p.r*.74+.04)*4)):1;
        const weight=light*(p.recent?1:1-dim);
        if(weight<.01)continue;
        const s=p.s*magnify*(p.recent?1+dim*.34:1)*(.65+.35*light);
        if (p.recent) {
          const halo=Math.min(11,2.4+s*1.6);
          base.globalAlpha=intensity*light*diffusion[i];
          base.drawImage(lamp,x-halo,y-halo,2*halo,2*halo);
        }
        base.globalAlpha=p.alpha*weight*(p.recent?.26+.74*diffusion[i]:1);
        base.fillStyle=p.recent ? (dark?amber:gold) : cold;
        if (s<1.65) base.fillRect(x-s/2,y-s/2,s,s);
        else {base.beginPath();base.arc(x,y,s/2,0,turn);base.fill();}
      }
      base.globalCompositeOperation='source-over';
      for (const [index,sector] of sectors.entries()) {
        const {lo,hi}=sector,n=Math.max(1,Math.round((hi-lo)*300/turn));
        const lit=Math.round(n*sectorStats[index].month/Math.max(1,sector.points.length));
        base.strokeStyle=ink;base.globalAlpha=.26;base.beginPath();base.arc(cx,cy,R*1.08,lo-Math.PI/2,hi-Math.PI/2);base.stroke();
        for (let i=0;i<n;i++) {
          const a=lo+(hi-lo)*(i+.5)/n,x=Math.sin(a),y=-Math.cos(a);
          base.globalAlpha=i<lit?.9:.16;base.beginPath();base.moveTo(cx+x*(R*1.08+4),cy+y*(R*1.08+4));
          base.lineTo(cx+x*(R*1.08+(i<lit?14:9)),cy+y*(R*1.08+(i<lit?14:9)));base.stroke();
        }
      }
      // Bind displaced labels to their own tick, even in a crowded cluster.
      base.strokeStyle=color('text-2');base.globalAlpha=.58;
      coords.forEach(({x,y,angle},i)=>{
        const {mid,width,height}=boxes[i],delta=angle-mid;
        if (Math.abs(delta)*(rim+24)<5) return;
        const ax=Math.sin(mid)*(rim+12),ay=-Math.cos(mid)*(rim+12);
        const bx=x-Math.min(width/2+3,Math.max(-width/2-3,x-ax));
        const by=y-Math.min(height/2+3,Math.max(-height/2-3,y-ay));
        const mx=(ax+bx)/2,my=(ay+by)/2;
        const bend=Math.max(1,2*(rim+13)/Math.max(1,Math.hypot(mx,my))-1);
        if (Math.hypot(ax-bx,ay-by)<6) return;
        base.beginPath();base.moveTo(cx+ax,cy+ay);
        base.quadraticCurveTo(cx+mx*bend,cy+my*bend,cx+bx,cy+by);base.stroke();
      });
      base.font='12px '+color('sans');base.textAlign='center';
      rings.forEach((days,i)=>{
        const y=cy-radius(days)*R;
        base.globalAlpha=.93;base.fillStyle=color('bg');base.beginPath();base.roundRect(cx-21,y-9,42,18,8);base.fill();
        base.globalAlpha=1;base.fillStyle=color('text-2');base.fillText(['今天','7 天','30 天','半年'][i],cx,y+4);
      });
    }
    let timer=0,frame=0,cached=false;
    const draw=()=>{
      const now=performance.now();
      const ms=quiet?1000:now-started.current;
      const phase=opening?Math.min(1,ms/630):1;
      const focusPhase=quiet||!recentTransition.current?1:Math.min(1,(now-recentTransition.current)/260);
      const dim=focused?1-(1-focusPhase)**3:(1-focusPhase)**3;
      const t=Math.min(1,ms/(arrival?700:500)),u=Math.min(1,ms/700);
      if (!cached) {
        paint(1-(1-t)**3,phase,dim);
        cached=(!((change && course)||arrival)||t===1)&&phase===1&&focusPhase===1;
      }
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
  },[size,theme,darkSystem,reduce,diffusion,points,hits,marked,files,arrival,data,course,layer,sectors,cx,cy,R,xy,lamp,recentCount,sectorStats,focused,view]);
  const choose=(s:typeof sectors[number])=>go(course?{view:'topic',course,topic:s.id}:{view:'course',course:s.id});
  const t=data.totals;
  const face=hover?.point;
  const owner=face && data.stars.find(c=>c.topics.some(t=>t.id===face.topic));
  const group=owner?.topics.find(t=>t.id===face?.topic);
  const highlighted=aimed || (face ? course?face.topic:owner?.id:undefined);
  const markedSector=sectors.find(s=>s.id===highlighted);
  const ray=hover && Math.atan2(hover.y-cy,hover.x-cx);
  const polar=(r:number,angle:number)=>[cx+Math.cos(angle)*r,cy+Math.sin(angle)*r];
  const arc=markedSector && ['M',...polar(R*1.08,markedSector.lo-Math.PI/2),'A',R*1.08,R*1.08,0,
    Number(markedSector.hi-markedSector.lo>Math.PI),1,...polar(R*1.08,markedSector.hi-Math.PI/2)].join(' ');
  // Prefer a free corner when there is room. In narrow or zoomed views fall back to a local tip.
  const dock=hover && !hits.length && w>1040 && view===initial && (w/2-R*1.08)>356;
  const tipX=hover?dock?(hover.x>cx?w-264:14):Math.min(Math.max(0,w-250),Math.max(0,hover.x+(hover.x>w-268?-260:16))):0;
  const tipY=hover?Math.max(dock?104:0,Math.min(h-(dock?214:147),hover.y-50)):0;
  return <div className="sky" data-filter={focused?'recent':undefined} data-panned={view!==initial||undefined} ref={stats}>
    <div className="sky-stats">
      <div><strong>{count(active?.files??t.files)}</strong>份资料{active?' · '+active.name:''}<small>{count(active?.chunks??t.ftsChunks)} 段可以按字查</small></div>
      <div><strong>{count(t.vectorChunks)}</strong>{active?'段可按意思查（全库）':'段做了向量，按意思查'}<small>{t.vectorPct===100?'全部做完，':''}{t.lastSyncAt?stamp(t.lastSyncAt).slice(-5)+' 同步':'暂无同步记录'}</small></div>
    </div>
    <div className="sky-field" data-aim={!!hover||undefined} data-search={hits.length>0||undefined}>
      <div ref={plane} className="star-plane">
      <canvas ref={canvas} className="star-map" data-count={points.length} data-view={[view.x,view.y,view.z].join(',')}
        aria-label="资料星图" onPointerDown={e=>{
          if(!e.isPrimary || e.button!==0) return;
          if (timerId.current) commit();
          drag.current={x:e.clientX,y:e.clientY,before:pending.current,moved:false};
          e.currentTarget.setPointerCapture(e.pointerId);
          setHover(undefined);
        }} onPointerLeave={()=>setHover(old=>old?.inspect?old:undefined)} onPointerCancel={()=>{drag.current=undefined;commit();setHover(undefined);}}
        onLostPointerCapture={()=>{if(drag.current){drag.current=undefined;commit();}}}
        onPointerMove={e=>{
          if (!e.isPrimary) return;
          const g=drag.current;
          if (g) {
            const dx=e.clientX-g.x,dy=e.clientY-g.y;
            if (!g.moved && Math.hypot(dx,dy)<=5) return;
            g.moved=true;
            move({...g.before,x:g.before.x+dx,y:g.before.y+dy});return;
          }
          if(e.pointerType==='touch' || timerId.current) return;
          const near=aimAt(e.nativeEvent.offsetX,e.nativeEvent.offsetY);
          setHover(old=>old?.inspect || old?.point===near?.point ? old : near);
        }} onPointerUp={e=>{
          if(!e.isPrimary) return;
          const g=drag.current;drag.current=undefined;
          if (g?.moved) {commit();return;}
          if (!g || Math.hypot(e.clientX-g.x,e.clientY-g.y)>5 || timerId.current) return;
          const mark=aimAt(e.nativeEvent.offsetX,e.nativeEvent.offsetY,e.pointerType==='touch');
          if (mark) { setHover({...mark,inspect:true});return; }
          const x=e.nativeEvent.offsetX-cx,y=e.nativeEvent.offsetY-cy,r=Math.hypot(x,y);
          if (r<R*.23) {showRecent(false);reset();go(home);return;}
          const a=(Math.atan2(x,-y)+turn)%turn,s=sectors.find(s=>a>=s.lo&&a<=s.hi);
          if (s && r<R*1.2) choose(s);
        }}/>
      {arc && R>0 && <svg className="sky-guide" width={w} height={h} aria-hidden="true" fill="none" stroke="currentColor">
        <path d={arc} strokeWidth="2" strokeLinecap="round"/>
        {hover && ray!=null && <>
          <path d={['M',...polar(R*.22,ray),'L',...polar(R*1.08,ray)].join(' ')} opacity=".64" strokeDasharray="2 4"/>
          <circle cx={cx} cy={cy} r={Math.hypot(hover.x-cx,hover.y-cy)} opacity=".24"/>
          <circle cx={polar(R*1.08,ray)[0]} cy={polar(R*1.08,ray)[1]} r="3" fill="currentColor"/>
        </>}
      </svg>}
      {w>0 && sectors.map((s,i)=>{
        return <button key={s.id} className="sky-label" data-node={s.id}
          data-dim={hits.length>0 && !hits.some(h=>h.course===s.course)||undefined}
          title={s.name} data-highlighted={s.id===highlighted||undefined}
          onPointerEnter={()=>aimSector(s.id)} onPointerLeave={()=>aimSector('')} onFocus={()=>aimSector(s.id)} onBlur={()=>aimSector('')}
          onClick={()=>choose(s)}><b>{s.name}</b><small>{count(focused?sectorStats[i].recent:s.points.length)} 份</small></button>;
      })}
      {pinned>=0 && <div key={selected!.id} className="pinned-star" aria-hidden="true"
        style={{left:cx+xy[2*pinned]*R,top:cy+xy[2*pinned+1]*R}}><i/></div>}
      </div>
      {hover && face && <>
        <div className="star-ring" key={face.topic+':'+face.position} aria-hidden="true"
          style={{left:hover.x,top:hover.y}} data-recent={face.recent||undefined}>
          <i/><b/>
        </div>
        {dock && ready && <svg className="sky-guide sky-connector" width={w} height={h} aria-hidden fill="none" stroke="currentColor">
          <path d={['M',hover.x,hover.y,'C',hover.x+(hover.x>cx?90:-90),hover.y,hover.x>cx?tipX-52:tipX+302,tipY+52,hover.x>cx?tipX:tipX+250,tipY+52].join(' ')} opacity=".6"/>
        </svg>}
        {ready && <div className="sky-tip" role="tooltip" style={{
          left:tipX,top:tipY
        }}>
          <b>{tip?.name || (missing?'当前资料暂不可读':face.recent?'近 7 天有改动':'资料')}</b>
          {owner && group && <small>{owner.name} · {group.name}</small>}
          <small>{stamp(tip?.updatedAt || (face.dayMinute?face.dayMinute*60000:undefined))} · {count(face.chunks)} 段</small>
          <small>{hover.inspect?'查看详情':face.recent?'近 7 天改动 · 点击查看':'点击查看详情'}</small>
        </div>}
      </>}
      <div ref={found} className="sky-found">{labels.map(({node:n,p})=><button key={n.id} data-hit={n.id} data-used={p.hit.used||undefined} title={n.name} onClick={()=>pick(n)}>{n.name}</button>)}</div>
    </div>
    <div className="sky-foot"><div>{hits.length>0 && <b>查到 {count(hits.length)} 份</b>}<small>每点一份资料，越大分段越多，越靠近中心改动越新。</small>
        {recentCount>0&&!selected&&!hits.length?
          <button className="sky-key sky-recent" aria-pressed={focused} title="筛选星图与分区计数" onClick={()=>showRecent(old=>!old)}>
            <i aria-hidden/>近 7 天改动 {count(recentCount)} 份<span>{focused?'恢复全部':'只看近期'}</span>
          </button>:
          <small className="sky-key"><i aria-hidden/>近 7 天改动 {count(recentCount)} 份{hits.length>0 && <span> · 金线为{arrival?'新收录':'查到的资料'}</span>}</small>}
        </div>
      <div>{course || view!==initial || hits.length ? <button className="glass" data-reset-map onClick={()=>{showRecent(false);reset();go(home);}}>全部资料</button>:'点文件看详情，点分区展开'}<small>滚轮缩放，拖动平移 · 外圈亮刻度是近 30 天改动占比</small></div>
    </div>
  </div>;
}
