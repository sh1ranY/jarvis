import {useState,useMemo,useLayoutEffect} from 'react';
import type {ChatDigest} from './types';
type Item={name:string;n:number;time?:string;kind?:string};
const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

// One point per listed conversation, not one point per message. Never interpolate
// observations between two people. The height is proportional to their actual count.
type Tracking={row?:number;track?:(i?:number)=>void};
function Trace({data,day=false,row,track}:{data:Item[];day?:boolean}&Tracking) {
  const [hot,set]=useState<number>();
  const [pin,hold]=useState<number>();
  const index=row??hot??pin;
  const selection=hot??pin;
  useLayoutEffect(()=>{track?.(selection);return ()=>track?.(undefined)},[selection,track]);
  const current=index!=null?data[index]:undefined;
  const n=data.length,top=Math.max(1,...data.map(d=>d.n));
  if(n<2)return null;
  const slot=360/n;
  const from=(e:React.PointerEvent<HTMLDivElement>)=>{
    const r=e.currentTarget.getBoundingClientRect();
    return Math.min(n-1,Math.max(0,Math.floor(n*(e.clientX-r.left)/r.width)));
  };
  return <div className="activity-strip" data-daily={day||undefined}>
    <div className="scan-stats" role="slider" aria-label={day?'按日期查看对话条数':'按会话查看消息条数'}
      aria-valuemin={1} aria-valuemax={n} aria-valuenow={current?index!+1:1}
      aria-valuetext={(current??data[0]).name+' · '+(current??data[0]).n.toLocaleString()} tabIndex={0}
      onPointerMove={e=>{if(e.pointerType==='mouse'||e.buttons)set(from(e))}}
      onPointerLeave={()=>set(undefined)} onPointerCancel={()=>set(undefined)}
      onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;set(from(e))}}
      onPointerUp={e=>{if(!e.isPrimary||e.button!==0)return;const i=from(e);hold(v=>v===i?undefined:i);if(e.pointerType!=='mouse')set(undefined)}}
      onFocus={e=>{if(e.currentTarget.matches(':focus-visible'))set(pin??0)}}
      onBlur={()=>{set(undefined);hold(undefined)}}
      onKeyDown={e=>{
        if(e.key==='Escape'&&(hot!=null||pin!=null)){e.stopPropagation();set(undefined);hold(undefined);return}
        const dx=e.key==='ArrowLeft'||e.key==='ArrowDown'?-1:e.key==='ArrowRight'||e.key==='ArrowUp'?1:0;
        if(!dx&&e.key!=='Home'&&e.key!=='End')return;
        e.preventDefault();e.stopPropagation();
        const next=e.key==='Home'?0:e.key==='End'?n-1:Math.max(0,Math.min(n-1,(index??0)+dx));
        set(next);hold(next);
      }}>
      <svg className="trace-plot" viewBox="0 0 360 48" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 43.5H360M0 7H360" stroke="currentColor" strokeDasharray="1 4" opacity=".22"/>
        {data.map((d,i)=>{
          const x=(i+.5)*slot,y=43-35*d.n/top,r=Math.min(2.8,slot*.23);
          const active=i===index;
          return <g key={i} className="trace-item" data-selected={active||undefined} data-quiet={!!current&&!active||undefined}>
            <path d={'M'+x+' 43V'+y} stroke="currentColor" strokeLinecap="round" opacity={day?.74:.38} strokeWidth={day?Math.min(9,slot*.64):1.4}/>
            {!day&&d.n>0&&<>
              <circle cx={x} cy={y} r={r+2} fill="currentColor" opacity=".12"/>
              {d.kind==='group'?<rect x={x-r} y={y-r} width={2*r} height={2*r} rx=".9" fill="currentColor"/>:
                <circle cx={x} cy={y} r={r} fill="currentColor"/>}
            </>}
            {active&&<circle cx={x} cy={y} r={Math.min(5,slot*.42)} stroke="currentColor" strokeWidth="1.2" fill="none"/>}
          </g>;
        })}
      </svg>
    </div>
    <div className="trace-note" aria-hidden>
      {current?<><b>{current.name}</b><span>{current.n.toLocaleString()} 条{current.time?' · '+current.time:''}</span></>:
        day?<><span>{data[0].name}</span><span>每天条数</span><span>{data[n-1].name}</span></>:
          <><span>列出 {n} 个会话</span><span>圆点为个人，方点为群</span></>}
    </div>
  </div>;
}
export function ConversationTrace({list,limit,row,track}:{list:ChatDigest[];limit:number}&Tracking){
  const data=useMemo(()=>list.slice(0,Math.min(limit,40)).map(c=>({name:c.name,kind:c.kind,n:c.n,
    time:c.lastAt>0&&c.lastAt<8.64e15?time.format(c.lastAt):undefined})),[list,limit]);
  if(data.length<3||!data.some(d=>d.n>0))return null;
  return <Trace data={data} row={row} track={track}/>;
}
export function DailyTrace({days,md}:{days:{date:string;n:number}[];md:(d:string)=>string}){
  if(!days.length)return null;
  if(days.length===1)return <p className="dim">{md(days[0].date)} · {days[0].n} 条</p>;
  return <Trace day data={days.map(d=>({name:md(d.date),n:d.n}))}/>;
}
