import path from 'node:path';
import os from 'node:os';

const HOME = os.homedir();

function norm(p) {
  if (!p) return '';
  return String(p).normalize('NFC').replace(/\\/g, '/');
}

// Hard-blocked path substrings (NFC-normalized, NEVER read, ls, copy, or index!)
const HARD_BLOCKED_SUBSTRINGS = ['/private-records/', '/个人信息/', '/贾维斯/data/'];

const BLOCKED_DIR_NAMES = new Set([
  '个人信息',
  'private-records',
  '私密资料',
  '.git',
  'node_modules',
  '.venv',
  '.venv-kb',
  'venv',
  '__pycache__',
  '.wrangler',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.cache-kb',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  'site-packages',
  'Pods',
  'DerivedData',
]);

const SECRET_EXACT_FILENAMES = new Set([
  '.env',
  '.dev.vars',
  'auth.json',
  'master.key',
  'credentials.json',
  'client_secret.json',
  'service-account.json',
  '.netrc',
  '.npmrc',
  '.pypirc',
  'cookies.sqlite',
  'cookies.sqlite-wal',
  'login data',
  'id_rsa',
  'id_rsa.pub',
  'id_ed25519',
  'id_ed25519.pub',
  'id_ecdsa',
  'known_hosts',
]);

const SECRET_EXTS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.keystore',
  '.jks',
  '.mobileprovision',
  '.cer',
  '.crt',
  '.der',
]);

/**
 * Returns { blocked: boolean, reason: string | null } for any candidate path.
 * MUST be checked BEFORE opening or listing any directory or reading any file.
 */
export function checkPathBlacklist(candidatePath, opts = {}) {
  const np = norm(candidatePath);
  if (!np) return { blocked: true, reason: 'empty_path' };

  const lower = np.toLowerCase();
  for (const sub of HARD_BLOCKED_SUBSTRINGS) {
    const nsub = norm(sub).toLowerCase();
    if (lower.includes(nsub)) {
      if (opts.allowJarvisData && nsub.includes('贾维斯/data')) continue;
      return { blocked: true, reason: `hard_blocked_path:${sub}` };
    }
  }

  const parts = np.split('/').filter(Boolean);
  for (const part of parts) {
    if (BLOCKED_DIR_NAMES.has(part)) {
      return { blocked: true, reason: `blocked_dir:${part}` };
    }
  }

  const base = path.posix.basename(np);
  const baseLower = base.toLowerCase();

  if (SECRET_EXACT_FILENAMES.has(baseLower)) {
    return { blocked: true, reason: `secret_filename:${base}` };
  }
  if (baseLower.startsWith('.env.') || baseLower.endsWith('.env')) {
    return { blocked: true, reason: `dotenv_file:${base}` };
  }
  if (baseLower.startsWith('id_rsa') || baseLower.startsWith('id_ed25519')) {
    return { blocked: true, reason: `ssh_key:${base}` };
  }
  if (baseLower.includes('secret') || baseLower.includes('credential') || baseLower.includes('apikey') || baseLower.includes('api_key')) {
    return { blocked: true, reason: `secret_pattern:${base}` };
  }

  const ext = path.posix.extname(baseLower);
  if (SECRET_EXTS.has(ext)) {
    return { blocked: true, reason: `secret_ext:${ext}` };
  }

  // Block global agent config.json files that may hold tokens/webhooks
  if (
    baseLower === 'config.json' &&
    (lower.includes('/.agent-autoloop/') ||
      lower.includes('/.codex/') ||
      lower.includes('/.claude/') ||
      lower.includes('/.gemini/'))
  ) {
    return { blocked: true, reason: 'agent_config_json' };
  }

  return { blocked: false, reason: null };
}

export function isPathBlacklisted(candidatePath, opts = {}) {
  return checkPathBlacklist(candidatePath, opts).blocked;
}

