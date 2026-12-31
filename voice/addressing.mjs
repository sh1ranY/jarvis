/**
 * 这句话是不是在跟贾维斯说。
 *
 * 麦克风一直开着，听到的不都是说给它的：他会跟室友说话、接电话、用语音给 Claude 打字，喇叭里还有它自己的声音。
 * 先按规矩判，判不了的交给一个常驻的快模型（SYSTEM 和 question 是发给它的话）：
 *   1. 别的 App 正在录音（语音打字、通话），而且他之后没叫过贾维斯：不是，除非只喊名字或点名叫停
 *   2. 整句就是叫停，或者只喊了名字：是
 *   3. 听到的就是它自己正在说的话：不是（喇叭漏回来的）
 *   4. 朗读时明确要求换讲法，或就内容追问：是
 *   5. 其余问快模型。没有模型可用、或太慢时：朗读时只接点名，听和想时筛掉旁聊再看请求或问题
 */
/** 模型没判出来时、或刚被叫停后，只看字面有没有在请求或提问。 */
export function fallback({text, during}) {
  const t = bare(text);
  const named = /^(?:贾维斯|jarvis)/.test(t);
  if (/贾维斯(?:[他它是]|就是|这个|这玩意)/.test(t)) return false;
  if (during === 'speaking') return named || /(?:贾维斯|jarvis)$/.test(t);
  if ((!named && t.length > 40) || /^[他她它]|给你们?看|你看[它他]|你看见|它这个|这个助手|我跟你说/.test(t)) return false;
  return named || /帮我|给我|打开|查|看一下|讲|为什么|怎么|多少|谁|什么|哪|几[点天个条封]|有没有|能不能|吗/.test(t);
}

const bare = (text) => String(text || '').toLowerCase().replace(/[\s\p{P}~]/gu, '');

// 一听就停的词。“等一下”“好了”也常说给别人听，要等他停下来、整句就是这个意思才算
const HARD = '停(?:下来?|一下|嘴)?|打住|闭嘴|(?:你)?(?:先)?(?:别|不要|不用)(?:再)?(?:说|讲|念)(?:话|下去)?了?|安静(?:一?点|一下)?|stop(?:it|talking)?|shutup';
const SOFT = '先?等(?:等|一?下|一?会儿?)|先停(?:一?下)?|暂停(?:一?下)?|够了|可以了|行了|好了|知道了|wait|holdon|pause(?:一下)?|enough|okay|ok';
const LEAD = '(?:[嗯呃啊哎诶欸喂好那你])*';
const NAME = '(?:(?:hey|hi|hello|嗨|嘿|你好)?(?:贾维斯|jarvis))';
const TAIL = '(?:吧|啊|呀|啦|嘛|哈|先)?';
const STOP_PREFIX = /^(?:好[了啦]?|行了?|[哦嗯喂那你先]|贾维斯)*(?:暂停(?:一下)?|停一下|停下来?|打住|闭嘴|别[说讲念]了)+/;
export function afterStop(text) {
  const stop = bare(text).match(STOP_PREFIX);
  if (!stop) return text;
  let i = 0;
  for (let left = stop[0].length; left && i < text.length; i++) if (bare(text[i])) left--;
  const rest = text.slice(i).replace(/^[\s，。！？、,.!?…吧啊了啦呀哈嘛呗]+/,'').replace(/^好[啦了]?[，,\s]*(?=帮我|给我|你)/,'');
  return bare(rest).length < 2 ? '' : rest;
}
const HARD_ONLY = new RegExp(`^${LEAD}${NAME}?(?:${HARD})+${TAIL}$`);
const STOP_ONLY = new RegExp(`^${LEAD}${NAME}?(?:(?:${HARD}|${SOFT})${TAIL})+${NAME}?$`);
const NAME_ONLY = new RegExp(`^(?:hey|hi|hello|嗨|嘿|你好|${LEAD})?${NAME}+$`);

/** 句首明确叫停、整句叫停或喊名字。final：他已经停下来了，不是说到一半。 */
export function isCall(text, { final = true } = {}) {
  const t = bare(text);
  if (STOP_PREFIX.test(t)) return true;
  return Boolean(t) && t.length <= 64 && (NAME_ONLY.test(t) || (final ? STOP_ONLY : HARD_ONLY).test(t));
}

/** 听到的是不是它自己正在说的话：两个字两个字地比，八成以上都在它说过的话里。 */
export function isEcho(text, saying) {
  const t = bare(text);
  const s = bare(saying);
  if (t.length < 4 || !s) return false;
  let hit = 0;
  for (let i = 0; i + 2 <= t.length; i++) if (s.includes(t.slice(i, i + 2))) hit++;
  return hit / (t.length - 1) >= 0.8;
}

