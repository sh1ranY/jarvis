// 仅升级明确选择的课程。默认保留全文索引和既有分段，只加段向量。重切实验只允许在内存库执行。
import {courseGuard} from './course-identity.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {courseOf,isCode} from './courses.mjs';
import {courseMaterial} from './course-index.mjs';
import {COURSE_FORMAT} from './course-corpus.mjs';
import {atomic,deleteChunks} from './library.mjs';
import {insertChunksBatch} from './db.mjs';
import {chunkSemanticDocument} from './chunker.mjs';

const full=s=>String(s||'').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase();
function containsAll(before,after) {
  // A previously stored paragraph must retain all its words in order, including labels promoted to headings.
  const hay=after.map(c=>full(c.heading_path)+' '+full(c.text)).join('').replaceAll(' ','');
  let pos=0;
  for(const c of before)for(const ch of full(c.text)){
    const n=hay.indexOf(ch,pos);if(n===-1)return false;pos=n+ch.length;
  }
  return true;
}
function upgrade(dir,r,project,old) {
  const file=path.resolve(dir,r.corpus_file);
  if(!file.startsWith(dir+path.sep) || !fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()
    || !fs.realpathSync(file).startsWith(fs.realpathSync(dir)+path.sep))return null;
  const body=fs.readFileSync(file,'utf8');
  const start=body.indexOf('\n---\n\n# ');
  if(!body.startsWith('---\n')||start<0||start>16000)return null;
  const end=body.indexOf('\n\n',start+9);
  if(end<0)return null;
  const rawText=body.slice(end+2).replace(/\n$/,'');
  if(createHash('sha1').update(rawText.replace(/\s+/g,'')).digest('hex')!==r.content_sha)return null;
  const c=old[0];if(!c)return null;
  const {chunks}=chunkSemanticDocument({sourcePath:r.path,sourceType:r.source_type,title:c.title,project,
    rawText,speaker:c.speaker,speakerLabel:c.speaker_label,timestampInput:c.timestamp_ms,corpusFile:r.corpus_file,
    keepSparse:old.some(x=>JSON.parse(x.meta_json||'{}').sparse)});
  if(!chunks.length||!containsAll(old,chunks))return null;
  return chunks;
}
export async function migrateCourse(db,corpusDir,code,{apply=false,resplit=false,idle=async()=>{}}={}) {
  if(!isCode(code))throw new TypeError('需要一个明确的课程代码');
  if (apply && resplit && db.prepare('PRAGMA database_list').all().some(r=>r.file))
    throw new Error('重切对照只可在隔离的内存库执行');
  const dir=path.resolve(corpusDir);
  const counts={course:code,preview:!apply,eligible:0,current:0,unavailableOrChanged:0,retained:0,
    resplit:0,before:0,after:0,upgraded:0};
  const observations=db.prepare("SELECT 1 FROM sqlite_master WHERE name='file_observation'").get()
    ? db.prepare('SELECT version,ctime_ms FROM file_observation WHERE path=?'):null;
  if(apply&&!observations)throw Error('先初始化候选版台账');
  const rows=db.prepare("SELECT path,source_type,content_sha,corpus_file,size,mtime_ms,reader_version FROM library_files WHERE status='ok' AND source_type IN ('course_doc','obsidian') ORDER BY path").all();
  const get=db.prepare('SELECT text,title,heading_path,speaker,speaker_label,timestamp_ms,meta_json FROM chunks WHERE source_path=? ORDER BY chunk_index');
  const guard=courseGuard(db);
  for(const r of rows){
    if(courseOf({path:r.path})!==code||!courseMaterial({source_type:r.source_type,source_path:r.path}))continue;
    if(guard(r)){counts.conflict=(counts.conflict||0)+1;continue}
    counts.eligible++;
    const stamp=observations?.get(r.path);
    if(stamp?.version>=COURSE_FORMAT){counts.current++;continue;}
    await idle();
    const now=fs.lstatSync(r.path,{throwIfNoEntry:false});
    if(!now?.isFile()||r.reader_version<0||now.size!==r.size||Math.round(now.mtimeMs)!==Math.round(r.mtime_ms)
      || (stamp && Math.round(now.ctimeMs)!==stamp.ctime_ms)){
      counts.unavailableOrChanged++;continue;
    }
    const old=get.all(r.path);
    if(!old.length){counts.unavailableOrChanged++;continue;}
    let chunks;
    if(resplit)try{chunks=upgrade(dir,r,code,old);}catch{chunks=null;}
    // 若旧缓存被脱敏或格式不同，保留原有分段，仍可给已有段加向量。
    counts.before+=old.length;
    counts.after+=(chunks||old).length;
    counts[chunks?'resplit':'retained']++;
    if(!apply)continue;
    atomic(db,()=>{
      const curr=db.prepare('SELECT content_sha,status,corpus_file FROM library_files WHERE path=?').get(r.path);
      if(curr?.status!=='ok'||curr.content_sha!==r.content_sha||curr.corpus_file!==r.corpus_file)throw Error('资料已变化，下次同步重试');
      if(chunks){
        deleteChunks(db,'source_path',r.path);
        insertChunksBatch(db,chunks);
        db.prepare('UPDATE library_files SET chunks=? WHERE path=?').run(chunks.length,r.path);
      }
      db.prepare('INSERT OR REPLACE INTO file_observation(path,ctime_ms,version) VALUES(?,?,?)').run(r.path,Math.round(now.ctimeMs),COURSE_FORMAT);
    });
    counts.upgraded++;
  }
  return counts;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const args=process.argv.slice(2);
  const resplit=args[0]==='--estimate-split';
  const [dir,...codes]=resplit?args.slice(1):args;
  if(!dir||!codes.length||!codes.every(isCode))throw Error('只读用法：node course-migration.mjs <数据目录> <课程代码>…');
  const db=new DatabaseSync(path.resolve(dir,'memory.db'),{readOnly:true});
  db.exec('PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;BEGIN');
  const result=[];
  try{for(const code of new Set(codes))result.push(await migrateCourse(db,path.resolve(dir,'corpus'),code,{resplit}));}
  finally{db.close();}
  console.log(JSON.stringify(result,null,2));
}
