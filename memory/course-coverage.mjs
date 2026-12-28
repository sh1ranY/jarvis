// 课号来自最近的所属目录。只统计本机课件和个人笔记，练习库目录另算。
// 此处不保存路径、正文、问题、学生答卷、视频或新的映射表。
import {courseOf,names} from './courses.mjs';
import {courseMaterial} from './course-index.mjs';
import {unitFit} from './units.mjs';
import path from 'node:path';
const tracked=type=>type==='course_doc'||type==='obsidian';
const ext=p=>path.extname(p).toLowerCase();
const identify=key=>({code:key,paths:0,reference:0,duplicate:0,linkedOutside:0,conflict:0,unseen:0,modified:0,failed:0,
  empty:0,textSources:0,textChunks:0,captions:0,videos:0,archives:0,tables:0,large:0,lecture:new Set(),week:new Set()});
function listUnits(file,to){
  // 有明确编号才计入。范围、含多个讲次的合集，不能当作每一讲都齐全。
  const part=file.split('/').slice(-4).join('/');
  for(const kind of ['lecture','week']){
    const token=kind==='lecture'?'lec(?:ture)?|l':'week|wk|w';
    const zh=kind==='lecture'?'讲':'周';
    if(!new RegExp('(?<![a-z])(?:'+token+')s?[ _-]*\\d|第[^/]{1,5}'+zh,'i').test(part))continue;
    for(let n=1;n<=36;n++)if(unitFit(part,{kind,n})===1)to[kind].add(n);
  }
}
export function courseCoverage(files,missing,ledger,guard=()=>undefined){
 const courses=new Map(Object.keys(names).map(c=>[c,identify(c)]));
 let noCode=0;
 const get=c=>{if(!courses.has(c))courses.set(c,identify(c));return courses.get(c)};
 for(const f of files.values()){
   if(!tracked(f.type))continue;
   const code=courseOf(f);
   if(!code){noCode++;continue}
   const item=get(code),row=ledger.get(f.path);
   item.paths++;
   if(!row){item.unseen++;continue}
   if(row.size!==f.size||row.mtime_ms!==f.mtimeMs){item.modified++;continue}
   if(row.status==='dup'){
     const original=ledger.get(row.detail);
     if(original?.status!=='ok'||original.content_sha!==row.content_sha){item.failed++;continue}
     item.duplicate++;
     if(courseOf({path:row.detail})!==code)item.linkedOutside++;
     continue;
   }
   if(row.status==='empty'){item.empty++;continue}
   if(row.status!=='ok'||!row.chunks){item.failed++;continue}
   item.reference++;
   if(guard(row)){item.conflict++;continue}
   if(!courseMaterial({source_type:f.type,source_path:f.path,project:code}))continue;
   item.textSources++;item.textChunks+=row.chunks;
   if(['.vtt','.srt'].includes(ext(f.path)))item.captions++;
   listUnits(f.path,item);
 }
 for(const f of missing){
  if(!tracked(f.type))continue;
  const code=courseOf(f);if(!code)continue;
  const item=get(code),e=ext(f.path);
  if(!courseMaterial({source_type:f.type,source_path:f.path,project:code}))continue;
  if(f.reason==='文件太大')item.large++;
  if(f.reason!=='格式不支持')continue;
  if(['.mkv','.mp4','.mov','.m4v','.webm'].includes(e))item.videos++;
  if(['.zip','.7z','.tar','.rar'].includes(e))item.archives++;
  if(['.csv','.tsv','.mat'].includes(e))item.tables++;
 }
 return {noCode,courses:Array.from(courses.values(),item=>({...item,
   week:[...item.week].sort((a,b)=>a-b),lecture:[...item.lecture].sort((a,b)=>a-b)}))
   .sort((a,b)=>a.code.localeCompare(b.code))};
}
