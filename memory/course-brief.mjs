/**
 * Keep complete course excerpts when building the answer prompt. A fixed prefix
 * per document loses the bottom of a page, often where a condition or exception
 * is printed. Respect the existing budget and preserve citation numbers.
 */
import {focusCourse,explicitIndicators} from './academic.mjs';
import {matchesCourse} from './courses.mjs';
import {courseMaterial} from './course-index.mjs';
import {anchorRequest} from './passages.mjs';
import {readable} from './units.mjs';
import {shownParts} from './visible-evidence.mjs';
import {purposeHint} from './document-purpose.mjs';

export function packCourse(rag,hits,labels,parts) {
  const q=rag?.query;
  if(typeof q!=='string'||!q||q.length>640||!hits.length||rag.unit||rag.temporal||anchorRequest(q))return;
  const focus=focusCourse(q);
  if(!focus)return;
  const documents=hits.slice(0,20);
  const applicable=documents.every(h=>{
    const row={source_path:h.sourcePath,source_type:h.sourceType,project:h.project,title:h.title};
    return !h.mail&&courseMaterial(row)&&matchesCourse(row,focus.project)&&
      h.passages?.length&&!h.passages.some(p=>p.catalogOnly||p.filenameOnly)&&
      !/正文没读出来，只能按文件名/.test(h.text||'');
  });
  if(!applicable)return;
  const marks=explicitIndicators(q);
  const prefix='下列片段按原出处编号。只有标题和位置的条目用于找原件，不能作正文依据。';
  const header=[...parts,prefix];
  const budget=30000;
  // Include the whole label and space for a term-specific warning up front.
  let left=budget-[...header,...labels].join('\n').length-460;
  if(left<1500)return;
  const groups=documents.map(()=>[]),pool=[];
  for(const [i,h] of documents.entries()){
    const hint=purposeHint(h);
    const rows=h.passages.slice(0,i<3?6:i<8?3:2).map((p,j)=>({
      heading:readable(p.heading),text:readable(p.text),j,
    }));
    // In normal lectures this retains each selected passage whole. Long
    // passages can yield two distinct, visibly separated quoted windows.
    const clips=shownParts(rows,marks,rows.length+marks.length,1160);
    for(const [j,p] of clips.entries()){
      const title=p.heading?'【'+p.heading.slice(0,150)+'】':'';
      const text=title+p.text+(p.short?'…':'');
      pool.push({i,j,text,hint:hint?'〔核验提示〕'+hint+'\n':'',terms:p.terms,
        weight:i<3?i-4+j*.01:i+j*.4});
    }
  }
  const missing=new Set(marks.map(t=>t.name));
  const included=new Set();
  function take(entry){
    const {i,text,hint,terms}=entry;
    if(included.has(entry))return;
    const cost=text.length+(groups[i].length?1:hint.length);
    if(cost>left)return;
    groups[i].push(entry);
    included.add(entry);
    for(const name of terms)missing.delete(name);
    left-=cost;
  }
  pool.sort((a,b)=>a.weight-b.weight||a.i-b.i);
  for(const p of pool)if(p.terms.some(t=>missing.has(t)))take(p);
  for(const p of pool)take(p);
  const absent=[...missing].filter(s=>!String(rag.notice||'').includes('「'+s+'」'));
  if(absent.length)header.push('能读到的这些正文中未核到「'+absent.join('」、「')+'」。请明确说出缺口，不从文件名或相似概念推断本课讲过。');
  const raw=[...header,...labels.map((label,i)=>{
    const g=groups[i];
    if(!g?.length)return label;
    return label+g[0].hint+g.sort((a,b)=>a.j-b.j).map(p=>p.text).join('\n');
  })].join('\n');
  if(raw.length<=budget)return raw;
}
