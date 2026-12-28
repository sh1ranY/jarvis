import {packCourse} from './course-brief.mjs';
import {purposeHint} from './document-purpose.mjs';
import {mailBody} from './mail-body.mjs';
/**
 * 把查到的东西写成给模型看的样子：哪份资料、哪一节（页）、整段内容。
 * 只给半截正文、不给出处，它就分不清这是第几周的，也说不出在第几页。
 */
import {homedir} from 'node:os';
import {dirname} from 'node:path';
import { readable, unitName } from './units.mjs';


const DOC_KIND = { mail:'邮件', mail_attachment:'邮件附件', study_questions:'练习库题目', study_attempts:'练习库作答', study_papers:'练习库整卷', course_doc: '课件和课程资料', obsidian: '他的笔记', project_doc: '项目资料', documents: '文档', wechat_file: '微信收到的文件' };

export function location(h) {
  if (h.mail) return '位置：'+(h.mail.location||h.mail.folder||'邮件');
  if (!h.sourcePath?.startsWith('/')) return '位置：'+(h.speakerLabel||DOC_KIND[h.sourceType]||'资料库');
  const folder=dirname(h.sourcePath)+'/';
  return '位置：'+(folder.startsWith(homedir()+'/')?'~'+folder.slice(homedir().length):folder);
}
function brief(h,title,date) {
  const path=h.sourcePath?.split('/').slice(-2).join('/')||title;
  const first=h.first||h;
  let heading=first.headingPath?.split(' > ')[0]?.trim();
  if (!heading || /^第\s*\d+\s*页$/.test(heading))
    heading=first.text?.split('\n').map(s=>s.replace(/^#+\s*/,'').trim()).find(s=>!/^第\s*\d+\s*页$/.test(s)&&/[a-z一-龥]{2}/i.test(s));
  heading=heading?.slice(0,44);
  return [DOC_KIND[h.sourceType]||h.sourceType,path.length>78?"…"+path.slice(-77):path,heading&&!path.toLowerCase().includes(heading.toLowerCase())?heading:null,date].filter(Boolean).join(' | ');
}
function where(h) {
  if (h.sourceType==='profile') return h.title+'（修改于 '+h.timestamp?.slice(0,10)+'，内容可能已过期）';
  if (h.sourceType === 'structured_memory') return h.tier === 'ai_hypothesis' ? 'AI 的推测，他没确认过' : `他确认过的记忆，${String(h.timestamp || '').slice(0, 10)}`;
  if (h.mail) return [h.mail.sender||h.mail.from,h.timestamp?.slice(0,10),h.mail.subject||h.title,h.sourceType==='mail_attachment'?h.title:''].filter(Boolean).join(' · ');
  if (h.sourceType?.startsWith('study_')) return '练习库 '+h.title;
  const kind = DOC_KIND[h.sourceType];
  if (!kind) return `${h.speakerLabel || h.speaker}，${String(h.timestamp || '').slice(0, 10) || '无日期'}`;
  // “第 6 页”原样给；笔记给最里面两层小标题，和文件名重复的那层不要
  const title = String(h.title || '').normalize('NFC');
  const section = String(h.headingPath || '').split(' > ').filter((s) => s && s !== title).slice(-2).join(' › ');
  return `${kind}《${title}》${section ? ` ${readable(section)}` : ''}`;
}

/** @param {{ results?: object[], unit?: { project: string, unit: {kind:string,n:number,ns?:number[]}, text: string }|null }} rag */
export function evidenceText(rag,offset=0) {
  if (rag?.ok===false || rag?.error) return '这次资料库没查成。请如实说明，不能说没有这份资料。';
  const parts=rag?.notice?[rag.notice]:[];
  if (rag?.unit?.text) parts.push((rag.unit.project+' '+unitName(rag.unit.unit)+'的资料：\n'+rag.unit.text).slice(0,1100));
  if (rag?.unit?.status==='verified' && /^https:\/\/study\.example\.org\/#\/(?:CSCI|ENGR)\d{3}\/unit\/(?:lecture|week)\/[WL]\d{1,3}$/.test(rag.unit.url))
    parts.push('屏幕上可附链接 [打开练习库原页]('+rag.unit.url+')。口头只说课号和单元，不读网址。');
  const hits=(rag?.results||[]).slice(0,40);
  const labels=[];
  hits.forEach((h,i)=>{
    const date=h.timestamp?.slice(0,10)||'无日期';
    const record=/_chat|memory|study_|thread|conversation/.test(h.sourceType)||/\.jsonl|#msg_/.test(h.sourcePath);
    const title=String(h.title||'').replace(/#msg_.*/,'').replace(/\S*\.jsonl.*/,'').trim()||
      String(h.text||'').split('\n')[0].slice(0,60);
    let label=i>=20 && h.mail ? ['邮件',h.mail.location||h.mail.folder,h.mail.subject||title,date].filter(Boolean).join(' | '):
      h.mail || (i<20 && h.sourceType==='structured_memory')?where(h):
      record?[h.speakerLabel||DOC_KIND[h.sourceType]||h.sourceType,title,date].filter(Boolean).join(' · '):
      i<20?where(h):brief(h,title,date);
    if (h.sameSubject) label+='（另有 '+h.sameSubject+' 封同名）';
    const project=h.project && h.project!=='General'?'（'+h.project+'）':'';
    labels.push('['+(offset+i+1)+'] '+label.slice(0,148)+(i<20?project.slice(0,34)+'：\n'+location(h).slice(0,512)+'\n':''));
  });
  let raw=packCourse(rag,hits,labels,parts);
  if(raw==null){
    const groups=hits.slice(0,20).map((h,i)=>{
      const rows=h.passages?.length?h.passages:[{text:h.text}];
      if (rows.some(p=>p.filenameOnly) || /正文没读出来，只能按文件名/.test(h.text||'')) return '只找到文件名。可以定位原件，正文未核实。';
      if (i<8 && h.sourceType==='mail') return mailBody(h,rows).slice(0,3000);
      const hint=purposeHint(h);
      const cap=i<3?1200:i<8?700:450;
      return (hint?'〔核验提示〕'+hint+'\n':'')+rows.slice(0,i<3?6:i<8?3:2).map(p=>{
        const text=(p.heading?'【'+readable(p.heading)+'】':'')+readable(p.text);
        return text.length>cap?text.slice(0,cap-1)+'…':text;
      }).join('\n');
    });
    let excess=[...parts,...labels].join('\n').length+groups.join('').length-30000;
    for (let i=groups.length-1;i>=3 && excess>0;i--) {
      const cut=Math.min(excess,groups[i].length);
      groups[i]=groups[i].slice(0,-cut);
      excess-=cut;
    }
    labels.forEach((label,i)=>parts.push(label+(groups[i]||'')));
    raw=parts.join('\n').slice(0,30000);
  }
  if (!rag?.wiki) return raw;
  const {pages,names}=rag.wiki;
  const lines=['【整理好的页面】'];
  for (const p of pages) {
    lines.push('《'+p.name+'》更新到 '+p.updated);
    if (p.stale || p.newer?.length) lines.push('本页待核对。先核实下面的原件和事件日期，旧摘要不能证明当前状态。');
    const note={catalog:'仅有定位信息',missing:'出处已撤下',changed:'出处需复核',late:'补收旧材料',new:'新增'};
    for (const x of p.newer||[]) lines.push([note[x.reason]||'更新',x.date,x.title,x.text].filter(Boolean).join(' '));
    lines.push(p.text);
  }
  const others=names.filter(n=>!pages.some(p=>p.name===n));
  if (others.length) lines.push('其他页面：'+others.join('、'));
  return lines.join('\n').slice(0,24000)+'\n【原始资料】\n'+raw;
}
