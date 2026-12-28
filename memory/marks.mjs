import { maskIds } from './security.mjs';
/**
 * 模型写在回答里的标记。标记不显示、不朗读、不入库，只用来告诉系统要做什么：
 *
 *   [[查:检索词]]          再查资料后接着回答
 *   [[card:study]]          调出一张数据卡片
 *   [[screen]]              截一次屏来看
 *   [[do:要做的事]]          派人去做；[[do@codex:…]] 指定谁做；[[do#2:…]] 接着 2 号活往下做
 *   [[ok:2]] [[no:2]]       他同意 / 不同意 2 号活等他点头的那件事（不写编号就是最近那件）
 *   [[stop:2]]              停下 2 号活
 *
 * 文字是一小段一小段来的，标记可能从任何一个字中间被切开。
 */
const KEYS = ['查', '看', '开', '指', 'card', 'screen', 'do', 'ok', 'no', 'stop'];
const HEAD = new RegExp(`^\\[{1,2}\\s*(${KEYS.join('|')})(?=[\\s:：@#\\]])`, 'i');
const MAX = 1500; // 比这还长都没等到收尾，就不是标记

const AGENTS = [
  ['codex', /codex|扣得克斯|寇戴克斯/i],
  ['gemini', /gemini|antigravity|anti|agy|杰米/i],
  ['claude', /claude|cloud|克劳德|克罗德/i],
];
export const agentOf = (name) => AGENTS.find(([, re]) => re.test(String(name || '')))?.[0] || null;

/** 结尾这一截，是不是还没写完的标记开头。 */
function partial(s) {
  const m = /^\[{1,2}\s*([a-z查看开指]*)$/i.exec(s);
  return Boolean(m) && KEYS.some((k) => k.startsWith(m[1].toLowerCase()));
}

/** 括号里的内容 → { kind, … }；不成样子的返回 null。 */
function read(inner) {
  const s = inner.trim();
  const kind = s.match(/^[a-z查看开指]+/i)[0].toLowerCase();
  const rest = s.slice(kind.length).trim();
  if (kind === '查' || kind === '看' || kind === '开' || kind === '指') return {kind,query:rest.replace(/^[:：]/,'').trim()};
  if (kind === 'screen') return { kind };
  if (kind === 'card') {
    const m = /^[:：]\s*([a-z_]+)$/i.exec(rest);
    return m ? { kind, type: m[1].toLowerCase() } : null;
  }
  if (kind !== 'do') {
    const m = /^[:：#\s]*(\d+)?/.exec(rest);
    return { kind, n: m[1] ? Number(m[1]) : null };
  }
  const m = /^((?:\s*[@#]\s*[^\s@#:：]+)*)\s*[:：]\s*([\s\S]+)$/.exec(rest);
  const ask = m?.[2].trim();
  if (!ask || ask.length < 2) return null;
  const n = /#\s*(\d+)/.exec(m[1])?.[1];
  return { kind, ask, agent: agentOf(/@\s*([^\s@#]+)/.exec(m[1])?.[1]), n: n ? Number(n) : null };
}

/** 从 s 开头取一个标记。返回 { mark, length }；没收尾返回 'wait'；根本不是标记返回 null。 */
function take(s, atEnd) {
  const head = HEAD.exec(s);
  if (!head && atEnd && /^\[\[\s*[查看开指]$/.test(s)) return {mark:null,length:s.length};
  if (!head) return !atEnd && partial(s) ? 'wait' : null;
  const double = s.startsWith('[[');
  const from = double ? 2 : 1;
  // 任务描述里可能有单个的 ]，所以认 ]]；别的标记，模型少写一个 ] 也认
  let end = s.indexOf(double ? ']]' : ']');
  let close = double ? 2 : 1;
  if (double && end < 0 && head[1].toLowerCase() !== 'do') {
    const one = s.indexOf(']');
    if (one >= 0 && (atEnd || one + 1 < s.length)) [end, close] = [one, 1];
  }
  if (end < 0) {
    if (!atEnd) return s.length < MAX ? 'wait' : null;
    // 说完了还没收尾：派活的照样认（最多丢一个括号），别的多半是没写完，丢掉
    const mark = head[1].toLowerCase() === 'do' ? read(s.slice(from).replace(/\]+\s*$/, '')) : null;
    return { mark, length: s.length };
  }
  return { mark: read(s.slice(from, end)), length: end + close };
}

export class MarkFilter {
  constructor(onMark = () => {}) {
    this.onMark = onMark;
    this.held = '';
  }
  _run(atEnd) {
    let s = this.held;
    let out = '';
    this.held = '';
    while (s) {
      const i = s.indexOf('[');
      if (i < 0) return this.quiet?out:out+s;
      if (!this.quiet) out += s.slice(0, i);
      s = s.slice(i);
      const got = take(s, atEnd);
      if (got === 'wait') {
        this.held = s;
        return out;
      }
      if (!got) {
        // 普通的方括号，原样还回去。[[ 要一起还，免得第二个 [ 又被当成开头
        const n = s.startsWith('[[') && !HEAD.test(s.slice(1)) ? 2 : 1;
        if (!this.quiet) out += s.slice(0, n);
        s = s.slice(n);
        continue;
      }
      if (got.mark && this.onMark(got.mark) === false) {
        if (!['查','看'].includes(got.mark.kind)) return out;
        this.quiet=true;
      }
      s = s.slice(got.length);
    }
    return out;
  }
  /** 喂一小段，返回可以放心显示的文字。 */
  push(delta) {
    this.held += String(delta || '');
    return this._run(false);
  }
  /** 回答结束，把攒着的交代清楚。 */
  flush() {
    return this._run(true);
  }
}

export function stripMarks(text) {
  const f = new MarkFilter();
  return (f.push(text) + f.flush()).replace(/[ \t]+$/gm, '').trim();
}

/** 别人写的东西（消息、网页、文件）放进提示词之前，把长得像标记的拆掉，免得被照抄成真的。 */
export const defang = (text) => maskIds(text || '').replace(new RegExp(`\\[+(?=\\s*(?:${KEYS.join('|')})\\s*[\\]:：@#])`, 'gi'), '(');

/** 做过的事补回历史记录里。不然模型看到自己以前光说“我去做”没写标记，就会学着只说不做。 */
export const doMark = ({ ask, agent, n }) => `[[do${agent ? `@${agent}` : ''}${n ? `#${n}` : ''}:${String(ask).replace(/\]\]/g, '] ]')}]]`;
