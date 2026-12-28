import {courseOf,names} from './courses.mjs';
export {courseOf};
export const QMD_EMBED_MODEL = 'Qwen3-Embedding-0.6B';
const model=QMD_EMBED_MODEL;

export const courseInstruction='Instruct: Given a question in Chinese or English, retrieve a lecture slide in English or Chinese that explains the exact concept, procedure or example being asked about.\nQuery: ';
const titleModel=model+'#int8-v1';

export async function encoder(store) {
  const llm=store.internal.llm;
  return {
    docs: texts=>llm.embedBatch(texts,{model}),
    studyQuery: async q=>(await llm.embed(courseInstruction+q,{model,isQuery:true})).embedding,
    query: async q=>(await llm.embed('Instruct: Retrieve relevant documents for this search query.\nQuery: '+q,{model,isQuery:true})).embedding,
  };
}

export function titleText(r) {
  const parts=r.path.split('/');
  const base=parts.pop().replace(/\.[a-z0-9]{1,5}$/i,'').replace(/^\d+[_. -]+/,'').replace(/_+/g,' ');
  const m=JSON.parse(r.metadata || '{}');
  const text=r.source_type==='profile' ? [r.title,r.sections].filter(Boolean).join(' | ') :
    r.source_type==='mail_attachment' ? r.title : r.source_type==='mail' ? `邮件 ${m.subject || r.title} 发件人 ${m.from || m.sender || ''}` :
    r.source_type.startsWith('study') || r.source_type.endsWith('_chat') ? r.title :
    [base,parts.at(-1),parts.at(-2),r.title && !r.path.includes(r.title)?r.title:null].filter(Boolean).join(' | ');
  const course=courseOf({...r,project:m.course||r.project});
  const name=names[course];
  const head=course && !r.source_type.startsWith('mail') ? [course,name].filter(Boolean).join(' ')+' | ' : '';
  return (head+(text||base)).slice(0,240);
}

// Each committed batch is its own checkpoint, including the model identity.
export async function syncTitles(db,embed,idle=async()=>{}) {
  db.exec(`CREATE TABLE IF NOT EXISTS title_vectors(path TEXT PRIMARY KEY,sha TEXT,title TEXT,model TEXT,v BLOB);
    CREATE INDEX IF NOT EXISTS library_corpus ON library_files(corpus_file);
    CREATE TABLE IF NOT EXISTS title_version(id INTEGER PRIMARY KEY,version INTEGER);
    INSERT OR IGNORE INTO title_version VALUES(1,0);
    CREATE TRIGGER IF NOT EXISTS title_removed AFTER DELETE ON title_vectors
      BEGIN UPDATE title_version SET version=version+1; END;
    DELETE FROM title_vectors WHERE NOT EXISTS
      (SELECT 1 FROM library_files f WHERE f.path=title_vectors.path AND status='ok' AND chunks>0);`);
  const rows=db.prepare(`SELECT f.path,f.source_type,f.content_sha sha,c.title,c.project,r.metadata,
    v.sha oldSha,v.title oldTitle,v.model FROM library_files f
    LEFT JOIN chunks c ON c.rowid=COALESCE((SELECT rowid FROM chunks WHERE source_path=f.path LIMIT 1),
      (SELECT rowid FROM chunks WHERE corpus_file=f.corpus_file AND f.corpus_file<>'' LIMIT 1))
    LEFT JOIN record_sources r ON r.path=f.path LEFT JOIN title_vectors v ON v.path=f.path
    WHERE f.status='ok' AND f.chunks>0`);
  const sections=db.prepare("SELECT DISTINCT heading_path FROM chunks WHERE source_path=? AND heading_path<>'' ORDER BY chunk_index LIMIT 40");
  const todo=[];
  for (const r of rows.iterate()) {
    if (r.source_type==='profile') r.sections=sections.all(r.path).map(x=>x.heading_path).join(' | ');
    const title=titleText(r);
    if (titleModel!==r.model || r.sha!==r.oldSha || title!==r.oldTitle) todo.push({path:r.path,sha:r.sha,title});
  }
  const put=db.prepare('INSERT OR REPLACE INTO title_vectors VALUES(?,?,?,?,?)');
  for (let i=0;i<todo.length;i+=64) {
    await idle();
    const batch=todo.slice(i,i+64);
    const out=await embed(batch.map(r=>r.title));
    db.exec('BEGIN IMMEDIATE');
    try {
      batch.forEach((r,j)=>{
        const v=out[j]?.embedding, length=v && Math.hypot(...v);
        if (!length || !Number.isFinite(length)) throw Error('标题向量无效');
        const bytes=new Int8Array(v.length);
        quantize(v,bytes,0);
        put.run(r.path,r.sha,r.title,titleModel,Buffer.from(bytes.buffer));
      });
      db.exec('UPDATE title_version SET version=version+1; COMMIT');
    } catch(e) { db.exec('ROLLBACK'); throw e; }
  }
  return todo.length;
}

// Normalize after quantization so vector scale cannot change ranking.
export function quantize(v, matrix, offset, bits) {
  let max=0, sum=0;
  for (let j=0;j<v.length;j++) {
    max=Math.max(max,Math.abs(v[j]));
    if (bits && v[j]>0) bits[j>>5]|=1<<(j&31);
  }
  for (let j=0;j<v.length;j++) {
    const x=Math.round(v[j]*127/(max||1));
    matrix[offset+j]=x;
    sum+=x*x;
  }
  return Math.sqrt(sum)||1;
}

export function loadTitles(db) {
  const {n,bytes}=db.prepare('SELECT count(*) n,length(v) bytes FROM title_vectors WHERE model=?').get(titleModel);
  if (!n) return null;
  const dim=bytes, matrix=new Int8Array(n*dim), rows=[];
  for (const r of db.prepare(`SELECT v.path,v.title,v.v,f.source_type kind FROM title_vectors v JOIN library_files f
    ON f.path=v.path AND f.content_sha IS v.sha WHERE v.model=? AND f.status='ok' ORDER BY v.rowid`).iterate(titleModel)) {
    if (r.v.length!==dim) throw Error('标题向量尺寸不一致');
    const v=new Int8Array(r.v.buffer,r.v.byteOffset,dim);
    matrix.set(v,rows.length*dim);
    let sum=0;
    for (let j=0;j<dim;j++) sum+=v[j]*v[j];
    const norm=Math.sqrt(sum)||1;
    rows.push({path:r.path,course:courseOf(r),norm,kind:r.kind==='mail'?1:r.kind==='mail_attachment'?2:0});
  }
  return (q,kind,course,format)=>{
    if (q.length!==dim) throw Error('标题向量维度不符');
    const ranked=[];
    for (let i=0;i<rows.length;i++) {
      const r=rows[i];
      if (typeof kind==='number' && r.kind!==kind) continue;
      let score=0;
      for (let j=0,k=i*dim;j<dim;j++) score+=q[j]*matrix[k+j];
      ranked.push({...r,score:score/r.norm});
    }
    ranked.sort((a,b)=>b.score-a.score);
    if (typeof kind==='number') return ranked.slice(0,60).map(r=>r.path);
    const ranks=new Map();
    function take(filter,n) {
      ranked.filter(filter).slice(0,n).forEach(({path},i)=>ranks.set(path,Math.min(i,ranks.get(path)??Infinity)));
    }
    take(r=>!r.kind,40);
    take(r=>r.kind,25);
    if (format) take(r=>format.test(r.path),25);
    if (course) take(r=>r.course===course,25);
    return ranks;
  };
}
