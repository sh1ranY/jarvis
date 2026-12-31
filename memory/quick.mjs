import {isCode} from './courses.mjs';
import {projectRequest,purposeBoost,wrongEdition,markerForms,mapRequest,mapFit} from './document-purpose.mjs';
import {courseGuard} from './course-identity.mjs';
import { expand,personMatch } from './terms.mjs';
import { latestRE } from './temporal.mjs';
import { unitInTitle } from './units.mjs';
export { asksMail } from './terms.mjs';

const calendar = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',month:'2-digit',day:'2-digit',year:'numeric'});
const norm=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').replace(/([a-z0-9])(?=[一-龥])|([一-龥])(?=[a-z0-9])/g,'$& ');
const fileTypes=new Set(['course_doc','project_doc','documents','obsidian','profile']);
const matches=(s,t)=>/[一-龥]/.test(t)?s.includes(t):(' '+s+' ').includes(' '+t+' ');

export function quickRows(db, query, dated, limit, context, byPath=false) {
  const {route,unit,project,groups,raw,terms}=expand(query,context);
  const descriptor=!route&&!isCode(project)&&!dated?projectRequest(query,project):null;
  const diagram=!dated&&isCode(project)&&!unit?mapRequest(query,project):null;
  const mail=route==='mail', attachment=/附件/.test(query);
  const exists=name=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(name);
  const [start,end]=timeBounds(dated);
  const catalog=exists('catalog_fts');
  const candidates=new Map();
  function collect(table,expr,boost) {
    if (!expr) return;
    if (table==='catalog_fts' && !mail) expr='- body : ('+expr+')';
    const weights=table==='catalog_fts'?'10,4,2,7,1,0':'0,9,4,2,0,1';
    // A pre-migration catalog may contain stale rowids. Exclude them before
    // the result cap. FTS5 can stop its rank scan once 100 live hits survive.
    const filterDead=table==='catalog_fts';
    const sql=mail && latestRE.test(query) ? `SELECT c.rowid,0 AS cost FROM ${table} JOIN chunks c ON c.rowid=${table}.rowid
      WHERE ${table} MATCH ? ORDER BY c.timestamp_ms DESC LIMIT 100` : filterDead ?
      `SELECT rowid,rank AS cost FROM catalog_fts WHERE catalog_fts MATCH ?
       AND rank MATCH 'bm25(${weights})' AND EXISTS (SELECT 1 FROM chunks c WHERE c.rowid=catalog_fts.rowid
       AND (c.chunk_index=0 OR c.source_type LIKE 'mail%')) ORDER BY rank LIMIT 100` : `SELECT rowid,bm25(${table},${weights}) AS cost FROM ${table}
      WHERE ${table} MATCH ?
      ORDER BY cost LIMIT 100`;
    for (const {rowid,cost} of db.prepare(sql).all(expr)) {
      candidates.set(rowid,Math.max(candidates.get(rowid)||0,boost+Math.log1p(-cost)*2));
    }
  }
  const strict=terms.length>1?terms.join(' AND '):'';
  const loose=[...terms,...raw].join(' OR ');
  if (catalog) {
    const kind=mail?(attachment?'mailattachment':'mail'):route?.replaceAll('_','');
    const scope=kind?'kind:'+kind:'';
    const search=(expr,bonus)=>collect('catalog_fts',scope && expr?scope+' AND ('+expr+')':scope||expr,bonus);
    if (strict) search(strict,8);
    if(diagram)collect('catalog_fts','kind:(coursedoc OR obsidian) AND location:"'+project+'" AND title:("思 维 导 图" OR "概 念 图" OR "脑 图" OR "mind map" OR "concept map" OR "mindmap")',5);
    if(descriptor){
      const literal=t=>'"'+t.replace(/[一-龥]+/g,r=>[...r].join(' '))+'"';
      const terms=descriptor.groups.slice(0,3).flat().map(literal);
      const markers=descriptor.markers.filter(s=>/^[a-z0-9 ]+$/i.test(s)).slice(0,3).flatMap(markerForms);
      const scoped=markers.length?'AND location:('+markers.map(literal).join(' OR ')+')':project?'AND project:"'+String(project).replace(/[^0-9a-zA-Z一-龥]/gu,' ')+'"':'';
      collect('catalog_fts','kind:(projectdoc OR documents) AND {title location}:('+terms.join(' OR ')+') '+scoped,1);
    }
    if (mail && raw.length) search('sender:('+raw.join(' OR ')+')',8);
    if (loose || (scope && !dated)) search(loose,3);
    if (!mail && scope && loose) collect('catalog_fts',loose,1);
  }
  // For broad words such as lecture or a course code the catalog already
  // covers every title. Avoid scoring every passage of an entire course.
  if (!catalog || !candidates.size || !mail) {
    const bodyTerms=terms.filter((_,i)=>!catalog || !candidates.size ||
      (!groups[i].includes(project?.toLowerCase()) && !groups[i].includes('课件') &&
       !(unit && i===0) && !groups[i].some(t=>/^(csci|engr)\d{3}$/.test(t))));
    if (bodyTerms.length>1) collect('chunks_fts',bodyTerms.join(' AND '),6);
    collect('chunks_fts',[...bodyTerms,...raw].join(' OR '),0);
  }
  // A generic question may contain no searchable subject. Use the time
  // index separately, never a date subquery inside MATCH.
  if (dated && mail && !attachment) {
    for (const [op,t,order] of [['>=',start,'ASC'],['<',end,'DESC'],['<',start,'DESC'],['>=',end,'ASC']]) {
      for (const {id} of db.prepare(`SELECT rowid id FROM chunks WHERE source_type='mail'
        AND chunk_index=0 AND timestamp_ms ${op} ? ORDER BY timestamp_ms ${order} LIMIT 25`).all(t))
        if (!candidates.has(id)) candidates.set(id,0);
    }
  }
  const read=db.prepare('SELECT * FROM chunks WHERE rowid=?');
  const ledger=exists('library_files') && db.prepare('SELECT content_sha FROM library_files WHERE path=?');
  const copies=ledger && db.prepare("SELECT path,source_type FROM library_files WHERE content_sha=? AND status IN ('dup','ok')");
  const best=new Map();
  for (const [id,base] of candidates) {
    const row=read.get(id);
    if (!row) continue;
    const type=row.source_type;
    if (mail && type!==(attachment?'mail_attachment':'mail')) continue;
    const sha=ledger && ledger.get(row.source_path)?.content_sha;
    const key=(byPath?row.source_path:sha)||row.corpus_file||row.doc_id;
    const variants=sha?copies.all(sha):[];
    const original=variants.filter(v=>v.source_type===route).sort((a,b)=>{
      const fit=v=>groups.filter(g=>g.some(t=>matches(norm(v.path),t))).length+
        (unit?unitInTitle(v.path,unit)*4:0)+(v.path===row.source_path?0.1:0);
      return fit(b)-fit(a);
    })[0];
    if (original && fileTypes.has(route) && original.path!==row.source_path) {
      row.title=original.path.split('/').pop();
      row.source_path=original.path;
      row.source_type=original.source_type;
    }
    if(wrongEdition(descriptor,row))continue;
    const title=norm(row.title+' '+row.source_path.split('/').pop());
    const location=norm(row.source_path);
    const body=norm(row.heading_path+' '+row.text);
    const all=title+' '+location+' '+body;
    const total=raw.length+groups.length;
    const coverage=total<3?0:(raw.filter(t=>all.includes(norm(t.slice(1,-1)))).length+
      groups.filter(g=>g.some(t=>matches(all,t))).length)/total;
    let score=base+purposeBoost(descriptor,row)*13+(mapFit(diagram,row)?45:0);
    for (const g of groups) {
      if (g.some(t=>matches(title,t))) score+=10;
      else if (g.some(t=>matches(location,t))) score+=2;
      else if (g.some(t=>matches(body,t))) score+=3;
    }
    for (const t of raw) {
      const word=t.slice(1,-1);
      if (title.includes(word)) score+=4;
      else if (body.includes(word)) score+=2;
    }
    if (project && (row.project===project || location.includes(project.toLowerCase()))) score+=9;
    else if (/^(CSCI|ENGR)\d{3}$/.test(project) && /^(CSCI|ENGR)\d{3}$/.test(row.project)) score-=12;
    if (unit) score+=24*Math.max(...(unit.ns||[unit.n]).map(n=>unitInTitle(row.title+' '+row.source_path,{...unit,n})));
    if (route===row.source_type) score+=14;
    if (route==='course_doc' && /课件|lectures?|slides?|\.pptx?$/i.test(location)) score+=5;
    if (route && /_chat|_memory|wechat_file|study_questions|study_attempts/.test(type)) score-=10;
    if (type==='mail') {
      const sender=JSON.parse(row.meta_json || '{}').sender?.toLowerCase().trim();
      if (personMatch(query,sender)) score+=60;
    }
    if (!best.has(key) || best.get(key).score<score)
      best.set(key,{row,score,coverage,copies:variants.map(c=>c.path).filter(p=>p!==row.source_path)});
  }
  const guard=courseGuard(db),accepted=[],max=dated && mail?Infinity:limit;
  for(const h of [...best.values()].sort((a,b)=>b.score-a.score||b.row.timestamp_ms-a.row.timestamp_ms)){
    if(accepted.length>=max)break;
    if(!guard(h.row))accepted.push(h);
  }
  return accepted;
}

export function timeBounds(date) {
  if (!date) return [];
  if (date.bounds) return date.bounds;
  const midnight=ms=>calendar.format(ms-3600000)===calendar.format(ms)?ms-3600000:ms;
  const end=midnight(Date.parse(date.endDate)+86400000);
  return [date.eveningOnly?end-6*3600000:midnight(Date.parse(date.startDate)),end];
}
