/**
 * “CSCI207 第五周”这种话，直接按文件名找到那几份资料，再从切块里拼出讲义目录。
 * 周次和讲次是编号，向量分不清“第 5 周”和“第 6 周”，所以不靠相似度猜。
 * 只读现成的切块，不重新切分，也不碰向量。
 */
import {courseGuard} from './course-identity.mjs';
import {referenceUnit} from './course-series.mjs';
import path from 'node:path';
import {cnToInt} from './temporal.mjs';
import {isCode,courseOf} from './courses.mjs';

const LABEL = { week: '(?:week|wk|w)', lecture: '(?:lecture|lec|l)', tutorial: '(?:tutorial|ttl)', workshop: '(?:workshop(?:[ _-]*seminar)?)' };
const HAN_LABEL = { week: '周', lecture: '讲', tutorial: '(?:次|个)?(?:习题课|辅导课|tutorial)', workshop: '(?:次|个)?(?:研讨课|(?:实验)?工作坊|workshop)' };

/** 文件名说的是不是这一周（这一讲）。返回 1 正好是，0.5 是包含它的一段（Week 1–5），0 不是。 */
export function unitInTitle(title, { kind, n }) {
  if (!LABEL[kind] || !Number.isInteger(n) || n<1) return 0;
  const t = String(title || '').normalize('NFKC').replaceAll('_',' ');
  if (kind==='lecture' && /(?:C4|context|container|component|diagram|architecture)[ _-]*L\d+/i.test(t) && !/lecture|第.{1,4}讲/i.test(t)) return 0;
  let best = 0;
  const check = (a,b) => {
    const from=cnToInt(a), to=cnToInt(b);
    if (to>from && to<=60) best=Math.max(best,n>=from && n<=to ? .5 : 0);
    else if (from===n) best=1;
  };
  const number='(\\d{1,2}(?!\\d)|[一二三四五六七八九十两]{1,3})';
  const range=number+'(?:[a-z](?![a-z]))?(?:\\s*(?:[-–—~～&、和与至到]|and|to)\\s*(?:'+LABEL[kind]+')?\\s*'+number+')?';
  for (const m of t.matchAll(new RegExp('(?<![A-Za-z])'+LABEL[kind]+'s?[\\s-]*'+range,'gi'))) check(m[1],m[2]);
  for (const m of t.matchAll(new RegExp('第\\s*'+range+'\\s*'+HAN_LABEL[kind],'gi'))) check(m[1],m[2]);
  return best;
}

// 同名的 Introduction.pdf 可以从最近一级 Week_04 文件夹继承编号。
// 文件本身标了另一个同类编号时不允许父目录将其改回。
export function unitFit(file,unit) {
  const names=String(file||'').split('/').reverse().slice(0,4);
  for (const t of names) {
    const score=Math.max(...(unit.ns||[unit.n]).map(n=>unitInTitle(t,{kind:unit.kind,n})));
    if (score) return score;
    const pattern='(?<![a-z])'+LABEL[unit.kind]+'s?[\\s_-]*\\d|第\\s*[\\d一二三四五六七八九十两]+\\s*'+HAN_LABEL[unit.kind];
    if (new RegExp(pattern,'i').test(t)) return 0;
  }
  return 0;
}
const OLD = /历史|旧|归档|备份|往年|缺口/; // 往年课件和自己的旧稿
const SECONDARY = /题|quiz|练习|解析|答案|exercise|solution|kahoot|pencast|mock|期末验收|验收与|作答|记录|更新|接收|核对|对照|transcript|classroom|paragraph index|逐字稿|simulated/i; // 题目、答案、记录和听写稿：不当正文，只列名字
const NOT_MATERIAL = /\/\.(?:codex|claude|gemini)\//; // 助手自己的任务记录，标题里也会带周次

const NAME = { workshop: (n) => 'Workshop '+n, week: (n) => `第 ${n} 周`, lecture: (n) => `第 ${n} 讲`, tutorial: (n) => `Tutorial ${n}` };
/** 第 5 周；好几周是“第 5、6 周”。 */
export const unitName = ({ kind, n, ns }) => NAME[kind]((ns || [n]).join('、'));

