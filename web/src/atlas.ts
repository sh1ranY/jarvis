import { useEffect, useState } from 'react';
import type { AtlasNode } from './types';

const london = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/London', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});
const integer = new Intl.NumberFormat('en-GB');
export const stamp = (at?:string|number|null) => at && Number.isFinite(+new Date(at)) ? london.format(new Date(at)) : '暂无记录';
export const count = (n?:number|null) => n==null ? '—' : integer.format(n);
export const PAGE = 5;

export function useMedia(query:string) {
  const [on,set] = useState(()=>matchMedia(query).matches);
  useEffect(()=>{
    const media = matchMedia(query);
    const sync = ()=>set(media.matches);
    sync();
    media.addEventListener('change',sync);
    return ()=>media.removeEventListener('change',sync);
  },[query]);
  return on;
}

interface Branch<T> { items:T[]; total:number; trail?:Record<string,AtlasNode> }
export function useBranch<T>(at:string,options:Record<string,string>|null,refresh:()=>void) {
  const url = options && '/api/analytics?'+new URLSearchParams({at,...options}).toString();
  const [state,set] = useState<{url:string;data?:Branch<T>;error?:boolean}>();
  useEffect(()=>{
    if (!url) return;
    const cancel = new AbortController();
    fetch(url,{signal:cancel.signal,cache:'no-store'}).then(async r=>{
      if (r.status===409) { refresh(); return; }
      if (!r.ok) throw Error();
      const data = await r.json();
      if (!Array.isArray(data.items)) throw Error();
      if (!cancel.signal.aborted) set({url,data});
    }).catch(()=>{ if (!cancel.signal.aborted) set({url,error:true}); });
    return ()=>cancel.abort();
  },[url,refresh]);
  return state?.url===url ? state : undefined;
}
