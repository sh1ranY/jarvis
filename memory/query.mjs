/**
 * 听懂他要找什么。他怎么说都行，由这里去适配他，不要求他换说法。
 *
 *   话题    哪门课、哪个项目、第几周或第几讲。课程看数字不看字母：听写常把 CSCI、ENGR 听错，数字很少错。
 *   检索词  按词切开，去掉“你、能不能、告诉、什么”这类虚词，剩下的才拿去搜。不靠固定句式。
 *   沿用    这句没说话题，就用刚才那句的；只是说“再找找、应该有的”，就把上一问重新找一遍。
 */
import {names,isCode,cleanCode,explicitCode} from './courses.mjs';
import { inferProjectTag } from './chunker.mjs';
import { cnToInt } from './temporal.mjs';

// ── 课程 ──────────────────────────────────────────────────────────────────
const COURSES = Object.fromEntries(Object.keys(names).map(code=>[code.slice(-3),code]));
export const isCourse = isCode;
// 听写里的数字写法：二零七、2零7、二零幺；“二”单念会听成 R
const DIGIT = { 0: '[0零〇oO]', 1: '[1一幺]', 2: '[2二两rR]', 3: '[3三]', 7: '[7七]', 8: '[8八]' };
const NUMERAL = '\\d零〇一二两三四五六七八九十百千万';
// 后面跟着量词的是普通数目，不是课号
const MEASURE = '年|月|页|元|块|条|个|次|分|秒|小时|天|号|行|人|字|度|倍|%|％|[kKMG]?[bB](?![A-Za-z])|m[sm](?![A-Za-z])|nm(?![A-Za-z])|Hz';
const COURSE_NUMBER = Object.entries(COURSES).map(([n, code]) => [
  code,
  // 后面紧跟“第几周、第几讲”的一定是课号，前面多听出个数字也不要紧；否则前后都不能再挨着数字
  new RegExp(`${[...n].map((d) => DIGIT[d]).join('\\s?')}(?=\\s*的?\\s*第\\s*[${NUMERAL}])|(?<![${NUMERAL}])${[...n].map((d) => DIGIT[d]).join('\\s?')}(?![${NUMERAL}]|\\.\\d|\\s*(?:${MEASURE}))`, 'g'),
]);
const NOT_COURSE = /(?:房间|房号|门牌|宿舍|教室|公交|尾号|密码|验证码|room|flat)[^，。,.]{0,3}$/i; // “我房间号是 207”
// 第三项：这个名字平时也当普通词用（“数据库和文件系统有什么区别”），只有说了第几周时才从检索词里去掉
const COURSE_NAME = [
  ['CSCI201', /软件工程|软工/g, true],
  ['CSCI207', /数据库/g, true],
  ['ENGR270', /信号与系统|信号和系统|信号系统|信号(?=课|这门|那门|第|呢)/g, false],
  ['ENGR281', /电子实践/g, false],
  ['ENGR203', /(?:通信|通讯)系统(?=\s*(?:[这那]?门|第|课|的?讲义|的?笔记|的?课件|的?考|week|lect|tutorial|workshop))/gi, true],
  ['ENGR211', /数字电子(?:与|和|及)微处理器|数字电子(?=课|第|这门|那门)/g, true],
  ['ENGR223', /控制系统(?=\s*(?:[这那]?门|第|课|的?讲义|的?笔记|的?课件|的?考|week|lect|tutorial|workshop))/gi, true],
];

// ── 第几周、第几讲 ──────────────────────────────────────────────────────────
const EN_NUMBER = Object.fromEntries('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ').map((w, i) => [w, i + 1]));
const N = `(?:\\d{1,2}(?!\\d)|[零〇一二两三四五六七八九十]{1,3}|(?:${Object.keys(EN_NUMBER).join('|')})(?![A-Za-z]))`;
const TO = '-–—~～到至';
const JOIN = `\\s*(?:[${TO}、和跟与及&]|以及|还有|and|to)\\s*`;
const COUNTED = '题问章页条个次点步道月号日年天分秒块元遍种份套组门位人'; // “第五周和 3 道题”里的 3 不是周次
/**
 * 一次可以说好几周：第五和第六周、第九到十一周、L9 和 L10、Lecture 1-3、week1-week5。
 * head 是前面的字（第、week、L），word 是后面的字（周、讲；英文写法没有）。
 */