export function distinctOpenings(docs) {
  const variants=[];
  for (const d of docs) {
    if (d.fit!==1 || d.old || d.secondary || d.conflicting || !d.opening) continue;
    const fingerprint=d.opening.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'').slice(0,95);
    if (fingerprint.length>=24 && !variants.some(x=>x.fingerprint.startsWith(fingerprint)||fingerprint.startsWith(x.fingerprint))) variants.push({...d,fingerprint});
  }
  return variants;
}

/** 他点名的那几周（讲），各自有哪些资料。 */
export const docsByUnit = (db, { project, unit }) =>
  (unit.ns || [unit.n]).map((n) => {
    const topic = { project, unit: { kind: unit.kind, n } };
    return { topic, docs: findUnitDocs(db, topic) };
  });

/** 今年的、正好是这一周的。 */
const current = (docs) => docs.filter((d) => d.fit === 1 && !d.old);
export const currentPaths = (units) => new Set(units.flatMap((u) => current(u.docs)).map((d) => d.path));

/** 这一周（讲）的资料，最像讲义正文的排第一。 */
export function findUnitDocs(db, { project, unit }) {
  let rows;
  try {
    rows = db.prepare(`SELECT path, source_type, chunks FROM library_files WHERE status = 'ok' AND path LIKE ?`).all(isCode(project)?`%${project.slice(0,4)}%${project.slice(-3)}%`:`%${project}%`);
  } catch {
    return []; // 资料库还没同步过，没有这张表（新装、自动测试）
  }
  const guard=courseGuard(db);
  const exercise=['workshop','tutorial'].includes(unit.kind);
  const intro=exercise && db.prepare('SELECT substr(text,1,460) text FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT 1');
  const matches=rows
    .map((r) => {
      if (!['course_doc','obsidian','documents','project_doc'].includes(r.source_type)) return null;
      const title = path.basename(r.path).replace(/(?:\.(?:pdf|pptx?|docx?|md|txt|vtt))+$/i, '');
      if (isCode(project) && courseOf(r)!==project) return null;
      let fit = unitFit(r.path,unit);
      let opening='',conflicting=false;
      if (exercise && (fit || /workshop|tutorial|seminar|习题课|研讨课/i.test(r.path))) {
        opening=String(intro.get(r.path)?.text||'').replace(/\s+/g,' ').trim();
        const head=opening.slice(0,110);
        const marker=new RegExp('(?<![a-z])'+LABEL[unit.kind]+'s?[\\s_-]*\\d+','i');
        if (marker.test(head)) {
          const inBody=unitInTitle(head,unit);
          conflicting=!!(inBody && !fit && marker.test(title) || fit && !inBody);
          fit=Math.max(fit,inBody);
        }
      }
      if (!fit || NOT_MATERIAL.test(r.path) || guard(r)) return null;
      const bare = title.replace(/^(?:\d{5,}[_\s]*|\d{4}-\d{2}\s+|(?:CSCI|ENGR)\d{3}[\s_-]*|SE_)+/i, '');
      let rank = fit * 10 + Math.log2(1 + Number(r.chunks)) / 4;
      // 标题就以“Week 5”开头的是这一周的正文；只写 W5、L5 的多半是其中一篇
      if (new RegExp(`^${LABEL[unit.kind]}s?[\\s_-]*0*${unit.n}(?!\\d)`, 'i').test(bare)) rank += /^(?:week|lecture|tutorial)/i.test(bare) ? 5 : 4;
      if (OLD.test(r.path)) rank -= 8;
      if (unit.kind==='workshop' && /答案|answers?|solutions?/i.test(title)) rank-=4;
      if (SECONDARY.test(title)) rank -= 4;
      if (/索引|对应表|目录|清单|对照|更新记录|接收记录|使用说明/.test(title)) rank-=5;
      if (/本年Canvas|课程讲义|课堂笔记/.test(r.path)) rank+=1;
      if (conflicting) rank-=6;
      return { path: r.path, title, fit, rank, old: OLD.test(r.path), secondary: SECONDARY.test(title),...(exercise?{opening,conflicting}:{}) };
    })
    .filter(Boolean)
    .sort((a, b) => b.rank - a.rank);
  return matches.length || !isCode(project) ? matches : referenceUnit(db,project,unit);
}

