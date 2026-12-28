import {courseGuard} from '../course-identity.mjs';
import {createHash} from 'node:crypto';
import {basename} from 'node:path';

const sha=s=>createHash('sha256').update(s).digest('hex');
const stamp=t=>Number.isFinite(+t)?+t:Date.parse(t);
const age=s=>Date.parse(s)||0;

// 路径只能定位来源，不能证明这是写摘要时读过的那个版本。
// 对话逐条核对，避免同一会话里新增一句就让所有旧引用都失效。
export function referenceLookup(db) {
  const guard=courseGuard(db);
  const first=db.prepare("SELECT c.id,c.source_type kind,c.timestamp_ms ms,c.ingested_at,c.title,c.meta_json,f.content_sha hash,f.updated_at FROM chunks c LEFT JOIN library_files f ON f.path=c.source_path AND f.status='ok' WHERE c.source_path=? AND coalesce(json_extract(c.meta_json,'$.filenameOnly'),0)=0 ORDER BY c.chunk_index LIMIT 1");
  const body=db.prepare('SELECT text FROM chunks WHERE source_path=? ORDER BY chunk_index,rowid');
  const cache=new Map();
  return (path,needHash=false)=>{
    if (!path) return null;
    if (!cache.has(path)) {
      const r=first.get(path);
      cache.set(path,r&&!guard({path,source_type:r.kind})?{...r,path,observed:Math.max(age(r.updated_at),age(r.ingested_at))}:null);
    }
    const info=cache.get(path);
    if (info&&needHash&&!info.hash) {
      const digest=createHash('sha256');
      for (const {text} of body.iterate(path)) digest.update(text).update('\0');
      info.hash=digest.digest('hex');
    }
    return info;
  };
}

// A collection can await several vector lookups. Before trusting its hash
// snapshot, verify that SQLite did not switch revisions between those reads.
// Limit this broad check to collection. During generation only cited files matter.
export function readRevision(db){
 const read=db.prepare('SELECT data_version, total_changes() AS writes FROM pragma_data_version');
 const start=read.get();
 return ()=>{
  const now=read.get();
  return now.data_version===start.data_version&&now.writes===start.writes;
 };
}

// 模型写作时文档可能被同步器替换。写入前核对实际提供给它的材料。
export function guardSources(db,src){
  const lookup=referenceLookup(db);
  const snapshot=new Map();
  for(const {path} of src?.values?.()||[]){
    if(path&&!snapshot.has(path))snapshot.set(path,lookup(path,true)?.hash);
  }
  return ()=>{
    const current=referenceLookup(db);
    for(const [path,hash] of snapshot) if(current(path,true)?.hash!==hash)return false;
    return true;
  };
}

export function versionRefs(db,refs,prior) {
  const lookup=referenceLookup(db);
  const out={};
  for (const [key,ref] of Object.entries(refs||{})) {
    const current=lookup(ref.path,true),old=prior?.refs?.[key];
    // 没有重新核实的旧出处不因摘要刚刚重写而被盖上新版本。
    const unchanged=old?.path===ref.path;
    const hash=unchanged && old?.sourceHash ? old.sourceHash :
      unchanged && (!current||current.observed>stamp(prior.builtAt))?'unverified':current?.hash;
    out[key]={...ref,...(hash?{sourceHash:hash}:{})};
  }
  return out;
}

export function changedRefs(page,lookup) {
  const changes=new Map();
  for (const [key,ref] of Object.entries(page.refs||{})) {
    if (!ref?.path) continue;
    if(/^study:\/\//.test(ref.path)){
      const old=changes.get(ref.path)||{path:ref.path,title:'练习库目录，正文需按当前版本核对',kind:ref.kind||'study',ms:0,date:'',observed:0,reason:'catalog',refs:[]};
      old.refs.push(key);
      changes.set(ref.path,old);
      continue;
    }
    const current=lookup(ref.path,!!ref.sourceHash);
    const different=ref.sourceHash?ref.sourceHash!==current?.hash:current?.observed>stamp(page.builtAt);
    if (current&&!different) continue;
    const change=changes.get(ref.path)||{
      path:ref.path,title:ref.title||current?.title||basename(ref.path),kind:current?.kind||ref.kind,
      ms:current?.ms||0,date:current?.ms?new Date(current.ms).toISOString().slice(0,10):ref.date||'',
      observed:current?.observed||0,sourceHash:current?.hash,meta_json:current?.meta_json,reason:current?'changed':'missing',refs:[],
    };
    change.refs.push(key);changes.set(ref.path,change);
  }
  return changes;
}

export function unresolvedKey(changes) {
  const refs=changes.filter(x=>x.reason==='changed'||x.reason==='missing'||x.reason==='catalog').map(x=>[x.path,x.reason,x.sourceHash||x.observed]);
  if (!refs.length) return '';
  return sha(JSON.stringify(refs.sort((a,b)=>a[0].localeCompare(b[0]))));
}

// 对于未复核的旧版本或已撤下的原件，不再拿原摘要里的相关句子直接作答。
export function groundedBody(page,changes) {
  if(page.underReview)return '这一页有尚未核实的更正，当前状态请查原始资料。';
  const invalid=new Set(changes.flatMap(x=>x.refs||[]));
  const raw=page.markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'').split(/^##\s*相关/m)[0].trim();
  if (!invalid.size) return raw;
  return raw.split('\n').filter(line=>{
    if (/^#/.test(line)||!line.trim()) return true;
    const cited=[...line.matchAll(/〔([^〕]+)〕/g)].flatMap(m=>m[1].split(/[、，,\s]+/).filter(Boolean));
    return cited.length>0 && cited.every(k=>!invalid.has(k)&&Object.hasOwn(page.refs||{},k));
  }).join('\n');
}
