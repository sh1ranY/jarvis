// 一次提问带哪几页 Wiki。门槛来自私人资料上的测量：闲聊的相似度最高 0.37，真正相关的最低 0.42。
import {cosine} from '../memory/vectors.mjs';

export const THRESHOLD=.41;   // 没点名时，相似度至少要到这里
export const NAMED=.25;       // 点到名字或别名的加分
export const SECOND=.05;      // 第二页最多比第一页低这么多，除非它也被点名

const keys=p=>[p.name,...p.aliases].filter(a=>/^[a-z0-9 ]+$/i.test(a)?a.length>=3:a.length>=2);
export function named(p,q) {
  return keys(p).sort((a,b)=>b.length-a.length).find(a=>{
    const x=a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return new RegExp(/^[a-z0-9 ]+$/i.test(a)?'(?<![a-z0-9])'+x+'(?![a-z0-9])':x,'i').test(q);
  })||'';
}

export function selectPages(pages,q,vector) {
  const ranked=[];
  for (const p of pages) {
    const hit=named(p,q), sim=vector&&p.vector?cosine(vector,p.vector):0;
    if (hit||sim>=THRESHOLD) ranked.push({page:p,hit,sim,score:sim+(hit?NAMED:0)});
  }
  ranked.sort((a,b)=>b.score-a.score);
  return ranked.filter(r=>r.hit||r.sim>=ranked[0].sim-SECOND).slice(0,2);
}
