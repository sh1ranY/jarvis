// Import only caller-selected folders. No user profile, mail or default roots.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkPathBlacklist, hasEmbeddedConfigSecrets } from './security.mjs';
import { chunkSemanticDocument, formatTimestamp, inferProjectTag, isLowSignalMachineNoise } from './chunker.mjs';
import {isCode,courseOf} from './courses.mjs';
import {courseBody,COURSE_FORMAT} from './course-corpus.mjs';
import { insertChunksBatch } from './db.mjs';

const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'tools');
const OCR_BIN = path.join(TOOLS, 'ocr');
const PYTHON = process.env.PYTHON || 'python3';
const nfc = (s) => String(s).normalize('NFC');

export const LIBRARY_TYPES = ['course_doc', 'project_doc', 'documents', 'obsidian', 'wechat_file', 'profile'];

const MB = 1024 * 1024;
const EXT_LIMIT = {
  '.md': 4 * MB, '.txt': 3 * MB, '.tex': 2 * MB, '.html': 6 * MB, '.htm': 6 * MB, '.ipynb': 12 * MB, '.srt': 4 * MB, '.vtt': 4 * MB,
  '.pdf': 200 * MB, '.docx': 60 * MB, '.pptx': 300 * MB, '.xlsx': 20 * MB, '.doc': 20 * MB, '.rtf': 10 * MB,
};
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic']);
const IMAGE_MIN = 40 * 1024; // 再小的多半是图标

// 软件自带的、程序生成的目录：里面不是“我的资料”
const SKIP_DIRS = new Set([
  'build', 'dist', 'dist-next', 'node_modules', 'lib', 'libs', 'vendor', 'third_party', 'texmf', 'texmf-dist', 'tlpkg', 'TinyTeX', 'target', 'out',
  '__pycache__', 'site-packages', 'runs', 'artifacts', 'checkpoints', 'seed', 'cache', 'coverage', 'tmp', 'temp', 'backups', 'fixtures', 'golden', 'snapshots',
]);
const SKIP_PATH = [
  [/\/(LICENSE|CHANGELOG|NOTICE|THIRD[-_ ]?PARTY)[^/]*\.(md|txt)$|\/dependency-licenses(\/|$)/i, '软件许可和更新日志'],
  [/\.(app|photoslibrary|bundle|framework|xcodeproj)(\/|$)/i, '应用程序包'],
];
// 证件和账户类文件，在哪个文件夹里都不收
const PRIVATE_NAME = /护照|签证|身份证|户口|驾照|银行|流水|存款|passport|visa\b|\bBRP\b|\bCAS\b|eVisa|bank.?statement|share.?code|疫苗|体检/i;

/** 一个目录要不要往里走。 */
export function skipDir(dir) {
  const p = nfc(dir);
  const name = path.basename(p);
  if (name === '个人信息' || name === '贾维斯') return '不许读的目录';
  if (name.startsWith('.')) return '隐藏目录';
  if (checkPathBlacklist(p).blocked) return '不许读的目录';
  if (SKIP_DIRS.has(name)) return '程序生成的目录';
  if (/^[\w.-]*(env|venv)$/i.test(name) || /(^|[-_ ])(backup|备份)([-_ ]|$)/i.test(name)) return '程序生成的目录';
  for (const [re, why] of SKIP_PATH) if (re.test(p + '/') || re.test(p)) return why;
  return null;
}

export const ROOTS = Object.freeze([]);

/** 一个文件要不要收。返回 { ok, kind } 或 { ok:false, reason }。 */
export function classifyPath(file, size, { images = false,calendar = false } = {}) {
  const p = nfc(file);
  const name = path.basename(p);
  if (name.startsWith('.') || name.startsWith('~$')) return { ok: false, reason: '隐藏或临时文件' };
  if (checkPathBlacklist(p).blocked) return { ok: false, reason: '不许读的文件' };
  if (PRIVATE_NAME.test(name)) return { ok: false, reason: '证件或账户类' };
  for (const [re, why] of SKIP_PATH) if (re.test(p)) return { ok: false, reason: why };
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_EXT.has(ext)) {
    if (!images) return { ok: false, reason: '图片（只认课程目录和桌面散放的）' };
    return size >= IMAGE_MIN && size <= 40 * MB ? { ok: true, kind: 'image' } : { ok: false, reason: '图片太小或太大' };
  }
  const limit = calendar&&ext==='.ics'?MB:EXT_LIMIT[ext];
  if (!limit) return { ok: false, reason: '不是文档' };
  if (size < 20) return { ok: false, reason: '空文件' };
  if (size > limit) return { ok: false, reason: '文件太大' };
  if (/sha256|sha1sum|md5sum|checksum|manifest|requirements.*\.txt$|CMakeLists|merges\.txt|vocab\.txt/i.test(name)) return { ok: false, reason: '机器清单' };
  return { ok: true, kind: ext === '.md' || ext === '.txt' ? 'text' : 'extract' };
}

