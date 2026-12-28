// Only snapshots from the same mailbox, sender and occurrence compete. First
// locate the newest metadata, then check the associated chunk. Missing or
// ambiguous current evidence must never revive a superseded time.
const identity=m=>JSON.stringify([m.account,String(m.address||m.sender||m.mail).toLowerCase(),m.event.key]);
const rank=(a,b)=>a.event.sequence-b.event.sequence||String(a.event.revision).localeCompare(String(b.event.revision));
const invite=r=>r?.source_type==='mail_attachment'&&/\.ics$/i.test(r.source_path);
const raw=s=>{try{return JSON.parse(s||'{}')}catch{return null}};
const identified=m=>!!(m?.event?.key&&typeof m.event.key==='string'&&(m.address||m.sender||m.mail));
const valid=m=>!!(identified(m)&&Number.isSafeInteger(m.event.sequence)&&m.event.sequence>=0&&
  typeof m.event.canceled==='boolean'&&typeof m.event.revision==='string'&&/^(?:\d{8}T\d{6}Z)?$/.test(m.event.revision));
const history=/原先|原来|第一次|历史|当时|改期前|之前收到|原邮件|邮件原文|哪封|上封|变化过程|原件|原文|最早那封|原始通知/;
const current=/最新|现在|目前|现行|最后|到底|照常|依然|仍(?:在|有|要|然|有效)|还(?:在|有|开|办|算|能|去|要|举行)|改到|改在|取消|推迟|延期|挪到|改期了|变了吗|有(?:没有)?变化|是否有效/;
export function latestInvitations(db,rows,q,date) {
  if(!rows.some(h=>invite(h.row)))return {rows};
  const state=current.test(q);
  if((history.test(q)&&(!state||/原文|原样|原件|改期前|变化过程/.test(q)))||(date&&!state))
    return {rows,notice:'本次按原件或收件日期取材，不代表目前仍按原时间举行。'};
  const hasTable=db.prepare("SELECT 1 FROM sqlite_master WHERE name='record_sources'").get();
  const latest=new Map(),wanted=new Set(),unranked=new Set(),out=[],seen=new Set();
  for(const h of rows){
    if(!invite(h.row))continue;
    const m=raw(h.row.meta_json);
    if(valid(m))wanted.add(identity(m));
  }
  if(hasTable&&wanted.size){
    const refs=db.prepare("SELECT path,metadata FROM record_sources WHERE source='mail_attachment' AND path LIKE '%.ics'").iterate();
    const get=db.prepare("SELECT * FROM chunks WHERE source_path=? AND source_type='mail_attachment' ORDER BY chunk_index LIMIT 1");
    for(const r of refs){
      const m=raw(r.metadata);
      if(!identified(m))continue;
      const key=identity(m);
      if(!wanted.has(key))continue;
      if(!valid(m)){unranked.add(key);continue}
      const prior=latest.get(key);
      if(prior&&rank(m,prior)<0)continue;
      const row=get.get(r.path),chunk=raw(row?.meta_json);
      const ok=row&&row.chunk_index===0&&String(row.text||'').trim()&&valid(chunk)&&identity(chunk)===key&&
          rank(chunk,m)===0&&chunk.event.canceled===m.event.canceled&&!chunk.filenameOnly;
      if(prior&&rank(m,prior)===0){
        if(!ok||prior.row?.text!==row.text||prior.event.canceled!==m.event.canceled)prior.ambiguous=true;
      }else latest.set(key,{...m,row,ambiguous:!ok});
    }
  }
  let changed=false,conflict=false,found=false;
  for(const h of rows){
    if(!invite(h.row)){out.push(h);continue}
    const m=raw(h.row.meta_json);
    if(!valid(m)){conflict=true;continue}
    const key=identity(m),top=latest.get(key);
    if(seen.has(key))continue;
    if(unranked.has(key)||!top||top.ambiguous||rank(top,m)<0){conflict=true;continue}
    seen.add(key);found=true;
    const same=top.row.source_path===h.row.source_path&&top.row.text===h.row.text&&rank(top,m)===0&&top.event.canceled===m.event.canceled;
    if(same)out.push(h);
    else {out.push({row:top.row,score:h.score});changed=true}
  }
  const notice=[found?'日历附件仅代表收到邀请。没有核实是否出席、是否写入系统日历，不能自动执行。':'',
    changed?'同一邀请有更新，已采用本机可核对的最新版本。取消后不能沿用旧时间。':'',
    date&&changed?'修订通知可能收到得更晚，收件日期与活动时间分开说明。':'',
    conflict?'日历邀请的版本有冲突或缺失，无法确认本次安排。':''].filter(Boolean).join('');
  return {rows:out,notice};
}
