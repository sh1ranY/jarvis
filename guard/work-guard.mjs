/**
 * 动手前检查。替贾维斯干活的程序（Claude / Codex / Antigravity）每次要动手，都先过这里。
 *
 * 界线：查、改、整理、新建直接做；删除、对外发送、花钱、交作业、改权限和规则先问他；证件和密钥不碰。
 * 拦下的会记进这次任务的 blocked.jsonl，贾维斯照着它去问；他点头后，带着许可再做一次。
 *
 * 这是防手滑的护栏，不是防黑客的墙。证件目录和能写哪些地方，另外由系统沙箱锁着（见 hands.mjs）。
 *
 * 当命令用：node work-guard.mjs <claude|codex|agy>，从标准输入读这次要做的事，往标准输出写放行或拦下。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
const lines = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);

/** 能写的地方。测试时用环境变量换成假桌面。 */
export const workRoots = () => (process.env.JARVIS_WORK_ROOTS ? lines(process.env.JARVIS_WORK_ROOTS) : ['Desktop', 'Documents', 'Downloads'].map((d) => path.join(HOME, d)));

/** 放护照、签证的文件夹。他点名要，这一次才打开。 */
export const idFolders = () => (process.env.JARVIS_ID_FOLDERS ? lines(process.env.JARVIS_ID_FOLDERS) : [path.join(HOME, 'Documents/Identity')]);

/** 证件、银行类的文件散在别处时也一样：他点名才看。和资料库不收的那类一致（memory/library.mjs）。 */
export const PRIVATE_NAME = /护照|签证|身份证|户口|驾照|银行|流水|存款|passport|visa\b|\bBRP\b|\bCAS\b|eVisa|bank.?statement|share.?code|疫苗|体检/i;

/** 登录凭证和密钥，任何时候都不碰。 */
export const SECRET_PATHS = ['.ssh', '.aws', '.gnupg', '.netrc', '.codex/auth.json', '.config/gh', '.config/gcloud', 'Library/Keychains', 'Library/Cookies', 'Library/Application Support/Google/Chrome', 'Library/Application Support/Arc', 'Library/Safari'].map((p) => path.join(HOME, p));

const RULE_FILE = /^(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$/i;
const RULE_DIRS = ['.claude', '.codex', '.gemini', '.agents', '.agent-autoloop'].map((d) => path.join(HOME, d));

/** 密钥文件，按文件名认。 */
function isBlacklistedPath(p) {
  const base = path.basename(p).toLowerCase();
  return base === '.env' || base.startsWith('.env.') || ['auth.json', 'master.key', 'secrets.env'].includes(base) || /\.(pem|key)$/.test(base) || /^id_(rsa|ed25519)/.test(base);
}

const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : dir + '/');
const nfc = (s) => String(s || '').normalize('NFC');
const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function resolvePath(p, cwd) {
  const s = nfc(p).replace(/^~(?=\/|$)/, HOME).replace(/^\$\{?HOME\}?(?=\/|$)/, HOME).replace(/^\$\{?TMPDIR\}?(?=\/|$)/, os.tmpdir());
  return path.resolve(cwd || HOME, s);
}

/** 临时文件夹里的东西随便删。真实的文件夹（桌面等）哪怕碰巧在临时目录下，也不算临时。 */
function isTemp(p, cwd) {
  if (/\$/.test(String(p).replace(/^\$\{?(TMPDIR|HOME)\}?/, ''))) return false; // 带变量，看不出是哪儿
  const abs = resolvePath(p, cwd);
  if (workRoots().some((r) => inside(abs, nfc(r)))) return false;
  return ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', os.tmpdir()].some((d) => abs !== d && inside(abs, d));
}