const series = (head, word = '') => {
  const end = word ? `(?:\\s*(?:${word})|(?!\\s*[周讲节堂课${COUNTED}]))` : '';
  const next = word ? `(?:${head})?\\s*${N}${end}` : `(?:(?:${head})\\s*-?\\s*${N}|${N}(?!\\s*[${COUNTED}]))`;
  return { re: new RegExp(`(?:${head})\\s*-?\\s*${N}${end}(?:${JOIN}${next})*`, 'gi'), must: word && new RegExp(word, 'i') };
};
const WEEK = '周|个?星期|个?礼拜'; // 英文的 week 会听成 weak、weep
const LECTURE = '(?:讲|节|堂|课(?!程|件|题|后))课?';
// “第八周”会听成“D8周”。§ 是抽走课号之后留下的记号：“207-10讲”“207.5周”里课号后面直接跟着的数字也算
const AFTER_COURSE = '§[\\s.,，、的-]*';
const UNIT_RULES = [
  ['workshop', [series('(?:workshop(?:\\s*seminar)?|工作坊)s?'), series('第', '[次个]?\\s*(?:workshop|研讨课|(?:实验)?工作坊)')]],
  ['tutorial', [series('(?:tutorial|ttl|习题课)s?'), series('第', '[次个]?\\s*(?:tutorial|辅导课|习题课)')]],
  ['week', [series('[第D]', WEEK), series('(?:week|weak|weep|wk)s?'), series('(?<![A-Za-z])W'), { re: new RegExp(`${AFTER_COURSE}${N}\\s*周`, 'g') }]],
  ['lecture', [series('[第D]', LECTURE), series('(?:lecture|lec)s?'), series('(?<![A-Za-z])L'), { re: new RegExp(`${AFTER_COURSE}${N}\\s*讲`, 'g') }]],
];
const toNumber = (w) => EN_NUMBER[w.toLowerCase()] ?? cnToInt(w);
const NUMBER_OR_TO = new RegExp(`${N}|[${TO}]|\\bto\\b`, 'gi');

/** 这句话说的是第几周（讲）。ns 是全部编号，“第九到十一周”是 [9, 10, 11]；said 是说到它们的那几段原话。 */
export function parseUnit(text) {
  for (const [kind, rules] of UNIT_RULES) {
    const found = [];
    for (const { re, must } of rules) {
      for (const m of String(text).matchAll(re)) {
        if (must && !must.test(m[0])) continue; // “第五”后面没有说是周还是讲
        if (found.some((f) => m.index < f.at + f.said.length && f.at < m.index + m[0].length)) continue;
        found.push({ at: m.index, said: m[0] });
      }
    }
    const ns = new Set();
    for (const { said } of found.sort((a, b) => a.at - b.at)) {
      let last = NaN;
      let range = false;
      for (const [w] of said.replace(/^§/, '').matchAll(NUMBER_OR_TO)) {
        const digits = /^[一二三四五六七八九]{2,3}$/.test(w) ? [...w].map(toNumber) : []; // “第五六周”是第五、第六周
        if (digits.length) {
          if (digits.every((n, i) => !i || n === digits[i - 1] + 1)) digits.forEach((n) => ns.add(n));
          continue;
        }
        const n = toNumber(w);
        if (Number.isNaN(n)) {
          range = !Number.isNaN(last);
          continue;
        }
        if (n < 0 || n > 60 || (n===0 && kind!=='week')) continue;
        if (range && n > last) for (let i = last + 1; i < n; i++) ns.add(i);
        if (!range || n > last) ns.add(n);
        last = n;
        range = false;
      }
    }
    if (ns.size) return { kind, ns: [...ns], said: found.map((f) => f.said) };
  }
  return null;
}

