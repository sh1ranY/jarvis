import crypto from 'node:crypto';
import path from 'node:path';
import {courseOf,codes,isCode} from './courses.mjs';
import { redactSecrets } from './security.mjs';

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const CJK_RUN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/g;

/**
 * Converts text into FTS5 unicode61-friendly tokens:
 * - Preserves original Latin/number identifiers (BEACON, CSCI207, AB45, 45, 2026-12-25)
 * - Spaces individual CJK characters AND adds overlapping CJK bigrams so FTS5 BM25
 *   ranks exact multi-char Chinese terms (奇绩创坛, 振荡器标定, 语音费用) sharply while
 *   supporting sub-10ms retrieval without external native tokenizers.
 */
export function buildFtsText(raw) {
  if (!raw) return '';
  const s = String(raw).normalize('NFC');
  if (!CJK_RE.test(s)) return s;

  const bigrams = [];
  const spaced = s.replace(CJK_RUN_RE, (run) => {
    const chars = Array.from(run);
    for (let i = 0; i < chars.length - 1; i++) {
      bigrams.push(chars[i] + chars[i + 1]);
    }
    return ' ' + chars.join(' ') + ' ';
  });

  return bigrams.length ? `${spaced} ${bigrams.join(' ')}` : spaced;
}

/**
 * Builds an FTS5 MATCH query string from a natural-language Chinese+English query.
 */
export function buildFtsMatchQuery(rawQuery, opts = {}) {
  if (!rawQuery) return '';
  const cleaned = String(rawQuery)
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_.-]+/gu, ' ')
    .trim();
  if (!cleaned) return '';

  const STOP_EN = new Set([
    'the', 'and', 'for', 'with', 'what', 'when', 'where', 'how', 'who', 'why',
    'did', 'does', 'was', 'were', 'are', 'is', 'about', 'from', 'that', 'this',
  ]);
  const STOP_ZH_RUNS = [
    '帮我查一下', '帮我找一下', '帮我看看', '我想知道', '告诉我', '请问',
    '是什么', '怎么定的', '怎么说的', '有哪些', '多少分', '什么时候', '哪一天',
    '我对', '我的', '关于', '上次', '之前', '昨天', '最近', '那个', '这个',
  ];

  let focused = cleaned;
  for (const sw of STOP_ZH_RUNS) {
    if (focused.length > sw.length + 2) {
      focused = focused.split(sw).join(' ');
    }
  }

  const terms = [];
  const seen = new Set();
  const addTerm = (t, boost = false) => {
    const key = t.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    terms.push({ token: `"${t.replace(/"/g, '')}"`, boost });
  };

  // Extract Latin/alphanumeric words (BEACON, CSCI207, AB45, TCAD, 45, Robin, GPT-Live)
  const latinMatches = focused.match(/[A-Za-z0-9][A-Za-z0-9_.-]*/g) || [];
  for (const m of latinMatches) {
    if (m.length === 1 && !/\d/.test(m)) continue;
    if (STOP_EN.has(m.toLowerCase())) continue;
    // Also split hyphenated words like GPT-Live
    if (m.includes('-')) {
      for (const sub of m.split('-').filter((x) => x.length >= 2)) {
        addTerm(sub, true);
      }
    } else {
      addTerm(m, true);
    }
  }

  // Extract CJK runs -> bigrams (high signal) or single chars if 1-char run
  const cjkRuns = focused.match(CJK_RUN_RE) || [];
  const STOP_CJK_BIGRAMS = new Set([
    '什么', '怎么', '如何', '哪些', '多少', '时候', '一下', '一个', '我们', '你们',
    '他们', '自己', '现在', '已经', '可以', '需要', '是不是', '有没有', '为什么',
  ]);
  for (const run of cjkRuns) {
    const chars = Array.from(run);
    if (chars.length === 1) {
      if (!'的了在是我有和就都而及与着或个吗呢吧啊'.includes(chars[0])) {
        addTerm(chars[0], false);
      }
    } else {
      for (let i = 0; i < chars.length - 1; i++) {
        const bg = chars[i] + chars[i + 1];
        if (!STOP_CJK_BIGRAMS.has(bg)) {
          addTerm(bg, true);
        }
      }
    }
  }

  if (!terms.length) {
    // Fallback to raw tokens from original query
    const rawCjk = Array.from(cleaned.match(CJK_RUN_RE)?.join('') || '').slice(0, 8);
    for (const c of rawCjk) addTerm(c, false);
    for (const m of cleaned.match(/[A-Za-z0-9]+/g) || []) addTerm(m, false);
  }

  if (!terms.length) return '';
  const joiner = opts.strictAnd && terms.length <= 3 ? ' AND ' : ' OR ';
  return terms.slice(0, 18).map((t) => t.token).join(joiner);
}

