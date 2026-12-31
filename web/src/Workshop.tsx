import {useEffect, useRef, useState} from 'react';
import {charge, exampleView, sinusoid, views, type View} from './workshopView';
import {Campus} from './Campus';
import './workshop.css';

const tabs: Record<View,string> = {lesson:'讲解', practice:'例题', route:'路线'};
const directions = [
  ['先向北走到图书馆', '从南门出发，沿主路直走。经过左侧的两栋楼，在图书馆路口停下。'],
  ['右转，往桥的方向走', '在图书馆右转，沿直路向东走到桥上。河对岸的圆顶是天文台。'],
  ['过桥后沿弯路向左', '沿着弯路向东北走。最后一个圆点就是天文台入口。'],
];
const titles: Record<View,string> = {lesson:'电容要多久才能充满？', practice:'采样点能确定原信号吗？', route:'从南门到天文台'};
const contexts: Record<View,string> = {lesson:'一阶电路',practice:'信号与系统',route:'校园步行示意图'};
const plot=(fn:(n:number)=>number)=>Array.from({length:241},(_,i)=>(i?'L':'M')+(70+2.5*i)+' '+fn(i/240).toFixed(2)).join(' ');

function Grid({waves=false}:{waves?:boolean}){
  return <g fill="none" stroke="var(--line)" strokeWidth="1.1">
    {[0,1,2,3,4,5].map(k=><path key={k} d={'M'+(70+120*k)+' 61V337'}/>)}
    {(waves?[78,199,320]:[77,129,181,233,285,337]).map(y=><path key={y} d={'M70 '+y+'H670'}/>)}
  </g>;
}
function ChargePlot(){
  const [ms,setMs]=useState(100);
  const current=charge(ms);
  const x=70+ms*1.2, y=337-52*current;
  const position=(el:SVGSVGElement,cx:number)=>{
    const r=el.getBoundingClientRect();
    const fraction=((cx-r.left)*720/r.width-70)/600;
    setMs(Math.round(Math.min(1,Math.max(0,fraction))*500));
  };
  return <>
    <div className="ws-figure">
      <svg viewBox="0 0 720 405" className="ws-draggable" role="img" aria-label="电容电压随时间上升，逐渐接近五伏"
        onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);position(e.currentTarget,e.clientX)}}
        onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))position(e.currentTarget,e.clientX)}}>
        <Grid/>
        <g fill="var(--text-2)" fontSize="16" fontFamily="var(--sans)">
          <text x="70" y="37">V(t)</text><text x="666" y="37" textAnchor="end">R = 10 kΩ ⁠ · ⁠ C = 10 µF</text>
          {[0,1,2,3,4,5].map(i=><g key={i}>
            <text x="51" y={342-52*i} textAnchor="end">{i}</text>
            <text x={70+120*i} y={366} textAnchor="middle">{i*100}{i===5?' ms':''}</text>
          </g>)}
        </g>
        <path d="M70 77H670" stroke="var(--text-3)" strokeDasharray="6 7" strokeWidth="1.4"/>
        <path d={plot(t=>337-52*charge(t*500))} fill="none" stroke="var(--you)" strokeWidth="3.6" strokeLinecap="round"/>
        <path d={'M70 '+y+'H'+x+'V337'} fill="none" stroke="var(--jarvis)" strokeWidth="1.5" strokeDasharray="4 5"/>
        <circle cx={x} cy={y} r="18" fill="var(--jarvis)" opacity=".15"/>
        <circle cx={x} cy={y} r="7.5" fill="var(--jarvis)" stroke="var(--card)" strokeWidth="3"/>
        <text x={x+(x>490?-22:x<130?60:24)} y={y+(x<130?-35:40)}
          paintOrder="stroke" stroke="var(--card)" strokeWidth="6" strokeLinejoin="round" fontSize="21" fontWeight="600" textAnchor={x>490?'end':'start'} fill="var(--jarvis)">{current.toFixed(2)} V</text>
      </svg>
    </div>
    <div className="ws-caption">
      <div><strong>{ms} ms</strong> <span className="ws-number"> · {(current*20).toFixed(1)}%</span></div>
      <span>V(t) = 5(1 − e<sup>−t/τ</sup>)</span>
    </div>
    <input className="ws-slider" aria-label="充电时间" type="range" min="0" max="500" value={ms}
      aria-valuetext={ms+' ms, '+current.toFixed(2)+' V'} onChange={e=>setMs(Number(e.currentTarget.value))}/>
    <div className="ws-explain">
      <p>{ms<100?'拖动曲线上的点。起初电流最大，电容电压上升最快。':ms===100?'一个时间常数等于 100 毫秒。此时电压为 3.16 伏，刚好达到最终值的 63.2%。':ms<500?'电容上的电压越高，电阻两端的电压就越低。电流随之变小，曲线逐渐变平。':'经过五个时间常数，电压达到最终值的 99.3%。理想电容会无限接近五伏。'}</p>
      <button onClick={()=>setMs(ms===100?500:100)}>{ms===100?'5τ':'1τ'}</button>
    </div>
  </>;
}