const NEXT_UNIT = /(?:再?(?:下|往后)|(?<!最)后面?那?)一?个?(?:一周|一讲|一节|一课|周|讲)(?=呢|讲|是|的|又|，|,|。|？|\?|\s|$)/;
const PREV_UNIT = /(?:上|前)一(?:周|讲|节|课)|上个?(?:周|讲|星期|礼拜)(?=呢|讲|是|的|，|,|。|？|\?|\s|$)/;
// 刚聊完“第五周”，再说“这周最难的是哪个点”，指的是课程的第五周，不是日历上的这周；说自己做了什么除外
const ONLY_NUMBER = new RegExp(`^(?:那么?|接着|换成?|再讲)*\\s*第?\\s*(${N})\\s*(?:周|讲|节|课)?\\s*(?:呢|吧|的)?[\\s。.？?！!]*$`, 'i'); // “六呢”“那第七”
const THIS_UNIT = /(?:这|本)一?个?(?:周|讲|节课?|星期)/;
const HIS_OWN_WEEK = /(?:我|我们|咱们?).{0,6}(?:做|干|忙|学|看|聊|说|写|问|要|该|交)|要交|截止|安排|计划|发生|有(?:什么|啥)事/;

/** 一周：{ kind, n }；好几周再多一个 ns。 */
const asUnit = (kind, ns) => ({ kind, n: ns[0], ...(ns.length > 1 ? { ns } : {}) });

/** 说的是哪门课、哪个项目、第几周。rest 是把课号和周次抽走之后剩下的话。 */
export function parseTopic(text) {
  let rest = String(text || '').normalize('NFKC').replace(/嘿?贾维斯|hey\s*jarvis|jarvis/gi, ' ');
  const courses = new Set();
  rest = rest.replace(explicitCode, all => (courses.add(cleanCode(all)), ' § '));
  for (const [code, re] of COURSE_NUMBER) rest = rest.replace(re, (all, at, whole) => (NOT_COURSE.test(whole.slice(0, at)) ? all : (courses.add(code), ' § ')));
  const explicit=new Set(courses);
  const named = [];
  for (const [code, re, alsoWord] of COURSE_NAME) {
    if (!rest.match(re) || (explicit.size && !explicit.has(code))) continue;
    courses.add(code);
    if (alsoWord) named.push(re);
    else rest = rest.replace(re, ' § ');
  }
  const unit = parseUnit(rest);
  if (unit) {
    for (const said of unit.said) rest = rest.replace(said, ' ');
    for (const re of named) rest = rest.replace(re, ' '); // “数据库第五周”：数据库是在说哪门课，不是要搜的词
  }
  rest = rest.replace(/(?<![A-Za-z])[A-Za-z](?:\s*[A-Za-z]){0,5}\s*§/g, ' ').replace(/§/g, ' '); // 课号前面听散、听错的字母：C M P、ALEX
  let project = courses.size === 1 ? [...courses][0] : null;
  if (!courses.size) {
    const tag = inferProjectTag('', '', rest);
    if (tag !== 'General') project = tag;
  }
  return { project, unit: unit ? asUnit(unit.kind, unit.ns) : null, several: courses.size > 1 ? [...courses] : null, rest, said: unit?.said || [] };
}