/**
 * Infers a project tag from file path, cwd, title, or text.
 */
export function inferProjectTag(sourcePath = '', title = '', textSample = '') {
  const explicit=courseOf({path:sourcePath,title});
  if (explicit) return explicit;
  const hay = `${sourcePath} ${title} ${textSample.slice(0, 400)}`.normalize('NFC');
  const rules = [
    [/贾维斯|Jarvis|openWakeWord|QMD/i, '贾维斯'],
    [/(?:csci|engr)[ _-]*[1-9]\d\d(?!\d)/i, codes(hay)[0]],
  ];
  for (const [re, tag] of rules) {
    if (re.test(hay)) return tag;
  }
  return 'General';
}

/**
 * Formats epoch ms or ISO string into clean London/ISO readable timestamp `YYYY-MM-DD HH:MM:SS`.
 */
export function formatTimestamp(tsInput) {
  let ms = 0;
  if (typeof tsInput === 'number' && Number.isFinite(tsInput)) {
    ms = tsInput < 1e11 ? tsInput * 1000 : tsInput;
  } else if (typeof tsInput === 'string' && tsInput.trim()) {
    const num = Number(tsInput);
    if (Number.isFinite(num) && num > 1e8) {
      ms = num < 1e11 ? num * 1000 : num;
    } else {
      const parsed = Date.parse(tsInput);
      if (!Number.isNaN(parsed)) ms = parsed;
    }
  } else if (tsInput instanceof Date) {
    ms = tsInput.getTime();
  }

  if (!ms || ms <= 0) return { timestamp: '', timestampMs: 0, date: '' };

  const d = new Date(ms);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const date = `${map.year}-${map.month}-${map.day}`;
  const hr = map.hour === '24' ? '00' : map.hour;
  const timestamp = `${date} ${hr}:${map.minute}:${map.second}`;
  return { timestamp, timestampMs: Math.round(ms), date };
}

/**
 * Splits Markdown or plain text into 300–600 char semantic chunks while preserving
 * heading hierarchy (`H1 > H2 > H3`), redacting inline secrets, and avoiding cutting sentences mid-way.
 */
