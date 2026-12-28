import {submissionClue} from './wiki/receipts.mjs';
import {courseGuard} from './course-identity.mjs';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {isWechatQuery} from './message-intent.mjs';
import fs from 'node:fs';
import {basename} from 'node:path';
import {referenceLookup,changedRefs,groundedBody} from './wiki/freshness.mjs';
import {mailBody} from './mail-body.mjs';

export const digest=s=>createHash('sha256').update(s).digest('hex');
export const topicId=name=>name.replace(/[\/\s]/g,'');
export const read=file=>fs.readFileSync(file,'utf8');
export function topics(dir) {
  try { return JSON.parse(read(dir+'/wiki/topics.json')).filter(t=>t.id && t.id===topicId(t.name)); }
  catch { return []; }
}
const cache=new Map();
export function pages(dir) {
  if (!dir || process.env.JARVIS_NO_WIKI==='1'||!fs.existsSync(dir+'/wiki/topics.json')) return [];
  const list=[];
  let pending={};
  try { pending=JSON.parse(read(dir+'/wiki/review.json')); } catch {}
  for (const t of topics(dir)) {
    if (t.off) continue;
    const base=dir+'/wiki/pages/'+t.id;
    try {
      const stamp=['.json','.md'].map(ext=>fs.statSync(base+ext,{bigint:true}).mtimeNs).join('/');
      if (cache.get(base)?.stamp!==stamp) {
        const p=JSON.parse(read(base+'.json'));
        let markdown=read(base+'.md');
        if (p.check?.digest && digest(markdown)!==p.check.digest) {
          markdown=read(base+'.md.prev');
          if (digest(markdown)!==p.check.digest) continue;
        }
        if (p.id!==t.id || !Array.isArray(p.aliases) || !p.refs) continue;
        cache.set(base,{stamp,page:{...p,markdown}});
      }
      list.push({...cache.get(base).page,topic:t,underReview:!!pending[t.id]?.length});
    } catch {}
  }
  return list;
}
export const like=(fields,patterns)=>patterns.length?'('+fields.flatMap(f=>patterns.map(()=>f+' LIKE ?')).join(' OR ')+')':'0';
export const filesSQL="status='ok' AND path LIKE '/%' AND source_type IN ('course_doc','documents','obsidian','project_doc','profile','wechat_file')";
export function matches(db,{paths=[],mails=[]},since=0,limit=3) {
  const rows=[];
  if (paths.length) rows.push(...db.prepare(`SELECT path,mtime_ms ms,source_type kind FROM library_files WHERE ${filesSQL}
    AND mtime_ms>? AND ${like(['path'],paths)} ORDER BY ms DESC LIMIT ?`).all(since,...paths,limit));
  const fields=['title',"json_extract(meta_json,'$.sender')","json_extract(meta_json,'$.address')",'text'];
  if (mails.length) rows.push(...db.prepare(`SELECT source_path path,timestamp_ms ms,source_type kind,title,meta_json FROM chunks
    WHERE source_type='mail' AND timestamp_ms>? AND ${like(fields,mails)} GROUP BY source_path ORDER BY ms DESC LIMIT ?`)
    .all(since,...fields.flatMap(()=>mails),limit));
  return rows.sort((a,b)=>b.ms-a.ms).map(r=>({...r,title:r.title||basename(r.path),date:new Date(r.ms).toISOString().slice(0,10)}));
}
export function content(db,r,limit=-1) {
  if(/^study:\/\//.test(r.path))return '';
  if (courseGuard(db)({path:r.path,source_type:r.kind||r.source_type}))return '';
  const chunks=db.prepare('SELECT text FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT ?').all(r.path,limit);
  return r.kind==='mail'?mailBody({title:r.title,mail:JSON.parse(r.meta_json)},chunks):chunks.map(c=>c.text).join('\n');
}
export const withoutRefs=s=>(s||'').replace(/〔[^〕]*〕/g,'').trim();
let recent;
const built=p=>Number.isFinite(+p.builtAt)?+p.builtAt:Date.parse(p.builtAt);
function pattern(parts=[]) {
  if (!parts.length) return;
  const like=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replaceAll('%','.*').replaceAll('_','.');
  return new RegExp('^(?:'+parts.map(like).join('|')+')$','isu');
}
export function newer(db,list) {
  const result=new Map();
  if (!list.length || !db) return result;
  const file=db.location();
  const stamp=ext=>fs.statSync(file+ext,{bigint:true,throwIfNoEntry:false})?.mtimeNs;
  const key=file && [file,stamp(''),stamp('-wal'),db.prepare('PRAGMA data_version').get().data_version,db.prepare('SELECT total_changes() n').get().n,JSON.stringify(list.map(p=>[p.id,p.builtAt,p.topic.paths,p.topic.mails,p.check?.digest,p.underReview,digest(JSON.stringify(p.refs||{}))]))].join('|');
  if (file && recent?.key===key && Date.now()<recent.until) return recent.result;
  const since=Math.min(...list.map(p=>built(p)||0));
  const lookup=referenceLookup(db),guard=courseGuard(db);
  const cutoffIso=new Date(since).toISOString();
  const rows=db.prepare(`SELECT path,mtime_ms ms,source_type kind,updated_at seen FROM library_files
    WHERE (mtime_ms>? OR updated_at>?) AND ${filesSQL}`).all(since,cutoffIso);
  // 接收日期和写入时间分开。迟到的旧信可补充资料，但不能因此被当成最新决定。
  const mail=db.prepare(`SELECT c.source_path path,c.timestamp_ms ms,c.source_type kind,c.title,c.meta_json,c.text,c.ingested_at seen
    FROM chunks c WHERE c.source_type='mail' AND (c.timestamp_ms>? OR c.ingested_at>?)`).iterate(since,cutoffIso);
  for (const r of mail) rows.push(r);
  for (const r of rows) {
    r.observed=Date.parse(r.seen)||0;
    if (r.kind==='mail') {
      const {sender,address}=JSON.parse(r.meta_json||'{}');
      r.fields=[r.title,sender,address,r.text];
    }
    r.title||=basename(r.path);
    r.date=new Date(r.ms||0).toISOString().slice(0,10);
  }
  rows.sort((a,b)=>Math.max(b.ms,b.observed)-Math.max(a.ms,a.observed));
  for (const p of list) {
    const cutoff=built(p),paths=pattern(p.topic.paths),mails=pattern(p.topic.mails);
    const hits=changedRefs(p,lookup);
    const covered=new Set(Object.values(p.refs||{}).filter(r=>r.sourceHash).map(r=>r.path));
    for (const r of rows) {
      if (Math.max(r.ms,r.observed)<=cutoff) break;
      if (hits.has(r.path)||covered.has(r.path)||guard({path:r.path,source_type:r.kind})) continue;
      if (r.fields?mails && r.fields.some(v=>v && mails.test(v)):paths?.test(r.path)) {
        const {path,ms,kind,title,date,meta_json,observed}=r;
        hits.set(path,{path,ms,kind,title,date,meta_json,observed,reason:ms>cutoff?'new':'late'});
      }
    }
    const order={new:0,changed:1,late:2,missing:3,catalog:4};
    result.set(p.id,[...hits.values()].sort((a,b)=>order[a.reason]-order[b.reason]||b.ms-a.ms||b.observed-a.observed));
  }
  recent={key,result,until:Date.now()+60000};
  return result;
}
function keys(p) {
  return [p.name,...p.aliases.filter(a=>/^[a-z]+$/i.test(a)?a.length>=3&&!/^the$/i.test(a):
    /^\d+$/.test(a)?p.type==='课程'&&/^\d{3}$/.test(a):/[一-龥]/.test(a)?a.match(/[一-龥]/g).length>=2:a.length>=3)];
}
export function named(p,q,exact=false) {
  return !!topicHit(p,q,exact);
}
function topicHit(p,q,exact=false) {
  for (const a of keys(p).sort((a,b)=>b.length-a.length)) {
    if (exact && q.length!==a.length) continue;
    const escaped=a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const match=new RegExp(/^[a-z0-9]+$/i.test(a)?'(?<![a-z0-9])'+escaped+'(?![a-z0-9])':escaped,'i').exec(q);
    if (match) return match[0];
  }
  return '';
}
// 回答时一页最多给这么多字。超了先裁时间线里最旧的，别把后面“没定的和对不上的”截掉。
const room=9000;
function fit(body) {
  if (body.length<=room) return body;
  const lines=body.split('\n');
  for (const title of [/^##\s*时间线/,/^##\s*关键事实/]) {
    const start=lines.findIndex(s=>title.test(s));
    if (start<0) continue;
    let end=lines.findIndex((s,i)=>i>start && /^##\s/.test(s)),over=body.length-room;
    if (end<0) end=lines.length;
    while (over>0 && end-1>start) over-=lines.splice(--end,1)[0].length+1;
    body=lines.join('\n');
  }
  return body.length<=room?body:(body.slice(0,room+1).split('\n').slice(0,-1).join('\n')||body.slice(0,room-1)+'…');
}
export const skipWiki=q=>isWechatQuery(q)||/微信|消息|wechat/i.test(q);
export function selectWiki(db,list,q,v) {
  if (!list.length || skipWiki(q)) return;
  const ranked=[];
  const receipt=submissionClue(db,list,q);
  for (const p of list) {
    const link=!!receipt&&receipt.key===p.id;
    const hit=topicHit(p,q)||(link?receipt.venue:'');
    let sim=0;
    if (v && p.vector) {
      const b=Buffer.from(p.vector,'base64');
      if (b.length===v.length*4) {
        const u=new Float32Array(b.buffer,b.byteOffset,v.length);
        sim=u.reduce((s,x,i)=>s+x*v[i],0)/(Math.hypot(...u)*Math.hypot(...v)||1);
      }
    }
    if (hit || sim>=.41) ranked.push({p,hit,sim,score:sim+(hit ? .25 : 0)+(link?2:0)});
  }
  const fresh=ranked.length && newer(db,list);
  return {names:list.map(p=>p.name),pages:ranked.sort((a,b)=>b.score-a.score)
    .filter(r=>r.hit || r.sim>=ranked[0].sim-.05).slice(0,2).map(({p,hit})=>{
    const changes=fresh.get(p.id)||[];
    const stale=!!(p.underReview||changes.length||p.tries);
    // Only disclose the dated event when the two original sources agree.
    // A review flag is not cleared, and there is no raw mail, number or stale page text here.
    if(receipt&&receipt.key===p.id)return {id:p.id,name:p.name,type:p.type,updated:p.updated,brief:'',hit,
      text:'〔单项核对〕'+receipt.text,stale:true,underReview:true,newer:[]};
    const text=fit(groundedBody(p,changes));
    return {id:p.id,name:p.name,type:p.type,updated:p.updated,brief:stale?'':p.brief||'',hit,text,stale,underReview:p.underReview,
      newer:changes.slice(0,3).map(r=>({title:r.title,date:r.date,reason:r.reason,text:r.reason==='missing'?'':content(db,r,4).slice(0,400)}))};
  })};
}

export function readForAnswer(dir,p) {
  let db;
  try {
    db=new DatabaseSync(dir+'/memory.db',{readOnly:true});
    const changes=newer(db,[p]).get(p.id)||[];
    if (!p.underReview && !changes.length && !p.tries) return p.markdown;
    const note={new:'新增',catalog:'仅有定位信息',late:'补收旧材料',changed:'原件待复核'};
    const fresh=changes.slice(0,4).map(r=>r.reason==='missing'?'该出处已撤下。':
      [note[r.reason],r.date,r.title,content(db,r,4).slice(0,450)].join(' '));
    // 整页阅读仍可沿相关页导航，只保留页名，不沿用过时的关联描述。
    const known=pages(dir);
    const targets=[...p.markdown.matchAll(/\[\[([^\]\n]{1,100})\]\]/g)].map(m=>known.find(y=>named(y,m[1],true))?.name);
    const links=[...new Set(targets)].filter(s=>typeof s==='string' && /^[^\[\]\n]{1,90}$/.test(s)).slice(0,20).map(s=>'[['+s+']]');
    return ['本页待核对，以当前原件为准。',...fresh,groundedBody(p,changes),...(links.length?['## 相关',...links]:[])].join('\n');
  } catch { return '未能重新核对引用，请以原始文件为准。'; }
  finally {db?.close()}
}

export function liveLock(file) {
  try {
    const raw=read(file).trim();
    if (!/^\d+$/.test(raw)||+raw<1||+raw>2147483647) {
      if (Date.now()-fs.statSync(file).mtimeMs<=600000) return true;
      if (basename(file)==='build.lock') fs.rmSync(file,{force:true});
      return false;
    }
    process.kill(+raw,0);
    return true;
  } catch (e) {
    if (e.code==='ESRCH' && file.endsWith('/build.lock')) fs.rmSync(file,{force:true});
    return e.code==='EPERM';
  }
}