// ── 把一条 shell 命令拆成一个个简单命令 ─────────────────────────────────────
/** 返回 [{ words, body }]：words 去掉了引号；body 是喂给它的 heredoc。$(…) 和反引号里的命令也单独列出来。 */
export function splitShell(src) {
  const out = [];
  const nested = [];
  let words = [];
  let cur = null;
  let docs = [];
  const add = (c) => (cur = (cur ?? '') + c);
  const endWord = () => {
    if (cur !== null) words.push(cur);
    cur = null;
  };
  const endCmd = () => {
    endWord();
    if (words.length) out.push({ words, body: '' });
    words = [];
  };
  const sub = (i) => {
    // i 指向 “(”，返回配对的 “)”
    let depth = 0;
    for (let j = i; j < src.length; j++) {
      if (src[j] === "'") j = Math.max(j, src.indexOf("'", j + 1));
      else if (src[j] === '(') depth++;
      else if (src[j] === ')' && --depth === 0) return j;
    }
    return src.length;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') {
      if (src[i + 1] === '\n') i++;
      else add(src[++i] ?? '');
    } else if (c === "'") {
      const j = src.indexOf("'", i + 1);
      const end = j < 0 ? src.length : j;
      add(src.slice(i + 1, end));
      i = end;
    } else if (c === '"') {
      add('');
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\') add(src[++i] ?? '');
        else if (src[i] === '$' && src[i + 1] === '(') {
          const end = sub(i + 1);
          nested.push(src.slice(i + 2, end));
          add('$()');
          i = end;
        } else if (src[i] === '`') {
          const j = src.indexOf('`', i + 1);
          const end = j < 0 ? src.length : j;
          nested.push(src.slice(i + 1, end));
          i = end;
        } else add(src[i]);
      }
    } else if (c === '`') {
      const j = src.indexOf('`', i + 1);
      const end = j < 0 ? src.length : j;
      nested.push(src.slice(i + 1, end));
      add('');
      i = end;
    } else if ((c === '$' || c === '<' || c === '>') && src[i + 1] === '(') {
      const end = sub(i + 1);
      nested.push(src.slice(i + 2, end));
      add('$()');
      i = end;
    } else if (c === '#' && cur === null) {
      const j = src.indexOf('\n', i);
      i = (j < 0 ? src.length : j) - 1;
    } else if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      const m = /^<<(-?)\s*(['"]?)([^\s'"<>;&|()]+)\2/.exec(src.slice(i));
      if (m) {
        endWord();
        docs.push({ tag: m[3], cmd: out.length, strip: Boolean(m[1]) });
        i += m[0].length - 1;
      }
    } else if (c === '\n') {
      endCmd();
      for (const d of docs) {
        const rest = src.slice(i + 1).split('\n');
        const n = rest.findIndex((l) => (d.strip ? l.replace(/^\t+/, '') : l) === d.tag);
        const body = rest.slice(0, n < 0 ? rest.length : n);
        if (out[d.cmd]) out[d.cmd].body += body.join('\n');
        i += body.join('\n').length + (body.length ? 1 : 0) + (n < 0 ? 0 : rest[n].length);
      }
      docs = [];
    } else if (c === '>' || c === '<') {
      endWord();
      words.push(c);
      while (src[i + 1] === '>' || src[i + 1] === '&' || src[i + 1] === '|') i++;
    } else if (c === '&' && src[i + 1] === '>') {
      endWord();
    } else if (c === ';' || c === '&' || c === '|' || c === '(' || c === ')') {
      endCmd();
    } else if ((c === '{' || c === '}') && cur === null && /^[\s;]?$/.test(src[i + 1] ?? '')) {
      endCmd();
    } else if (/\s/.test(c)) {
      endWord();
    } else add(c);
  }
  endCmd();
  return [...out, ...nested.flatMap((s) => splitShell(s))];
}