// ── 检索词 ────────────────────────────────────────────────────────────────
// 虚词是有限的一小类，和他用什么句式无关。整段都由这些字组成的词（“我把、讲的、都做”）也算
const EMPTY_CHARS = new Set([...'你您我他她它咱俺们的地得了着过吗呢吧啊呀嘛啦哦喔噢诶哎唉嗯呃额哈哼呗哟喂嘿这那哪些么什啥怎咋谁几是不没有在就都也还又再很太真好只才把被给跟和与对从向到往让叫请能会要想该说讲看听问找查搜翻做弄搞用来去一份篇门本张段句套种个行']);
const EMPTY_WORDS = new Set(
  `自己 人家 大家 别人 这个 那个 这里 那里 这儿 那儿 这边 那边 这样 那样 怎样 怎么样 如何 为什么 为啥 多少 几个 哪个 哪里 哪儿
   可以 可不可以 也可以 还可以 可能 能够 应该 必须 需要 愿意 肯定 一定 大概 也许 好像 似乎 正在 而已 来着
   现在 刚才 刚刚 已经 曾经 一直 总是 全部 所有 真的 比较 非常 特别 其实 反正 其他 另外 然后 首先 接着 最后 所以 因为 但是 可是 不过 而且 如果 要是 的话 或者 以及 对于 关于
   比如 比方 比 方 例如 举 个 例子 举例 一下 一个 一些 一点 一遍 一次 一样 之类 提到 说到 讲到 分别 换 换成 改成 之前 以前 之后 以后 上次 下次 时候 意思 事情 东西 地方 方面 问题
   请问 麻烦 帮我 帮 帮忙 告诉 介绍 解释 讲解 概括 看见 知道 记得 觉得 认为 感觉 打开 里面 上面 下面 前面 后面 里 上 下 门 呐 出来 起来 过来 下来
   今天 昨天 前天 明天 昨晚 今晚 最近 今 后 前 多 点儿 有点 先 等 等等 重新 继续 明白 懂 谢谢 不错 情况 原来 清楚 算了 回事 到底 究竟 忘 忘记 ok okay the a an is are of to in on what how why up s`
    .split(/\s+/)
    .filter(Boolean)
);
// 在说“资料”和“找资料”这件事本身，不是要找的内容
const ABOUT_SEARCH = new Set('检索 搜索 切分 切 分 向量 项量 项 量 资料 资料库 知识库 文件 文档 课件 课 件 讲义 笔记 幻灯片 ppt pdf word 电脑 桌面 屏幕 内容 主要 重点 难点 考点 最难 难 重要 最重要 简单 知识 知识点 详细 仔细 细 明明 权限 学'.split(' '));
const SAME_THING = /[找查搜翻看读讲说细]|检索|展开|继续|接着|然后|还有|例子|呢/; // “你再找找”“讲细一点”：还是刚才那件事
const CANT_FIND = /[读找搜查看]不[到出]|没[能有]?[读找搜查看]到|检索|切分/; // “为什么你读不到”：在怪没查到，不是换了话题

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const stem = (w) => w.toLowerCase().replace(/(?<=.)[的了着过是]+$/, ''); // “主要是、学的、忘了”按“主要、学、忘”算
const isEmptyWord = (w) => EMPTY_WORDS.has(w.toLowerCase()) || EMPTY_WORDS.has(stem(w)) || [...w].every((c) => EMPTY_CHARS.has(c));
const isAboutSearch = (w) => ABOUT_SEARCH.has(w.toLowerCase()) || ABOUT_SEARCH.has(stem(w));
// 分词会把“主要知识点、怎么回事、最难”切碎，所以拼回来的整个词再看一遍：是不是全由这些词拼成的
const pieces = (...sets) => [...new Set(sets.flatMap((s) => [...s]))].filter((w) => /^[^\x00-\x7F]{2,}$/.test(w)).sort((a, b) => b.length - a.length);
const EMPTY_PIECES = pieces(EMPTY_WORDS);
const CHAT_PIECES = pieces(EMPTY_WORDS, ABOUT_SEARCH);
const madeOf = (word, list) => [...list.reduce((w, p) => w.replaceAll(p, ''), word)].every((c) => EMPTY_CHARS.has(c));

// 分词认不出的术语会被切成单字：傅|里|叶、可|串|行|化、多|态、前|置。后面紧跟着落单的字时，它是术语的一部分
const PART_OF_TERM = new Set([...'行里上下多前后不本门个一用来去等']);
const TERMS = /不变量|时不变|不等式|不可行/g; // “不”后面跟的是整词，上面的办法认不出

