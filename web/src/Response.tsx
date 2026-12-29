import { useEffect, useState, useRef, memo } from 'react';
import {rt} from './rt';

const names:Record<string,string>={board:'数据板',wiki:'知识库',messages:'消息',references:'资料',study:'学习',
  deadlines:'接下来',today:'今天',attention:'注意力',task:'任务',media:'音乐',desktop:'本机',answer:'思考中'};
// A shared line drawing for what was heard and what actually came back.
// No placeholder counts, filenames, tool invocation, transcript or inferred action.
const paths:Record<string,string>={
  messages:'M5 17.5 4 21l5-3h7a5 5 0 0 0 5-5V9a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v4q0 3 2 4.5M7 9h10M7 13h6',
  board:'M12 2a10 10 0 1 1-7.5 3.4M5 12a7 7 0 1 0 4-6.3M12 12 4.6 5M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  study:'M12 6.5C10 4.8 6 4 2 5v14c4-1 7 0 10 1.3C15 19 18 18 22 19V5c-4-1-8 0-10 1.5V20M5 9l4 .6m6 0 4-.6',
  wiki:'M5 7 12 3l7 4 1.5 8L12 21l-9-6 2-8L12 12l7-5M12 12v9M3 15l9-3 8.5 3',
  references:'M5 5v14a2 2 0 0 0 2 2h10m-9-5V4q0-2 2-2h6l4 4v10q0 2-2 2h-8q-2 0-2-2M16 2v5h4m-9 3h6m-6 3h4',
  today:'M2 18h20M5 15a7 7 0 0 1 14 0M12 3v2m-7 .8L6.5 7M19 5.8 17.5 7M7 21h10',
  deadlines:'M4 6a10 10 0 1 0 4-3M12 6v6l4 2M4 2v4h4',
  task:'M3 5h6m5 0 2 2 5-5M3 12h10m4 0h4M3 19h7m4 0h7',
  attention:'M3 17v-6m4.5 9V5M12 16V9m4.5 11V3M21 15V9',
  desktop:'M2 7q0-3 3-3h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3V7M2 8h20M8 21h8m-4-3v3',
  media:'M9 17V5l11-2v12M9 8l11-2M9 17a3.5 3 0 1 1-3.5-3H9m11 1a3.5 3 0 1 1-3.5-3H20',
  answer:'M4 12c0-10 16-10 16 0s-16 10-16 0M9 12h6'
};
export function Sign({kind}:{kind:string}) {
  if(!Object.hasOwn(paths,kind))return null;
  return <svg className="intent-mark" width="20" height="20" stroke="currentColor" fill="none" strokeWidth="1.55"
    strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden><path d={paths[kind]} pathLength="1" /></svg>;
}
type Prompt={kind:string;id:string;phase:'hear'|'work'};
// Listen only for the display payload, not the raw audio channel. No extra animation loop.
export function usePrompt(){
  const [prompt,show]=useState<Prompt>();
  const turn=useRef('');
  useEffect(()=>{
    const reset=()=>{show(undefined);turn.current='';};
    const visibility=()=>{if(document.hidden)reset()};
    const off=rt.on(m=>{
      if(m.t==='_conn'&&!m.connected || m.t==='_surface'&&!m.active || document.hidden)return reset();
      if(m.t==='user'){reset();turn.current=m.turn;return;}
      if(m.t==='cue'){
        if(m.kind && rt.surfaceActive && Object.hasOwn(names,m.kind)){
          show({kind:m.kind,id:m.utt,phase:'hear'});
        }else show(old=>old?.id===m.utt?undefined:old);
      }else if(m.t==='thinking'&&m.turn===turn.current){
        show({kind:Object.hasOwn(names,m.kind)?m.kind:'answer',id:m.turn,phase:'work'});
      }else if(['reply_delta','reply_done','reply_cut','card'].includes(m.t)){
        if(!m.turn||m.turn===turn.current)show(undefined);

      }else if(m.t==='flush'){
        if(m.reason!=='typed' && (!m.turn||m.turn===turn.current))show(undefined);
      }else if(['ignored','asr_error','dismiss','speech_start','wake'].includes(m.t))show(undefined);
    });
    document.addEventListener('visibilitychange',visibility);
    return ()=>{off();document.removeEventListener('visibilitychange',visibility)};
  },[]);
  useEffect(()=>{
    if(!prompt)return;
    const t=window.setTimeout(()=>show(undefined),prompt.phase==='hear'?2500:12000);
    return ()=>clearTimeout(t);
  },[prompt]);
  return prompt;
}

// Two continuous banks of fine curves. Their ends coincide, so the highlight moves
// through a single coherent form. All geometry is made once and stays independent of ASR.
const curves=Array.from({length:12},(_,i)=>{
  const k=(i-5.5)*1.85;
  return 'M1 18C29 18 40 '+(8+k)+' 59 17S90 '+(31-k*1.35)+' 112 18S144 18 161 18';
});
export const PromptMark=memo(({prompt:p}:{prompt:Prompt})=>
  <span key={p.kind} className="heard-kind" data-phase={p.phase} aria-hidden="true">
    <svg className="fibre" width="105" height="26" viewBox="0 0 162 36" fill="none" stroke="currentColor" strokeWidth=".85">
      {curves.map((d,i)=><path key={i} d={d} opacity={.18+i*.03} pathLength="1"/>)}
    </svg>
    <Sign kind={p.kind}/><b>{names[p.kind]}</b>
  </span>
);