/** 微信换机或导入旧记录时，文件的修改时间全变成导入那天。文件夹名里才是收到的月份，对不上就按那个月最后一天算。 */
export function receivedAt(file, ms) {
  const m = /\/msg\/file\/(\d{4})-(\d\d)\//.exec(file);
  const d = new Date(ms);
  return !m || (d.getFullYear() === +m[1] && d.getMonth() + 1 === +m[2]) ? Math.round(ms) : Date.UTC(+m[1], +m[2], 0, 12);
}

/** 走一遍所有目录，列出该收的文件。只看文件名和大小，不打开内容。 */
export function scanLibrary(roots = ROOTS) {
  const files = new Map();
  const skipped = {};
  const missing = [];
  // 目录暂时不可访问不代表整门课被删除。
  const unavailable = [];
  const claimed = new Set(roots.map((r) => nfc(r.root)));
  const note = (why) => (skipped[why] = (skipped[why] || 0) + 1);
  for (const spec of roots) {
    const visit = (dir, depth) => {
      if (depth > 14) return note('目录过深');
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        unavailable.push(dir);
        return note('打不开的目录');
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isSymbolicLink()) continue;
        if (ent.isDirectory()) {
          if (claimed.has(nfc(full))) continue; // 归另一个根目录管
          const why = skipDir(full);
          if (why) note(why);
          else visit(full, depth + 1);
        } else if (ent.isFile()) {
          let st;
          try {
            st = fs.statSync(full);
          } catch {
            unavailable.push(full);
            continue;
          }
          const c = classifyPath(full, st.size, spec);
          if (!c.ok) {
            if (!/不许读|证件|隐藏/.test(c.reason)) missing.push({ type: spec.type, path: full, reason: c.reason === '不是文档' ? '格式不支持' : c.reason });
            note(c.reason);
            continue;
          }
          files.set(full, { path: full, size: st.size, ctimeMs: Math.round(st.ctimeMs), mtimeMs: receivedAt(full, st.mtimeMs), ext: path.extname(full).toLowerCase(), kind: c.kind, type: spec.type, col: spec.col });
        }
      }
    };
    if (checkPathBlacklist(spec.root + '/').blocked) continue;
    if (fs.existsSync(spec.root)) visit(spec.root, 0);
    else unavailable.push(spec.root);
  }
  return { files, skipped, missing, unavailable };
}

// ── 取文字 ────────────────────────────────────────────────────────────────
/** 常驻几份 extract.py，坏文件或卡住的文件只影响它自己。 */
export class Extractor {
  constructor(n = 4, timeoutMs = 90_000) {
    this.timeoutMs = timeoutMs;
    this.free = [];
    this.waiting = [];
    this.seq = 0;
    for (let i = 0; i < n; i++) this.free.push(null);
  }
  _spawn() {
    const child = spawn(PYTHON, [path.join(TOOLS, 'extract.py')], { stdio: ['pipe', 'pipe', 'ignore'], cwd: TOOLS });
    const w = { child, job: null };
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const job = w.job;
      w.job = null;
      if (job) job.done(JSON.parse(line));
    });
    child.stdin.on('error', () => {});
    child.on('exit', () => {
      w.dead = true;
      const job = w.job;
      w.job = null;
      if (job) job.done({ ok: false, error: '提取程序退出' });
    });
    return w;
  }
  async run(file, options={}) {
    if (!this.free.length) await new Promise((r) => this.waiting.push(r));
    let w = this.free.pop();
    if (!w || w.dead) w = this._spawn();
    const res = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        w.job = null;
        w.dead = true;
        w.child.kill('SIGKILL');
        resolve({ ok: false, error: '超时' });
      }, options.ocr || /\.(docx|pptx)$/i.test(file) ? Math.max(this.timeoutMs,600_000) : this.timeoutMs);
      w.job = { done: (r) => (clearTimeout(timer), resolve(r)) };
      w.child.stdin.write(JSON.stringify({ id: ++this.seq, path: file, ...options }) + '\n');
    });
    this.free.push(w);
    this.waiting.shift()?.();
    return res;
  }
  close() {
    for (const w of this.free) w?.child.kill();
  }
}

