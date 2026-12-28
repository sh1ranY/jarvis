import { useEffect, useMemo, useState } from 'react';
import { useBranch } from './atlas';
import type { AtlasNode } from './types';
import type { Point } from './starIndex';

export type Aim={point:Point;x:number;y:number;inspect?:boolean};

// 指针擦过只显示本地元数据；停稳或点下之后，才向既有只读接口取一个名字。
export function useStarDetail(version:string,aim:Aim|undefined,refresh:()=>void,pick:(n:AtlasNode)=>void) {
  const cache=useMemo(()=>new Map<string,AtlasNode>(),[version]);
  const [settled,setSettled]=useState<Point>();
  const p=aim?.point;
  const id=p && p.topic+':'+p.position;
  const known=id?cache.get(id):undefined;
  useEffect(()=>{
    if (!p || aim?.inspect || known) return;
    const timer=setTimeout(()=>setSettled(p),180);
    return ()=>clearTimeout(timer);
  },[p,aim?.inspect,known]);
  const asked=p && !known && (aim?.inspect || settled===p);
  const response=useBranch<AtlasNode>(version,asked ? {parent:p.topic,offset:String(p.position),limit:'1'}:null,refresh);
  const one=response?.data?.items[0];
  const node=known || (one?.type==='file' && one.parent===p?.topic &&
    (one.position==null || one.position===p?.position) ? one : undefined);
  useEffect(()=>{
    if(!node || !id) return;
    if(!cache.has(id)) {
      if(cache.size>=32) cache.delete(cache.keys().next().value!);
      cache.set(id,node);
    }
    if(aim?.inspect) pick(node);
  },[node,id,cache,aim?.inspect,pick]);
  return {node,ready:!!known || !!asked,missing:!!response?.error || (!!response?.data && !node)};
}
