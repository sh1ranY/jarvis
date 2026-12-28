import {maskIds,sensitiveSentence} from '../security.mjs';
import {dirname} from 'node:path';
import {retrieve} from '../fusion.mjs';
import {excerpts} from '../passages.mjs';
import {content,matches,filesSQL,like,topicId} from '../wiki.mjs';
import {ASK,GOOD} from './questions.mjs';

const day=86400000;
// 群发邮件里的跟踪链接一条几百字，会把正文挤掉。入库时网址可能在问号后被拆开，所以按连续的英文字符认。
const lean=s=>s.replace(/[!-~]{100,}/g,'');
function collection(db,start=0,room=Infinity) {
  const src=new Map(),lines=[];
  let budget=Infinity;
  const full=()=>Math.min(room,budget)<8;
  function add(prefix,r,body) {
    const key=prefix+(start+src.size+1),tag='〔'+key+'〕';
    const size=Math.min(room,budget)-tag.length-1;
    if (size<=0) return;
    const text=maskIds([r.date,r.kind,r.path.split('/').slice(-4).join('/'),r.title,body].join(' ')).slice(0,size);
    src.set(key,{...r,text});
    lines.push(tag+text);
    room-=tag.length+text.length+1;
    budget-=tag.length+text.length+1;
  }
  const has=(path,s)=>[...src.values()].some(r=>r.path===path && r.text.includes(maskIds(s.slice(0,200))));
  // 邮件优先保留开头：新写的在最上面，按段挑会挑到底下引用的旧信，还会算成新信的日期。
  const letter=(prefix,r,size)=>{
    const m=JSON.parse(r.meta_json),header=[m.folder,m.sender||m.from,m.address,'→',m.to,''].join(' ');
    let body=lean(content(db,r)).trim();
    if (!body || has(r.path,body)) return 0;
    const head=maskIds([r.date,r.kind,r.path.split('/').slice(-4).join('/'),r.title,header].join(' '));
    size=Math.min(size,Math.min(room,budget)-head.length-(prefix+(start+src.size+1)).length-3);
    const mark='……（中间略）……';
    if (body.length>size) {
      if (size<mark.length+4) return 0;
      const tail=Math.floor((size-mark.length)/4);
      body=body.slice(0,size-mark.length-tail)+mark+body.slice(-tail);
    }
    add(prefix,r,header+body);
    return body.length;
  };
  const original=(path,q,n,size)=>{
    if(/^study:\/\//.test(path))return 0;
    const row=path && db.prepare('SELECT source_path,corpus_file,source_type,title,meta_json,substr(timestamp,1,10) date FROM chunks WHERE source_path=? LIMIT 1').get(path);
    if (!row) return 0;
    const r={path,title:row.title,kind:row.source_type,date:row.date};
    if (r.kind==='mail') return letter('S',{...r,meta_json:row.meta_json},size);
    const body=excerpts(db,row,q,[],n).map(p=>p.text).filter(s=>!has(path,s)).join('\n').slice(0,size);
    if (body) add('S',r,body);
    return body.length;
  };
  return {src,lines,add,letter,original,has,full,limit:n=>budget=n};
}
export async function gather(db,t,model) {
  const batch=collection(db),{src,lines,add,letter}=batch;
  const files=matches(db,{paths:t.paths},0,1500);
  lines.push('文件名单（只能证明存在）',...files.slice(0,160).map(r=>r.date+' '+r.title));
  const score=r=>(GOOD.test(r.path)?3:0)+Math.max(0,4-(Date.now()-r.ms)/day/12)+
    (/\.(md|docx|txt)$/i.test(r.path)?1:0)-(/node_modules|licenses|site-packages|\/pages\//.test(r.path)?9:0);
  let left=70000;
  for (const r of files.sort((a,b)=>score(b)-score(a)).slice(0,22)) {
    const body=content(db,r,60).slice(0,Math.min(left,5200));
    if (body) add('F',r,body);
    left-=body.length;
  }
  left=60000;
  for (const r of matches(db,{mails:t.mails},0,60)) {
    if (left<=0) break;
    left-=letter('M',r,Math.min(left,3000));
  }
  await search(db,t,model,batch,80000);
  chats(db,t,batch,60);
  return {src,text:lines.join('\n')};
}

async function search(db,t,model,{original,add,full},left,since) {
  const date=since==null?null:{label:'最近',bounds:[since+1,Number.MAX_SAFE_INTEGER]};
  const chunk=db.prepare('SELECT source_path,timestamp_ms FROM chunks WHERE id=?');
  const seen=new Set();
  for (const a of [...ASK[t.type],...[t.ask||[]].flat()]) {
    if (full()) break;
    const q=t.name+' '+a;
    const {rows}=await retrieve(db,'',q,date,14,null,model,undefined,4);
    for (const {row,passages} of rows) {
      if (!/^(?:course_doc|documents|obsidian|profile|project_doc|wechat_file|mail|mail_attachment|(?:codex|claude)_(?:chat|memory))$/.test(row.source_type)) continue;
      if (row.meta_json?.includes('"filenameOnly":true')) continue; // 只有文件名、没有正文的
      if (row.source_type==='mail') {
        if (date && !(row.timestamp_ms>since)) continue;
        left-=original(row.source_path,'',0,Math.min(left,date?3000:1500));
        continue;
      }
      for (const p of passages) {
        if (seen.has(p.id)||!left) continue;
        const part=p.id?chunk.get(p.id):null;
        if (date && !(part?.timestamp_ms>since)) continue;
        seen.add(p.id);
        const body=(p.heading+' '+p.text).slice(0,left);
        const path=part?.source_path||row.source_path;
        add('S',{path,title:row.title,kind:row.source_type,date:p.timestamp?.slice(0,10)},body);
        left-=body.length;
      }
    }
    if (!left) break;
  }
}
function chats(db,t,{add},left,since=-Number.MAX_SAFE_INTEGER) {
  const per=new Map();
  const kw=['%'+t.name+'%',...t.paths.filter(s=>!s.includes('/')),...t.mails];
  for (const r of db.prepare(`SELECT source_path path,source_type kind,title,substr(timestamp,1,10) date,speaker,text FROM chunks
    WHERE timestamp_ms>? AND source_type IN ('codex_chat','claude_chat','codex_memory','claude_memory') AND ${like(['text','source_path'],kw)}
    ORDER BY ${like(['source_path'],kw)} DESC,timestamp_ms DESC LIMIT 1500`).all(since,...kw,...kw,...kw)) {
    // 记忆汇总那种大文件一份就有几百段，不能把名额全占了。
    const n=(per.get(r.path)||0)+1;
    per.set(r.path,n);
    if (n<=3) add('C',r,r.speaker+' '+r.text.slice(0,900));
    if ((left-=n<=3)<=0) break;
  }
}

export const built=p=>Number.isFinite(+p.builtAt)?+p.builtAt:Date.parse(p.builtAt);
export async function additions(db,t,model,notes,prior,extra,delta=[]) {
  const since=built(prior)-3*day;
  const start=Math.max(0,...Object.keys(prior.refs).map(k=>+k.match(/\d+$/)?.[0]||0));
  const batch=collection(db,start,120000),{src,lines,original,letter,add,has}=batch;
  for (const n of notes) original(n.path,n.text,5,4000);
  function direct(topic,after,limit) {
    for (const r of matches(db,topic,after,limit).slice(0,limit)) {
      if (batch.full()) break;
      if (r.kind==='mail') letter('M',r,3000);
      else {
        const body=content(db,r,60).slice(0,5200);
        if (body && !has(r.path,body)) add('F',r,body);
      }
    }
  }
  // 优先分配空间给需核对的原件，以免大量新资料占满输入。
  // 即使文件 mtime 很旧，也要读本次新入库或替换的出处。失效本身不能证明反面事实。
  for (const r of delta.filter(r=>r.reason!=='new').sort((a,b)=>Number(a.reason==='late')-Number(b.reason==='late')).slice(0,24)) {
    if (batch.full()) break;
    if (r.reason==='catalog') {
      lines.push('原出处 '+(r.refs||[]).join('、')+' 仅保留练习库定位线索。未核对当前线上正文，不得使用旧索引复述题目或推断当前完成情况。');
    } else if (r.reason==='missing') {
      lines.push('原出处 '+(r.refs||[]).join('、')+' 已不可核对，不得沿用其中的数字或推断相反结论。');
    } else if ((r.reason==='late'||r.reason==='changed') && ![...src.values()].some(x=>x.path===r.path)) {
      lines.push(r.reason==='late'?'补收的旧资料，按材料本身日期判断。':'同一路径的来源版本需核实，请逐条复核以前的断言。');
      original(r.path,t.name,6,3600);
    }
  }

  direct(t,since,40);
  batch.limit(40000);
  await search(db,t,model,batch,40000,since);
  batch.limit(Infinity);
  if (!batch.full()) chats(db,t,batch,30,since);
  if (extra) direct(extra,Date.now()-30*day,20);
  return {src,text:lines.join('\n')};
}

// 旧编号只在实际引用时回库，聊天按路径限定，不能借用同一会话的其他消息。给了 q 就只要相关的几段。
export function source(db,path,q) {
  const row=db.prepare('SELECT source_path,source_type,source_type kind,title,meta_json FROM chunks WHERE source_path=? LIMIT 1').get(path);
  if (!row) return;
  let body=content(db,{...row,path});
  if (q && body.length>6000) body=excerpts(db,row,q,[],6).map(p=>p.text).join('\n').slice(0,6000);
  return maskIds(row.kind==='mail'?lean(body):body);
}

export async function discover(db,list,ask) {
  const paths=list.flatMap(t=>t.paths), mails=list.flatMap(t=>t.mails);
  const folders=new Map(),candidates=[];
  // 微信按月收文件的夹子什么都有，不是一个主题。
  for (const {path} of db.prepare(`SELECT path FROM library_files WHERE ${filesSQL} AND source_type<>'wechat_file' AND mtime_ms>? AND NOT ${like(['path'],paths)}`).iterate(Date.now()-14*day,...paths)) {
    const dir=dirname(path);
    folders.set(dir,(folders.get(dir)||0)+1);
  }
  for (const [dir,n] of folders) if (n>=5) candidates.push({folder:dir,n});
  const known=new Set(list.flatMap(t=>t.emails||[]));
  const covers=db.prepare('SELECT ? LIKE ? OR ? LIKE ? AS hit');
  const people=new Map();
  for (const r of db.prepare("SELECT meta_json FROM chunks WHERE source_type='mail' AND chunk_index=0 AND timestamp_ms>?").iterate(Date.now()-30*day)) {
    const {address,sender,folder}=JSON.parse(r.meta_json);
    if (!address?.includes('@')||!sender||/sent|已发/i.test(folder)||/no[._-]?reply|notif|news|admin|support|promo|marketing|alerts?|service|info@|通知|广告|推广|订阅|自动|团队/i.test(sender+address)) continue;
    const key=address.toLowerCase(),p=people.get(key)||{address,sender,n:0};
    p.n++;
    if (!p.covered && (known.has(key)||mails.some(pattern=>covers.get(address,pattern,sender,pattern).hit))) p.covered=true;
    people.set(key,p);
  }
  candidates.push(...[...people.values()].filter(p=>p.n>=3&&!p.covered));
  if (!candidates.length) return [];
  const topics=list.map(t=>t.name+'（'+t.type+(t.off?'，已停用':'')+'）');
  const reply=await ask('从名单选最多3条，只返回 JSON 数组。属于已有主题的归进去，返回 {to:"已有名称",paths,mails}，to 必须与名称完全一致。'+
    '没有任何已有主题能容纳的才新起，返回 {name,type,paths,mails}，类型为课程、项目、人、事务、关于他。广告、推广、纯群发和与已停用主题相同的都不要。'+
    'paths 和 mails 为 SQL LIKE 式子数组，限候选中的目录或邮箱。\n已有主题：'+JSON.stringify(topics)+'\n候选：'+JSON.stringify(candidates));
  const changes=new Map();
  const valid=(field,x)=>candidates.some(c=>field==='paths'?c.folder&&x.includes(c.folder):c.address&&x.toLowerCase().includes(c.address.toLowerCase())) && matches(db,{[field]:[x]},0,1).length;
  const merge=(a,b)=>[...new Set([...a,...b])];
  let count=0;
  for (const {to,name,type,paths=[],mails=[]} of JSON.parse(reply.replace(/\x60{3}(json)?/g,''))) {
    if (![paths,mails].every(a=>Array.isArray(a)&&a.every(x=>typeof x==='string'&&/[^%_]/.test(x))) || !paths.length&&!mails.length) continue;
    if (!paths.every(x=>valid('paths',x)) || !mails.every(x=>valid('mails',x))) continue;
    let t;
    if (to!==undefined) {
      t=list.find(t=>!t.off && t.name===to);
      if (!t) continue;
      t=changes.get(t.id)||t;
    } else {
      if (!Object.hasOwn(ASK,type)||typeof name!=='string'||!name.trim()||/[\r\n]/.test(name)||sensitiveSentence(name)) continue;
      const id=topicId(name);
      if (!id||changes.has(id)||list.some(t=>t.id===id)) continue;
      t={id,name,type,paths:[],mails:[]};
    }
    if (!paths.some(x=>!t.paths.includes(x)) && !mails.some(x=>!t.mails.includes(x))) continue;
    changes.set(t.id,{...t,paths:merge(t.paths,paths),mails:merge(t.mails,mails)});
    if (++count===3) break;
  }
  return [...changes.values()];
}
