/**
 * A page waiting for revision is a pointer, not confirmation. For a question
 * about a named venue, try to substantiate a single dated submission with both
 * a current project document and a same-day receipt. Never change the page,
 * clear a review, or disclose the manuscript number, author list or message.
 */
import {lstatSync} from 'node:fs';
const code=/\b([A-Z][A-Z0-9]{2,13})-(20\d\d)-(?:[A-Z]{1,4}-)?\d{2,9}(?:\.R\d+)?\b/g;
const submission=/(?:投稿|稿件|投了|投没|投出|投给|投过|投到|提交|审稿|录用|接收|送审|收稿|论文.{0,6}(?:状态|进展)|\b(?:submitted|submission|accepted|manuscript)\b)/i;
const confirmed=/(?:已(?:经)?(?:正式)?(?:投稿|提交|投至|投给|投出)|(?:正式)?(?:提交|投稿)成功|正式(?:提交|投稿)|\b(?:successfully submitted|submission confirmed)\b)/i;
const negative=/(?:待提交|拟提交|未.{0,5}(?:投|提交)|没.{0,4}(?:投|交)|提交失败|未成[功行]|误报|误记|作废|取消|撤回|预览|示例|模拟|假设|拟投|模板|\b(?:example|simulation|draft|pending|failed|invalid|not submitted|withdrawn)\b)/i;
const token=(s,v)=>new RegExp('(?:^|[^a-z0-9])'+v+'(?![a-z0-9])','i').test(s);
const invalid=/[A-Za-z0-9-]$/;
function dateOf(text,id){
  const index=text.indexOf(id);
  if(index<0||invalid.test(text.slice(0,index))||/^[a-z0-9-]/i.test(text.slice(index+id.length)))return;
  const line=text.slice(Math.max(0,index-350),index+id.length+130);
  const clause=line.slice(line.lastIndexOf('\n',line.indexOf(id))+1).split('\n')[0];
  if(!confirmed.test(clause)||negative.test(clause)||[...clause.matchAll(code)].some(m=>m[0]!==id))return;
  const dates=[...new Set(clause.match(/\b20\d{2}-\d\d-\d\d\b/g)||[])];
  if(dates.length!==1||!id.includes('-'+dates[0].slice(0,4)+'-'))return;
  const dt=Date.parse(dates[0]);
  return Number.isFinite(dt)&&new Date(dt).toISOString().startsWith(dates[0])?dates[0]:undefined;
}
function eligibleFiles(p){
  const refs=new Set([...String(p.now||'').matchAll(/〔([A-Za-z]+\d+)〕/g)].map(x=>x[1]));
  return [...new Set(Object.entries(p.refs||{}).filter(([k,r])=>refs.has(k)&&r.path?.startsWith('/')).map(([,r])=>r.path))].slice(0,24);
}
function receipt(db,page,id){
  const find=db.prepare("SELECT c.text,f.size,f.mtime_ms FROM chunks c JOIN library_files f ON c.source_path=f.path AND f.status='ok' AND f.source_type='project_doc' WHERE c.source_path=? AND c.source_type='project_doc' AND instr(c.text,?) LIMIT 12");
  const dates=new Set();
  for(const file of eligibleFiles(page)){
    const rows=find.all(file,id);
    if(!rows.length)continue;
    const st=lstatSync(file,{throwIfNoEntry:false});
    if(!st?.isFile()||st.size!==rows[0].size||!(Math.abs(st.mtimeMs-rows[0].mtime_ms)<1))continue;
    for(const row of rows){
      const date=dateOf(row.text,id);
      if(date)dates.add(date);
    }
  }
  if(dates.size!==1)return;
  const [date]=dates;
  const rows=db.prepare("SELECT title,text FROM chunks WHERE source_type='mail' AND timestamp_ms>=? AND timestamp_ms<? AND instr(title,?)>0 LIMIT 100")
      .all(Date.parse(date),Date.parse(date)+86400000,id);
  const clean=title=>String(title||'').trim().replace(/\s+/g,' ');
  const valid=rows.some(row=>{
     const title=clean(row.title);
     const left=title.slice(0,title.indexOf(id)).trim();
     if(!title.endsWith(id)||!/^(?:manuscript submitted|submission confirmation|acknowledgement of submission)\s*[-:–]$/i.test(left))return false;
     // Exclude subject-only rows and explicit failed/test notices.
     const body=clean(row.text).replace(title,'');
     return body.length>=60&&/(?:upon manuscript\s+submission|(?:confirm|acknowledge).{0,45}(?:recei|submi)|thank you for (?:submitting|your submission)|has been submitted|successfully submitted|received (?:your |the )?manuscript)/i.test(body)&&
       !/(?:not (?:been )?submitted|withdrawn|submission (?:failed|unsuccessful)|test (?:message|submission)|submission cancelled)/i.test(body);
  });
  if(valid)return date;
}
export function submissionClue(db,list,question){
 const q=String(question||'').normalize('NFKC');
 if(!q||q.length>260||!submission.test(q)||/撤稿|退稿|撤回|转投|另投|示例|测试用|假如|举例|代[我为]|帮我投|模拟|假设|草稿|模板|假装|别查|不要查|朋友的|他的论文|她的论文|别人的/.test(q))return;
 const candidates=new Map();
 for(const p of list){
   if(!p.underReview||!p.now||!p.markdown)continue;
   for(const m of p.now.matchAll(code)){
      const [id,venue]=m;
      if(!token(q,venue)||!p.markdown.split('\n').some(s=>/^\*\*现在\*\*/.test(s)&&s.includes(id)))continue;
      if(!candidates.has(id))candidates.set(id,[]);
      candidates.get(id).push(p);
   }
 }
 if(candidates.size!==1)return;
 const [[id,matching]]=candidates;
 if([...q.toUpperCase().matchAll(code)].some(m=>m[0]!==id))return;
 // Avoid surfacing a person's page merely because their record cites a venue.
 const venue=id.split('-')[0];
 const projects=matching.filter(p=>p.type==='项目'&&token(p.name,venue));
 if(projects.length!==1)return;
 const p=projects[0];
 try {
   const date=receipt(db,p,id);
   if(!date||[...q.matchAll(/\b20\d\d(?:-\d\d-\d\d)?\b/g)].some(m=>!date.startsWith(m[0])))return;
   return {key:p.id,venue,date,
      text:date+' 的本机项目记录和同一稿件编号的投稿确认邮件相互印证，当天有向 '+venue+' 投稿的记录。只证明这次提交。不能据此断言已送审、已录用或已发表，后续状态须另核。早于此日的未提交说明保留在原时间点。'};
 } catch { return; }
}
