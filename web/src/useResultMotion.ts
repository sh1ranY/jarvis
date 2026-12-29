import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { Cue } from './resultMotion';

export const MotionContext = createContext<Cue | undefined>(undefined);
const played = new WeakSet<Cue>();
const ease='cubic-bezier(.18,.78,.23,1)';
const pop: Keyframe[]=[
  {opacity:0, transform:'translateY(8px) scale(.96)',easing:'cubic-bezier(.22,.66,.32,1)'},
  {opacity:1, transform:'translateY(-1px) scale(1.017)',offset:.69,easing:'ease-out'},
  {opacity:1, transform:'none'},
];
const enter: Keyframe[]=[{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}];
const draw: Keyframe[]=[{transform:'scaleX(0)'},{transform:'scaleX(1)'}];
const mark: Keyframe[]=[{strokeDashoffset:1},{strokeDashoffset:0}];
const appear: Keyframe[]=[{opacity:0},{opacity:1}];

// 预设只改变合成层和极小的 SVG 线条。取消动画时立即恢复最终 DOM，不用定时器控制数据或音频。
export function playResult(el:HTMLElement,cue:Cue) {
  if (!el.animate || document.hidden) return;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  if (reduce.matches) return;
  const compact=matchMedia('(width < 600px)').matches;
  const anims:Animation[]=[];
  function play(node:Element,frames:Keyframe[],duration:number,delay:number) {
    if (frames===mark) (node as SVGElement).style.strokeDasharray='1';
    const a=node.animate(frames,{duration,delay,fill:'backwards',easing:frames===pop?'linear':ease});
    a.id='jarvis-'+cue.type;
    anims.push(a);
  }
  function group(selector:string, frames:Keyframe[], ms:number, step=0,start=0,limit=3) {
    Array.from(el.querySelectorAll(selector)).slice(0,limit)
      .forEach((node,i)=>play(node,frames,ms,start+i*step));
  }
  // First the surface settles, then the hard numbers, then the selectable detail.
  // The shared mark carries through from the listening state. Repeated results
  // and one-value changes keep the user's focus and do not replay this sequence.
  if(!cue.changed && cue.type!=='board') {
    play(el,[{opacity:.25,transform:'translateY(10px) scale(.985)'},{opacity:1,transform:'none'}],285,0);
    group('header .intent-mark path',mark,320,0,28);
  }
  const plot=()=>{
    const items=Array.from(el.querySelectorAll('.trace-item')).slice(0,50);
    items.forEach((node,i)=>play(node,
      [{opacity:0,transform:'scaleY(.22)'},{opacity:1,transform:'scaleY(1)'}],
      290,160+Math.round(i*155/Math.max(1,items.length-1))));
  };
  switch(cue.type) {
    case 'messages':
      el.querySelectorAll('.tally').forEach((node,i)=>{
        if (cue.changed) {
          const number=node.querySelector('.tally-number');
          if (number && cue.changed.includes(i)) play(number,enter,180,0);
        } else if (!node.hasAttribute('data-empty')) play(node,pop,280,(compact ? 64 : 90)*i);
      });
      if(!cue.changed) {
        plot();
        group('.direction-rail',draw,265,0,165);
        group('.message-detail',appear,190,0,compact?180:240);
      }
      break;
    case 'references':
      group('.source-row',enter,260,55);
      group('.source-row:first-child .source-fold',mark,300,0,50);
      break;
    case 'today':
      group('.focus-title',enter,280);
      group('.countdown-item .num',pop,295,65,48);
      break;
    case 'deadlines':
      group('.timeline-row .track-fill',draw,275,48);
      group('.timeline-row .track-dot',pop,210,48,160);
      group('.timeline-row .when',enter,225,48,110);
      break;
    case 'study':
      group('.meter-fill',draw,360,50);
      group('.course-row:has(.meter) .course-facts .big',enter,215,50,95);
      break;
    case 'attention':
      group('.bar-fill',draw,290,25,0,8);
      plot();
      break;
    case 'task':
      group('.job-head',enter,255,62);
      group('.job-title',enter,260,62,60);
      group('.job-check',mark,295,62,120);
      break;
    case 'board':
      group('.sky-stats strong',pop,280,90);
      group('.sky-field',[{opacity:.45,transform:'scale(.978)'},{opacity:1,transform:'none'}],360);
      break;
  }
  if (!anims.length) return;
  const stop=()=>{for (const a of anims) a.cancel();};
  const changed=()=>{if (reduce.matches) stop();};
  reduce.addEventListener('change',changed);
  const unlisten=()=>reduce.removeEventListener('change',changed);
  void Promise.allSettled(anims.map(a=>a.finished)).then(unlisten);
  return ()=>{unlisten();stop();};
}

export function useResultMotion<T extends HTMLElement>(type:string) {
  const ref=useRef<T>(null);
  const cue=useContext(MotionContext);
  const selected=cue?.type===type ? cue : undefined;
  useLayoutEffect(()=>{
    if (!ref.current || !selected || played.has(selected)) return;
    played.add(selected);
    return playResult(ref.current, selected);
  },[selected]);
  return ref;
}
