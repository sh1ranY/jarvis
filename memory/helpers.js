// Pure helpers extracted from the working memory and revision modules.
// Only the sentence content participates in the overlap check.
export const withoutRefs=s=>(s||'').replace(/〔[^〕]*〕/g,'').trim();
export const ids=s=>[...s.matchAll(/〔([^〕]*)〕/g)].flatMap(m=>m[1].split(/[、,，\s]+/).filter(Boolean));
export const one=s=>typeof s==='string'&&!/[\r\n\u2028\u2029]/.test(s);
export const later=(a,b)=>b>a?b:a;
const pairs=s=>{const x=withoutRefs(s).replace(/[\s\p{P}]/gu,'');return new Set(Array.from({length:Math.max(0,x.length-1)},(_,i)=>x.slice(i,i+2)));};
export const keeps=(a,b,merge=false)=>{
  const was=pairs(a),now=pairs(b);
  if (merge&&!was.size) return withoutRefs(b).includes(withoutRefs(a).replace(/^-\s*/,''));
  return !merge&&was.size<10||[...was].filter(g=>now.has(g)).length>=was.size*.55;
};
export const ranks=list=>new Map([...new Set(list.filter(Boolean))].map((p,i)=>[p,i]));