function Practice(){
  const [answer,choose]=useState<number>();
  const [hint,setHint]=useState(false);
  const full=answer!==undefined;
  const label=full?'三赫兹与二赫兹余弦波在每个采样点重合。':'三赫兹的余弦波，每秒采样五次。';
  return <>
    <div className="ws-figure">
      <svg viewBox="0 0 720 405" role="img" aria-label={label}>
        <Grid waves/>
        <g fill="var(--text-2)" fontSize="17">
          <text x="68" y="39" fill="var(--you)">3 Hz</text>
          {full&&<text x="147" y="39" fill="var(--jarvis)">2 Hz</text>}
          <text x="668" y="39" textAnchor="end">fₛ = 5 Hz</text>
          {[0,1,2,3,4,5].map(k=><text key={k} x={70+120*k} y="363" textAnchor="middle">{k/5}{k===5?' s':''}</text>)}
        </g>
        <path d="M70 199H670" stroke="var(--line-strong)" strokeWidth="1.4"/>
        {[3,...(full?[2]:[])].map(hz=><path key={hz} className="ws-curve" pathLength="1" stroke={hz===3?'var(--you)':'var(--jarvis)'} fill="none" strokeWidth="3.4" d={plot(t=>199-121*sinusoid(hz,t))}/>)}
        {[0,1,2,3,4,5].map(i=><circle key={i} cx={70+i*120} cy={199-121*sinusoid(3,i/5)} r="6.5" fill="var(--jarvis)" stroke="var(--card)" strokeWidth="2.5"/>)}
        {(hint||full)&&<g fill="none" stroke="var(--jarvis)" strokeWidth="2" strokeLinecap="round">
          <path className="ws-curve" pathLength="1" d="M282 236Q258 295 205 297M213 289L205 297L215 302"/>
          <circle cx="190" cy={199-121*sinusoid(3,.2)} r="14"/>
        </g>}
      </svg>
    </div>
    <p className="ws-question">哪一个余弦波也能经过所有橙色采样点？两条波的幅度和初相相同。</p>
    <div className="ws-options" role="group" aria-label="选择频率">
      {[1,2,4].map(hz=><button key={hz} aria-pressed={answer===hz} onClick={()=>choose(hz)}>{hz} Hz</button>)}
      <button onClick={()=>{if(full){choose(undefined);setHint(false)}else setHint(!hint)}}>{full?'再试一次':hint?'收起提示':'给个提示'}</button>
    </div>
    <p className="ws-feedback" role="status">{full
      ? (answer===2?'答对了。':'再看看 2 Hz 这条曲线。')+' '+'采样时刻为 n/5 秒。3 Hz 和 2 Hz 的相位之和为 2πn，因此余弦值相等。这就是混叠。'
      :hint?'看第二个橙点。把 t = 0.2 秒代入 cos(2πft)，先排除过不了这个点的频率。':'只在这张图上练习，不会记录成绩。'}</p>
  </>;
}
function Route(){
  const [step,select]=useState(0);
  return <>
    <div className="ws-figure"><Campus step={step}/></div>
    <div className="ws-steps" role="group" aria-label="路段">
      {['图书馆','桥','天文台'].map((key,i)=><button key={i} aria-pressed={i===step} onClick={()=>select(i)}>{key}</button>)}
    </div>
    <div className="ws-explain" aria-live="polite">
      <div><strong>{directions[step][0]}</strong><p>{directions[step][1]}</p></div>
      <button onClick={()=>select((step+1)%3)}>{step===2?'回到起点':'下一步'}</button>
    </div>
  </>;
}

export function Workshop(){
  const dialog=useRef<HTMLDialogElement>(null);
  const [view,setView]=useState<View|undefined>(()=>exampleView(new URLSearchParams(location.search).get('scene')));
  useEffect(()=>{
    const open=(e:Event)=>{const target=exampleView((e as CustomEvent).detail);if(target)setView(target)};
    window.addEventListener('jarvis:example',open);
    return ()=>window.removeEventListener('jarvis:example',open);
  },[]);
  useEffect(()=>{
    const el=dialog.current;
    if(view&&el){if(!el.open)el.showModal();el.scrollTop=0;}
  },[view]);
  return <>
    <button className="ws-launch" aria-haspopup="dialog" onClick={()=>setView('lesson')}>互动演示</button>
    <dialog className="workshop" ref={dialog} aria-labelledby="ws-title" onClose={()=>setView(undefined)}
      onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close()}}>
      {view&&<div className="ws-paper">
        <div className="ws-bar">
          <div role="group" aria-label="选择演示">
            {views.map(v=><button key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{tabs[v]}</button>)}
          </div>
          <button className="ws-close" aria-label="关闭演示" onClick={()=>dialog.current?.close()}>×</button>
        </div>
        <div className="ws-meta">{contexts[view]}</div>
        <h2 id="ws-title">{titles[view]}</h2>
        {view==='lesson'?<ChargePlot/>:view==='practice'?<Practice/>:<Route/>}
      </div>}
    </dialog>
  </>;
}
