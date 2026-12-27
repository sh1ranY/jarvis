import {sensitiveSentence} from './privacy.mjs';
const EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export const norm = (s) => String(s).normalize('NFKC').toLowerCase().replace(/(\d)[,\s](?=\d{3}(?!\d))/g, '$1').replace(/\s+/g, ' ');

/** 一条里要核对的东西：日期、数字、英文名和代号 */
export function tokens(line) {
  const text = line.replace(/〔[^〕]*〕/g, ' ').replace(/\[\[[^\]]*\]\]/g, ' ').replace(/`[^`]*`/g, (m) => ' ' + m.slice(1, -1).split('/').pop() + ' ');
  const out = [];
  const rest = text.replace(/(20\d\d)-(\d\d)-(\d\d)/g, (_, y, m, d) => { out.push({ k: 'date', y: +y, m: +m, d: +d }); return ' '; });
  for (const m of norm(rest).matchAll(/\d+(?:\.\d+)?/g)) if (m[0].length >= 2) out.push({ k: 'num', v: m[0] });
  for (const m of rest.matchAll(/[A-Za-z][A-Za-z0-9+.\-]{3,}/g)) if (/[A-Z0-9]/.test(m[0])) out.push({ k: 'word', v: m[0].toLowerCase().replace(/[.\-]+$/, '') });
  return out;
}

const dateIn = ({ y, m, d }, src, days) => {
  if (m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()) return;
  const mm = String(m).padStart(2, '0'), dd = String(d).padStart(2, '0');
  if (days.has(`${y}-${mm}-${dd}`)) return true;
  const e = EN[m - 1];
  return new RegExp(`(?<!\\d)0?${m}[-/.]0?${d}(?!\\d)|(?<!\\d)${m} ?月 ?${d} ?[日号]|(?<!\\d)${d}(?:st|nd|rd|th)? (?:of )?${e}|${e}[a-z]* ${d}(?!\\d)|${dd}[/.]${mm}`).test(src);
};

/** 返回这一条里没在出处里找到的东西 */
export function missing(line, src, days, items=tokens(line)) {
  const text = norm(src);
  const flat = text.replace(/ /g, '');
  return items.filter(t=>t.k==='date' ? !dateIn(t,text,days) : t.k==='num'&&/^\d{1,3}$/.test(t.v)
    ? !new RegExp('(?<!\\d)'+t.v+'(?!\\d)').test(text) : !flat.includes(t.v));
}

const split=s=>s.split(/[、,，;；\n]+/).map(x=>x.trim()).filter(Boolean);
const ids=s=>[...s.matchAll(/〔([^〕]*)〕/g)].flatMap(m=>m[1].split(/[、,，\s]+/).filter(Boolean));
const unsafe=s=>sensitiveSentence(s)||/没有记录|未记录|未提供|材料未写明|未注明/.test(s);
const evidence=r=>[r.title,r.filename,r.path,r.date,r.text].join(' ');

function checkedBrief(raw='',body) {
  const s=raw.replace(/〔[^〕]*〕|\[[A-Za-z]*\d+\]/g,'').replace(/^\s*(?:[（(]\d+[）)]|[一二三四五六七八九十\d]+[、)）]|\d+[.．](?!\d))\s*/,'')
    .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu,'');
  if (!s || [...s].length>45 || unsafe(s) || /[〔〕\[\]]/.test(s)) return;
  const facts=text=>norm(text).replace(/(?:(\d{4})\s*(?:年|-)\s*)?(\d{1,2})\s*(?:月|-)\s*(\d{1,2})\s*[日号]?/g,
    (_,y,m,d)=>(y?y+'年':'')+(+m)+'月'+(+d)+'日').match(/(?:\d{4}年)?\d+月\d+日|\d+(?:\.\d+)?/g)||[];
  const known=new Set(facts(body.replace(/〔[^〕]*〕/g,'')));
  for (const x of known) if (/^\d{4}年/.test(x)) known.add(x.slice(5));
  if (facts(s).every(x=>known.has(x))) return s;
}

export {ids,unsafe,split,checkedBrief,evidence};
// was 是要换掉的原来那行：原来就有的日期、数字和词已经核对过，只查新写进去的。
export function inspect(s,must,src,strict=false,was='') {
  const keys=ids(s);
  if (unsafe(s)||must&&!keys.length||keys.some(k=>!src.has(k))||/[〔〕]/.test(s.replace(/〔[^〕]+〕/g,''))) return false;
  if (!keys.length) return true;
  const old=new Set(tokens(was).map(t=>JSON.stringify(t)));
  const refs=keys.map(k=>src.get(k)), items=tokens(s).filter(t=>!old.has(JSON.stringify(t))), count=items.length;
  if (!count) return true;
  const lost=missing(s,refs.map(evidence).join('\n'),new Set(refs.map(r=>r.date)),items).length;
  return strict ? (lost?null:true) : lost >= (count<3 ? count : count/3) ? null : true;
}

export async function correct(bad,src,ask,task='照原文改对，改不了就删（空串）。每条一行，保留开头格式和编号，按顺序只返回 JSON 字符串数组。\n') {
  const refs=Object.fromEntries([...new Set(bad.flatMap(b=>b.keys))].map(k=>[k,evidence(src.get(k))]));
  let fixes=[];
  try { fixes=JSON.parse((await ask(task+JSON.stringify({sentences:bad.map(b=>b.s),...(bad.some(b=>b.edit)&&{was:bad.map(b=>b.was),keys:bad.map(b=>b.keys)}),refs}))).replace(/\x60{3}(json)?/g,'')); } catch {}
  if (!Array.isArray(fixes)) fixes=[];
  return fixes;
}

export async function checkPage(raw,t,src,ask,check) {
  const md=raw.trim().replace(/^\x60{3}(?:markdown|md)?\s*|\x60{3}$/g,'').replace(/\r/g,'');
  const head=md.match(/^---\n([\s\S]*?)\n---\n/);
  if (!head) return;
  const requiredHead=head[1].replace(/^[ \t]*一句话[ \t]*[:：].*$/gm,'');
  if (unsafe(requiredHead) || /[〔〕]/.test(requiredHead)) return;
  const fields=Object.fromEntries([...head[1].matchAll(/^([^:：\n]+)[:：](.*)$/gm)].map(m=>[m[1].trim(),m[2].trim()]));
  const updated=fields.更新;
  if (fields.名称!==t.name || fields.类型!==t.type || fields.别名==null || fields.邮箱==null || !/^\d{4}-\d\d-\d\d$/.test(updated) ||
      !Number.isFinite(Date.parse(updated)) || new Date(updated).toISOString().slice(0,10)!==updated || updated>new Date().toISOString().slice(0,10)) return;
  const mail=[...src.values()].filter(r=>r.kind==='mail').map(r=>r.text).join('\n').toLowerCase();
  const known=new Set(mail.match(/[\w.+-]+@[\w.-]+\.[a-z]+/g));
  const emails=[...new Set((fields.邮箱||'').toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]+/g))].filter(a=>known.has(a));
  const aliases=split(fields.别名).filter(a=>!a.includes('@'));
  const lines=[],bad=[];
  let required=false;
  for (const line of md.slice(head[0].length).trim().split(/\n(?=#|[ \t]*- |\*{0,2}现在)|(?<=^#[^\n]*)\n/m)) {
    const s=line.trimEnd();
    if (!s) continue;
    if (s.startsWith('#')) {
      required=/关键事实|时间线/.test(s);
      if (!unsafe(s)&&!/[〔〕]/.test(s)) lines.push(s);
      continue;
    }
    check.total++;
    const ok=inspect(s,required,src);
    if (ok===false) check.deleted++;
    if (ok===null) bad.push({s,index:lines.length,keys:ids(s)});
    lines.push(ok?s:'');
  }
  check.flagged=bad.length;
  if (bad.length) {
    const fixes=await correct(bad,src,ask);
    bad.forEach(({index,keys},i)=>{
      const s=fixes?.[i];
      if (typeof s==='string' && !/[\r\n]/.test(s) && ids(s).every(k=>keys.includes(k)) && inspect(s,true,src)) lines[index]=s;
      else check.deleted++;
    });
  }
  const body=lines.filter(Boolean).join('\n').trim();
  const now=lines.find(s=>/^\*{0,2}现在\*{0,2}[:：]/.test(s))?.replace(/^[^:：]+[:：]/,'').trim();
  if (!now || body.length<400 || check.deleted*4>check.total) return;
  const refs=Object.fromEntries([...new Set(ids(body))].map(k=>{
    const {path,title,date,kind}=src.get(k);
    return [k,{path,title,date,kind}];
  }));
  const brief=checkedBrief(fields.一句话,body);
  const markdown=['---','名称: '+t.name,'别名: '+aliases.join('、'),'邮箱: '+emails.join('、'),'类型: '+t.type,'更新: '+updated,...(brief?['一句话: '+brief]:[]),'---',body].join('\n');
  return {markdown,meta:{id:t.id,name:t.name,type:t.type,aliases,emails,updated,...(brief?{brief}:{}),now,refs,check}};
}
