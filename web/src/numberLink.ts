import {useEffect} from 'react';
import type {Turn} from './types';
import type {Cue} from './resultMotion';

export const value=(x:string)=>Number(x.replace(/[,，]/g,''));
export const figures=()=>Array.from(document.querySelectorAll<HTMLElement>('aside.cards [data-type=messages] .tally-number'));

function sources(reply:Element,targets:HTMLElement[]){
  const result=[];
  for(const [i,target] of targets.entries()){
    const source=reply.querySelector<HTMLElement>('[data-tally="'+i+'"] span');
    const text=source?.textContent;
    if(!source||!text||value(text)!==value(target.textContent||''))continue;
    const a=source.getBoundingClientRect(),b=target.getBoundingClientRect();
    const x=a.x+a.width/2,y=a.y+a.height/2,X=b.x+b.width/2,Y=b.y+b.height/2;
    if(!reply.contains(document.elementFromPoint(x,y))||!target.contains(document.elementFromPoint(X,Y)))continue;
    result.push({x,y,X,Y,text,target});
  }
  return result;
}

export function useNumberLink(cue:Cue|undefined,last:Turn|undefined,linked:string|undefined,covered:boolean){
  const eligible=!!linked && !covered && last?.id===linked && last?.done && !last.cut && cue?.type==='messages' && !cue.changed;
  useEffect(()=>{
    if(!eligible || document.hidden || !Element.prototype.animate)return;
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    if(reduce.matches || matchMedia('(width < 840px)').matches)return;
    const jobs:Animation[]=[],copies:HTMLElement[]=[];
    let frame=0;
    const finishBy=performance.now()+205;
    const stop=()=>{cancelAnimationFrame(frame);for(const job of jobs)job.cancel();for(const el of copies)el.remove()};
    const locate=()=>{
      const reply=document.querySelector('article[data-latest] .jarvis');
      const numbers=figures();
      if(!reply||numbers.length!==3||reduce.matches||document.hidden)return;
      const pairs=sources(reply,numbers);
      if(pairs.length<2){
        // The very first answer can arrive during the one-to-two-column shift.
        // Read the final coordinates once visible, or leave the figures alone.
        if(performance.now()<finishBy)frame=requestAnimationFrame(locate);
        return;
      }
      pairs.forEach(({x,y,X,Y,text,target},i)=>{
        const el=document.createElement('span');
        el.className='number-link';el.setAttribute('aria-hidden','true');
        el.textContent=text;document.body.append(el);copies.push(el);
        const keys=Array.from({length:19},(_,k)=>{
          const time=k/18,u=time*time*(3-2*time),rise=4*u*(1-u)*Math.min(54,Math.max(18,y*.22));
          const px=x+(X-x)*u,py=y+(Y-y)*u-rise;
          return {transform:'translate3d('+px+'px,'+py+'px,0) translate(-50%,-50%) scale('+(1-.25*Math.sin(Math.PI*u))+')',
            opacity:Math.min(.75,time*5,(1-time)*4)};
        });
        const delay=i*86;
        const light=el.animate(keys,{delay,duration:535,fill:'both'});
        const settle=target.animate([{transform:'none'},{transform:'translateY(-1px) scale(1.045)',offset:.42},{transform:'none'}],
          {delay:delay+442,duration:204,easing:'ease-out'});
        jobs.push(light,settle);
        void light.finished.then(()=>el.remove(),()=>el.remove());
      });
    };
    frame=requestAnimationFrame(locate);
    const interruptions=['pointerdown','wheel','keydown','visibilitychange','resize'];
    interruptions.forEach(k=>window.addEventListener(k,stop,true));
    reduce.addEventListener('change',stop);
    return ()=>{stop();interruptions.forEach(k=>window.removeEventListener(k,stop,true));reduce.removeEventListener('change',stop)};
  },[eligible,cue]);
}