const SLIDES = /\.(?:pdf|pptx?)$/i;
/** 笔记是照哪几份原版课件整理的：看它写到了库里哪些 PDF、PPT 的文件名。课件多半按讲次命名，不带周次，靠这个对上。 */
function originalsOf(db, project, docs) {
  const notes = current(docs).slice(0, 4);
  if (!notes.length || notes.some((d) => SLIDES.test(d.path))) return [];
  const plain = (s) => s.normalize('NFC').toLowerCase().replace(/%20/g, ' ');
  const chunks = db.prepare(`SELECT text FROM chunks WHERE source_path = ? ORDER BY chunk_index`);
  const text = plain(notes.flatMap((d) => chunks.all(d.path).map((r) => r.text)).join('\n'));
  const found = new Map(); // 干净的名字 → 在笔记里第一次出现的位置
  for (const { path: p } of db.prepare(`SELECT path FROM library_files WHERE status = 'ok' AND path LIKE ? AND (path LIKE '%.pdf' OR path LIKE '%.ppt%')`).all(`%${project}%`)) {
    const file = path.basename(p);
    if (!SLIDES.test(file) || file.length < 10 || OLD.test(p) || SECONDARY.test(file) || /tutorial/i.test(file)) continue;
    const at = text.indexOf(plain(file));
    const name = file.replace(SLIDES, '').replace(/^\d{5,}_+/, '').replace(/\((?:skip(?:ping)? animations?|no video)\)/gi, '').trim();
    if (at >= 0 && !(found.get(name) <= at)) found.set(name, at);
  }
  return [...found].sort((a, b) => a[1] - b[1]).map(([name]) => name);
}