export function chunkSemanticDocument({
  rawText,
  sourcePath,
  sourceType,
  title = '',
  speaker = 'owner',
  speakerLabel = '',
  timestampInput = 0,
  project = '',
  corpusFile = '',
  keepSparse = false,
  minChars = 280,
  targetChars = 460,
  maxChars = 620,
  meta = {},
}) {
  const { text: cleanDoc, count: redactions } = redactSecrets(rawText);
  const trimmed = cleanDoc.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!trimmed) return { chunks: [], redactions };

  // Strip YAML frontmatter from body if present, extracting date/title/author hints
  let body = trimmed;
  let fmDate = '';
  let fmTitle = '';
  if (body.startsWith('---\n')) {
    const endIdx = body.indexOf('\n---\n', 4);
    if (endIdx !== -1 && endIdx < 1600) {
      const fm = body.slice(4, endIdx);
      const tm = fm.match(/^title\s*:\s*(.+)$/m);
      if (tm) fmTitle = tm[1].replace(/^["']|["']$/g, '').trim();
      const dm = fm.match(/^(?:date|created|updated)\s*:\s*(.+)$/m);
      if (dm) fmDate = dm[1].replace(/^["']|["']$/g, '').trim();
      body = body.slice(endIdx + 5).trim();
    }
  }

  const effectiveTitle = title || fmTitle || path.basename(sourcePath, path.extname(sourcePath));
  const tsInfo = formatTimestamp(timestampInput || fmDate || 0);
  const effectiveProject = project || inferProjectTag(sourcePath, effectiveTitle, body);

  maxChars=Math.max(8,Math.trunc(maxChars)||620);
  targetChars=Math.min(maxChars,Math.max(4,Math.trunc(targetChars)||460));
  const academic=sourceType==='course_doc' || sourceType==='obsidian' && isCode(effectiveProject);
  const lines = body.split('\n');
  const headingStack = [];
  const sections = [];
  let curLines = [];
  let pendingTitle = false;

  const flushSection = () => {
    let secText = curLines.join('\n').trim();
    const titleOnly=!secText && pendingTitle && academic;
    if (!secText && pendingTitle && academic && headingStack.at(-1) && !/^(?:第\s*\d+\s*页|page\s*\d+)$/i.test(headingStack.at(-1)))
      secText=headingStack.at(-1);
    pendingTitle=false;
    if (secText) {
      sections.push({
        headingPath: headingStack.filter(Boolean).join(' > '),
        text: secText, titleOnly,
      });
    }
    curLines = [];
  };

  let inFence = false;
  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      curLines.push(line);
      continue;
    }
    if (!inFence) {
      const hm = line.match(/^(#{1,6})\s+(.+?)\s*$/);
      if (hm) {
        flushSection();
        const level = hm[1].length;
        const hText = hm[2].replace(/#+\s*$/, '').trim();
        headingStack.length = level - 1;
        headingStack[level - 1] = hText;
        pendingTitle=true;
        continue;
      }
    }
    curLines.push(line);
  }
  flushSection();

  // 章节和页码是证据边界。相邻短段只在同一标题内合并，空白页不生成伪正文。
  const merged=[];
  for (const section of sections) {
    const {headingPath}=section;
    const page=headingPath.match(/(?:^| > )(?:第\s*(\d+)\s*页|(?:page|slide)\s*(\d+))(?:$| > )/i);
    const pageNumber=page?Number(page[1]||page[2]):undefined;
    const times=/\.(?:vtt|srt)$/i.test(sourcePath) && headingPath.match(/视频 (\d{2,3}:\d\d:\d\d) 至 (\d{2,3}:\d\d:\d\d)$/);
    const range=times?times.slice(1).map(t=>t.split(':').reduce((a,b)=>60*a+Number(b),0)):undefined;
    const paragraphs=section.text.split(/\n{2,}/);
    let buf='',header='';
    const push=text=>{
      if (text) merged.push({headingPath,text,page:pageNumber,table:header||undefined,range,titleOnly:section.titleOnly});
    };
    for (const paragraph of paragraphs) {
      const p=paragraph.trim();
      if (!p) continue;
      const table=p.match(/^(\|[^\n]{1,280}\|)\s*\n\|[ \t:|-]+\|/);
      if (buf && (buf.length+2+p.length>maxChars || table || header || buf.length>=Math.max(targetChars,minChars))) {
        push(buf);buf='';header='';
      }
      if (table) header=table[1];
      if (p.length<=maxChars) {
        buf=buf ? buf+'\n\n'+p : p;
        continue;
      }
      const pieces=splitIntoSentences(p,targetChars,maxChars);
      for (const part of pieces.slice(0,-1)) push(part);
      buf=pieces.at(-1)||'';
      if (header) {push(buf);buf='';header='';}
    }
    push(buf);
  }

  const docId = crypto.createHash('sha1').update(`${sourceType}:${sourcePath}`).digest('hex').slice(0, 16);
  const nowIso = new Date().toISOString();

  const readable=merged.filter(m=>{
      const text = m.text.trim();
      const shortEvidence=academic && (m.headingPath || isCode(effectiveProject)) && /[\p{L}\d]/u.test(text) && !/^(?:\d{1,3}|https?:\/\/\S+|\[\[.*\]\])$/i.test(text);
      if (!text || (!keepSparse && !shortEvidence && sourceType!=='profile' && !meta?.indexedRecord && text.length < 12)) return false;
      if (!meta?.filenameOnly && !meta?.indexedRecord && sourceType!=='profile' && isLowSignalMachineNoise(sourcePath, effectiveTitle, text, keepSparse || !!(shortEvidence && text.length<80))) return false;
      return true;
    });
  // A parent label is already searchable via its child. Drop it only after
  // checking the child survived the noise filters. An isolated label remains.
  const chunks=readable.filter((m,i,all)=>!m.titleOnly ||
    !all[i+1]?.headingPath.startsWith(m.headingPath+' > '))
    .map((m,idx)=>{
      const text=m.text.trim();
      const id = crypto
        .createHash('sha1')
        .update(`${docId}:${idx}:${speaker}:${tsInfo.timestamp}:${text.slice(0, 160)}`)
        .digest('hex')
        .slice(0, 20);
      return {
        id,
        doc_id: docId,
        source_type: sourceType,
        source_path: sourcePath,
        corpus_file: corpusFile || '',
        project: effectiveProject,
        title: effectiveTitle,
        heading_path: m.headingPath || '',
        speaker,
        speaker_label: speakerLabel || defaultSpeakerLabel(speaker, sourceType),
        timestamp: tsInfo.timestamp,
        timestamp_ms: tsInfo.timestampMs,
        chunk_index: idx,
        text,
        fts_text: buildFtsText(`${effectiveTitle} ${m.headingPath || ''} ${effectiveProject} ${m.table||''} ${text}`),
        char_count: text.length,
        meta_json: JSON.stringify({...meta,...(academic?{sourceSection:2}:{}),...(m.titleOnly?{headingOnly:true}:{}),...(keepSparse?{sparse:true}:{}),...(m.page?{page:m.page}:{}),...(m.table?{tableHeader:m.table}:{}),...(m.range?{videoSeconds:m.range}:{})}),
        ingested_at: nowIso,
      };
    });

  return { chunks, redactions };
}

function splitIntoSentences(text,targetChars,maxChars) {
  const out=[];
  // Only cut existing boundaries. A decimal point, exponent, or abbreviation is not a sentence break.
  let start=0;
  while (text.length-start>maxChars) {
    const window=text.slice(start,start+maxChars+1);
    const floor=Math.max(1,Math.min(targetChars,Math.floor(maxChars*.54)));
    let end=0,score=-Infinity;
    for (const m of window.matchAll(/\n|[。！？；!?;]|[.](?=\s)|[，,、](?!\d)|[ \t]/g)) {
      const i=m.index+1;
      if (i>maxChars || i<floor) continue;
      const priority=m[0]==='\n'?4:/[。！？；.!?;]/.test(m[0])?3:/[，,、]/.test(m[0])?2:1;
      const value=priority-Math.abs(i-targetChars)/maxChars;
      if (value>score) {end=i;score=value;}
    }
    if (!end) {
      end=maxChars;
      // Prefer breaking before a long contiguous technical expression rather than in the middle of it.
      const trailing=window.slice(0,end).match(/[A-Za-z0-9_+eE.,×^%/=-]+$/)?.[0];
      if (trailing && trailing.length<end*.65 && /[A-Za-z0-9_+eE.,×^%/=-]/.test(window[end])) end-=trailing.length;
      if (/[\uD800-\uDBFF]/.test(window[end-1])) end--;
    }
    const value=window.slice(0,end).trim();
    if (value) out.push(value);
    start+=end;
  }
  const tail=text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

export function isLowSignalMachineNoise(sourcePath = '', title = '', text = '', keepSparse = false) {
  const np = String(sourcePath || '').normalize('NFC');
  const base = path.basename(np).toLowerCase();

  // 1. Checksum / manifest / lock / raw data files
  if (
    /sha256|sha1sum|md5sum|checksum|manifest|\.inspect\.ndjson|package-lock|tsconfig|eslint|prettier/i.test(base) ||
    base.endsWith('.json') ||
    base.endsWith('.ndjson') ||
    base.endsWith('.csv') ||
    base.endsWith('.tsv') ||
    base.endsWith('.log')
  ) {
    return true;
  }

  const s = String(text || '').trim();


  // 2. Chunks containing >=2 long hex hashes (32-64 hex chars, e.g. SHA-256 manifests or git commit dumps)
  const hexMatches = s.match(/\b[0-9a-f]{32,64}\b/gi);
  if (hexMatches && hexMatches.length >= 2) return true;

  // 3. Raw JSON object/array payloads or key-value config dumps
  if ((s.startsWith('{') || s.startsWith('[')) && (s.match(/"[^"\n]{1,40}"\s*:/g) || []).length >= 2) {
    return true;
  }
  if ((s.match(/"[^"\n]{1,40}"\s*:/g) || []).length >= 5) {
    return true;
  }

  if (keepSparse) return false;
  // 4. Pure Markdown navigation link bars / Obsidian wikilink menus with negligible prose
  const strippedLinks = s
    .replace(/\[\[[^\]]+\]\]/g, '')
    .replace(/\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/[·|→←>/#*_`-\s]/g, '');
  if (strippedLinks.length < 18) return true;

  // 5. Base64 / URL / numeric matrix dumps (low natural-language character ratio)
  const naturalChars = (s.match(/[\u4E00-\u9FFF\p{L}]/gu) || []).length;
  if (s.length > 80 && naturalChars / s.length < 0.22) return true;

  return false;
}

export function isCodeOrTableHeavy(text = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  if (s.startsWith('```') && s.endsWith('```')) return true;
  const fenceMatches = s.match(/```[\s\S]*?```/g) || [];
  const fencedLen = fenceMatches.reduce((acc, m) => acc + m.length, 0);
  if (fencedLen > s.length * 0.55) return true;
  const pipeCount = (s.match(/\|/g) || []).length;
  if (pipeCount >= 14 && pipeCount / Math.max(1, s.split('\n').length) >= 2.5) return true;
  return false;
}

export function defaultSpeakerLabel(speaker, sourceType = '') {
  if (speaker === 'owner') return '用户原话';
  if (speaker === 'ai') {
    if (sourceType.startsWith('codex')) return 'AI 历史回复 (Codex)';
    if (sourceType.startsWith('claude')) return 'AI 历史回复 (Claude)';
    return 'AI 历史回复';
  }
  if (sourceType === 'wechat_file') return '微信文件资料';
  if (sourceType === 'wechat_chat') return '微信联系人';
  if (['project_doc', 'obsidian', 'course_doc', 'documents'].includes(sourceType)) {
    return '项目与笔记';
  }
  return '外部与参考资料';
}
