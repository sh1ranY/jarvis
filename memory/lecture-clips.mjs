// Only a specific, registered offline player's inert JSON. Do not execute scripts,
// follow media URLs or persist a second copy of subtitles and course materials.
import fs from 'node:fs';
import path from 'node:path';
import {codes,courseOf,isCode} from './courses.mjs';
import {playbackAnchor} from './anchor-parse.mjs';
import {cnToInt} from './temporal.mjs';
import {hasEmbeddedConfigSecrets} from './security.mjs';
import {ROOTS} from './library.mjs';

const max=2*1024*1024;
const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\d]+/gu,'');
const nameOK=name=>typeof name==='string' && /^[\p{L}\d _().、\-·]{2,128}\.mp4$/iu.test(name) && !name.includes('..');
const short=s=>typeof s==='string' && s.length<=300 && !/[\p{Cc}\p{Cf}<>]|(?:https?|file|data):|[\\/]{2}/iu.test(s)?s.trim():'';

export function offlineTracks(html) {
  if(typeof html!=='string'||html.length>max)return [];
  const sections=new Map();
  for(const m of html.matchAll(/<script\b([^>]{1,300})>([\s\S]*?)<\/script\s*>/gi)) {
    if(!/(?:^|\s)type\s*=\s*["']application\/json["']/i.test(m[1]))continue;
    const id=m[1].match(/(?:^|\s)id\s*=\s*["'](off-cues|clips|catalog)["']/i)?.[1]?.toLowerCase();
    if(!id)continue;
    const key=id==='catalog'?'clips':id;
    if(sections.has(key)||/(?:^|\s)src\s*=/i.test(m[1]))return [];
    try {sections.set(key,JSON.parse(m[2]));} catch{return []}
  }
  const index=sections.get('off-cues'),files=sections.get('clips');
  if(!Array.isArray(files)||files.length>128||!index||Array.isArray(index)||typeof index!=='object')return [];
  const rows=[],known=new Set();
  for(const file of files){
    if(typeof file?.file!=='string'||file.file.length>768)continue;
    let name;
    try{name=decodeURIComponent(file.file)}catch{continue}
    const title=short(file.title);
    if(!nameOK(name)||!title||!Object.hasOwn(index,name))continue;
    if(known.has(name))return [];
    known.add(name);
    const cues=index[name]?.cues;
    if(!Array.isArray(cues)||!cues.length||cues.length>2400)continue;
    let last=0;
    const timeline=[];
    for(const item of cues){
      if(!Array.isArray(item)||![3,4].includes(item.length))break;
      const [a,b,line,original]=item;
      if(![a,b].every(Number.isFinite)||a<last-1e-5||a<0||b<=a||b>14400||!short(line))break;
      timeline.push({a,b,line:short(line),original:short(original)});
      last=b;
    }
    if(timeline.length!==cues.length)continue;
    if(hasEmbeddedConfigSecrets(name,[title,...timeline.flatMap(c=>[c.line,c.original])].join('\n')))continue;
    rows.push({title,stem:name.slice(0,-4),alias:short(file.short),timeline});
  }
  return rows;
}

function playerFiles(db,code,roots){
  const dirs=roots.filter(r=>r.type==='course_doc'||r.type==='obsidian').map(r=>path.resolve(r.root));
  const files=db.prepare("SELECT path FROM library_files WHERE status IN ('ok','dup') AND source_type IN ('course_doc','obsidian') "+
    "AND (path LIKE '%.html' OR path LIKE '%.htm') AND (instr(path,'精听') OR instr(path,'录屏') OR instr(lower(path),'listening')) ORDER BY path").all();
  return files.map(r=>r.path).filter(f=>courseOf({path:f})===code&&path.isAbsolute(f)&&path.resolve(f)===f&&
    dirs.some(dir=>f.startsWith(dir+'/'))).slice(0,8);
}
function readPlayer(f){
  let fd;
  try{
    if(fs.realpathSync(f).normalize('NFC')!==f.normalize('NFC')||!fs.lstatSync(f).isFile())return [];
    fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const s=fs.fstatSync(fd);
    if(s.size>max||s.size===0||!s.isFile())return [];
    const buf=Buffer.alloc(s.size);
    if(fs.readSync(fd,buf)!==s.size)return [];
    return offlineTracks(buf.toString('utf8'));
  }catch{return []}finally{if(fd!=null)fs.closeSync(fd)}
}

const compact=q=>normalized(q.replace(/(?:CSCI|ENGR)[\s_.-]*\d{3}|(?:期末)?(?:本地)?(?:录屏|精听|精听课)|片段|视频|字幕|中英文|英文|中文|原话|原文|请问|帮我|找一下|找找|能不能|在哪(?:里|儿|段)|哪[个段期]|怎么说|怎么讲|讲了什么|说了什么|是什么|这一段|那一段|的|里|在|给我|第?\d{1,3}分(?:钟)?(?:\d{1,2}秒)?|第?\d{1,3}秒|(?:\d{1,3}:)?\d{1,2}:\d{2}/gi,''));
function score(q,track,term){
  const names=[track.stem,track.alias,track.title].filter(Boolean).map(normalized);
  if(names.some(n=>n.length>=2&&q.includes(n)))return 100;
  if(term.length>=2&&names.some(n=>n.includes(term)))return 84;
  const tokens=new Set(q.match(/[a-z]{3,}\d*/ig)||[]);
  const long=q.match(/[\p{Script=Han}]{2,}/gu)||[];
  for(const s of long)for(let i=0;i+2<=s.length;i++)tokens.add(s.slice(i,i+2));
  let h=0;
  for(const s of tokens)if(!/^(?:精听|录屏|视频|字幕|片段|原话|哪一|问题|怎么|什么|期末|英文|中文|原文|时间|哪里)$/.test(s)&&names.some(n=>n.includes(s)))h++;
  return Math.min(h,8)*6;
}
function seek(q) {
  const anchor=playbackAnchor('视频 '+q);
  if(anchor)return anchor.at;
  if(/(?:[零〇一二三四五六七八九十两\d]\s*分|\d:)/.test(q))return;
  const seconds=q.match(/(?:^|[^\d.])(?:第|到|在)?(\d{1,4}|[零〇一二三四五六七八九十两]{1,3})\s*秒(?![钟后内])/);
  if(seconds&&!/(?:时长|持续|总共|还有|多长|倒数|截取|剪出)/.test(q))return cnToInt(seconds[1]);
}
export function lookupClips(tracks,project,raw) {
  const base={project,part:'listening'},q=raw.normalize('NFKC').toLowerCase();
  const marks=q.match(/(?:(?:\d{1,3}:)?\d{1,2}:\d{1,2}|\d{1,3}\s*分(?:钟)?(?:\s*\d{1,2}\s*秒)?|\d{1,4}\s*秒)/g)||[];
  const at=marks.length<=1&&!/(?:前|后|倒数|总共|持续|长度)\s*\d+(?:\s*[分秒]|:)/.test(q)?seek(q):undefined;
  if(!tracks.length)return {...base,status:'unavailable'};
  const term=compact(q),needle=normalized(q);
  const ranked=tracks.map(track=>({track,w:score(needle,track,term)})).sort((a,b)=>b.w-a.w);
  const items=ranked.filter(r=>r.w>0&&r.w===ranked[0].w).map(r=>r.track);
  const list=xs=>xs.slice(0,10).map(t=>t.title);
  if(at==null && !marks.length && term.length>=2 && term.length<=40 && (!items.length || ranked[0].w<84 || /在哪|位置|时间点|几分|第几秒/.test(q))){
    // Phrase lookup only. The result is a location within the clip, not a claim of semantic equivalence.
    const targets=[];
    for(const t of tracks)for(const c of t.timeline){
      if([c.line,c.original].some(s=>normalized(s).includes(term)))targets.push({title:t.title,a:c.a,b:c.b});
    }
    if(targets.length)return {...base,status:'locations',n:targets.length,items:targets.slice(0,4)};
  }
  const browse=/哪些|一共|列一|目录|列表|总共|多少(?:段|个)|有什么/.test(q);
  if(at==null&&browse&&(!items.length||!term.replace(/有?哪些|一共|列一(?:下|遍)|目录|列表|总共|多少(?:段|个)|有?什么|有|都|可以|的|看看|吗|呢/g,'')))return {...base,status:'directory',n:tracks.length,items:list(tracks)};
  if(items.length!==1)return {...base,status:items.length?'ambiguous':'unmatched',items:list(items.length?items:tracks)};
  const t=items[0],selected={...base,title:t.title,n:t.timeline.length};
  if(at==null){
    if(/(?:\d+\s*[:分秒]|时间点|第.{1,4}秒)/.test(q))return {...selected,status:'invalid'};
    return {...selected,status:'selected'};
  }
  const c=t.timeline.find(c=>c.a<=at&&at<c.b);
  return c?{...selected,status:'located',at,a:c.a,b:c.b,line:c.line,original:c.original}:{...selected,status:'outside',at};
}

export function readLocalClips(db,q,context,{roots=ROOTS}={}) {
  if(typeof q!=='string'||q.length>360||!/(?:精听|本地录屏|录屏字幕)/.test(q)||
    /练习库|线上|上传|下载|打开|播放|生成|制作|删除|导出|重新剪|推送|发给|写个|提醒|题库|成绩|微信|邮件|不要查|别查|不用查|study\s*hub/i.test(q))return;
  const own=codes(q),project=own[0]||context?.project;
  if(own.length>1||!isCode(project))return;
  try {
    const tracks=playerFiles(db,project,roots).flatMap(readPlayer);
    return lookupClips(tracks,project,q);
  }catch{return {project,part:'listening',status:'unavailable'}}
}
