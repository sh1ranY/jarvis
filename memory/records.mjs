// Extra source adapters share the library ledger, semantic chunker, FTS and QMD corpus.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {directoryTerm} from './study-projection.mjs';
import { syncUnitIndex,catalogSQL } from './study-units.mjs';
import { atomic, deleteChunks, READER, saveFile } from './library.mjs';

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function records(db, corpusDir) {
  db.exec(`CREATE TABLE IF NOT EXISTS record_sources(
    path TEXT PRIMARY KEY, parent TEXT, source TEXT, signature TEXT, metadata TEXT);
    CREATE INDEX IF NOT EXISTS record_parent ON record_sources(parent);`);
  const old = db.prepare('SELECT * FROM library_files WHERE path=?');
  const previous=db.prepare('SELECT signature FROM record_sources WHERE path=?');
  const register = db.prepare('INSERT OR REPLACE INTO record_sources VALUES(?,?,?,?,?)');
  const saved = db.prepare(`SELECT signature,status,corpus_file,reader_version,source_type FROM record_sources JOIN library_files USING(path)
    WHERE path=? AND (status='ok' OR (status='dup' AND EXISTS
    (SELECT 1 FROM library_files f WHERE f.content_sha=library_files.content_sha AND f.status='ok')))`);
  const current = (key, sig) => {
    const r = saved.get(key);
    if (r?.source_type==='mail_attachment' && r.reader_version!==READER) return false;
    return r?.signature === sig && (!r.corpus_file || fs.existsSync(path.join(corpusDir,r.corpus_file)));
  };
  function remove(key) {
    const r = old.get(key);
    atomic(db,()=>{
      deleteChunks(db,'source_path',key);
      db.prepare('DELETE FROM library_files WHERE path=?').run(key);
      db.prepare('DELETE FROM record_sources WHERE path=?').run(key);
    });
    if (r?.corpus_file) fs.rmSync(path.join(corpusDir,r.corpus_file),{force:true});
  }
  function put({key, parent=key, source, sig, type, title, at, meta, res, reason, usedOcr}) {
    atomic(db, () => {
      const sameSignature=type==='mail_attachment' && previous.get(key)?.signature===sig;
      register.run(key,parent,source,sig,JSON.stringify(meta));
      const f = { path:key, type, title, sameSignature, meta:{...meta,indexedRecord:true}, structured:true,
        col:type.startsWith('mail')?'mail':'course_demo', size:res?.text?.length || 0, mtimeMs:at };
      saveFile({ db, corpusDir, f, old:old.get(key), stats:{errors:[],chunks:0},
        res: reason ? {ok:false,error:reason} : res, usedOcr });
    });
  }
  return { current, put, remove };
}

// Older hubs may expose a short directory label in place of a unit table.
// Only accept a title-only record. Content rows must never use a prompt as a label.
function catalogLabel(row,data) {
  if(!data||Object.keys(data).length!==1||typeof data.title!=='string')return '';
  if(Object.keys(row).some(k=>!['id','data','course','_row','created_at','updated_at'].includes(k)))return '';
  const t=data.title.trim();
  return t.length>=2&&t.length<=52&&!/[?!？！。\n\r<>{}\[\]：=|]/.test(t)?t:'';
}

// Read a caller-supplied SQLite fixture. Never accept SQL from question data.
export async function syncStudy(ctx, query) {
  const {current,put,remove} = records(ctx.db,ctx.corpusDir);
  // Backfill existing rows without rewriting the corpus or embedding it again.
  const patchMeta = ctx.db.prepare('UPDATE record_sources SET metadata=? WHERE path=? AND metadata<>?');
  const state = {};
  const tables = query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
  for (const {name} of tables) {
    if (name==='units') {
      await ctx.idle();
      try { state.study_lectures=syncUnitIndex(ctx.db,query(catalogSQL)); }
      catch {state.study_lectures='unavailable';}
      continue;
    }
    const legacy=name==='lectures'&&!tables.some(t=>t.name==='units');
    if (!legacy && !/^(questions|attempts|papers)$/.test(name)) continue;
    const source = 'study_'+name;
    const seen = new Set();
    try {
      const pk = query('PRAGMA table_info("'+name+'")').filter(c=>c.pk).sort((a,b)=>a.pk-b.pk);
      const order = pk.map(c=>'"'+c.name.replaceAll('"','""')+'"').join(',') || 'rowid';
      for (let page=0;;page++) {
        await ctx.idle();
        const rows = query('SELECT '+(pk.length?'':'rowid AS _row,')+'* FROM "'+name+'" ORDER BY '+order+' LIMIT 64 OFFSET '+page*64);
        for (const r of rows) {
          const id = pk.length ? pk.map(c=>encodeURIComponent(r[c.name])).join('/') : r._row;
          const key = 'study://'+name+'/'+id;
          seen.add(key);
          const sig = digest(r);
          let data;
          try { data = JSON.parse(r.data); } catch {}
          const catalog=directoryTerm(catalogLabel(r,data));
          const meta = { course:r.course || data?.course,...(catalog?{catalog}:{} ) };
          if (name==='questions' || name==='attempts') {
            meta.qid = name==='questions' ? r.id ?? id : r.qid ?? data?.qid;
            meta.result = r.result ?? data?.result;
            const tags = data?.tags ?? r.tags;
            const topic = data?.topic || r.topic;
            meta.topics = [topic,...(Array.isArray(tags) ? tags : [])].map(directoryTerm).filter(Boolean).slice(0,16);
            meta.unit = r.unit_lecture || r.unit_week || undefined;
          }
          if (current(key,sig)) {
            const value = JSON.stringify(meta);
            patchMeta.run(value,key,value);
            continue;
          }
          // 只索引题目定位、考点和练习结果。正文、选项、解析和卷内题目仍只在练习库维护。
          const title = [r.course, name, meta.unit, catalog, r.qid || id].filter(Boolean).join(' ');
          const text = [title, ...(meta.topics||[]), ['ok','no','half'].includes(meta.result)?meta.result:'',
            '练习库目录。原文以线上练习库当前版本为准。'].filter(Boolean).join(' ');
          const time = r.updated_at || r.created_at;
          const at = Number(time) ? Number(time) * (Number(time)<1e11 ? 1000 : 1) : Date.parse(time)||0;
          put({key,source,sig,type:source,title,at,meta,res:{ok:true,text}});
        }
        if (rows.length<64) break;
      }
      for (const r of ctx.db.prepare('SELECT path FROM record_sources WHERE source=?').all(source))
        if (!seen.has(r.path)) remove(r.path);
      state[source]='ok';
    } catch { state[source]='unavailable'; }
  }
  for (const name of ['questions','attempts','papers']) state['study_'+name] ??= 'missing';
  if (!Object.keys(state).some(k=>/lecture|handout|lesson|material|note|resource/i.test(k))) state.study_lectures='missing';
  return state;
}
