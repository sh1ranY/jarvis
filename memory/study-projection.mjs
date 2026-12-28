// An old index may still contain a complete exercise object. Use its search
// rank as a locator only. Never use a cached body, heading or title as evidence.
const names={study_questions:'题目',study_papers:'整卷',study_attempts:'作答记录',study_lectures:'单元'};
const result={ok:'正确',no:'错误',half:'部分正确'};
const statement=new WeakMap();
export function directoryTerm(t) {
  if(typeof t!=='string')return '';
  const text=t.normalize('NFKC').trim();
  return text.length<=48 && /^[\p{L}\p{N}][ \p{L}\p{N}、_.&+/-]*$/u.test(text)?text:'';
}
export function studyRecord(row){
  return /^study_/.test(row?.source_type)||/^study:\/\//.test(row?.source_path);
}
export function studyProjection(db,row) {
  if(!studyRecord(row))return row;
  let meta={};
  try{
    let get=statement.get(db);
    if(!get){
      get=db.prepare('SELECT metadata FROM record_sources WHERE path=? AND source=?');
      statement.set(db,get);
    }
    const raw=get.get(row.source_path,row.source_type)?.metadata;
    if(raw)meta=JSON.parse(raw)||{};
  }catch{/* An incomplete catalog can still provide an opaque pointer. */}
  const code=/^(CSCI|ENGR)[1-9]\d{2}$/.test(meta.course)?meta.course:'';
  const label=Object.hasOwn(names,row.source_type)?names[row.source_type]:'记录';
  const key=String(meta.qid??String(row.source_path||'').split('/').at(-1));
  const id=/^[A-Za-z0-9._~-]{1,90}$/.test(key)?key:'';
  const unit=typeof meta.unit==='string'&&/^[LW]?\d{1,3}$/i.test(meta.unit)?meta.unit:'';
  const keywords=[...new Set([meta.catalog,...(Array.isArray(meta.topics)?meta.topics:[])].map(directoryTerm).filter(Boolean))].slice(0,12);
  const grade=row.source_type==='study_attempts'&&Object.hasOwn(result,meta.result)?'当时的作答记录为'+result[meta.result]:'';
  const title=[code,unit,label,id].filter(Boolean).join(' ');
  const text=[title,keywords.join(' · '),grade,'仅为本机练习库目录，未核对线上正文或当前状态。'].filter(Boolean).join('。');
  const {id:chunk,doc_id,source_path,source_type,timestamp,timestamp_ms,chunk_index}=row;
  return {id:chunk,doc_id,source_path,source_type,timestamp,timestamp_ms,chunk_index,corpus_file:'',
    project:code||'General',speaker:'other',speaker_label:'练习库目录',text,title,heading_path:'练习库目录',meta_json:'{}',catalogOnly:true};
}
