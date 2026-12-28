// Score only the text being shown, and verify it against the original passage.
// A wrap in "non-functional" must not create evidence for its opposite.
export function shownParts(incoming,terms,max=3,width=480){
 const pool=[];
 for(const [p,row] of incoming.entries()){
   const visible=terms.filter(t=>t.test(row.text));
   let unseen=visible;
   const windows=[];
   for(let start=0;start<row.text.length;start+=Math.max(1,Math.floor(width/2)-10)){
     const slice=row.text.slice(start,start+width-(start?1:0));
     const text=(start?'…':'')+slice;
     const marks=visible.filter(t=>t.test(slice));
     windows.push({...row,p,start,text,marks,short:start+slice.length<row.text.length});
     if(!visible.length||!windows.at(-1).short||marks.length===visible.length)break;
   }
   // Keep extra windows only when necessary to show a different term.
   const weight=a=>a.marks.filter(t=>unseen.includes(t)).length;
   do{
     const best=windows.sort((a,b)=>weight(b)-weight(a)||a.start-b.start)[0];
     if(!best||unseen.length&&!weight(best))break;
     pool.push(best);unseen=unseen.filter(t=>!best.marks.includes(t));
   }while(unseen.length);
 }
 const remain=new Set(terms),out=[];
 const gain=r=>r.marks.filter(t=>remain.has(t)).length;
 while(pool.length&&out.length<max){
   pool.sort((a,b)=>gain(b)-gain(a)||a.p-b.p||a.start-b.start);
   const item=pool.shift();
   if(out.some(v=>v.p===item.p)&&!gain(item))continue;
   item.marks.forEach(t=>remain.delete(t));out.push(item);
 }
 return out.sort((a,b)=>a.p-b.p||a.start-b.start).map(({p,start,marks,...v})=>({...v,terms:marks.map(m=>m.name)}));
}
