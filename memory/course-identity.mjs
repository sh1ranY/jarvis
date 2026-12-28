// 文件名和目录只提供候选归属。课程声明与所在目录冲突时，不自动改名、移动或改属。
// 只认首页的明确标识，正文提及其他课程、先修课和并列课程不构成冲突。
import {courseOf,codes,cleanCode} from './courses.mjs';

const label=/(?:^|\n|\s)(?:(?:module|course|subject)\s+(?:code|id)|课程(?:代码|编号|代号)|课号)[ \t\r\n|:：=\-]*(?:\*\*)?((?:CSCI|ENGR)[ _.-]*[1-9]\d{2})(?!\d)/i;
const headline=/^(?:#{1,6}\s*|课程资料[·:]\s*)?((?:CSCI|ENGR)[ _.-]*[1-9]\d{2})(?!\d)(?:\s*[|｜:：·—–\-]\s*|\s+(?=(?:lecture|lec|week|workshop|tutorial|module|seminar|part\s+[a-z0-9]{1,3}\b|第|实验|课程))|$)/i;
export function declaredCourse(head,text) {
 const clean=s=>String(s||'').normalize('NFKC').replace(/^\uFEFF/,'').trim();
 const opening=clean(text).slice(0,1050);
 const found=new Set();
 // A title with no body may be inherited in heading_path after chunking.
 // Its subject declaration is still part of the first page.
 const root=clean(head).split(' > ')[0];
 for (const source of [root,opening]) {
  for(const m of source.matchAll(new RegExp(label.source,'ig'))){
   const line=source.slice(m.index).trimStart().split('\n').slice(0,m[0].trimStart().split('\n').length).join(' ');
   if(codes(line).length>1||/先修|前置|prerequisite/i.test(line))continue;
   found.add(cleanCode(m[1]));
  }
 }
 const first=opening.replace(/^---\s*\n[\s\S]{0,540}?\n---\s*\n/,'').split('\n').find(line=>line.trim()&&!/^#{1,5}\s*第\s*\d+\s*页/.test(line.trim()));
 for(const title of [root,clean(first)]){
  const m=headline.exec(title.replace(/^图里的字[:：]\s*/u,''));
  if(!m)continue;
  const line=title.slice(0,96);
  if(codes(line).length>1||/先修|回顾|前置|复习上学期|例题来自|prerequisite|revision of/i.test(line))continue;
  found.add(cleanCode(m[1]));
 }
 return found.size===1?[...found][0]:undefined;
}
export function courseConflict(row,head='',text='') {
 if(!row||!['course_doc','obsidian'].includes(row.source_type||row.type))return;
 const folder=courseOf({path:row.source_path||row.path});
 if(!folder)return;
 const declared=declaredCourse(head,text);
 if(declared&&declared!==folder)return {folder,declared};
}
export function courseGuard(db) {
 let read;
 try{read=db.prepare('SELECT heading_path,substr(text,1,1050) body FROM chunks WHERE source_path=? AND chunk_index=0 LIMIT 1')}
 catch{return ()=>undefined}
 const seen=new Map();
 return row=>{
   const file=row?.source_path||row?.path;
   if(!file||!['course_doc','obsidian'].includes(row.source_type||row.type))return;
   if(!seen.has(file)){
     const c=courseOf({path:file})&&read.get(file);
     seen.set(file,c&&courseConflict(row,c.heading_path,c.body));
   }
   return seen.get(file);
 };
}