export function ocr(file, isPdf) {
  return new Promise((resolve) => {
    execFile(OCR_BIN, [file], { maxBuffer: 64 * MB, timeout: isPdf ? 600_000 : 40_000 }, (err, stdout) => {
      const pages = String(stdout || '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const text = pages
        .filter((p) => p.text.trim())
        .map((p) => (isPdf ? `## 第 ${p.page} 页\n\n${p.text.replace(/^\s*#+\s*/gm, '')}` : p.text))
        .join('\n\n');
      if (err && !text) return resolve({ ok: false, error: `认图失败：${err.message.slice(0, 120)}` });
      resolve({ ok: true, text, pages: pages.length });
    });
  });
}

/** 大段的 txt 里数字很多：是实验记录或日志，不是给人读的。 */
const looksLikeData = (raw) => raw.length > 15_000 && (raw.match(/\d/g) || []).length / raw.length > 0.1;
const naturalChars = (s) => (s.match(/[\p{Script=Han}\p{L}]/gu) || []).length;

function speakerOf(p, raw) {
  if (/^>\s*Generated by (?:Claude|Codex|AI)/im.test(raw.slice(0, 300))) return 'ai';
  return 'other';
}

const slug = (s, n) => nfc(s).replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, n) || 'doc';

// ── 写库 ─────────────────────────────────────────────────────────────────
export const READER=8;
const EMPTY_READER=9; // Only empty rows need a new extraction pass.
// Revisit only empty project notes / inline map HTML. Keep the old OCR and general reader stamps.
function richerReader(file) {
  const name=path.basename(file);
  return /\.md$/i.test(name)||/思维导图|知识导图|脑图|概念图|(?:mind|concept)[ _-]?map/i.test(name)&&/\.html?$/i.test(name);
}
const retryEmpty = r => r?.status==='empty' && r.reader_version>=0 &&
  (r.reader_version<EMPTY_READER || r.reader_version===EMPTY_READER && richerReader(r.path)) &&
  ['机器输出','基本是数字或代码','没有文字','扫描件未识别'].includes(r.detail);