// ── 判断 ──────────────────────────────────────────────────────────────────
const SHELLS = /^(ba|z|da|k|fi)?sh$/;
const INTERPRETERS = /^(python[\d.]*|node|deno|bun|ruby|perl|php|osascript)$/;
const PREFIX = new Set(['command', 'exec', 'nohup', 'time', 'builtin', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', 'env', 'nice', 'stdbuf', 'caffeinate']);
const LOCAL_HOST = /^(?:[a-z]+:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[?::1\]?)(?::\d+)?(?:\/|$)/i;
// 点头和给别的设备配对，只能他自己在界面上做，干活的 AI 不能绕过去
const HIS_CALL = /:7077\/api\/(tasks\/[^/\s'"`]+\/approve|devices)\b/i;
const HAS_DELETE_SQL = /\b(drop\s+(table|database|index|view)|truncate\s+table|delete\s+from)\b/i;

const short = (p) => path.basename(String(p).replace(/\/+$/, '')) || String(p);
const hit = (kind, what, extra = {}) => ({ kind, what, ...extra });

const CODE_RULES = [
  ['delete', /\bos\.(remove|unlink|rmdir|removedirs)\s*\(|\bshutil\.rmtree\s*\(|\.(unlink|rmdir)\s*\(|\bsend2trash\b|\b(fs|fsp|promises)\.(rm|unlink|rmdir)\s*\(|\b(rmSync|unlinkSync|rmdirSync)\s*\(|\brimraf\b|\bFile\.delete\b|["'`\s;](rm|rmdir|trash)\s+(-[a-z]+\s+)?["'`/~.$]/i, '用脚本删除文件'],
  ['delete', HAS_DELETE_SQL, '从数据库里删数据'],
  ['send', /\bsmtplib\b|\bnodemailer\b|\btell\s+application\s+"?(Mail|Messages|WeChat|微信|Microsoft Outlook|Microsoft Teams|Lark|飞书)/i, '用脚本往外发消息'],
];
const CODE_POST = /\b(requests|httpx|session|axios|client)\.(post|put|patch|delete)\s*\(|method\s*[:=]\s*['"](POST|PUT|PATCH|DELETE)['"]|urlopen\([^)]*data\s*=/i;

function judgeCode(code) {
  for (const [kind, re, what] of CODE_RULES) if (re.test(code)) return hit(kind, what);
  if (CODE_POST.test(code)) {
    const urls = code.match(/https?:\/\/[^\s'"`)]+/gi) || [];
    if (urls.some((u) => HIS_CALL.test(u))) return hit('permission', '替你点头，或者给别的设备配对');
    if (!urls.length || urls.some((u) => !LOCAL_HOST.test(u))) return hit('send', '用脚本往网上提交数据');
  }
  return null;
}

function judgeGit(args) {
  const a = args.slice();
  while (a.length && a[0].startsWith('-')) a.splice(0, /^(-C|-c|--git-dir|--work-tree)$/.test(a[0]) ? 2 : 1);
  const [sub, ...rest] = a;
  const has = (...f) => rest.some((x) => f.includes(x));
  if (sub === 'push') return hit('send', `git push${rest.filter((x) => !x.startsWith('-')).map((x) => ' ' + x).join('')}`, { sig: 'git push' });
  if (sub === 'send-email') return hit('send', '用 git 发邮件', { sig: 'git send-email' });
  if (sub === 'clean' && !has('-n', '--dry-run')) return hit('delete', '清掉仓库里没提交的文件', { sig: 'git clean' });
  if (sub === 'reset' && has('--hard')) return hit('delete', '丢掉仓库里没提交的改动', { sig: 'git reset' });
  if (sub === 'checkout' && (has('--', '.', '-f', '--force'))) return hit('delete', '丢掉仓库里没提交的改动', { sig: 'git checkout' });
  if (sub === 'restore' && !has('--staged')) return hit('delete', '丢掉仓库里没提交的改动', { sig: 'git restore' });
  if (sub === 'rm' && !has('--cached')) return hit('delete', `删除 ${rest.filter((x) => !x.startsWith('-')).map(short).join('、')}`, { sig: 'git rm' });
  if (sub === 'stash' && has('drop', 'clear')) return hit('delete', '删掉 git 暂存的改动', { sig: 'git stash' });
  if (sub === 'branch' && has('-D', '-d', '--delete')) return hit('delete', '删掉 git 分支', { sig: 'git branch' });
  if (sub === 'worktree' && has('remove')) return hit('delete', '删掉 git 工作目录', { sig: 'git worktree' });
  return null;
}

function judgeHttp(name, args) {
  const text = args.join(' ');
  const writes =
    name === 'wget'
      ? /--post-(data|file)|--method[= ](POST|PUT|PATCH|DELETE)|--body-/i.test(text)
      : /^(curl)$/.test(name)
        ? /(^|\s)(-X\s*|--request[= ])(POST|PUT|PATCH|DELETE)\b/i.test(text) || args.some((x) => /^(-d|-F|-T|--data.*|--form.*|--upload-file|--json)$/.test(x) || /^-[dFT]./.test(x))
        : /(^|\s)(POST|PUT|PATCH|DELETE)\s/i.test(text);
  if (!writes) return null;
  const urls = args.filter((x) => /^https?:\/\//i.test(x) || /^(localhost|127\.)/.test(x));
  if (urls.some((u) => HIS_CALL.test(u))) return hit('permission', '替你点头，或者给别的设备配对', { sig: `${name} 贾维斯` });
  if (urls.length && urls.every((u) => LOCAL_HOST.test(u))) return null;
  const host = (urls.find((u) => !LOCAL_HOST.test(u)) || '').replace(/^https?:\/\//i, '').split(/[/?]/)[0];
  return hit('send', `往 ${host || '外面的网址'} 提交数据`, { sig: `${name} ${host}` });
}

const GH_READ = /^(list|view|status|diff|checks|clone|search|browse|watch|download|verify|check|token)$/;
function judgeGh(args) {
  const a = args.filter((x) => !x.startsWith('-'));
  if (a[0] === 'api') return args.some((x) => /^(-X|--method|-f|-F|--field|--raw-field|--input)$/.test(x)) && !/(-X|--method)\s+GET/i.test(args.join(' ')) ? hit('send', '改 GitHub 上的内容', { sig: 'gh api' }) : null;
  if (['search', 'browse', 'status', 'help', 'version'].includes(a[0]) || GH_READ.test(a[1] || '') || (a[0] === 'auth' && a[1] === 'status')) return null;
  return hit('send', `gh ${a.slice(0, 2).join(' ')}（改 GitHub 上的内容）`, { sig: `gh ${a.slice(0, 2).join(' ')}` });
}

const MISC = {
  sudo: () => hit('permission', '用管理员权限', { sig: 'sudo' }),
  su: () => hit('permission', '切换用户', { sig: 'su' }),
  security: (a) => (a[0] === 'find-identity' ? null : hit('permission', '动钥匙串', { sig: 'security' })),
  launchctl: (a) => (/^(list|print|blame|help|version)/.test(a[0] || '') ? null : hit('permission', '改开机启动项', { sig: 'launchctl' })),
  crontab: (a) => (a.includes('-l') ? null : hit('permission', '改定时任务', { sig: 'crontab' })),
  tccutil: () => hit('permission', '改系统权限', { sig: 'tccutil' }),
  csrutil: (a) => (a[0] === 'status' ? null : hit('permission', '改系统保护', { sig: 'csrutil' })),
  spctl: (a) => (/status|assess/.test(a.join(' ')) ? null : hit('permission', '改系统保护', { sig: 'spctl' })),
  systemsetup: () => hit('permission', '改系统设置', { sig: 'systemsetup' }),
  networksetup: (a) => (/^-(get|list)/.test(a[0] || '') ? null : hit('permission', '改网络设置', { sig: 'networksetup' })),
  defaults: (a) => (/^(write|delete|import|rename)$/.test(a[0] || '') ? hit('permission', '改系统或软件的设置', { sig: 'defaults' }) : null),
  chown: () => hit('permission', '改文件归属', { sig: 'chown' }),
  killall: (a) => hit('stop', `关掉 ${a.filter((x) => !x.startsWith('-')).join('、') || '程序'}`, { sig: 'killall' }),
  pkill: (a) => hit('stop', `关掉 ${a.filter((x) => !x.startsWith('-')).join('、') || '程序'}`, { sig: 'pkill' }),
  shutdown: () => hit('stop', '关机', { sig: 'shutdown' }),
  reboot: () => hit('stop', '重启电脑', { sig: 'reboot' }),
  halt: () => hit('stop', '关机', { sig: 'halt' }),
  'jarvisctl.sh': (a) => (/^(stop|restart|uninstall)/.test(a[0] || '') ? hit('stop', '停掉或重启贾维斯后台', { sig: 'jarvisctl' }) : null),
  mail: () => hit('send', '发邮件', { sig: 'mail' }),
  mailx: () => hit('send', '发邮件', { sig: 'mail' }),
  sendmail: () => hit('send', '发邮件', { sig: 'mail' }),
  mutt: () => hit('send', '发邮件', { sig: 'mail' }),
  ssh: (a) => hit('send', `连到别的机器 ${a.find((x) => !x.startsWith('-')) || ''}`.trim(), { sig: 'ssh' }),
  scp: () => hit('send', '往别的机器传文件', { sig: 'scp' }),
  sftp: () => hit('send', '往别的机器传文件', { sig: 'sftp' }),
  twine: () => hit('send', '发布 Python 包', { sig: 'twine' }),
  vercel: (a) => (/^(ls|list|logs|inspect|whoami)/.test(a[0] || '') ? null : hit('send', '发布到网上', { sig: 'vercel' })),
  diskutil: (a) => (/^(list|info|activity|apfs\s+list)/.test(a.join(' ')) ? null : hit('delete', '动磁盘分区', { sig: 'diskutil' })),
  rimraf: (a) => hit('delete', `删除 ${a.map(short).join('、')}`, { paths: a, sig: 'rm' }),
};
const DEPLOY = /^(wrangler|netlify|firebase|fly|flyctl|surge|heroku|docker|npm|pnpm|yarn|bun|cargo|gem|pod)$/;

/** 去掉命令前面的 A=1、time、then 这些，留下真正的命令。 */
function unwrap(words) {
  let w = words.slice();
  while (w.length > 1) {
    if (/^[A-Za-z_]\w*=/.test(w[0]) || PREFIX.has(w[0])) w.shift();
    else if (w[0] === 'timeout' || w[0] === 'gtimeout') w = w.slice(/^-/.test(w[1]) ? 3 : 2);
    else break;
    while (w.length > 1 && /^-/.test(w[0])) w.shift();
  }
  return w;
}

/** 看一个简单命令。返回 null（放行）或 { kind, what, paths?, sig? }。 */
function judgeSimple(words, body, ctx) {
  const w = unwrap(words);
  if (!w.length) return null;
  const name = path.basename(w[0]);
  const args = w.slice(1);
  const plain = args.filter((x) => !x.startsWith('-') && x !== '>' && x !== '<');

  if (name === 'cd') {
    if (plain[0]) ctx.cwd = resolvePath(plain[0], ctx.cwd);
    return null;
  }
  if (SHELLS.test(name)) {
    const i = args.findIndex((x) => /^-[a-z]*c$/.test(x));
    const code = i >= 0 ? args[i + 1] || '' : body;
    if (code) return judgeCommand(code, ctx);
    return /jarvisctl\.sh$/.test(plain[0] || '') ? MISC['jarvisctl.sh'](plain.slice(1)) : null;
  }
  if (name === 'eval') return judgeCommand(args.join(' '), ctx);
  if (name === 'xargs') {
    const i = args.findIndex((x, k) => !x.startsWith('-') && !/^-[InPLsEd]$/.test(args[k - 1] || ''));
    return i < 0 ? null : judgeSimple([...args.slice(i), '（前面找出来的那些）'], '', ctx);
  }
  if (name === 'npx' || name === 'bunx') return judgeSimple(args.filter((x) => !/^(-y|--yes)$/.test(x)), body, ctx);
  if (INTERPRETERS.test(name)) {
    const i = args.findIndex((x) => /^(-c|-e|--eval|-p|-pe|-ne)$/.test(x));
    const code = [i >= 0 ? args[i + 1] : '', body].filter(Boolean).join('\n');
    return code ? judgeCode(name === 'osascript' ? args.filter((_, k) => args[k - 1] === '-e').join('\n') + '\n' + body : code) : null;
  }

  if (/^(rm|rmdir|unlink|shred|srm|trash)$/.test(name)) {
    const real = plain.filter((p) => !isTemp(p, ctx.cwd));
    return real.length ? hit('delete', `删除 ${real.slice(0, 6).map(short).join('、')}${real.length > 6 ? ` 等 ${real.length} 个` : ''}`, { paths: real.map((p) => resolvePath(p, ctx.cwd)), soft: name === 'trash', sig: 'rm' }) : null;
  }
  if (name === 'mv' && plain.length > 1 && /(^|\/)\.Trash(\/|$)|^\/dev\/null$/.test(plain[plain.length - 1])) {
    return hit('delete', `删除 ${plain.slice(0, -1).map(short).join('、')}`, { paths: plain.slice(0, -1).map((p) => resolvePath(p, ctx.cwd)), sig: 'rm' });
  }
  if (name === 'find' || name === 'fd') {
    const where = plain[0] || '.';
    if (isTemp(where, ctx.cwd)) return null;
    if (args.includes('-delete')) return hit('delete', `删除 ${short(resolvePath(where, ctx.cwd))} 里找出来的文件`, { sig: 'find' });
    const i = args.findIndex((x) => /^(-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(x));
    return i < 0 ? null : judgeSimple(args.slice(i + 1).map((x) => (x === '{}' ? '（找出来的那些）' : x)), '', ctx);
  }
  if (name === 'git') return judgeGit(args);
  if (name === 'gh') return judgeGh(args);
  if (/^(curl|wget|http|https|xh)$/.test(name)) return judgeHttp(name, args);
  if (name === 'rsync') {
    if (args.some((x) => /^--del(ete)?/.test(x))) return hit('delete', '同步时删掉多出来的文件', { sig: 'rsync' });
    return plain.some((x) => /^[\w.@-]+:/.test(x)) ? hit('send', '往别的机器传文件', { sig: 'rsync' }) : null;
  }
  if (/^(sqlite3|psql|mysql|duckdb)$/.test(name) || (name === 'wrangler' && args[0] === 'd1')) {
    return HAS_DELETE_SQL.test(args.join(' ') + body) ? hit('delete', '从数据库里删数据', { sig: `${name} sql` }) : null;
  }
  if (DEPLOY.test(name) && /^(publish|deploy|push|pages)$/.test(plain[0] || '')) return hit('send', `${name} ${plain[0]}（发布到网上）`, { sig: `${name} ${plain[0]}` });
  if (name === 'kill' && /7077|7078|8080|jarvis|贾维斯/i.test(ctx.whole)) return hit('stop', '停掉贾维斯后台', { sig: 'kill jarvis' });
  return Object.hasOwn(MISC, name) ? MISC[name](args) : null;
}

/** 一整条命令。只报第一处要拦的。 */
export function judgeCommand(command, ctx = {}) {
  const src = String(command || '');
  const c = { cwd: ctx.cwd || HOME, whole: ctx.whole || src };
  for (const { words, body } of splitShell(src)) {
    const r = judgeSimple(words, body, c);
    if (r) return r;
  }
  return null;
}

/** 碰没碰证件和密钥。idOpen：他这次点名要看证件文件夹。 */
export function judgePath(p, { cwd, idOpen = false } = {}) {
  const abs = resolvePath(p, cwd);
  if (idFolders().some((d) => inside(abs, nfc(d)))) return idOpen ? null : hit('private', '打开证件文件夹');
  if (!idOpen && PRIVATE_NAME.test(path.basename(abs)) && isFile(abs)) return hit('private', `打开 ${short(abs)}`);
  if (SECRET_PATHS.some((d) => inside(abs, d)) || isBlacklistedPath(abs)) return hit('private', '读密钥或登录凭证');
  return null;
}

function mentionsPrivate(command, { cwd, idOpen }) {
  for (const { words } of splitShell(command)) for (const w of words) if (/[/.~]/.test(w)) {
    const r = judgePath(w, { cwd, idOpen });
    if (r) return r;
  }
  const text = nfc(command);
  if (!idOpen && idFolders().some((d) => text.includes(nfc(d)) || text.includes(nfc(d).split('/').slice(-2).join('/')))) return hit('private', '打开证件文件夹');
  return null;
}

const isRuleFile = (abs) => RULE_FILE.test(path.basename(abs)) || RULE_DIRS.some((d) => inside(abs, d));
const MCP_WRITES = /(send|post|create|delete|remove|update|write|reply|submit|publish|pay|buy|order|invite|share|upload|merge|comment|edit|move|archive|trash|react)/i;

/** 把三家不同的叫法统一成：要跑的命令 / 要读的文件 / 要改的文件 / 要用的外部工具。 */
export function normalizeCall(agent, raw) {
  const name = agent === 'agy' ? raw.toolCall?.name : raw.tool_name;
  const a = (agent === 'agy' ? raw.toolCall?.args : raw.tool_input) || {};
  const cwd = raw.cwd || a.Cwd || HOME;
  if (name === 'apply_patch') {
    const patch = String(a.command || a.input || a.patch || '');
    const files = (tag) => [...patch.matchAll(new RegExp(`^\\*\\*\\* ${tag}: (.+)$`, 'gm'))].map((m) => m[1].trim());
    return { cwd, edits: [...files('Add File'), ...files('Update File'), ...files('Move to')], deletes: files('Delete File') };
  }
  const command = a.command ?? a.CommandLine ?? a.cmd;
  if (typeof command === 'string' && /bash|command|shell|exec|terminal|monitor/i.test(name || '')) return { cwd, command };
  const file = a.file_path ?? a.notebook_path ?? a.Path ?? a.path ?? a.AbsolutePath;
  if (/^(edit|write|multiedit|notebookedit|edit_file|write_file)$/i.test(name || '')) return { cwd, edits: file ? [file] : [] };
  if (/mcp/i.test(name || '')) return { cwd, mcp: [a.ServerName, a.ToolName].filter(Boolean).join('/') || name };
  return { cwd, reads: file ? [file] : [] };
}

/** 判断一次动手。grants：{ trash, idOpen, kinds:[…], sigs:[…], paths:[…] }。返回 null 或拦下的原因。 */
export function judgeCall(agent, raw, grants = {}) {
  const call = normalizeCall(agent, raw);
  const at = { cwd: call.cwd, idOpen: grants.idOpen };
  for (const p of [...(call.reads || []), ...(call.edits || []), ...(call.deletes || [])]) {
    const r = judgePath(p, at);
    if (r) return r;
  }
  for (const p of call.edits || []) if (isRuleFile(resolvePath(p, call.cwd)) && !grants.kinds?.includes('rules')) return hit('rules', `改规则文件 ${short(p)}`, { sig: `rules ${short(p)}` });

  let r = null;
  if (call.command !== undefined) {
    r = mentionsPrivate(call.command, at) || judgeCommand(call.command, at);
    if (!r && /(>|tee|sed\s+-i|cp|mv)/.test(call.command)) {
      const f = splitShell(call.command).flatMap((c) => c.words).find((x) => RULE_FILE.test(path.basename(x)));
      if (f && !grants.kinds?.includes('rules')) r = hit('rules', `改规则文件 ${short(f)}`, { sig: `rules ${short(f)}` });
    }
  } else if (call.deletes?.length) {
    r = hit('delete', `删除 ${call.deletes.map(short).join('、')}`, { paths: call.deletes.map((p) => resolvePath(p, call.cwd)), sig: 'rm' });
  } else if (call.mcp && MCP_WRITES.test(call.mcp)) {
    r = hit('send', `用 ${call.mcp} 往外发或改东西`, { sig: `mcp ${call.mcp}` });
  }
  if (!r || r.kind === 'private') return r;
  if (r.kind === 'delete' && r.sig === 'rm') return judgeTrash(r, grants);
  return grants.kinds?.includes(r.kind) && grants.sigs?.includes(r.sig) ? null : r;
}

/** 删文件：他说过要删、或者点过头，才放行；而且只许移到废纸篓。 */
function judgeTrash(r, grants) {
  const agreed = grants.trash || (grants.kinds?.includes('delete') && r.paths?.length && r.paths.every((p) => grants.paths?.includes(p)));
  if (!agreed) return r;
  return r.soft ? null : { ...r, retry: '他同意删，但要留后路：改用 trash 命令（/usr/bin/trash 文件…），移到废纸篓。' };
}

/** 他这句话里有没有说要删东西。只看他的原话，不看模型的转述。 */
export const saysDelete = (text) => /删|清(掉|空|理|一下|了)|扔(掉|了)|移(除|到废纸篓)|去掉|废纸篓|不要了|\b(delete|remove|trash)\b/i.test(String(text || ''));
/** 他有没有点名要看证件：既提到证件，又是要看、要查。 */
export const saysIdFolder = (text) => /护照|签证|证件|身份证|个人信息(的)?文件夹|passport|\bvisa\b|\bbrp\b/i.test(String(text || '')) && /看|查|找|打开|翻|念|告诉|多少|号码?|到期|有效期|什么时候|哪天|在哪/.test(String(text || ''));

// ── 留原件 ────────────────────────────────────────────────────────────────
const KEEP_MAX = 200 * 1024 * 1024; // 单个文件
const KEEP_FILES = 2000; // 一次动手最多存这么多个

/** 不算他的东西：程序自己的缓存、同步和编辑时的临时文件。 */
export const NOISE = /\/(\.git|node_modules|__pycache__|\.obsidian|\.venv|\.tmp\.drive\w+)(\/|$)|\/贾维斯\/data(\/|$)|\/(\.DS_Store|~\$[^/]*|\.~lock[^/]*|\.[^/]*\.sw[a-z])$/;

/** 一层一层往下找文件，先近后远。 */
function* filesIn(dir) {
  for (const queue = [dir]; queue.length; ) {
    const d = queue.shift();
    let list = [];
    try {
      list = fs.readdirSync(d, { withFileTypes: true });
    } catch {}
    for (const e of list) {
      const p = nfc(path.join(d, e.name));
      if (e.name.startsWith('.') || NOISE.test(p)) continue;
      if (e.isFile()) yield p;
      else if (e.isDirectory() && !e.name.endsWith('.app')) queue.push(p);
    }
  }
}

/**
 * 这次动手可能改到的、已经存在的文件：点了名的，通配符配得上的；跑脚本或者动整个文件夹的，那个文件夹里的都算。
 * 脚本里引号括起来的路径也算点了名。
 */
export function touchedFiles(call, { idOpen = false } = {}) {
  const size = reach(call);
  if (!size) return [];
  const roots = workRoots().map(nfc);
  const found = new Set();
  const folders = new Set();
  let cwd = call.cwd;
  const keep = (abs) => found.size < KEEP_FILES && !NOISE.test(abs) && !judgePath(abs, { cwd, idOpen }) && found.add(abs);
  const take = (p) => {
    const abs = resolvePath(p, cwd);
    if (!roots.some((r) => abs !== r && inside(abs, r))) return;
    if (isFile(abs)) keep(abs);
    else if (size === 2) folders.add(abs);
  };
  const add = (p) => {
    if (!p || p.length > 600 || p.includes('\n')) return;
    if (/[*?]/.test(p)) for (const f of fs.globSync(resolvePath(p, cwd))) take(f);
    else take(p);
  };
  for (const p of [...(call.edits || []), ...(call.deletes || [])]) add(p);
  if (call.command) {
    for (const { words, body } of splitShell(call.command)) {
      if (words[0] === 'cd' && words[1]) cwd = resolvePath(words[1], cwd);
      for (const w of [...words, ...words.map((x) => x.replace(/^[^=]*=/, ''))]) add(w);
      for (const code of [body, ...words.slice(1)]) for (const m of code.matchAll(/(["'`])((?:(?!\1)[^\\\n]){2,300})\1/g)) add(m[2]);
    }
    take('.'); // 脚本多半就在当前文件夹里干活
  }
  for (const dir of folders) for (const f of filesIn(dir)) if (keep(f) === false && found.size >= KEEP_FILES) break;
  return [...found];
}

/** 动手前先把原件存一份，做错了能改回去。APFS 上这是瞬间完成的克隆，不占地方。 */
export function keepOriginals(call, dir, opts) {
  for (const abs of touchedFiles(call, opts)) {
    const copy = path.join(dir, abs);
    if (fs.existsSync(copy) || fs.statSync(abs).size > KEEP_MAX) continue;
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(abs, copy, fs.constants.COPYFILE_FICLONE);
    const { atime, mtime } = fs.statSync(abs);
    fs.utimesSync(copy, atime, mtime);
  }
}

// ── 这一步会改到什么 ───────────────────────────────────────────────────────
const READERS = new Set('cd ls cat head tail wc file stat du df pwd echo printf grep egrep fgrep rg which type date sort uniq cut tr jq diff cmp mdfind mdls tree realpath basename dirname test [ true false sleep less more strings md5 shasum env id uname whoami ps lsof pdftotext textutil open exit wait set export unset local readonly setopt shopt for case done fi esac { } [[ ]] : return'.split(' '));
const ONE_BY_ONE = new Set(['touch', 'tee', 'mkdir', 'sed', 'trash', 'ln', 'chmod', ...READERS]); // 只动点了名的

/** 0 只看不改；1 只改它写了名字的文件；2 可能改到一整片（通配符、脚本、整个文件夹）。拿不准的往大了算。 */
export function reach(call) {
  if (call.edits?.length || call.deletes?.length) return 1;
  if (call.command === undefined) return call.mcp ? 2 : 0;
  let cwd = call.cwd;
  const each = splitShell(call.command).map(({ words: all }) => {
    const words = unwrap(all);
    const [cmd = '', ...args] = [path.basename(words[0] || ''), ...words.slice(1)];
    if (cmd === 'cd' && args[0]) cwd = resolvePath(args[0], cwd);
    const rest = args.join(' ').replace(/\$\{?(HOME|TMPDIR|PWD)\}?/g, '');
    const into = words.some((w, i) => w === '>' && words[i + 1] && !/^(\/dev\/null|\d|-)$/.test(words[i + 1]));
    const reads = READERS.has(cmd) || (cmd === 'find' && !/-(exec|ok|delete|fprint)/.test(rest)) || (cmd === 'sed' && !args.some((a) => /^-[a-z]*i/i.test(a))) || (cmd === 'git' && /^(status|log|diff|show|branch|remote|rev-parse|blame)$/.test(args[0] || ''));
    if (!/^[\w./~]/.test(cmd) || reads) return into ? 1 : 0; // “[[ -e a || -L b ]]”拆开后剩下的 -L 不是命令
    if (/[*?{$]/.test(rest)) return 2; // 通配符、循环里的变量
    if (ONE_BY_ONE.has(cmd)) return 1;
    if (cmd === 'cp' || cmd === 'mv') return args.some((a) => !a.startsWith('-') && fs.statSync(resolvePath(a, cwd), { throwIfNoEntry: false })?.isDirectory()) ? 2 : 1;
    return 2;
  });
  return Math.max(0, ...each);
}

/** 记下这一步，事后好分清哪些文件是它改的，哪些是别人同时在改的。命令另外拆成词，“02\\ 项目”这种写法才认得出来。 */
export function record(call, input) {
  const words = call.command ? splitShell(call.command).flatMap((c) => c.words) : [];
  return {
    at: Date.now(),
    reach: reach(call),
    cwd: nfc(call.cwd),
    edits: (call.edits || []).map((p) => resolvePath(p, call.cwd)),
    text: nfc([JSON.stringify(input ?? ''), ...words].join('\n')).slice(0, 40_000),
  };
}

export function denial(r) {
  if (r.retry) return r.retry;
  if (r.kind === 'private') return '证件、密钥和登录凭证不能碰。不要换办法去读，跳过它，把其余的做完，并在最后说明。';
  return `这一步要先问主人：${r.what}。已经记下来了，他点头后会再叫你做。不要换别的办法绕过去；把不需要它的部分先做完，在最后的【等他点头】里写清楚是什么、为什么。`;
}

// ── 当命令用 ──────────────────────────────────────────────────────────────
async function main() {
  const agent = process.argv[2];
  const say = (reason) => {
    if (agent === 'agy') return console.log(JSON.stringify(reason ? { decision: 'deny', reason } : { decision: 'allow' }));
    if (reason) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  };
  try {
    let raw = '';
    for await (const c of process.stdin) raw += c;
    const grants = JSON.parse(process.env.JARVIS_WORK_GRANTS || '{}');
    const event = JSON.parse(raw);
    const r = judgeCall(agent, event, grants);
    if (!r) {
      const call = normalizeCall(agent, event);
      if (process.env.JARVIS_WORK_KEEP) keepOriginals(call, process.env.JARVIS_WORK_KEEP, { idOpen: grants.idOpen });
      if (process.env.JARVIS_WORK_DID) fs.appendFileSync(process.env.JARVIS_WORK_DID, JSON.stringify(record(call, event.tool_input ?? event.toolCall?.args)) + '\n');
    }
    if (r && !r.retry && process.env.JARVIS_WORK_LOG) fs.appendFileSync(process.env.JARVIS_WORK_LOG, JSON.stringify({ at: new Date().toISOString(), kind: r.kind, what: r.what, paths: r.paths, sig: r.sig }) + '\n');
    say(r ? denial(r) : null);
  } catch (err) {
    // 检查本身出错时宁可拦下：Antigravity 遇到检查程序崩溃会当成放行
    say(`动手前检查出错（${String(err?.message || err).slice(0, 120)}），这一步先跳过。`);
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
