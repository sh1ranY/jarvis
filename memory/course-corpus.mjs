/** 向量原文中保留课程、材料标题和节名。只用文档自己已有的字段，不生成事实。 */
import {isCode,names} from './courses.mjs';
import {redactSecrets} from './security.mjs';

export const COURSE_FORMAT=2;
const single=s=>String(s||'').replace(/[\r\n\t]/g,' ').trim().slice(0,120);
export function courseBody(raw,{project,title,type}) {
  const text=redactSecrets(raw).text;
  if (!isCode(project)||!['course_doc','obsidian'].includes(type)) return text;
  const label=redactSecrets([project,names[project],single(title)].filter(Boolean).join(' · ')).text;
  const out=[];
  let inFence=false,since=Infinity,heading='';
  for (const line of text.split('\n')) {
    const isHeading=!inFence && /^#{1,5}\s+\S/.test(line);
    if (isHeading) heading=single(line.replace(/^#+\s*/,''));
    // 不在公式、表格、代码块或一个句子中间插入上下文。
    if (!inFence && line.trim() && (since>=1500||isHeading&&since>700) &&
        (since===Infinity||isHeading||!out.at(-1)?.trim())) {
      out.push('> 资料定位 · '+label+(heading?' · '+heading:''));
      since=0;
    }
    if (/^\s*(?:~~~|```)/.test(line)) inFence=!inFence;
    out.push(line);
    since+=line.length+1;
  }
  return out.join('\n');
}
