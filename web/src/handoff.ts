import {useEffect, useLayoutEffect, useRef} from 'react';
import type {Cue} from './resultMotion';

type Anchor={utt:string;kind:string;x:number;y:number;at:number};
// Only bridge a visible partial to the *confirmed* card for this utterance.
// Re-rendering history, a background sync or a differently heard noun must never animate.
export function useHandoff(prompt:{id:string;kind:string;phase:string}|undefined,cue:Cue|undefined){
  const anchor=useRef<Anchor|undefined>(undefined);
  const confirmed=useRef<string|undefined>(undefined);
  useLayoutEffect(()=>{
    if(!prompt || prompt.phase!=='hear' || document.hidden)return;
    const node=document.querySelector('.heard-kind .intent-mark');
    const box=node?.getBoundingClientRect();
    if(!box || !box.width || !box.height)return;
    anchor.current={utt:prompt.id,kind:prompt.kind,x:box.left+box.width/2,y:box.top+box.height/2,at:performance.now()};
  },[prompt]);
  useEffect(()=>{
    const a=anchor.current;
    const id=confirmed.current;
    if(!a||!cue||cue.changed||!id||a.utt!==id||a.kind!==cue.type||cue.type==='messages')return;
    anchor.current=undefined;
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    if(reduce.matches || document.hidden || innerWidth<840 || performance.now()-a.at>2500 || !Element.prototype.animate)return;
    let trace:SVGSVGElement|undefined;
    const stop=()=>trace?.remove();
    const frame=requestAnimationFrame(()=>{
      if(reduce.matches||document.hidden)return;
      const board=cue.type==='board';
      const page=board?document.querySelector('.board[open]'):document.body;
      const spot=page?.querySelector(board?'.star-map':'aside.cards [data-type="'+cue.type+'"] header .intent-mark');
      const b=spot?.getBoundingClientRect();
      if(!page || !b || !b.width || !b.height || b.bottom<0 || b.top>innerHeight)return;
      const x=b.x+b.width/2,y=b.y+b.height/2;
      const d=Math.hypot(x-a.x,y-a.y);
      if(d<52 || d>innerWidth*.9)return;
      const ns='http://www.w3.org/2000/svg';
      const node=trace=document.createElementNS(ns,'svg');
      node.setAttribute('aria-hidden','true');node.classList.add('intent-journey');
      node.setAttribute('width',String(innerWidth));node.setAttribute('height',String(innerHeight));
      const path=document.createElementNS(ns,'path');
      const h=Math.min(86,d*.16);
      path.setAttribute('d','M'+a.x+' '+a.y+' Q'+((a.x+x)*.5)+' '+(Math.max(14,Math.min(a.y,y)-h))+' '+x+' '+y);
      path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.25');path.setAttribute('fill','none');
      path.setAttribute('pathLength','1');path.setAttribute('stroke-linecap','round');
      node.append(path);page.append(node);
      const flight=path.animate([
        {strokeDasharray:'0 1',strokeDashoffset:'0',opacity:0},
        {strokeDasharray:'.21 1',strokeDashoffset:'-.23',opacity:.56,offset:.38},
        {strokeDasharray:'.12 1',strokeDashoffset:'-.82',opacity:.32,offset:.78},
        {strokeDasharray:'0 1',strokeDashoffset:'-1',opacity:0},
      ],{duration:Math.min(430,230+d*.35),easing:'cubic-bezier(.23,.72,.37,.98)'});
      void flight.finished.then(stop,stop);
    });
    const events=['pointerdown','wheel','keydown','visibilitychange','resize'];
    events.forEach(e=>window.addEventListener(e,stop,true));
    reduce.addEventListener('change',stop);
    return ()=>{cancelAnimationFrame(frame);stop();events.forEach(e=>window.removeEventListener(e,stop,true));reduce.removeEventListener('change',stop)};
  },[cue]);
  return confirmed;
}
