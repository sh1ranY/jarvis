// 没写课程代码的旧目录里，也可能有一整套编号讲义。只使用已入库的
// 开头和讲号进行交叉核对。仅作为待核对的参考资料，不授予本学期身份。
import path from 'node:path';
import {courseOf,codes} from './courses.mjs';
const series=new WeakMap();
const skip=/试卷|题库|历年试题|模拟题|题解|练习|试题|真题|答案|mock|quiz|question|solution|(?:past|exam).?paper|answer.?sheet/i;
const sequence=/^(?:\d{5,}[_\s-]+)?(?:lecture|lec)[ _-]*0?([1-9]\d?)(?!\d|\s*(?:[.‐‑–—-]|到|至|to\b)\s*\d)|^第\s*0?([1-9]\d?)\s*讲/i;

export function referenceSeries(db){
  // Also invalidate after a commit on another connection or a write by this connection.
  let rev,rows,first;
  try {
    rev=db.prepare('PRAGMA data_version').get().data_version+'/'+db.prepare('SELECT total_changes() n').get().n;
    const prev=series.get(db);
    if(prev?.rev===rev)return prev.groups;
    rows=db.prepare("SELECT path,chunks FROM library_files WHERE source_type='course_doc' AND status='ok' AND chunks>0 AND "+
      "(path LIKE '%lec%' OR path LIKE '%讲%') ORDER BY path").all();
    first=db.prepare('SELECT substr(text,1,1000) body FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT 4');
  } catch {return []}
  const folders=new Map(),groups=[];
  for(const r of rows){
    if(!/\.(?:pdf|pptx?)$/i.test(r.path)||skip.test(r.path))continue;
    const title=path.parse(r.path).name.normalize('NFKC'),m=sequence.exec(title);
    if(!m || courseOf(r))continue;
    const n=Number(m[1]||m[2]);
    if(n>60)continue;
    const dir=path.dirname(r.path),list=folders.get(dir)||[];
    list.push({...r,title,n});folders.set(dir,list);
  }
  for(const list of folders.values()){
    if(list.length<3||list.length>250)continue;
    const all=new Set(),items=[];
    for(const r of list){
      const body=first.all(r.path).map(t=>t.body).join('\n').normalize('NFKC').slice(0,1200);
      const found=codes(body);
      for(const code of found)all.add(code);
      if(found.length!==1 || /先修|前置课|prerequisite|references? to\b/i.test(body)) continue;
      const opening=body.match(/\b(?:lecture|lec)[\s:._-]*0?([1-9]\d?)(?!\d)/i);
      if(opening&&+opening[1]!==r.n)continue;
      items.push(r);
    }
    // No assignment by association. Every admitted document must carry the
    // same code, including the ones that look like neighbours.
    if(all.size!==1||items.length/list.length<.6||new Set(items.map(x=>x.n)).size<3)continue;
    groups.push({code:[...all][0],items:items.sort((a,b)=>a.n-b.n)});
  }
  series.set(db,{rev,groups});
  return groups;
}
export function referenceOverview(db){
  return referenceSeries(db).map(({code,items})=>({code,documents:items.length,
    chunks:items.reduce((n,x)=>n+x.chunks,0),lecture:[...new Set(items.map(x=>x.n))]}));
}
export function referenceUnit(db,code,unit){
  if(unit?.kind!=='lecture')return [];
  return referenceSeries(db).filter(g=>g.code===code).flatMap(g=>g.items)
    .filter(r=>r.n===unit.n)
    .map(({path,title})=>({path,title,fit:1,rank:0,old:true,unassigned:true,secondary:true}));
}
