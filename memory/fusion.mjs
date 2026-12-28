import {projectRequest,purposeBoost,wrongEdition,mapRequest,mapFit,diverseWorks} from './document-purpose.mjs';
import {courseGuard} from './course-identity.mjs';
import {latestInvitations} from './calendar-events.mjs';
import {pages,named,selectWiki,skipWiki} from './wiki.mjs';
import {bodyReader} from './body-search.mjs';
import {parseTopic} from './query.mjs';
import {isCode} from './courses.mjs';
import {docsByUnit, distinctOpenings, unitName, unitInTitle} from './units.mjs';
import { courseOf,loadTitles } from './title-index.mjs';
import { asksMail,personMatch,expand,lesson } from './terms.mjs';
import { latestRE } from './temporal.mjs';
import { quickRows,timeBounds } from './quick.mjs';

import {studyProjection,studyRecord} from './study-projection.mjs';
import {passageReader} from './course-index.mjs';
import { academicOrder,focusCourse,unsupportedIndicators,balanceContrast } from './academic.mjs';
import { documentRows, excerpts, anchorRequest, anchorMiss } from './passages.mjs';

const warnings=new Set();
function warn(stage) {
  if (!warnings.has(stage)) console.warn('[memory] '+stage+'不可用，继续检索');
  warnings.add(stage);
}
// Supply an embedding adapter explicitly. No model download or background service.
export function resources(db,dir,adapter) {
  if (!adapter?.query) return;
  const titles=loadTitles(db);
  return {...adapter, titles, passages:passageReader(db),
    body: adapter.body || bodyReader(dir,db)};
}

export function fileFormat(q) {
  if (/ppt|幻灯片|演示稿/i.test(q)) return /\.pptx?$/i;
  if (/(?<![a-z])pdf(?![a-z])/i.test(q)) return /\.pdf$/i;
  if (/(?<![a-z])(?:word|docx)(?![a-z])/i.test(q)) return /\.docx?$/i;
}

