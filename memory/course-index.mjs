/**
 * 课件的段落索引。每个向量直接对应已有的分段 ID，不保存正文副本。
 * 按课程筛选之后再算精确相似度，避免先从全部资料取前几十名漏掉新课。
 * 每批落盘，换版本只算变化的段，删除和同名替换不会靠旧向量返回旧证据。
 */
import {courseGuard} from './course-identity.mjs';
import {createHash} from 'node:crypto';
import {courseOf,isCode} from './courses.mjs';
import {COURSE_FORMAT} from './course-corpus.mjs';
import {quantize} from './title-index.mjs';
import {QMD_EMBED_MODEL} from './title-index.mjs';

export const revision=QMD_EMBED_MODEL+'#passage-int8-v1';
const excluded=/题库|试卷|卷子|试题|题目册|解析册|考试记录|真题|模拟题|验收|考卷|错题|作答|题解|考试情报|考试与作业|规划|复习计划|索引目录|使用说明|备考计划|对照表|逐字稿|旧版|历史补充|归档|往年|往届|\/90 |\/98 |\/99 |[Pp]ast.?[Pp]aper|quiz|kahoot|exam.?paper|question.?bank|mock|transcript|solution|answer.?sheet|\.codex\/|课后题|测验|练习册|习题|练习题|选择题|question.?paper|practice.?paper/i;
// 同一课程目录里可能放有外校的旧资料。文件名明确写了其他课号时，只允许按文件名专门查它。
export function otherCourseFile(path,course){
  const file=String(path||'').split('/').pop().replace(/^\d{6,}__/, '');
  const head=file.match(/^(CSCI|ENGR|CPT|MATH|EEE|ENG|CAN|CS|CSE)[ _-]?(\d{3})(?!\d)/i);
  return !!head && isCode(course) && head[1].toUpperCase()+head[2]!==course;
}
export function courseMaterial(r) {
  const code=courseOf({path:r.source_path,project:r.project});
  return isCode(code) && !otherCourseFile(r.source_path,code)
    && !/(?:^|[ _./-])(?:example[ _-]?(?:exam|questions?)|sample[ _-]?(?:exam|questions?)|past[ _-]?exam|exam[ _-]?questions?|quicklook)(?:$|[ _./-])/i.test(r.source_path)
    && ['course_doc','obsidian'].includes(r.source_type) && !excluded.test(r.source_path)
    && !/"filenameOnly"\s*:\s*true/.test(r.meta_json||'');
}
function sentence(r){
  const title=r.title.replace(/^\d{6,}__|^\d{6,}$|\(Skipping animation\)|\(no video\)/ig,'').trim();
  const meta=JSON.parse(r.meta_json||'{}');
  return [title,r.heading_path,meta.tableHeader,r.text].filter(Boolean).join('\n').normalize('NFKC').slice(0,1400);
}
const digest=s=>createHash('sha256').update(s).digest('hex');
// Qwen3-Embedding-0.6B is used at its full 1024 dimensions in Jarvis.
// Check the same digest and model as passageReader, never infer readiness from a file count.
export function usableCourseVector(row,code,dimension=1024){
  return row.indexedCourse===code && row.model===revision && row.v?.length===dimension &&
    row.v.some(b=>b!==0) && digest(sentence(row))===row.digest;
}
export function prepareIndex(out){
  out.exec('CREATE TABLE IF NOT EXISTS course_vectors(id TEXT PRIMARY KEY,course TEXT NOT NULL,digest TEXT NOT NULL,model TEXT NOT NULL,v BLOB NOT NULL);'+
    'CREATE INDEX IF NOT EXISTS course_vector_prefix ON course_vectors(course,model);');
}
export async function syncCourseIndex(db,embed,{out=db,idle=async()=>{},progress=()=>{},all=false,only=null,batchSize=24}={}) {
  const exists=n=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(n);
  if (!all&&!exists('file_observation')) return {ready:0,changed:0};
  prepareIndex(out);
  // 旧资料只有走过显式升级才编码。初次安装不会引发整库过夜重算。
  const q="SELECT c.id,c.project,c.title,c.source_type,c.source_path,c.heading_path,c.meta_json,c.text FROM chunks c "+
    (all?'':'JOIN file_observation f ON f.path=c.source_path AND f.version='+COURSE_FORMAT+' ')+
    "WHERE c.source_type IN ('course_doc','obsidian') AND length(c.text)>=18 ORDER BY c.source_path,c.chunk_index";
  const old=new Map(out.prepare('SELECT id,course,digest,model FROM course_vectors').all().filter(r=>!only||only.has(r.course)).map(r=>[r.id,r]));
  const guard=courseGuard(db);
  const pending=[];
  let ready=0;
  for(const r of db.prepare(q).iterate()){
    if(!courseMaterial(r))continue;
    const course=courseOf({path:r.source_path,project:r.project});
    if(only&&!only.has(course))continue;
    if(guard(r))continue;
    const value=sentence(r),hash=digest(value),prior=old.get(r.id);
    old.delete(r.id);ready++;
    if (prior?.digest===hash&&prior.course===course&&prior.model===revision) continue;
    pending.push({id:r.id,course,hash});
  }
  const drop=out.prepare('DELETE FROM course_vectors WHERE id=?');
  const put=out.prepare('INSERT OR REPLACE INTO course_vectors VALUES(?,?,?,?,?)');
  const get=db.prepare('SELECT id,project,title,source_type,source_path,heading_path,meta_json,text FROM chunks WHERE id=?');
  function transaction(f) {
    out.exec('BEGIN IMMEDIATE');
    try{f();out.exec('COMMIT')}catch(e){out.exec('ROLLBACK');throw e}
  }
  transaction(()=>{for(const id of old.keys())drop.run(id)});
  let changed=0;
  if(!Number.isInteger(batchSize)||batchSize<=0)throw Error('invalid batch size');
  for (let i=0;i<pending.length;i+=batchSize) {
    await idle();
    const batch=pending.slice(i,i+batchSize).map(r=>({...r,row:get.get(r.id)}))
      .filter(r=>r.row&&digest(sentence(r.row))===r.hash);
    if(!batch.length)continue;
    const vecs=await embed(batch.map(r=>sentence(r.row)));
    transaction(()=>{
      batch.forEach((r,j)=>{
        const v=vecs[j]?.embedding;
        if(!v?.length||!Number.isFinite(Math.hypot(...v))||!Math.hypot(...v))throw Error('课程段落向量无效');
        const b=new Int8Array(v.length);
        quantize(v,b,0);
        put.run(r.id,r.course,r.hash,revision,Buffer.from(b.buffer));
      });
    });
    changed+=batch.length;
    progress({changed,total:pending.length,ready});
  }
  return {ready,changed,removed:old.size};
}
const present=db=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='course_vectors'").get();
export function passageReader(db,out=db) {
  if (!present(out))return;
  const find=db.prepare('SELECT * FROM chunks WHERE id=?');
  let last;
  return (code,v,limit=48)=>{
    if(!isCode(code)||!v?.length||!Number.isFinite(Math.hypot(...v)))return [];
    const marker=[code,v.length,out.prepare('PRAGMA data_version').get().data_version,out.prepare('SELECT total_changes() n').get().n].join('/');
    if (last?.marker!==marker) {
      const items=[];
      for(const r of out.prepare('SELECT id,digest,v FROM course_vectors WHERE course=? AND model=?').iterate(code,revision)) {
        if(r.v.length!==v.length) continue;
        const bytes=new Int8Array(r.v.buffer,r.v.byteOffset,r.v.length);
        let magnitude=0;
        for(let i=0;i<bytes.length;i++) magnitude+=bytes[i]*bytes[i];
        if(magnitude)items.push({id:r.id,hash:r.digest,bytes,norm:Math.sqrt(magnitude)});
      }
      last={marker,items};
    }
    const den=Math.hypot(...v)||1;
    const ranked=last.items.map(item=>{
      let dot=0;
      for(let j=0;j<v.length;j++)dot+=item.bytes[j]*v[j];
      return {id:item.id,hash:item.hash,cosine:dot/(item.norm*den)};
    }).sort((a,b)=>b.cosine-a.cosine);
    const top=[],guard=courseGuard(db);
    for(const hit of ranked){
      const row=find.get(hit.id);
      if(!row || !courseMaterial(row) || guard(row) || courseOf({path:row.source_path,project:row.project})!==code ||
          digest(sentence(row))!==hit.hash)continue;
      top.push({row,cosine:hit.cosine});
      if(top.length>=limit)break;
    }
    return top;
  };
}
