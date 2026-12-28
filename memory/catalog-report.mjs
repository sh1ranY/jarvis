// Short on-demand, read-only inventory. It never starts indexing or fetches a course.
// Run in the retrieval worker, not on the main thread that sends voice packets.
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {ROOTS,scanLibrary} from './library.mjs';
import {unitFit} from './units.mjs';
import {courseOf} from './courses.mjs';
import {courseGuard} from './course-identity.mjs';
import {courseMaterial,usableCourseVector} from './course-index.mjs';
import {courseCoverage} from './course-coverage.mjs';
import {catalogQuestion} from './catalog-question.mjs';
import {priorityReport,matchesRecord as confirmed} from './catalog-priority.mjs';
const academic=r=>['obsidian','course_doc'].includes(r.type);
const tables=(db,t)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
const numbers=a=>a.length? a.slice(0,12).join('、')+(a.length>12?'等 '+a.length+' 个':''):'';
function directory(db){
 const observed=tables(db,'file_observation');
 const sql='SELECT l.path,l.size,l.mtime_ms,l.status,l.source_type,l.content_sha,l.detail,l.chunks'+(observed?',o.ctime_ms':'')+
   ' FROM library_files l'+(observed?' LEFT JOIN file_observation o USING(path)':'');
 const files=db.prepare(sql).all();
 return new Map(files.map(r=>[r.path,r]));
}
function scopeMessage(scan){
 return scan.unavailable.length?'扫描范围内有 '+scan.unavailable.length+' 处目前无法访问，以下只统计能核对的部分。':'';
}
function library(db,scan,ledger){
 const count={ok:0,dup:0,empty:0,error:0,stale:0,changed:0,absent:0};
 for(const f of scan.files.values()){
   const r=ledger.get(f.path);
   if(!r)count.absent++;
   else if(!confirmed(r,f))count.changed++;
   else if(r.status==='dup'){
     const owner=ledger.get(r.detail);
     if(owner?.status==='ok'&&owner.content_sha===r.content_sha)count.dup++;
     else count.stale++;
   }
   else if(r.status==='ok'&&r.chunks>0)count.ok++;
   else if(r.status==='empty')count.empty++;
   else count.error++;
 }
 const last=tables(db,'ingestion_runs')?db.prepare('SELECT completed_at FROM ingestion_runs ORDER BY id DESC LIMIT 1').get():null;
 const spoken=(scopeMessage(scan)?'有目录暂时查不了。':'')+'本机有 '+count.ok+' 份文件登记了正文，'+(count.absent+count.changed)+' 份待登记或更新，'+count.error+' 份读取失败。';
 const text=[spoken,scopeMessage(scan),'按当前可扫描的 '+scan.files.size+' 个文件路径核对，另有 '+count.dup+' 份能追到原件的副本、'+count.stale+' 份副本关联待核、'+count.empty+' 份没有抽到正文。没有登记 '+count.absent+' 份，文件变化 '+count.changed+' 份。',
   last&&!last.completed_at?'最近一次同步还没有完成标记。':'',
   '只核对本机文件和登记状态。旧文件的同名替换、正文质量和向量完整性还需单独核实。聊天、邮件和线上练习库另算。'].filter(Boolean).join('\n\n');
 return {text,spoken};
}
function courses(db,requested,scan,ledger){
 const found=new Set(),unit=requested.unit;
 const fits=p=>!unit||unitFit(p,unit)===1;
 const suffix=unit?' 第 '+unit.n+(unit.kind==='week'?' 周':' 讲'):'';
 if(unit?.n===0)return {text:'零号单元是导学入口。要核对线上正文，请明确说“练习库 '+requested.codes[0]+' 第零'+(unit.kind==='week'?'周':'讲')+'”。本次没有联网。'};
 if(!requested.codes.length)for(const f of scan.files.values()){
   if(requested.next&&!f.path.includes('下学期'))continue;
   const code=courseOf(f);if(code)found.add(code);
 }
 const which=requested.codes.length?requested.codes:[...found].sort();
 if(!which.length)return {text:[scopeMessage(scan),'本机还没找到能按目录明确归属的这批课件。报一下课号，我可以单独核对。'].filter(Boolean).join('')};
 const wanted=new Set(which.slice(0,12));
 const version=tables(db,'course_vectors');
 const segments=db.prepare('SELECT c.id,c.title,c.heading_path,c.source_type,c.source_path,c.meta_json,c.text,length(c.text) n'+
   (version?',v.course indexedCourse,v.model,v.v,v.digest':'')+' FROM chunks c'+
   (version?' LEFT JOIN course_vectors v ON v.id=c.id':'')+' WHERE c.source_path=? AND coalesce(json_extract(c.meta_json,\'$.filenameOnly\'),0)=0');
 const guard=courseGuard(db),state=new Map([...wanted].map(k=>[k,{ready:0,eligible:0,mismatch:0,removed:0}]));
 const files=new Map();
 for(const f of scan.files.values()){
   const code=courseOf(f);
   if(!wanted.has(code)||!fits(f.path))continue;
   files.set(f.path,f);
   const r=ledger.get(f.path);
   if(!r)continue;
   if(!confirmed(r,f)){r.mtime_ms=-1;continue;}
   if(r.status!=='ok'||guard(r)||!courseMaterial({source_path:r.path,source_type:r.source_type,project:code}))continue;
   const rows=segments.all(f.path);
   const s=state.get(code);
   if(!rows.length||r.chunks!==rows.length){r.status='error';s.mismatch++;continue;}
   for(const row of rows){
     if(row.n<18||!courseMaterial(row))continue;
     s.eligible++;if(version&&usableCourseVector(row,code))s.ready++;
   }
 }
 for(const r of ledger.values())if(['course_doc','obsidian'].includes(r.source_type)&&!scan.files.has(r.path)&&fits(r.path)){
   const code=courseOf(r);if(state.has(code))state.get(code).removed++;
 }
 const summary=courseCoverage(files,scan.missing.filter(f=>wanted.has(courseOf(f))&&fits(f.path)),ledger,guard);
 const report=[],summaryLines=[];
 for(const code of wanted) {
  const label=code+suffix;
  const r=summary.courses.find(x=>x.code===code),s=state.get(code);
  if(!r?.paths){
   const note=[r?.large&&r.large+' 份超出大小限制',r?.videos&&r.videos+' 个视频',s.removed&&s.removed+' 条旧路径未在本轮扫描里出现'].filter(Boolean).join('、');
   report.push(label+' 还没有可核对的本机课程正文。'+(note?note+'。':''));
   summaryLines.push(label+' 还没找到正文');continue;
  }
  const issues=[[r.unseen,'份未登记'],[r.modified,'份有变动'],[r.failed,'份读取或索引不完整'],[r.conflict,'份课号冲突'],
   [r.empty,'份没抽到正文'],[r.large,'份超出大小限制'],[s.removed,'条旧路径未出现在本轮扫描中']].filter(([n])=>n).map(([n,x])=>n+' '+x);
  const counts=label+' 有 '+r.textSources+' 份可用资料，共 '+r.textChunks+' 段';
  const units=[r.lecture.length?'讲次 '+numbers(r.lecture):'',r.week.length?'周次 '+numbers(r.week):''].filter(Boolean).join('，');
  const vectors=s.eligible?(version?'逐段向量已核对 '+s.ready+' / '+s.eligible+' 段。':'还没启用逐段向量。'):'这次没有符合逐段编码长度的正文。';
  const fail=issues.join('，');
  const vectorGap=s.eligible>s.ready?(version?'，有 '+(s.eligible-s.ready)+' 段还没核实逐段向量':'。逐段向量还没启用'):s.eligible?'，逐段向量已就绪':'';
  summaryLines.push(counts+(fail?'，'+fail:'')+vectorGap);
  report.push([counts+'。'+vectors,fail?'待查的有 '+fail+'。':'这次没发现登记异常。',
    '本轮看到 '+r.paths+' 条候选路径，其中 '+r.duplicate+' 条按重复处理。'+(units?'能辨认的编号有'+units+'。':'没有识别到明确的周次或讲次。')].join('\n'));
 }
 const lead=[scopeMessage(scan),unit?'这里只统计路径中明确标了该编号的资料，跨多讲的合集另算。':'',requested.next?'本次按路径写有“下学期”的课号筛选，未核对实际选课。':'',which.length>wanted.size?'课程较多，只列出前 '+wanted.size+' 门。':''].filter(Boolean).join('');
 const simple=summaryLines.length===1?summaryLines[0]+'。':summaryLines.length+' 门课的分段和待查项已列在屏幕上。';
 const spoken=(scan.unavailable.length?'有目录暂时查不了。':'')+(simple.length<=100?simple:simple.slice(0,simple.indexOf('段')+1)+'。待查项列在屏幕上了。');
 return {spoken,text:[lead,...report,'这里统计课程目录和个人笔记中适用的正文。逐段向量另核对至少 18 个字符的分段。全文检索和逐段向量是分开统计的。编号仅来自路径，不能据此断定整学期材料齐全。未访问线上练习库。'].filter(Boolean).join('\n\n')};
}
export function catalogReport(dir,q,roots=ROOTS){
 const request=catalogQuestion(q);if(!request)return;
 if(!dir||!path.isAbsolute(dir))throw Error('data dir');
 const scan=scanLibrary(request.scope==='courses'?roots.filter(academic):roots);
 const db=new DatabaseSync(path.join(dir,'memory.db'),{readOnly:true});
 try{
   db.exec('PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; PRAGMA busy_timeout=750; BEGIN');
   const ledger=directory(db);
   let answer=request.scope==='courses'?courses(db,request,scan,ledger):library(db,scan,ledger);
   if(request.priorities&&request.unit?.n!==0){
     const all=request.scope==='library';
     const files=all?scan.files:new Map([...scan.files].filter(([,f])=>
       (!request.codes.length||request.codes.includes(courseOf(f)))&&(!request.next||f.path.includes('下学期'))&&
       (!request.unit||unitFit(f.path,request.unit)===1)));
     const brief=priorityReport(files,ledger,{guard:courseGuard(db)});
     const lead=scan.unavailable.length?'有目录暂时查不了。':'';
     const prefix=!all&&!request.codes.length&&request.next?'仅看目录中标有“下学期”的材料。':'';
     answer={spoken:lead+prefix+brief.spoken,text:[lead+prefix+brief.text,answer.text].join('\n\n')};
   }
   return {...answer,checkedAt:new Date().toISOString()};
 }finally{db.close()}
}