export function fuse(db,q,lexical,titles,body,limit) {
  const format=fileFormat(q);
  const codes=lesson(q) && new RegExp('/(?:'+lesson(q).join('|')+')(?!\\d)[^/]*$','i');
  const kind=/附件/.test(q)?'mail_attachment':asksMail(q)?'mail':null;
  const byFile=db.prepare('SELECT path FROM library_files WHERE corpus_file=? AND status=\'ok\' LIMIT 1');
  const lookup=db.prepare('SELECT content_sha sha,source_type type,chunks,corpus_file corpus FROM library_files WHERE path=?');
  const rows=db.prepare('SELECT * FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT 1');
  const byCorpus=db.prepare('SELECT * FROM chunks WHERE corpus_file=? ORDER BY rowid LIMIT 1');
  const copies=db.prepare("SELECT path FROM library_files WHERE content_sha=? AND status IN ('ok','dup') AND path<>?");
  const ranked=new Map();
  const bodyPaths=body.map(({file})=>byFile.get(file)?.path);
  const lexicalByPath=new Map(lexical.map(h=>[h.row.source_path.replace(/^(codex:\/\/thread\/[^#]+)#.*$/,'$1'),h]));
  const sender=db.prepare("SELECT 1 FROM sqlite_master WHERE name='record_sources'").get() &&
    db.prepare('SELECT metadata FROM record_sources WHERE path=?');
  const topic=parseTopic(q),course=courseOf({project:topic.project});
  const descriptor=!kind&&!course&&!topic.unit?projectRequest(q,topic.project):null;
  const types=/真题|模考|整卷|卷子/.test(q)?['study_papers','course_doc']:
    lesson(q) || /笔记|知识点|微课|小课/.test(q)?['obsidian']:
    /论文|计划书|报价|合同|报告|方案|草稿/.test(q)?['project_doc','documents','wechat_file','course_doc']:
    topic.unit?.kind==='lecture' || /课件|讲义|第[一二三四五六七八九十百零两\d几]+讲|某一讲|习题|任务书|brief|tutorial|problem sheet|教程/i.test(q)?['course_doc']:null;
  const ranks=list=>new Map([...new Set(list.filter(Boolean))].map((p,i)=>[p,i]));
  const titleRanks=titles instanceof Map?titles:ranks(titles);
  const projects=db.prepare('SELECT project,title FROM chunks WHERE source_path=? LIMIT 1');
  for (const [list,weight] of [[titleRanks,1],[ranks(bodyPaths),.8],[ranks([...lexicalByPath.keys()]),.6]]) {
    for (const [p,i] of list) {
      if (ranked.has(p)) { ranked.get(p).score+=weight/(10+i); continue; }
      const r=lookup.get(p);
      if (!r || (kind && r.type!==kind)) continue;
      if(wrongEdition(descriptor,{source_path:p,source_type:r.type}))continue;
      const projectRow=projects.get(p);
      const own=courseOf({path:p,...projectRow});
      const fit=purposeBoost(descriptor,{source_path:p,source_type:r.type,project:projectRow?.project});
      let score=weight/(10+i)+.055*fit;
      // Keep an explicit project and document type ahead of broad title/body matches.
      if(fit>=1.8 && descriptor?.markers?.length<=1)score+=.115;
      if (format?.test(p)) score+=.06;
      if (codes?.test(p)) score+=.2;
      if (lexicalByPath.get(p)?.coverage>=.99) score+=.05;
      if (!fit && types && !types.includes(r.type)) score-=.09;
      if (course && own && course!==own) score-=.09;
      if (/^study_(questions|attempts)$/.test(r.type) && !q.includes('题')) score-=.04;
      if (r.chunks===1) score-=.03;
      let person=false;
      if (r.type==='mail') {
        const m=JSON.parse(sender?.get(p)?.metadata||'{}');
        person=personMatch(q,m.sender||m.from);
      }
      ranked.set(p,{path:p,sha:r.sha,corpus:r.corpus,score,person});
    }
  }
  const unique=new Map();
  for (const h of ranked.values()) {
    const key=h.sha||h.path;
    if (!unique.has(key)||unique.get(key).score<h.score) unique.set(key,h);
  }
  return [...unique.values()].sort((a,b)=>b.person-a.person||b.score-a.score).slice(0,limit).flatMap(h=>{
    const source=lexicalByPath.get(h.path);
    const row=source?.row||rows.get(h.path)||(h.corpus && byCorpus.get(h.corpus));
    return row?[{row,score:h.score,copies:source?.copies || (h.sha?copies.all(h.sha,h.path).map(x=>x.path):[])}]:[];
  });
}
const boxes=[
  [/学校邮箱|示例城市邮箱|outlook/i,'campus.example.org','学校邮箱'],
  [/gmail|谷歌邮箱/i,'mail.example.org','Gmail'],
  [/示例邮箱/,'school.example.org','示例邮箱'],
];
// 学生邮箱在子域名下：someone@student.campus.example.org 也是学校邮箱
const atDomain=(address,domain)=>new RegExp('[@.]'+domain.replaceAll('.','\\.')+'$','i').test(address||'');
export function mailLocation(db,{account,folder}) {
  const address=account && db.prepare("SELECT 1 FROM sqlite_master WHERE name='mail_accounts'").get()
    && db.prepare('SELECT address FROM mail_accounts WHERE account=?').get(account)?.address;
  const [user]=(address||'').split('@');
  const label=boxes.find(b=>atDomain(address,b[1]))?.[2];
  return [label==='Gmail' ? 'Gmail（'+user+'）' : label,folder].filter(Boolean).join(' / ');
}
function recentMail(db,accounts,date,limit) {
  const scope=accounts?" AND json_extract(meta_json,'$.account') IN ("+accounts.map(()=>'?').join(',')+")":'';
  const bounds=date?' AND timestamp_ms>=? AND timestamp_ms<?':'';
  return db.prepare(`SELECT * FROM chunks WHERE source_type='mail' AND chunk_index=0${scope}${bounds}
    ORDER BY timestamp_ms DESC LIMIT ?`).all(...accounts||[],...timeBounds(date),limit).map(row=>({row,score:0}));
}

function boxAccounts(db,domain) {
  const saved=db.prepare("SELECT 1 FROM sqlite_master WHERE name='mail_accounts'").get() &&
    db.prepare('SELECT account,address FROM mail_accounts').all();
  if (saved?.length) return saved.filter(r=>atDomain(r.address,domain)).map(r=>r.account);
  const ids=new Set();
  for (const {meta_json} of db.prepare("SELECT meta_json FROM chunks WHERE source_type='mail' AND chunk_index=0 ORDER BY timestamp_ms DESC LIMIT 500").iterate()) {
    const {account,to}=JSON.parse(meta_json||'{}');
    if (account && to?.match(/@[a-z0-9.-]+/gi)?.some(a=>atDomain(a,domain))) ids.add(account);
  }
  return ids.size?[...ids]:null;
}

function finish(db,q,date,rows,body,limit,engine,box,ids,emails,passageCount) {
  const [start,end]=timeBounds(date);
  const mail=asksMail(q);
  let notice='';
  const latest=latestRE.test(q);
  const meta=h=>JSON.parse(h.row.meta_json||'{}');
  if (emails?.size && (mail || latest) && !/附件/.test(q)) {
    const seen=new Set(rows.map(h=>h.row.source_path));
    const found=db.prepare(`SELECT * FROM chunks WHERE source_type='mail' AND chunk_index=0 AND
      lower(json_extract(meta_json,'$.address')) IN (${[...emails].map(()=>'?')}) ORDER BY timestamp_ms DESC`).all(...emails);
    for (const row of found) if (!seen.has(row.source_path)) rows.push({row,score:60});
    rows.sort((a,b)=>b.row.timestamp_ms-a.row.timestamp_ms);
  }
  if (box) {
    if (!ids.length) return {rows:[],engine,notice:'这台 Mac 的“邮件”里没有这个邮箱。'};
    rows=rows.filter(h=>ids.includes(meta(h).account));
    if (!/附件/.test(q)) {
      const recent=recentMail(db,ids,date?.soft?null:date,limit);
      if (!recent.length && date && !date.soft) {
        rows=recentMail(db,ids,null,5);
        const last=rows[0]?.row.timestamp.slice(0,10).split('-');
        notice=box[2]+'在 '+date.startDate+' 到 '+date.endDate+' 之间没有新邮件'+
          (last?'，最近一封是 '+Number(last[1])+' 月 '+Number(last[2])+' 日。以下是最近 5 封。':'。');
        date=null;
      } else {
        const seen=new Set(rows.map(h=>h.row.source_path));
        rows.push(...recent.filter(h=>!seen.has(h.row.source_path)));
      }
    }
  }
  let newest=false;
  if (latest) {
    const people=rows.filter(h=>personMatch(q,meta(h).sender||meta(h).from,meta(h).address,emails));
    if (people.length) {
      rows=people;
      newest=true;
    } else if (mail && !/附件/.test(q)) {
      const topic=q.replace(latestRE,'').replace(box?.[0]||'','').replace(/邮件|来信|关于|我|的|收到|什么|说了|是|谁|发来|[？?，。\s]/g,'').toLowerCase();
      if (!topic && !box) rows=recentMail(db,null,null,limit);
      const {groups}=expand(topic);
      const relevant=rows.filter(({row})=>{
        const text=(row.title+' '+row.text).toLowerCase();
        return text.includes(topic) || (groups.length && groups.every(g=>g.some(w=>text.includes(w))));
      });
      if (relevant.length) { rows=relevant; newest=true; }
    }
  }
  if (date) {
    for (const h of rows) {
      const t=h.row.timestamp_ms;
      h.distance=t<start?start-t:t>=end?t-end+1:0;
      if ((!mail || date.soft) && !h.distance) h.score+=.05;
    }
    if (mail && !date.soft) {
      const within=rows.filter(h=>!h.distance);
      if (within.length) rows=within;
      else {
        notice=date.label+'范围内未找到邮件。请先说明这一点，以下是最接近的邮件，注明日期。';
        rows.sort((a,b)=>a.distance-b.distance);
        limit=Math.min(limit,3);
      }
    }
  }
  const invitations=latestInvitations(db,rows,q,date);
  rows=invitations.rows;
  if(invitations.notice)notice=[notice,invitations.notice].filter(Boolean).join('\n');
  const groups=new Map(),unique=[];
  for (const h of rows) {
    const r=h.row;
    if (r.source_type==='mail' && !notice && !newest) {
      const m=JSON.parse(r.meta_json||'{}');
      h.person=personMatch(q,m.sender||m.from,m.address,emails);
      const key=JSON.stringify([m.address||m.sender||m.from||r.source_path,m.subject||r.title]).toLowerCase();
      if (groups.has(key)) {
        let first=groups.get(key);
        // With an exact subject alone, differing body lengths carry no
        // relevance signal. Prefer the latest copy for this subject.
        if (!notice && q.replace(/邮件|那封|来信|\s/g,'')===(m.subject||r.title).replace(/\s/g,'') &&
            r.timestamp_ms>first.row.timestamp_ms) {
          h.sameSubject=first.sameSubject;
          unique[unique.indexOf(first)]=h;
          groups.set(key,h);
          first=h;
        }
        first.sameSubject=(first.sameSubject||0)+1;
        continue;
      }
      groups.set(key,h);
    }
    unique.push(h);
  }
  if (newest) unique.sort((a,b)=>b.row.timestamp_ms-a.row.timestamp_ms);
  else if (!notice) unique.sort((a,b)=>Number(!!b.person)-Number(!!a.person)||b.score-a.score);
  const where=!mail&&anchorRequest(q);
  rows=unique.slice(0,where?Math.max(20,limit):limit);
  if(!mail&&!where&&!date&&!newest&&!notice)rows=diverseWorks(db,q,rows);
  rows.forEach((h,i)=>{
    if(studyRecord(h.row)){
      h.row=studyProjection(db,h.row);
      h.anchors=[];
      h.passages=where?[]:documentRows(db,h.row);
      return;
    }
    const hit=body.find(b=>b.file===h.row.corpus_file);
    h.anchors=hit?.anchors||[hit?.anchor].filter(Boolean);
    if (i<20) {
      h.passages=!passageCount && i<8 && h.row.source_type==='mail' ? documentRows(db,h.row) :
        excerpts(db,h.row,q,h.anchors,passageCount||(i<3?6:i<8?3:2),h.preferred);
      if (!h.passages.length && !where) h.passages=[{text:h.row.text,heading:h.row.heading_path}];
    }
  });
  if(where){
    rows=rows.filter(h=>h.passages?.length).slice(0,limit).map(h=>{
      // 标题、引用、语音摘要和证据必须指向同一处。检索最初命中的段可能是另一页。
      const p=h.passages[0];
      return {...h,anchors:[],row:{...h.row,id:p.id||h.row.id,heading_path:p.heading||'',text:p.text}};
    });
    if(!rows.length)notice=anchorMiss(where);
  }
  return {rows,engine,notice};
}

// 周次、讲次和研讨课编号决定哪些原件合格；相似度只负责给合格资料排序。
export function courseEvidence(db,q,context,rows) {
  const parsed=parseTopic(q);
  const project=parsed.project||context?.project;
  const unit=parsed.unit||context?.unit;
  if (!isCode(project) || !unit || parsed.several || asksMail(q) ||
      /真题|整卷|题库|错题|做过|做错|刷题|作答|考试成绩|聊天记录|讨论过|跟谁|微课|雅思/.test(q)) return;
  const ranked=new Map(rows.map((h,i)=>[h.row.source_path,{...h,place:i}]));
  const get=db.prepare('SELECT * FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT 1');
  const order=[],messages=[];
  const wantsAnswers=/答案|解析|solutions?|answers?/i.test(q);
  for (const {topic,docs} of docsByUnit(db,{project,unit})) {
    const current=docs.filter(d=>!d.old);
    const valid=current.length&&!/往年|旧版|去年|历史/.test(q)?current:docs;
    const name=project+' '+unitName(topic.unit);
    if (!valid.length) {
      // 部分课件使用无语义的文件 ID，只能从校验过的标题判断。
      const exact=rows.filter(h=>['course_doc','obsidian'].includes(h.row.source_type) &&
        courseOf({path:h.row.source_path,title:h.row.title,project:h.row.project})===project &&
        unitInTitle(h.row.title,topic.unit)===1 && !/"filenameOnly"\s*:\s*true/.test(h.row.meta_json||''));
      if (exact.length) { order.push(...exact.map((h,i)=>({...h,position:i,rank:h.score})));continue; }
      messages.push('没找到能核实为 '+name+' 的正文。不要拿别的编号或课程概览代答。');
      continue;
    }
    if (!current.length) messages.push(name+' 只有历史资料，说明年份，不当成本学期内容。');
    if (!valid.some(d=>d.fit===1)) messages.push(name+' 只命中了跨多讲或多周的合订本，先核对段落。');
    if (valid.some(d=>d.conflicting)) messages.push(name+' 有文件名和正文编号不一致的原件，以正文标注为线索并说明分歧。');
    const variants=distinctOpenings(valid);
    if (variants.length>1) messages.push(name+' 同号材料开头不同，分别核对各份主题，不要当成唯一一份。');
    const selected=new Map();
    for (const d of valid) {
      const item=ranked.get(d.path);
      const row=item?.row||get.get(d.path);
      if (!row || /"filenameOnly"\s*:\s*true/.test(row.meta_json||'')) continue;
      const answer=/答案|解析|solutions?|answers?/i.test(d.title);
      const rank=d.rank+(item?4/(1+item.place*.16):0)+(wantsAnswers&&answer?12:0)+
        (/(?:笔记|总结)/.test(q)&&row.source_type==='obsidian'?4:0);
      const key=d.title.replace(/^\d{5,}__|[\s_-]+/g,'').toLowerCase();
      const prior=selected.get(key);
      if (!prior||prior.rank<rank) selected.set(key,{rank,row,copies:item?.copies||[],variant:variants.some(v=>v.path===d.path)});
    }
    const sorted=[...selected.values()].sort((a,b)=>b.rank-a.rank);
    if (!wantsAnswers && variants.length>1) sorted.sort((a,b)=>Number(b.variant)-Number(a.variant));
    sorted.forEach((h,i)=>order.push({...h,position:i}));
  }
  const seen=new Set();
  const selected=order.sort((a,b)=>a.position-b.position||b.rank-a.rank)
    .filter(h=>!seen.has(h.row.source_path)&&seen.add(h.row.source_path))
    .map((h,i)=>({...h,score:1/(1+i)}));
  return {rows:selected,notice:messages.join('\n')};
}

// “新课件进来你会做什么”问的是系统处理流程，不把它当成查某一份讲义。
// 只在召回阶段补足省略的主题。只有明确的假设不作为日期筛选，原问题、课程范围和引用校验维持原样。
export function libraryProcessQuery(q,context,date) {
  if(!q || q.length>100 || context?.project || context?.unit || context?.several?.length ||
     asksMail(q) || latestRE.test(q))return q;
  const t=q.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');
  if(date&&!/^(?:如果|假如|假设|要是|假定|比如)/.test(t))return q;
  if(!/(?:你|贾维斯|jarvis)/.test(t) ||
    /(?:engr|csci)\d|第.{1,4}(?:周|讲|章)|老师|他[说问]|说了|聊过|问过|讨论|给我讲|帮我|请你自动|立刻|马上|请把|删除|删掉|发给|转发|上传|下载|打开|有几|哪些|完成了|好了[吗没]|可信|可靠|真假|对错|考试|做题/.test(t))return q;
  const actor='(?:你|贾维斯|jarvis)';
  const steps=/(?:如何|怎么|怎样|多久|什么时间|多长时间|自动|根据什么|依据什么)/;
  const docs='(?:课件|讲义|文档|文件|资料|笔记|数据|教材|幻灯片)';
  const intake=new RegExp('(?:新(?:增|来|到|传|的)?(?:的)?'+docs+'|'+docs+'(?:有变动|变了|进来|更新后|改了|重新上传))');
  const operation=new RegExp(actor+'(?:一般|通常|会|是|又|能|得|大概|要|都|才|就|再|自动|需要|可以|将|会不会|要不要|怎么|怎么样|怎样|如何|多久|多长时间|根据什么|依据什么|的){0,9}(?:处理|判断|更新|收录|同步|入库|建立索引|切分|分段|做什么)(?:它们|它|的|呢|吗|啊|呀|一次|一遍|好|进去|完成){0,4}$');
  if(!steps.test(t)&&!/做什么|谁|会不会|[吗呢]$/.test(t))return q;
  const policy=intake.test(t)&&operation.test(t);
  const index=steps.test(t)&&new RegExp(docs+'|资料库|知识库').test(t)&&
    /(?:去重|识别重复|判断重复|是否重复|重复的|重新切分|自动(?:更新|同步|入库|收录)|增量同步|需要切分|自动切分)/.test(t);
  const author=/谁/.test(t)&&/向量切分|文档分段|资料切分/.test(t)&&/给你|你是|你的|谁做|谁负责/.test(t);
  return policy || index || author ? q+' 贾维斯如何同步新文件 资料入库规则 正文去重 资料切分' : q;
}

export async function retrieve(db,dir,q,date,limit,context,supplied,signal,passageCount) {
  const list=skipWiki(q)||date?.intent&&!date.isTopical?[]:pages(dir);
  const emails=new Set(list.filter(p=>p.type==='人'&&named(p,q)).flatMap(p=>p.emails||[]));
  const model=supplied;
  let titles=[],body=[],semantic=[],v;
  signal?.throwIfAborted();
  let box=boxes.find(([re])=>re.test(q));
  const ids=box && boxAccounts(db,box[1]);
  if (box && !ids) {
    q=q.replace(box[0],'');
    if (!asksMail(q)) q+='邮件';
    box=null;
  }
  const mail=asksMail(q);
  if (latestRE.test(q) || (!mail && date?.label==='今年' && !date.intent)) date=null;
  if (mail && date) {
    const tail=q.slice(q.indexOf(date.label)+date.label.length).replace(/\s/g,'');
    const relative=/^(?:今[天日早晨晚]|昨[天日晚夜]|大?前天|当天|刚才|最近|过去|近|这|本|上|前|last|this|today|yesterday|the day)|前$/i;
    if (!relative.test(date.label) && !/^(?:的邮件|.{0,4}(?:收到|发来|寄来|来的|发的|那天的邮件))/.test(tail))
      date={...date,soft:true};
  }
  const count=latestRE.test(q)||box?Infinity:Math.max(25,limit);
  const lookup=mail||box||parseTopic(q).project?q:libraryProcessQuery(q,context,date);
  if(lookup!==q)date=null;
  const lexical=quickRows(db,lookup,date?.soft?null:date,count,context,!!model);
  const done=(rows,hits,engine)=>{
    const scoped=courseEvidence(db,q,context,rows);
    const filtered=scoped?.rows||rows.filter(h=>!/"filenameOnly"\s*:\s*true/.test(h.row.meta_json||'') || /文件名|原件|在哪|路径|打开/.test(q) ||
      (q.trim().length>=2 && String(h.row.title||'').toLowerCase().includes(q.trim().toLowerCase())));
    let ordered=filtered;
    if (!box && !mail && !date && !latestRE.test(q)) {
      try { ordered=academicOrder(db,q,context,filtered,!!scoped,semantic); } catch { warn('课件术语检索'); }
    }
    if(!scoped&&!mail&&!date){
      const code=parseTopic(q).project||context?.project;
      const diagram=isCode(code)?mapRequest(q,code):null;
      if(diagram){
        const peak=Math.max(0,...ordered.map(h=>h.score));
        ordered=ordered.map((h,i)=>mapFit(diagram,h.row)?{...h,score:peak+1/(i+1)}:h);
      }
    }
    const guard=courseGuard(db);
    const safe=ordered.filter(h=>!guard(h.row));
    const result=finish(db,q,date,safe,hits,limit,engine,box,ids,emails,passageCount);
    if(ordered.length&&!safe.length)result.notice='材料首页的课程声明与目录冲突，暂时不能用它确认这门课的内容。';
    if (scoped?.notice) result.notice=[scoped.notice,result.notice].filter(Boolean).join('\n');
    if (!box&&!mail&&!date?.intent&&result.rows.length) {
      if(!scoped&&!date&&!latestRE.test(q)&&!anchorRequest(q)&&!fileFormat(q)&&!result.notice){
        try{result.rows=balanceContrast(db,q,context,result.rows,{allowed:r=>!guard(r),limit,cap:passageCount||3});}
        catch{warn('比较两项术语时补核原文');}
      }
      const unsupported=unsupportedIndicators(q,context,result.rows);
      if(unsupported.length)result.notice=[result.notice,'本次返回的课程正文片段里没有直接核到「'+unsupported.join('」、「')+'」或已识别的别名。不能据此推断没教过，不能把相似内容说成原文。若补充通用解释，请与本课证据明确分开。'].filter(Boolean).join('\n');
    }
    if (list.length && !scoped && !anchorRequest(q)) result.wiki=selectWiki(db,list,q,v);
    return result;
  };
  if (model) {
    try {
      v=await model.query(lookup);
      signal?.throwIfAborted();
      try { titles=model.titles?.(v,undefined,courseOf({project:parseTopic(q).project}),fileFormat(q))||[]; }
      catch { warn('标题向量'); }
      try { body=await model.body?.(lookup,v) ?? []; } catch { warn('正文向量'); }
      signal?.throwIfAborted();
      if (model.passages && !date && !mail && !box && !latestRE.test(q)) {
        const focus=focusCourse(q,context);
        if(focus) {
          try {
            const query=focus.descriptive && model.studyQuery?await model.studyQuery(focus.text):focus.text===q?v:await model.query(focus.text);
            semantic=model.passages(focus.project,query||v,64);
          } catch { warn('课程段落检索'); }
          signal?.throwIfAborted();
        }
      }
      if (titles.size || titles.length || body.length || semantic.length) {
        const rows=fuse(db,lookup,lexical,titles,body,Infinity);
        return done(rows,body,'rrf');
      }
    } catch { signal?.throwIfAborted(); warn('向量检索'); }
  }
  return done(lexical,[],'fts5');
}