const SECRET_JSON_KEY_RE = /"(?:api[_-]?key|secret|app[_-]?secret|access[_-]?token|refresh[_-]?token|private[_-]?key|client[_-]?secret|password|passwd|auth[_-]?token|webhook[_-]?url|bot[_-]?token)"\s*:\s*"[^"\n]{8,}"/i;

/**
 * Checks whether a config.json or similar JSON file contains credentials/secrets.
 */
export function hasEmbeddedConfigSecrets(filePath, rawContent) {
  const baseLower = path.basename(String(filePath || '')).toLowerCase();
  if (baseLower === 'config.json' || baseLower.endsWith('.config.json') || baseLower === 'settings.json') {
    if (SECRET_JSON_KEY_RE.test(rawContent)) return true;
  }
  return false;
}

const REDACTION_PATTERNS = [
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, rep: '[REDACTED_PRIVATE_KEY]' },
  { re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g, rep: '[REDACTED_ANTHROPIC_KEY]' },
  { re: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g, rep: '[REDACTED_API_KEY]' },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, rep: '[REDACTED_GITHUB_TOKEN]' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, rep: '[REDACTED_GITHUB_PAT]' },
  { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, rep: '[REDACTED_GOOGLE_KEY]' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g, rep: '[REDACTED_SLACK_TOKEN]' },
  { re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi, rep: 'Bearer [REDACTED_TOKEN]' },
  { re: /\b(api[_-]?key|app[_-]?secret|access[_-]?token|client[_-]?secret)\s*([:=])\s*["']?[A-Za-z0-9._~+/-]{20,}["']?/gi, rep: '$1$2"[REDACTED_SECRET]"' },
];

/**
 * Redacts inline tokens, keys, and secrets from text before storing in memory.db or data/corpus/.
 * Also strips any accidental textual reference to the hard-blacklisted passport folder path.
 */
export function redactSecrets(input) {
  if (!input) return { text: '', count: 0 };
  let text = String(input).normalize('NFC');
  let count = 0;

  for (const { re, rep } of REDACTION_PATTERNS) {
    text = text.replace(re, () => {
      count += 1;
      return rep;
    });
  }

  // Strip blocked folder names from the text as well as the path.
  const forbiddenPathVariants = HARD_BLOCKED_SUBSTRINGS;
  for (const fp of forbiddenPathVariants) {
    if (text.includes(fp)) {
      text = text.split(fp).join('[EXCLUDED_SENSITIVE_ID_DIR]');
      count += 1;
    }
  }

  return { text, count };
}

const luhn = (s) => [...s.replace(/\D/g, '')].reverse().reduce((n, c, i) => n + (i % 2 ? (c * 2 > 9 ? c * 2 - 9 : c * 2) : +c), 0) % 10 === 0;

/** 递给云端模型之前，抹掉护照号、身份证号和银行卡号。原件、资料库和本机显示都不动。 */
export function maskIds(text) {
  return String(text ?? '')
    .replace(/(?<![A-Za-z0-9])[EG][A-Z]?\d{7,8}(?!\d)/g, '（证件号已隐去）')
    .replace(/(?<!\d)\d{6}(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, '（证件号已隐去）')
    .replace(/(?<![\d.\-])\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?:\1\d{1,3})?(?![\d.])/g, (m) => (luhn(m) ? '（卡号已隐去）' : m));
}

export function getHomeDir() {
  return HOME;
}

/** 一句话里有没有真的带着密钥、证件号或卡号。只提到“密钥”“密码”这几个字不算。 */
export function sensitiveSentence(s) {
  return redactSecrets(s).count>0 || maskIds(s)!==String(s) ||
    /(?:密码|密钥|口令|证件号|护照号|银行卡号|password|api[_ -]?key)\s*(?:为|是|[:：=])\s*[`"'“]?(?=\S*\d)[A-Za-z0-9!@#$%^&*_.+\/-]{6,}/i.test(s);
}