/** 去掉虚词后剩下的词。挨着的汉字拼回去（分词会把“检查点”切成“检查、点”）。 */
export function contentWords(text, { dropAboutSearch = false } = {}) {
  const words = [];
  const source = String(text || '').replace(TERMS, (term) => (words.push(term), ' '));
  const segments = [...segmenter.segment(source)];
  const lone = (seg) => Boolean(seg?.isWordLike) && /^[\u4e00-\u9fff]$/.test(seg.segment) && !isEmptyWord(seg.segment);
  let run = [];
  const flush = () => {
    const word = run.join('');
    const idle = dropAboutSearch ? run.every(isAboutSearch) || madeOf(word, CHAT_PIECES) : madeOf(word, EMPTY_PIECES);
    if (word && !idle) words.push(word);
    run = [];
  };
  for (const [i, { segment, isWordLike }] of segments.entries()) {
    const inTerm = PART_OF_TERM.has(segment) && lone(segments[i + 1]);
    if (!isWordLike || (isEmptyWord(segment) && !inTerm)) {
      flush();
    } else if (/^[\x00-\x7F]+$/.test(segment)) {
      flush();
      if (segment.length > 1 && !(dropAboutSearch && isAboutSearch(segment))) words.push(segment);
    } else {
      run.push(segment);
    }
  }
  flush();
  // 单个汉字搜出来全是杂音；除非整句就剩它
  const solid = words.filter((w) => w.length > 1);
  return solid.length ? solid : words;
}

const pad = (n) => String(n).padStart(2, '0');
/** 资料里的写法：Week 05、Lecture 9、Tutorial 5；CSCI201 的小课叫 L07。 */
export function unitLabel({ project, unit }) {
  const one = { workshop: (n) => `Workshop ${n}`, week: (n) => `Week ${pad(n)}`, tutorial: (n) => `Tutorial ${n}`, lecture: (n) => (project === 'CSCI201' ? `L${pad(n)}` : `Lecture ${n}`) }[unit.kind];
  return (unit.ns || [unit.n]).map(one).join(' ');
}

/**
 * @param {string} text     他刚说的这句
 * @param {string[]} before 他前面几句，最近的在前
 * @param {{ dated?: boolean }} [o] 这句里有日期（昨天、这周）：多半在问那天的事，不沿用课程
 * @returns {null | {
 *   topic: null|{project:string|null, unit:null|{kind:string,n:number,ns?:number[]}},
 *   earlier: string[],   没说是哪门课时，再往前还聊过哪些，最近的在前
 *   unitSaid: string[],  说到第几周的那几个字，原样
 *   inherited: boolean,  话题是不是从前面沿用来的
 *   words: string[],     这句自己的检索词
 *   again: string[],     这句没说出新东西时，上一问的检索词
 *   sure: boolean,       确定还在说那一周的事，不用再怀疑他换了话题
 *   complains: boolean,  在怪没查到（“为什么你读不到”），不是换了话题
 *   meansUnit: boolean   句子里的“这周”指课程的那一周，不是日历上的
 * }}                     null 表示没有可搜的东西（“好啊”“嗯哼”）
 */
