// Reconnect an existing citation only if the indexed source has demonstrably moved.
// Never infer a new revision, assert correctness, or edit generated/user prose.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {pages,digest} from '../wiki.mjs';
import {courseOf} from '../courses.mjs';

const allowed=new Set(['course_doc','documents','project_doc','obsidian']);
const regular=file=>fs.lstatSync(file,{throwIfNoEntry:false})?.isFile();
function diskGone(file) {
  try { fs.lstatSync(file); return false; }
  catch(e){return e.code==='ENOENT'}
}
function payload(dir,rel) {
  const root=path.resolve(dir,'corpus'),file=path.resolve(root,rel);
  if(!file.startsWith(root+path.sep)||!regular(file)||!fs.realpathSync(file).startsWith(fs.realpathSync(root)+path.sep))return;
  const raw=fs.readFileSync(file,'utf8');
  const i=raw.indexOf('\n---\n\n');
  if(!raw.startsWith('---\n')||i<0||i>16000)return;
  return createHash('sha256').update(raw.slice(i+6)).digest('hex');
}
function readPage(dir,page){
  if (!page?.id || /[\\/\x00]/.test(page.id))return;
  const root=path.resolve(dir,'wiki/pages'),file=path.join(root,page.id+'.json');
  if(!regular(file)||!regular(file.slice(0,-5)+'.md')||fs.realpathSync(root)!==root)return;
  const raw=fs.readFileSync(file,'utf8'),meta=JSON.parse(raw);
  if(meta.id!==page.id||!meta.check?.digest||meta.check.digest!==digest(fs.readFileSync(file.slice(0,-5)+'.md','utf8')))return;
  return {file,raw,meta};
}
export function beforeMoves(db,dir) {
  const out=[];
  if(!fs.existsSync(path.join(dir,'wiki/topics.json')))return out;
  const lookup=db.prepare("SELECT path,size,chars,source_type,content_sha,corpus_file FROM library_files WHERE path=? AND status='ok'");
  const seen=new Map();
  for(const page of pages(dir)){
    const refs=[];
    for(const [key,ref] of Object.entries(page.refs)){
      const p=ref.path;
      if(!p||!path.isAbsolute(p)||!allowed.has(ref.kind))continue;
      if(!seen.has(p)){
        const row=diskGone(p)&&lookup.get(p);
        const hash=row?.chars>0 && row.content_sha && allowed.has(row.source_type) && payload(dir,row.corpus_file);
        seen.set(p,hash?{row,hash}:null);
      }
      const prior=seen.get(p);
      if(prior && (!ref.sourceHash||ref.sourceHash===prior.row.content_sha))refs.push({key,...prior});
    }
    if(refs.length){
      const copy=readPage(dir,page);
      if(copy)out.push({id:page.id,version:digest(copy.raw),refs});
    }
  }
  return out;
}
export function afterMoves(db,dir,pending) {
  const report={pages:0,refs:0};
  if(!pending?.length)return report;
  const found=db.prepare("SELECT path,source_type,corpus_file,mtime_ms FROM library_files WHERE status='ok' AND content_sha=? AND size=? AND chars=?");
  const still=db.prepare("SELECT 1 FROM library_files WHERE path=?");
  for(const item of pending) {
    if(fs.existsSync(path.join(dir,'wiki/build.lock')))break;
    const cur=readPage(dir,item);
    if(!cur||digest(cur.raw)!==item.version)continue;
    const {file,meta}=cur;
    let changed=0;
    for(const {key,row,hash} of item.refs) {
      const ref=meta.refs?.[key];
      if(ref?.path!==row.path||still.get(row.path)||!diskGone(row.path))continue;
      const next=found.all(row.content_sha,row.size,row.chars);
      if(next.length!==1)continue;
      const target=next[0];
      if(!allowed.has(target.source_type)||!path.isAbsolute(target.path)||path.basename(row.path)!==path.basename(target.path)
        ||courseOf(row)!==courseOf(target))continue;
      const st=fs.lstatSync(target.path,{throwIfNoEntry:false});
      if(!st?.isFile()||st.size!==row.size||Math.round(st.mtimeMs)!==target.mtime_ms||payload(dir,target.corpus_file)!==hash)continue;
      ref.path=target.path;
      ref.kind=target.source_type;
      changed++;
    }
    if(!changed)continue;
    const temp=file+'.move-'+randomUUID();
    fs.writeFileSync(temp,JSON.stringify(meta),{mode:0o600,flag:'wx'});
    try {
      if (fs.existsSync(path.join(dir,'wiki/build.lock'))||readPage(dir,item)?.raw!==cur.raw)continue;
      fs.renameSync(temp,file);report.pages++;report.refs+=changed;
    } finally {if(fs.existsSync(temp))fs.unlinkSync(temp)}
  }
  return report;
}
