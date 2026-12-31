import {studyProjection,studyRecord} from './study-projection.mjs';
import {requestedPages,playbackAnchor} from './anchor-parse.mjs';
import {courseGuard} from './course-identity.mjs';
import {parseTopic} from './query.mjs';
import {cnToInt} from './temporal.mjs';
// Resolve only indexed chunk IDs. No file paths supplied by the model.
export function documentRows(db,row,separatePages=false) {
  if(studyRecord(row)){
    const page=studyProjection(db,row);
    return [{id:page.id,heading:page.heading_path,text:page.text,timestamp:page.timestamp,catalogOnly:true}];
  }
  const corpus=row.corpus_file && /_chat$/.test(row.source_type);
  return db.prepare(`SELECT id,heading_path heading,text,speaker_label,timestamp,meta_json FROM chunks WHERE ${corpus?'corpus_file':'source_path'}=?
    ORDER BY ${corpus?'timestamp_ms,rowid':'chunk_index,rowid'}`).all(corpus?row.corpus_file:row.source_path)
    .flatMap(({meta_json,...r})=>{
      const meta=JSON.parse(meta_json||'{}');
      if (meta.tableHeader && !r.text.startsWith(meta.tableHeader)) r.heading=[r.heading,meta.tableHeader].filter(Boolean).join(' · ');
      if (Number.isSafeInteger(meta.page) && meta.page>0) r.page=meta.page;
      if (meta.filenameOnly) r.filenameOnly=true;
      if(Array.isArray(meta.videoSeconds) && meta.videoSeconds.length===2 && meta.videoSeconds.every(Number.isSafeInteger))
        r.videoSeconds=meta.videoSeconds;
      if (separatePages && !corpus && !r.page && !r.filenameOnly && ['course_doc','obsidian','wechat_file','mail_attachment','project_doc'].includes(row.source_type)) return pageViews(r);
      return corpus?{...r,heading:[r.speaker_label,r.timestamp,r.heading].filter(Boolean).join(' · ')}:r;
    });
}
const folded=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[ \t]+/g,' ');
const boiler=/^(?:什么|问的|关于|帮我|哪个|在讲|讲了|一下|课件|给我|告诉|我的|讲义|文件|里面|课程|how|what|that|the|where|is|are|to|do|week|lecture|csci|engr|tutorial|workshop)$/;
function tags(query) {
  const {rest}=parseTopic(folded(query));
  const tags=new Set();
  for (const key of rest.match(/[a-z][a-z0-9_]*(?:[-.]\d+)*|[-+]?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[一-龥]+/g)||[]) {
    if (/^[一-龥]/.test(key)) {
      for (let j=0;j+1<key.length;j++) tags.add(key.slice(j,j+2));
    } else tags.add(key);
  }
  return [...tags].filter(t=>!boiler.test(t)).slice(0,36).map(t=>{
    if (/^[一-龥]/.test(t)) return {test:s=>s.includes(t),weight:2};
    const exact=t.replace(/[.+-]/g,'\\$&');
    const num=/^[+-]?\d/.test(t);
    const re=new RegExp(num?'(?<![\\d.±+-])'+exact+'(?![\\d]|\\.\\d|e[+-]?\\d)':'(?<![a-z0-9])'+exact+'(?![a-z0-9])');
    return {test:s=>re.test(s),weight:num||/\d/.test(t)?9:Math.min(7,t.length+1)};
  });
}
// 精确页码和已有字幕时间是硬约束。找不到锚点就返回空，不能拿最相似的一页冒充。
const pageToken=/(?:第\s*([零〇一二三四五六七八九十两]{1,3}|\d{1,4})\s*(?:页|张(?:幻灯片|投影片))|\b(?:page|slide)\s*#?\s*(\d{1,4})(?!\d))/giu;
const pg=m=>cnToInt(m[1]||m[2]);
export function anchorRequest(query) {
  const q=String(query||'').normalize('NFKC').toLowerCase();
  return requestedPages(q,pageToken)||playbackAnchor(q);
}
// 旧分段将后页以换行加方括号的形式塞进上一页正文。只还原旧分段器
// 写出的完整页标。引用、普通链接、正文里提到的“第 N 页”都不能声明页码。
function numbered(heading){
  const labels=String(heading||'').split(' > ');
  for(const h of labels.reverse()){
    const part=h.trim();
    if(!/^(?:第\s*(?:[零〇一二三四五六七八九十两]{1,3}|\d{1,4})\s*页|(?:page|slide)\s*#?\s*\d{1,4})(?:$|[：:·｜|—])/i.test(part))continue;
    const m=[...part.matchAll(pageToken)][0];
    if(m)return pg(m);
  }
}
export const getPage=r=>r.page??numbered(r.heading);
export function pageViews(r){
  if(r.page||!r.text?.includes('\n['))return [r];
  const views=[];
  let heading=r.heading||'',offset=0,found=false;
  const add=end=>{
    const text=r.text.slice(offset,end).trim(),page=numbered(heading);
    if(text)views.push({...r,heading,text,...(page?{page}:{})});
  };
  for (const match of r.text.matchAll(/\n\[([^\]\n]{1,480})\] /gu)){
    const next=match[1],nextPage=numbered(next);
    if(!nextPage&&!numbered(heading))continue;
    // 同一文档旧格式可能夹有小标题。它没有页标时不沿用上一页的归属。
    if(!nextPage&&!next.includes(' > '))continue;
    found=true;add(match.index);
    heading=next;offset=match.index+match[0].length;
  }
  if(!found)return [r];
  add(r.text.length);
  return views;
}
export function anchorMiss(a) {
  if(a?.manyPages)return '涉及的页数很多。请先选最多六页，方便逐页核对。';
  if(a?.invalidPages)return '页码范围有误，请确认起止位置。';
  const label=a?.pages?a.pages.map(n=>'第 '+n+' 页').join('、'):Math.floor(a.at/60)+' 分 '+a.at%60+' 秒';
  return '这次找到的材料中没有可核对的'+label+'，无法确认这个位置的内容。';
}
export function choose(rows,q,anchors=[],count=3,preferred=[]) {
  const terms=tags(q);
  const needles=anchors.filter(Boolean).map(folded);
  const {pages,at,invalidPages,manyPages}=anchorRequest(q)||{};
  if(invalidPages||manyPages)return [];
  const ranked=rows.map(({heading,text,filenameOnly,id,videoSeconds},i)=>{
    const page=pages&&getPage(rows[i]);
    if(pages&&!pages.includes(page))return;
    if(at!=null&&!(videoSeconds&&at>=videoSeconds[0]&&at<videoSeconds[1]))return;
    if(filenameOnly&&(pages||at!=null))return;
    const title=folded(heading),content=folded(text),s=title+' '+content;
    const rank=needles.findIndex(a=>s.includes(a));
    let score=rank>=0?11/(1+rank*.15):0;
    for (const {test,weight} of terms) {
      if (test(content)) score+=weight;
      if (test(title)) score+=weight*1.3;
    }
    const position=preferred.indexOf(id);
    if (position>=0) score+=100/(1+position*.5);
    if (filenameOnly) score-=1e4;
    return {i,score,page};
  }).filter(Boolean).sort((a,b)=>b.score-a.score||a.i-b.i);
  // 多页比较先给每一页一次机会。缺页时交由上游解释，避免假装比较完成。
  const required=pages?.map(p=>ranked.find(x=>x.page===p))||[];
  if(required.some(v=>!v))return [];
  const selected=[...new Set([...required,...ranked])].slice(0,Math.max(required.length,count));
  return selected.sort((a,b)=>a.i-b.i).map(({i})=>({...rows[i],heading:rows[i].heading||'第'+(i+1)+'段'}));
}
export function excerpts(db,row,q,anchors=[],count=3,preferred=[]) {
  return choose(documentRows(db,row,!!anchorRequest(q)?.pages),q,anchors,count,preferred);
}
export function openDocument(db,id,q,anchors=[]) {
  const row=db.prepare('SELECT source_path,corpus_file,source_type FROM chunks WHERE id=?').get(id);
  if (!row) return '';
  if (courseGuard(db)(row))return '材料首页的课程声明与所在目录不一致，请核对来源。';
  const rows=documentRows(db,row,true);
  const line=r=>(r.heading?'【'+r.heading+'】\n':'')+r.text;
  const anchor=anchorRequest(q);
  if(anchor){
    const hit=choose(rows,q,anchors,20);
    return hit.length?hit.map(line).join('\n').slice(0,24000):anchorMiss(anchor);
  }
  const full=rows.map(line).join('\n');
  if (full.length<=24000) return full;
  const outline=[...new Set(rows.map(r=>r.heading||r.text.split('\n')[0]))].slice(0,60).map(t=>t.slice(0,45));
  const head='目录\n'+outline.join('\n')+'\n开头\n'+full.slice(0,1000)+'\n相关段落\n';
  const size=Math.floor((24000-head.length-20)/20);
  return head+choose(rows,q,anchors,20).map(r=>line(r).slice(0,size)).join('\n');
}

// 用户已经在资料图谱选定文件时也走同一段选择逻辑。仅由网关传入经过核对的路径。
export function selectedSlices(db,query,file){
  const where=anchorRequest(query);
  if(!where&&!/^study:\/\//.test(file))return;
  const row=db.prepare('SELECT * FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT 1').get(file);
  if(row && courseGuard(db)(row))return {list:[],meta:{notice:'这份材料的课程声明与目录冲突，请核对出处。'}};
  if (studyRecord(row)&&!where) {
    const x=studyProjection(db,row);
    const {id,title,source_path,source_type,heading_path,text,speaker,project,timestamp,catalogOnly}=x;
    return {list:[{id,title,source_path,source_type,heading_path,text,speaker,project,timestamp,catalogOnly}],meta:{}};
  }
  const list=row?excerpts(db,row,query,[],6).map(p=>({id:p.id,title:row.title,source_path:file,
    source_type:row.source_type,heading_path:p.heading,text:p.text,speaker:row.speaker,project:row.project,
    timestamp:row.timestamp,passages:[p]})):[];
  return {list,meta:list.length?{}:{notice:anchorMiss(where)}};
}