export function understand(text, before = [], { dated = false } = {}) {
  const own = parseTopic(text);
  let topic = own.project || own.unit ? { project: own.project, unit: own.unit } : null;
  let inherited = false;
  let meansUnit = false;
  let step = 0;
  let sinceThen = [];
  const at = before.findIndex((line) => {
    const t = parseTopic(line);
    return t.project || t.several;
  });
  const last = at < 0 ? null : parseTopic(before[at]);
  if (!own.project && !own.several) {
    // “上周的呢”“下周讲什么”：除了这几个字没说别的，指的是课程的上一周、下一周
    const onlyStep = (NEXT_UNIT.test(text) || PREV_UNIT.test(text)) && !contentWords(own.rest.replace(NEXT_UNIT, ' ').replace(PREV_UNIT, ' '), { dropAboutSearch: true }).length;
    meansUnit = Boolean(last?.unit && !HIS_OWN_WEEK.test(text) && (THIS_UNIT.test(text) || onlyStep));
    if (last?.project && (!dated || meansUnit)) {
      const bare = !own.unit && last.unit && String(text).trim().match(ONLY_NUMBER);
      if (bare) own.unit = asUnit(last.unit.kind, [toNumber(bare[1])]);
      if (!own.unit && last.unit) step = NEXT_UNIT.test(text) ? 1 : PREV_UNIT.test(text) ? -1 : 0;
      const from = last.unit && (last.unit.ns ? (step > 0 ? last.unit.ns.at(-1) : last.unit.ns[0]) : last.unit.n);
      topic = { project: last.project, unit: own.unit || (step ? asUnit(last.unit.kind, [Math.max(1, from + step)]) : last.unit) };
      if (bare) own.rest = '';
      inherited = true;
      if (!own.unit && !step) sinceThen = before.slice(0, at + 1);
    }
  }
  const said = step ? own.rest.replace(NEXT_UNIT, ' ').replace(PREV_UNIT, ' ') : meansUnit ? own.rest.replace(THIS_UNIT, ' ') : own.rest;
  let words = contentWords(said, { dropAboutSearch: Boolean(topic) });
  if (topic && words.every((w) => w.length < 2)) words = [];
  if (!topic && (words.join('').length < 2 || words.every((w) => !contentWords(w, { dropAboutSearch: true }).length))) words = [];
  // “那 CSCI201 呢”：换了门课，问的还是同一周
  if (own.project && !own.unit && last?.unit && !words.length && /呢/.test(text)) topic.unit = last.unit;

  let again = [];
  for (const [i, line] of sinceThen.entries()) {
    if (i < at && CANT_FIND.test(line)) continue; // 中间那句是在怪没查到，不是要找的东西
    again = contentWords(parseTopic(line).rest, { dropAboutSearch: true });
    if (again.length) break;
  }
  if (!words.length) {
    if (!topic && !own.several) return null;
    // 短短一句附和，不用再查一遍
    if (inherited && !own.unit && !step && !meansUnit && !SAME_THING.test(text) && String(text).replace(/[\s，。！？,.!?]/g, '').length < 5) return null;
  }
  const earlier = inherited ? [...new Set(before.slice(at + 1).map((line) => parseTopic(line).project))].filter((p) => p && p !== topic.project) : [];
  return { topic: topic || { project: null, unit: null, several: own.several }, inherited, earlier, unitSaid: own.said, words, again, sure: !inherited || Boolean(own.unit || step || meansUnit), complains: inherited && CANT_FIND.test(text), meansUnit };
}

/** 去掉没有内容的半句（“你不是都切分了吗，”“诶，”），剩下的原句拿去做语义搜索：语义搜索要看整句话的意思。 */
export function plainSentence(text) {
  const parts = String(text || '').split(/(?<=[，。？！；,?!;])/);
  const kept = parts.filter((p) => contentWords(parseTopic(p).rest, { dropAboutSearch: true }).length || parseTopic(p).project);
  return (kept.length ? kept : parts).join('').trim();
}

// 问的是他自己的事（“我雅思在哪考”“我那篇论文”），不是要我讲东西（“给我讲”“这个我不会”）
const HIS_OWN = /(?<![给帮让教叫问陪跟和]|告诉)(?:我|咱)(?!觉得|想问|想知道|想学|想复习|想听|想看|不会|不懂|不太|没学|没懂|没听|再)/;
export const isAboutHim = (text) => HIS_OWN.test(String(text || ''));

/** 拼成拿去搜的一句：课程、周次、内容，用资料里的写法。 */
export function searchText(topic, words) {
  const content = words.join(' ');
  const name = topic?.project ? topic.project.replace(/\//g, ' ') : (topic?.several || []).join(' ');
  return [name && !content.toLowerCase().includes(name.toLowerCase()) ? name : '', topic?.unit ? unitLabel(topic) : '', content].filter(Boolean).join(' ');
}