/** 去掉笔记里的链接地址和排版记号，只留人读的字。 */
export function readable(text) {
  return String(text || '')
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/\[\[[^\]|]*\\?\|([^\]]*)\]\]/g, '$1')
    .replace(/\[\[(?:[^\]]*\/)?([^\]]*)\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^)\s]*)\)/g, '$1')
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-*:?\s*$/gm, '')
    .replace(/^\s*>\s?(?:\[![\w-]+\][+-]?\s*)?/gm, '')
    .replace(/<!--[\s\S]*?-->|\*\*|__|`/g, '')
    .replace(/\s*\|\s*/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PAGE = /^第 (\d+) 页$/;
const HOUSEKEEPING = /来源|索引|导航|记录|怎么走|阅读路线|目录|验收|合上上文|核对|提示|解答|答案|页码|次序|定位|回忆卡|检查表|衔接|completion gate/i;
// 课件里每讲都有的过场页
const FILLER_SLIDE = /^(?:what (?:are|will|did) we|today|recap|overview|summary|agenda|outline|objectives|topics covered|(?:what )?examples (?:are )?covered|lecture key points|module schedule|this (?:week|lecture)\b|my background|software engineering(?: csci ?201)?$|quiz|poll|kahoot|questions?\b|thank|year \d|(?:past|next|last) \d* ?(?:week|lecture)|lecture \d+(?: of \d+)?$|go over|remember:|讲者备注|\d*$)/i;
/** 笔记开头“上一讲 · 课程首页 · 下一讲”那几行是导航，不是内容：一行里有链接，去掉链接后不剩几个字。 */
const withoutNav = (text) =>
  text.split('\n').filter((l) => {
    const rest = l.replace(/\[\[[^\]]*\]\]|\[[^\]]*\]\((?:<[^>]*>|[^)\s]*)\)/g, '');
    return rest === l || rest.replace(/[\s·|>*_\-—:：]/g, '').length > 24;
  }).join('\n');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 一份资料的目录：笔记用标题，课件用每页第一行。 */
export function outlineOf(rows) {
  const heads = []; // 每一节（页）的标题路径和第一行
  let last = null;
  for (const r of rows) {
    // 一页太长会切成几块，后面几块的第一行只是上一块的半句话
    if (!(PAGE.test(r.heading_path) && r.heading_path === last)) heads.push({ path: r.heading_path, line: r.text.split('\n').find((l) => l.trim()) || '' });
    last = r.heading_path;
    // 太短的小节会并进上一段，标题写在方括号里
    for (const m of r.text.matchAll(/^\[(?!\[)([^\n]+?)\] ([^\n]*)/gm)) heads.push({ path: (last = m[1]), line: m[2] });
  }
  const seen = new Set();
  const items = [];
  const add = (s) => {
    const item = clip(readable(s).replace(/^[•·\-\d.、\s]+(?=\D)/, '').trim(), 46);
    const key = item.toLowerCase().replace(/[\s\d.，,：:]/g, '');
    if (key.length < 2 || seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };
  const slides = heads.filter((h) => PAGE.test(h.path)).length > heads.length / 2;
  if (slides) {
    for (const h of heads) if (!FILLER_SLIDE.test(h.line.trim())) add(h.line.split(/\s*[•▪]/)[0] || h.line);
    return items;
  }
  const parts = heads.map((h) => h.path.split(' > ').filter(Boolean)).filter((p) => p.length);
  const top = parts.every((p) => p[0] === parts[0][0]) ? 1 : 0; // 全文共用的大标题不算一节
  for (const p of parts) if (p[top] && !HOUSEKEEPING.test(p[top])) add(p[top]);
  if (items.length < 4) for (const p of parts) if (p[top + 1] && !HOUSEKEEPING.test(p[top + 1])) add(p[top + 1]);
  return items;
}

/** 给模型看的一段。好几周一起问就一周一段，每段短一些。 */
export function describeUnits(db, units, { brief = false } = {}) {
  if (units.length === 1) return describeUnit(db, units[0].topic, units[0].docs, { brief });
  const room = Math.max(160, Math.floor(2000 / units.length));
  return units.map(({ topic, docs }) => `${unitName(topic.unit)}：${describeUnit(db, topic, docs, { brief, room }) || '资料库里没找到'}`).join('\n');
}

/** 这一周（讲）有哪几份资料，主要那份的开头和目录，放得下就把另外几份的目录也带上。
 * brief：他问的是其中某个点，正文另外给，这里只留一份短目录。 */
export function describeUnit(db, topic, docs, { brief = false, room: total = 1000 } = {}) {
  if (!docs.length) return '';
  const chunksOf = db.prepare(`SELECT heading_path, text FROM chunks WHERE source_path = ? ORDER BY chunk_index`);
  const outline = (rows, room) => {
    let out = '';
    for (const it of outlineOf(rows)) {
      if (out.length + it.length > room) break;
      out += `${out ? '；' : ''}${it}`;
    }
    return out;
  };
  const [main, ...rest] = docs;
  if(main.unassigned)return '只找到标注 '+topic.project+' 的参考资料《'+main.title+'》。未核实学期与当前版本，不计为本学期讲义。';
  const rows = chunksOf.all(main.path);
  if (!rows.length) return '';
  const slides = PAGE.test(rows[0].heading_path);
  const exercise = ['tutorial','workshop'].includes(topic.unit.kind);
  const variants=exercise?distinctOpenings(docs):[];
  if (variants.length>1) return [
    '同一编号有多份内容。先说清各份主题，不能合成唯一一份。',
    ...variants.slice(0,4).map(d=>'《'+d.title+'》'+(d.conflicting?'（文件名与正文编号不一致）':'')+clip(d.opening,Math.max(90,Math.floor((total-120)/Math.min(4,variants.length))))),
  ].join('\n');
  const opening = slides && !exercise ? '' : readable(withoutNav(rows[0].text).replace(/^\[(?!\[)[^\n]+?\] .*$/gm, ''));
  const toc = exercise ? '' : outline(rows, Math.min(brief ? 260 : 600, total * 0.6));
  if (brief) return `《${main.title}》${toc ? `目录：${toc}` : ''}`;
  const lines = [`《${main.title}》${main.old ? '（往年的）' : ''}${opening ? `开头写着：${clip(opening, exercise ? 600 : Math.min(220, total * 0.3))}` : ''}`];
  if (toc) lines.push(`目录：${toc}`);
  const originals = originalsOf(db, topic.project, docs);
  if (originals.length) lines.push(`照这些原版课件整理的：${clip(originals.slice(0, 7).join('、'), Math.min(200, total * 0.2))}`);

  const seen = new Set([main.title]);
  const siblings = rest.filter((d) => d.fit === 1 && !d.old && !seen.has(d.title) && seen.add(d.title));
  let used = lines.join('\n').length;
  const named = [];
  for (const d of siblings) {
    const room = total - used - 200;
    const part = !d.secondary && room > 80 ? outline(chunksOf.all(d.path), Math.min(room, 180)) : '';
    if (!part) named.push(d.title);
    else {
      lines.push(`《${d.title}》目录：${part}`);
      used += part.length + d.title.length + 6;
    }
  }
  if (named.length && total - used > 60) lines.push(`另外还有：${clip(named.slice(0, 8).join('、'), 200)}`);
  return lines.join('\n');
}

/** 他问的是整周（整讲）讲什么：从正文里每节取开头一段，目录之外给一点实在内容。 */
export function openingChunks(db, doc, limit = 3) {
  const rows = db.prepare(`SELECT * FROM chunks WHERE source_path = ? ORDER BY chunk_index`).all(doc.path);
  const seen = new Set();
  const good = rows.filter((r) => {
    const parts = r.heading_path.split(' > ');
    const section = PAGE.test(r.heading_path) ? r.heading_path : parts[1] || parts[0];
    if (seen.has(section) || HOUSEKEEPING.test(section) || readable(withoutNav(r.text)).length < 120) return false;
    return seen.add(section);
  });
  // 开头那段目录里已经有了；从头到尾匀着取
  const body = good.length > limit ? good.slice(1) : good;
  return Array.from({ length: Math.min(limit, body.length) }, (_, i) => body[Math.floor((i * body.length) / Math.min(limit, body.length))]);
}

/**
 * 在点名的那几周的资料里，挑和他问的内容最贴的几段。
 * covered 是他用的词有几成真的出现在这些资料里：太低说明他已经换了话题。
 */
export function bestInUnit(db, units, words, limit = 4) {
  const each = Math.max(3, Math.floor(10 / units.length));
  const paths = units.flatMap((u) => current(u.docs).slice(0, each)).map((d) => d.path);
  if (!paths.length || !words.length) return { rows: [], covered: 0 };
  const rows = db.prepare(`SELECT * FROM chunks WHERE source_path IN (${paths.map(() => '?').join(',')})`).all(...paths);
  const texts = rows.map((r) => `${r.title} ${r.heading_path} ${r.text}`.toLowerCase());
  const pairs = (w) => (/^[\x00-\x7F]+$/.test(w) || w.length < 3 ? [w.toLowerCase()] : Array.from({ length: w.length - 1 }, (_, i) => w.slice(i, i + 2)));
  // 在这几份里越少见的词越能说明问题
  const weight = new Map();
  for (const t of new Set(words.flatMap(pairs))) {
    const df = texts.filter((x) => x.includes(t)).length;
    weight.set(t, df ? Math.log(1 + rows.length / df) : 0);
  }
  const covered = words.filter((w) => {
    const p = pairs(w);
    return p.filter((t) => weight.get(t)).length >= p.length * 0.6;
  }).length / words.length;
  const best = rows
    .map((row, i) => ({ row, score: [...weight].reduce((s, [t, v]) => s + (texts[i].includes(t) ? v : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.row);
  return { rows: best, covered };
}