// 只认明确指挥讲法的短句，“你小声点，我在打电话”这类要留给模型。
const GUIDE = [
  /^(?:再(?:说|讲|念|读)一遍|重复一下|(?:说|讲|念|读)?[慢快]一?点|大声一?点|小声一?点$|声音调[大小]一?点)/,
  /^(?:换(?:一?[道门题]|个.{0,5}讲法)|跳过|下一[条道题个]|用.{1,3}(?:语|文)[讲说]|举个例子|没听[清懂]|听不懂|什么意思)/,
  /^(?:直接(?:告诉我答案|考我)|别公布|点提示|讲得太长|别说我自己|不用念了我自己|不听这个了|刚才说.{1,12}还是|把刚才.{0,6}总结)/,
  /^(?:我觉得你说得不对|我不是问|我刚才说的不是|讲的跟.{1,20}不一样|canyousaythatinenglish|whatdoesthatmean)/,
  /^(?:.{1,8}不用念了直接说|不要用.{1,4}了用.{1,4}讲|[个句段].{0,5}再说一遍)/,
];
const EMPTY = new Set('这个 那个 什么 我们 你们 他们 就是 可以 没有 现在 今天 明天 时候 么时 的吗 不是 不对 为什么 为什 怎么 所以 一下 还是 是不 的是 一个 这句 那句 刚才 说的 帮我 那你 你的 我的'.split(' '));

export function follows({ text, saying, asked }) {
  const t = bare(text).replace(/^[喂诶哎欸嗯呃]+/, '');
  const q = t.replace(/^(?:先停一下|等一下)/, '').replace(/[了吗呢么啊吧呀嘛啦]+$/, '');
  const command = t.replace(/^(?:贾维斯|jarvis)?(?:嗯|唔|呃|哎|好|那|你|您|请|帮我|给我|能不能|可不可以|麻烦|先|等一下|等会儿|不会|算了|就是)*/, '');
  if (t.length <= 40 && GUIDE.some(re => re.test(command))) return true;
  if (/^(?:你们?|他|她|我).{0,8}(?:小声点|吃饭|打电话)/.test(q)) return false;
  if (!/^(?:不是|不对|那(?!个)|为什么|什么|怎么|哪|谁|几|所以)/.test(q) && !/[吗呢么]$/.test(t)) return false;
  const context = bare(saying) + ' ' + bare(asked);
  for (let i = 0; i < q.length - 1; i++) {
    const word = q.slice(i, i + 2);
    if (!/[你我他她它们了吗呢么啊吧的是不有在就也都这那个一]/.test(word) && !EMPTY.has(word) && context.includes(word)) return true;
  }
  return false;
}

// Same predicate for turn-taking, private PCM preparation and math-only
// corroboration. The native recorder already distinguishes a second Jarvis.
export function otherInputs(apps=[],native=true) {
  return apps.filter(a => !/^(贾维斯|jarvis)$/i.test(a) &&
    (native || !/^(Safari|Google Chrome|Chrome|Arc|Firefox|Microsoft Edge|Brave Browser|Chromium|Opera|Vivaldi|Zen)( |$)/i.test(a)))
}
export function microphones(s, apps = []) {
  const names = s.local ? otherInputs(apps,s.native===true) : [];
  const now = Date.now();
  s.mics = new Map(names.map(a => [a, s.mics?.get(a) ?? Math.max(now, (s.addressed || 0) + 1)]));
  return { apps: [...s.mics.keys()], appsNew: [...s.mics.values()].some(at => at > (s.addressed || 0)) };
}

export const SYSTEM = `主人的电脑上开着语音助手“贾维斯”，麦克风一直在听。每次给你当时的情况和听到的一句话，你判断这句是不是对贾维斯说的。

是（回 1）：叫停、追问、反驳、纠正它，回答它刚问的，要它做事、换个讲法、换个话题，对它刚说的内容表态，跟它闲聊。
不是（回 0）：
- 跟旁边的人或电话里的人说话：约时间、吃饭、拿东西、寒暄、道谢、道别，哪怕带“你”；
- 说到贾维斯时用“它”“他”“这个东西”，或者在跟别人介绍、评价贾维斯；
- 用语音给别的软件（Claude、Codex、微信）口述：提改程序、改界面的要求，长长地描述一个毛病；
- 网课、视频、旁人的声音，念题，叹气，自言自语；
- 听岔的碎片，不成句，和正在聊的事完全接不上。
话是语音识别出来的，有错别字和同音字，按读音猜原话。英文同理。
只回一个数字，1 或 0，别的都不要写。`;

const cut = (text, n) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `…${t.slice(-n)}` : t;
};

export function question({ during, saying, asked, ago, text, recent = [], apps = [] }) {
  const lines = [];
  if (during === 'speaking') lines.push(`贾维斯正在说：“${cut(saying, 140)}”`);
  else if (during === 'thinking') lines.push('贾维斯正在想怎么答他刚问的那句，还没开口。');
  else if (saying) lines.push(`贾维斯${Number.isFinite(ago) && ago < 600 ? ` ${Math.max(1, Math.round(ago))} 秒前` : '早就'}说完了：“${cut(saying, 140)}”，现在安静地等他开口。`);
  if (asked) lines.push(`他上一句跟贾维斯说的是：“${cut(asked, 80)}”`);
  for (const r of recent) lines.push(`${Math.max(1, Math.round(r.ago))} 秒前还听到一句，不是跟贾维斯说的：“${cut(r.text, 60)}”`);
  if (apps.length) lines.push(`${apps.join('、')} 也在用麦克风。`);
  lines.push(`听到：“${cut(text, 220)}”`, `拿不准就回 ${during === 'speaking' ? 0 : 1}。`);
  return lines.join('\n');
}