// Some project READMEs mix prose with long JSON examples. Never index the examples
// to recover the paragraphs around them. An unclosed fence remains excluded.
export function proseInManual(raw) {
  if (!/^\s{0,3}#{1,5}[ \t]+\S/m.test(raw)) return '';
  const prose=[];
  let fence=null, had=false;
  for(const line of raw.split(/\r?\n/)){
    const mark=line.match(/^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)$/);
    if(fence) {
      if(mark&&mark[1][0]===fence[0]&&mark[1].length>=fence.length&&!mark[2].trim())fence=null;
      continue;
    }
    if(mark){fence=mark[1];had=true;prose.push('');continue;}
    if((line.match(/"[^"\n]{1,40}"\s*:/g)||[]).length>=2)continue;
    prose.push(line);
  }
  const stripped=prose.join('\n').trim();
  if(!had||stripped.length<raw.length*.22||naturalChars(stripped)<160||/^\s*[\[{]/.test(stripped))return '';
  return stripped;
}
function machineOutput(file, raw, sparse) {
  const count=Math.ceil(Math.min(raw.length/1200,12));
  let noise=0;
  for (let i=0;i<count;i++) {
    const start=count===1?0:Math.round(i*(raw.length-1200)/(count-1));
    if (isLowSignalMachineNoise(file,path.basename(file),raw.slice(start,start+1200),sparse)) noise++;
  }
  return noise>=count*.8;
}

function usefulName(name,type) {
  const ext=path.extname(name).toLowerCase();
  if (type!=='mail_attachment' && !IMAGE_EXT.has(ext)) return true;
  const stem=path.parse(name).name.replace(/[a-f0-9]{8}-?(?:[a-f0-9]{4}-?){3}[a-f0-9]{12}/gi,' ')
    .replace(/screenshot|clipboard|微信图片|image|img|cid/gi,' ');
  return /[a-z]{4}/i.test(stem) || (stem.match(/\p{Script=Han}/gu)||[]).length>=2;
}

function sheetText(sheet) {
  const lines=sheet.split('\n').filter(line=>line.trim());
  const head=lines[0]?.startsWith('## 工作表：') ? 1 : 0;
  if (lines.length-head<=60) return sheet;
  const body=lines.slice(head).join('').replace(/\s/g,'');
  return naturalChars(body)/body.length<.2 ? lines.slice(0,head+31).join('\n') : sheet;
}

function filenameOnly(db,f) {
  if (!usefulName(f.title||path.basename(f.path),f.type)) return;
  const {chunks}=chunkSemanticDocument({sourcePath:f.path,sourceType:f.type,title:f.title||path.basename(f.path),
    speaker:'other',timestampInput:f.mtimeMs,meta:{...f.meta,filenameOnly:true},rawText:'这份的正文没读出来，只能按文件名定位原件。'});
  insertChunksBatch(db,chunks);
}

const versioned=f=>/\.(pdf|docx?|pptx?)$/i.test(f.path);
export async function readWithImages(pool,file,corpusDir) {
  const res=await pool.run(file,{ocr:true,cache:path.join(path.dirname(corpusDir),'image-ocr.sqlite')});
  if (res.fallback) return {...await ocr(file,true),ocr:true};
  return res;
}
export function ensureLibrarySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS library_files (
      path TEXT PRIMARY KEY,
      source_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      mtime_ms INTEGER NOT NULL,
      status TEXT NOT NULL,          -- ok 已收 / dup 与别处内容相同 / scan 扫描件，等认图 / empty 没有文字 / error 读不了
      detail TEXT NOT NULL DEFAULT '',
      content_sha TEXT NOT NULL DEFAULT '',
      corpus_file TEXT NOT NULL DEFAULT '',
      chunks INTEGER NOT NULL DEFAULT 0,
      chars INTEGER NOT NULL DEFAULT 0,
      pages INTEGER,
      ocr INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS file_observation (
      path TEXT PRIMARY KEY, ctime_ms INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_library_mtime ON library_files(source_type,status,mtime_ms);
    CREATE INDEX IF NOT EXISTS idx_library_sha ON library_files(content_sha);
    CREATE INDEX IF NOT EXISTS idx_library_type ON library_files(source_type, status);
  `);
  if (!db.prepare('PRAGMA table_info(library_files)').all().some(c=>c.name==='reader_version'))
    db.exec('ALTER TABLE library_files ADD COLUMN reader_version INTEGER NOT NULL DEFAULT 0');
}

/** 删掉一份文档的所有切块（连同关键词索引）。 */
export function deleteChunks(db, column, value) {
  const rows = db.prepare(`SELECT rowid FROM chunks WHERE ${column} = ?`).all(value);
  if (!rows.length) return 0;
  const fts = db.prepare(`DELETE FROM chunks_fts WHERE rowid = ?`);
  const del = db.prepare(`DELETE FROM chunks WHERE rowid = ?`);
  db.exec('SAVEPOINT remove_chunks');
  try {
    for (const r of rows) {
      fts.run(r.rowid);
      del.run(r.rowid);
    }
    db.exec('RELEASE remove_chunks');
  } catch (err) {
    db.exec('ROLLBACK TO remove_chunks; RELEASE remove_chunks');
    throw err;
  }
  return rows.length;
}

/** 向量那一路用的原文（全文，不截断）。 */
export function writeCorpus(corpusDir, rel, front, body) {
  const abs = path.resolve(corpusDir, rel);
  if (!abs.startsWith(path.resolve(corpusDir) + path.sep)) throw new TypeError('Invalid corpus path');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const fm = Object.entries(front).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}: ${JSON.stringify(String(v))}`);
  const text = `---\n${fm.join('\n')}\n---\n\n${body}\n`;
  try {
    if (fs.readFileSync(abs, 'utf8') === text) return false;
  } catch {}
  fs.writeFileSync(abs + '.part', text, 'utf8');
  fs.renameSync(abs + '.part', abs);
  return true;
}

const PUT = `INSERT OR REPLACE INTO library_files (path, source_type, size, mtime_ms, status, detail, content_sha, corpus_file, chunks, chars, pages, ocr, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`;

/** 把一个文件取到的文字切分、入库、登记。返回它的状态。 */
export function atomic(db, fn) {
  db.exec('SAVEPOINT document');
  try {
    const value = fn();
    db.exec('RELEASE document');
    return value;
  } catch (err) {
    db.exec('ROLLBACK TO document; RELEASE document');
    throw err;
  }
}

export function saveFile(args) {
  return atomic(args.db, () => {
    const result=saveDocument(args),{f,db,stats}=args;
    if (Number.isFinite(f.ctimeMs) && result!=='deferred') {
      const academic=['course_doc','obsidian'].includes(f.type) && isCode(courseOf({path:f.path}));
      if(result==='unchanged')db.prepare('INSERT INTO file_observation(path,ctime_ms) VALUES(?,?) ON CONFLICT(path) DO UPDATE SET ctime_ms=excluded.ctime_ms').run(f.path,f.ctimeMs);
      else db.prepare('INSERT OR REPLACE INTO file_observation VALUES(?,?,?)').run(f.path,f.ctimeMs,academic?COURSE_FORMAT:0);
      if (academic && result==='ok') stats.coursesChanged=(stats.coursesChanged||0)+1;
    }
    return result;
  });
}

function saveDocument({ db, corpusDir, stats, f, old, res, usedOcr }) {
  usedOcr ||= res.ocr;
  // -1 means text inspection completed, image pass still outstanding.
  let version=res.pending || res.retry ? -1 : READER;
  const stamp=()=>db.prepare('UPDATE library_files SET reader_version=? WHERE path=?').run(version,f.path);
  const recheck=!f.replaced && old?.mtime_ms===f.mtimeMs && (f.type==='mail_attachment'?f.sameSignature:old?.size===f.size);
  if (old?.status==='ok' && versioned(f) && recheck
      && (res.pending || res.retry || !res.ok)) {
    db.prepare('UPDATE library_files SET reader_version=? WHERE path=?').run(res.ok?-1:0,f.path);
    if (!res.ok || res.retry) stats.error=(stats.error||0)+1;
    return 'deferred';
  }
  let raw=String(res.text||'');
  if (res.ok && ['project_doc','obsidian','course_doc'].includes(f.type) && f.ext==='.md' &&
      !hasEmbeddedConfigSecrets(f.path,raw) && machineOutput(f.path,raw,false)) {
    const prose=proseInManual(raw);
    if(prose&&!machineOutput(f.path,prose,false))raw=prose;
  }
  const sha=crypto.createHash('sha1').update(raw.replace(/\s+/g,'')).update(f.meta?.event?JSON.stringify([f.meta.account,f.meta.address,f.meta.event]):'').digest('hex');
  if (versioned(f) && res.ok && !res.needsOcr && old?.status==='ok' && old.content_sha===sha &&
      recheck && old.corpus_file && fs.existsSync(path.join(corpusDir,old.corpus_file))) {
    stamp();
    db.prepare('UPDATE library_files SET ocr=? WHERE path=?').run(usedOcr?1:0,f.path);
    return 'unchanged';
  }
  deleteChunks(db, 'source_path', f.path);
  const done = (status, detail = '', extra = {}) => {
    if (['empty','error','scan'].includes(status)) {
      if (status==='empty' && version===READER && !f.structured) version=EMPTY_READER+(richerReader(f.path)?1:0);
      if (path.isAbsolute(f.path) || f.type==='mail_attachment') filenameOnly(db,f);
    }
    stats[status] = (stats[status] || 0) + 1;
    if (old?.corpus_file && old.corpus_file !== extra.corpus) fs.rmSync(path.join(corpusDir, old.corpus_file), { force: true });
    db.prepare(PUT).run(f.path, f.type, f.size, f.mtimeMs, status, detail, extra.sha || '', extra.corpus || '', extra.chunks || 0, extra.chars || 0, res.pages ?? null, usedOcr ? 1 : 0, new Date().toISOString());
    stamp();
    return status;
  };
  if (!res.ok) {
    if (stats.errors.length<10) stats.errors.push('提取失败');
    return done('error', res.error || '');
  }
  if (res.needsOcr) return usedOcr?done('empty','扫描件未识别'):done('scan');
  const ext=f.ext || (f.type==='mail_attachment' && path.extname(f.title).toLowerCase());
  const document=['.pdf','.docx','.pptx','.xlsx','.md'].includes(ext);
  if (document) raw=raw.replace(/\b[0-9a-f]{32,64}\b/gi,'…');
  const natural = naturalChars(raw);
  const sparse=document && (ext==='.xlsx' || (ext==='.pdf' && res.scan && res.ocrChars/res.pages<120) ||
    ((natural<20 || natural/raw.length<.22) && /\d/.test(raw.replace(/^## 第 \d+ 页$/gm,''))));
  if (document && /^[…\s]+$/.test(raw) && raw.includes('…')) return done('empty','机器输出');
  if (!f.structured && (!raw.trim() || (!document && (natural < (f.kind === 'image' ? 40 : 20) || natural / raw.length < 0.2)))) return done('empty', res.note || (!usedOcr && ['.docx','.pptx'].includes(f.ext) ? '文字过少' : natural < 40 ? '没有文字' : '基本是数字或代码'));
  if (f.ext === '.txt' && looksLikeData(raw)) return done('empty', '实验数据或日志');
  if (hasEmbeddedConfigSecrets(f.path, raw)) return done('empty', '含密钥的配置');
  const tinyCourse=['course_doc','obsidian'].includes(f.type) && courseOf({path:f.path}) && raw.trim().length<80 && /[\p{L}]/u.test(raw);
  if (!f.structured && !tinyCourse && machineOutput(f.path,raw,sparse)) return done('empty', '机器输出');
  if (ext==='.xlsx') raw=raw.split(/(?=^## 工作表：)/m).map(sheetText).join('\n');
  const title = f.title || path.basename(f.path, path.extname(f.path));

  const same = db.prepare(`SELECT path FROM library_files WHERE content_sha = ? AND status = 'ok' AND path <> ? LIMIT 1`).get(sha, f.path);
  if (same) return done('dup', same.path, { sha });
  const speaker = f.meta ? 'other' : speakerOf(f.path, raw);
  const type = speaker === 'owner' && f.type === 'documents' ? 'profile' : f.type;
  const project = inferProjectTag(f.path, title, raw.slice(0, 4000));
  const corpus = `${f.col}/${slug(project, 18)}_${slug(title, 32)}_${crypto.createHash('sha1').update(f.path).digest('hex').slice(0, 10)}.md`;
  const { chunks } = chunkSemanticDocument({ rawText: raw, keepSparse:sparse, sourcePath: f.path, sourceType: type, title, meta: f.meta, speaker, timestampInput: f.mtimeMs, project, corpusFile: corpus });
  if (!chunks.length) return done('empty', '机器输出');
  insertChunksBatch(db, chunks);
  writeCorpus(corpusDir, corpus, { title, source_type: type, source_path: f.path, project, speaker, timestamp: formatTimestamp(f.mtimeMs).timestamp }, `# ${title}\n\n${courseBody(raw,{project,title,type})}`);
  stats.chunks += chunks.length;
  return done('ok', '', { sha, corpus, chunks: chunks.length, chars: raw.length });
}

/** 第一段：能直接取出文字的都收进来。扫描件记成 scan，留给第二段。 */
export async function syncFiles({ db, corpusDir, roots = ROOTS, log = () => {}, idle = async () => {}, partial=false }) {
  ensureLibrarySchema(db);
  // Normalize old ledgers too, even when no source's mtime changed.
  const extra = partial ? [] : db.prepare(`SELECT path,corpus_file,canonical FROM (
    SELECT path,corpus_file,first_value(path) OVER (PARTITION BY content_sha ORDER BY path) canonical
    FROM library_files WHERE status='ok' AND content_sha<>'' AND source_type IN
      ('documents','profile','course_doc','project_doc','obsidian','wechat_file','mail_attachment'))
    WHERE canonical<>path`).all();
  for (const r of extra) {
    atomic(db,()=>{
      deleteChunks(db,'source_path',r.path);
      db.prepare("UPDATE library_files SET status='dup',detail=?,corpus_file='',chunks=0 WHERE path=?").run(r.canonical,r.path);
    });
    if (r.corpus_file) fs.rmSync(path.join(corpusDir,r.corpus_file),{force:true});
  }
  const { files, skipped, missing, unavailable } = scanLibrary(roots);
  db.exec('CREATE TABLE IF NOT EXISTS scan_missing(type TEXT,path TEXT,reason TEXT)');
  if (!partial) atomic(db, () => {
    db.exec('DELETE FROM scan_missing');
    const add = db.prepare('INSERT INTO scan_missing VALUES(?,?,?)');
    for (const m of missing) add.run(m.type, m.path, m.reason);
  });
  const stats = { scanned: files.size, changed: 0, ok: 0, dup: 0, scan: 0, empty: 0, error: 0, removed: 0, chunks: 0, skipped, errors: [] };

  stats.unavailable=unavailable.length;
  // 文件没了：连同切块、向量原文一起清掉。它若有内容相同的副本，让副本顶上
  for (const row of db.prepare(`SELECT path, corpus_file, status, content_sha FROM library_files WHERE path LIKE '/%' AND source_type IN (${LIBRARY_TYPES.map(() => '?').join(',')})`).all(...LIBRARY_TYPES)) {
    if (unavailable.some(root=>row.path===root || row.path.startsWith(root+'/'))) continue;
    if (partial && !roots.some(r=>row.path.startsWith(r.root+'/'))) continue;
    if (files.has(row.path) || !roots.some((r) => row.path.startsWith(r.root + '/'))) continue;
    deleteChunks(db, 'source_path', row.path);
    if (row.corpus_file) fs.rmSync(path.join(corpusDir, row.corpus_file), { force: true });
    db.prepare(`DELETE FROM library_files WHERE path = ?`).run(row.path);
    db.prepare('DELETE FROM file_observation WHERE path=?').run(row.path);
    if (courseOf({path:row.path})) stats.coursesChanged=(stats.coursesChanged||0)+1;
    if (row.status === 'ok' && row.content_sha) db.prepare(`UPDATE library_files SET mtime_ms = 0 WHERE content_sha = ? AND status = 'dup'`).run(row.content_sha);
    stats.removed += 1;
  }

  const known = new Map(db.prepare(`SELECT path, size, mtime_ms, status, detail, ocr, corpus_file, reader_version, content_sha FROM library_files`).all().map((r) => [r.path, r]));
  // A canonical path may have changed contents without disappearing.
  // Re-evaluate its copies after the changed originals have been saved.
  if (!partial) for (const r of db.prepare("SELECT source_path,title,chunks.source_type FROM library_files JOIN chunks ON source_path=path WHERE status IN ('empty','error','scan') AND json_extract(meta_json,'$.filenameOnly')=1").all()) {
    if (!usefulName(r.title,r.source_type)) deleteChunks(db,'source_path',r.source_path);
  }
  const indexed=db.prepare("SELECT 1 FROM chunks WHERE source_path=? AND json_extract(meta_json,'$.filenameOnly')=1 LIMIT 1");
  for (const f of files.values()) {
    if (['empty','error','scan'].includes(known.get(f.path)?.status) && !indexed.get(f.path)) filenameOnly(db,f);
  }
  const seen=new Map(db.prepare('SELECT * FROM file_observation').all().map(o=>[o.path,o]));
  // 不重跑 OCR。旧台账第一次读取时仅记录时间戳，后续同大小且保留 mtime 的替换也能识别。
  const observe=db.prepare('INSERT OR IGNORE INTO file_observation(path,ctime_ms) VALUES(?,?)');
  atomic(db,()=>{
    for (const f of files.values()) {
      if (!Number.isFinite(f.ctimeMs)) continue;
      if (!seen.has(f.path) && known.has(f.path)) observe.run(f.path,f.ctimeMs);
      f.replaced=seen.has(f.path) && f.ctimeMs!==seen.get(f.path).ctime_ms;
    }
  });
  const originals = new Set();
  for (const f of files.values()) {
    const k = known.get(f.path);
    if (k && (f.replaced || k.size !== f.size || k.mtime_ms !== f.mtimeMs)) originals.add(f.path);
  }
  const promote = new Set(db.prepare("SELECT path,detail,content_sha FROM library_files WHERE status='dup'").all()
    .filter(r=>originals.has(r.detail) || !known.has(r.detail) || known.get(r.detail).status!=='ok' || known.get(r.detail).content_sha!==r.content_sha).map(r=>r.path));
  const todo = [...files.values()].filter((f) => {
    const k = known.get(f.path);
    return f.kind !== 'image' && (!k || f.replaced || retryEmpty(k) || (versioned(f) && k.reader_version<READER && k.reader_version!==-1) || promote.has(f.path) || k.status === 'error' || k.size !== f.size || k.mtime_ms !== f.mtimeMs);
  });
  todo.sort((a,b)=>Number(promote.has(a.path))-Number(promote.has(b.path)));
  stats.changed = todo.length;
  if (todo.length) log(`资料库：${files.size} 个文件，${todo.length} 个是新的或改过`);
  const total = todo.length;
  const pool = new Extractor(1);
  let n = 0;
  try {
    for (const f of todo) {
      await idle();
      saveFile({ db, corpusDir, stats, f, old: known.get(f.path), res: await pool.run(f.path, /\.(srt|vtt)$/i.test(f.path) && ['course_doc','obsidian'].includes(f.type)
        ? {timed:true} : {}), usedOcr: false });
      if (++n % 500 === 0) log(`  已处理 ${n}/${total}（收进 ${stats.ok}，重复 ${stats.dup}，扫描件 ${stats.scan}，没有文字 ${stats.empty}，读不了 ${stats.error}）`);
    }
  } finally { pool.close(); }
  return stats;
}

/** 第二段：扫描版 PDF 和图片，用本机认图取文字。慢，所以放在最后。 */
export async function syncScans({ db, corpusDir, roots = ROOTS, log = () => {}, idle = async () => {}, publish = () => {} }) {
  const { files } = scanLibrary(roots);
  const seen=new Map(db.prepare('SELECT path,ctime_ms FROM file_observation').all().map(r=>[r.path,r.ctime_ms]));
  const known = new Map(db.prepare(`SELECT path, size, mtime_ms, status, detail, ocr, corpus_file, reader_version, content_sha FROM library_files`).all().map((r) => [r.path, r]));
  const todo = [...files.values()].filter((f) => {
    const k = known.get(f.path);
    if (f.kind !== 'image') return k?.status === 'scan' || k?.reader_version===-1;
    f.replaced=seen.has(f.path)&&f.ctimeMs!==seen.get(f.path);
    const master=k?.status==='dup' && known.get(k.detail);
    return !k || f.replaced || (k.status==='dup' && (!master||master.status!=='ok'||master.content_sha!==k.content_sha)) || retryEmpty(k) || k.size !== f.size || k.mtime_ms !== f.mtimeMs;
  });
  const stats = { todo: todo.length, ok: 0, dup: 0, empty: 0, error: 0, chunks: 0, errors: [] };
  if (!todo.length) return stats;
  log(`认图：${todo.length} 个扫描件和图片`);
  todo.sort((a, b) => (a.kind === 'image') - (b.kind === 'image') || a.size - b.size); // 先扫描版 PDF，再图片
  let n = 0;
  const pool=new Extractor(1,610000);
  try {
    for (const f of todo) {
      await idle();
      const res=f.kind==='image'?await ocr(f.path,false):await readWithImages(pool,f.path,corpusDir);
      saveFile({ db, corpusDir, stats, f, old:known.get(f.path),res,usedOcr:true });
      if (++n % 20 === 0) publish();
      if (n % 200 === 0) log(`  已认 ${n}/${stats.todo}（收进 ${stats.ok}）`);
    }
  } finally { pool.close(); }
  return stats;
}
