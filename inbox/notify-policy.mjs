/**
 * 打扰规则：什么消息要开口念、什么时候提醒。只有纯函数，通过 npm test 验证。
 */
export const QUIET_HOURS = [0, 8]; // 伦敦时间 0 点到 8 点不主动念消息，只记下来

const londonHour = (at) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(at));

// 原始通知只进本机收件箱。验证码等内容既不交给自动分析，也不在公共环境中播报。
export function sensitiveNotice(m) {
  return !!m.restricted || /验证码|动态(?:口令|码)|一次性密码|登录码|安全代码|重置密码|取件码|(?<![a-z])(?:otp|passcode|verification code|security code|one[- ]time (?:code|password)|sign[- ]in code|password reset)(?![a-z])/i
    .test([m.subject,m.text].filter(Boolean).join(' '));
}
export function withdrawn(m) {
  return /^(?:[“”"「」\w一-龥 ]{0,36})?(?:撤回了?一条消息|撤回了?一則訊息|recalled a message|deleted this message)[。.!]?\s*$/iu.test(String(m.text||'').trim());
}
export function audible(list,opts) {
  const result=[];
  for (const m of [...list].sort((a,b)=>a.at-b.at)) {
    if (withdrawn(m)) {
      // 无被撤回消息的 ID 时，宁可跳过此人的待播内容，不把撤回提示念出来。
      for (let i=result.length-1;i>=0;i--) if (!m.sender || result[i].sender===m.sender) result.splice(i,1);
    } else if (!sensitiveNotice(m) && shouldSpeak([m],opts)) result.push(m);
  }
  return result;
}

/**
 * 这批消息（同一个会话里刚到的几条）要不要念出来？
 * mode：people 私聊和 @你的 / all 群消息也念 / off 都不念
 * inUse：你这会儿正在用贾维斯
 *
 * 想换成自己的标准（比如某几个人半夜也要叫你），改这里就行。
 */
export function shouldSpeak(msgs, { mode = 'people', now = Date.now(), inUse = false } = {}) {
  if (mode === 'off' || !msgs.length) return false;
  const [first, last] = [msgs[0], msgs[msgs.length - 1]];
  if (first.kind === 'official' || msgs.some(m=>sensitiveNotice(m)||withdrawn(m))) return false;
  if (last.at-now>120000) return false;
  if (now - last.at > 10 * 60_000) return false; // 十分钟前的旧消息，不当新消息念
  const [from, to] = QUIET_HOURS;
  const hour = londonHour(now);
  if (hour >= from && hour < to && !inUse) return false;
  if (first.source === 'mail' && isBulkMail(first)) return false;
  if (first.kind === 'group' && mode !== 'all') return msgs.some((m) => m.mentioned);
  return true;
}

/** 群发、通知、营销类邮件：记下来，不念。 */
export function isBulkMail(m) {
  return /no-?reply|do-?not-?reply|newsletter|notification|marketing|mailer|updates?@|news@|info@|promo/i.test(m.address || '') || /unsubscribe|退订/i.test(m.text || '');
}

const cut = (s, n) => (s.length > n ? s.slice(0, n).replace(/[，,、\s]+$/, '') + '……后面的在屏幕上' : s);
const SOURCE = { wechat: '微信', mail: '邮件', teams: 'Teams', sms: '短信', feishu: '飞书' };

/** 念成什么样。 */
export function spokenMessage(msgs) {
  const last = msgs[msgs.length - 1];
  const where = SOURCE[last.source] || '';
  const say = (m) => cut(String(m.text || '').replace(/\[([^\]]{1,8})\]/g, '，$1，').replace(/https?:\/\/\S+/g, '一个链接').replace(/\s+/g, ' ').trim() || '没有文字', 60);
  if (last.source === 'mail') return `${last.sender}来了封邮件，${last.subject ? `标题是${cut(last.subject, 50)}` : say(last)}。`;
  if (last.kind === 'group') {
    const m = [...msgs].reverse().find((x) => x.mentioned) || last;
    const place = /[群组]$/.test(last.chat) ? `${last.chat}里` : `${last.chat}群里`;
    const text = say(m).replace(/^@\S{1,12}\s+/, ''); // “@用户”已经用“点名你”说过了
    return `${place}${m.sender || '有人'}${m.mentioned ? '点名你' : '说'}：${text}。`;
  }
  if (msgs.length === 1) return `${last.chat}${where}说：${say(last)}。`;
  if (msgs.reduce((a, m) => a + m.text.length, 0) <= 60) return `${last.chat}${where}说：${msgs.map((m) => m.text).join('，')}。`;
  return `${last.chat}发来 ${msgs.length} 条${where}，最后一条说：${say(last)}。`;
}

const MIN = 60_000;
const HOUR = 60 * MIN;

/** 某件有时间的事，应该在哪几个时刻提醒。 */
export function reminderTimes(f) {
  if (!f.due) return [];
  // 全天的事 due 记的是当天 0 点：前一天晚上八点、当天早上九点
  const all = f.all_day ? [f.due - 4 * HOUR, f.due + 9 * HOUR] : [f.due - 24 * HOUR, f.due - HOUR, f.due - 10 * MIN];
  const later = all.filter((t) => t > f.created_at);
  // 刚交代就快到点了（比如“五分钟后提醒我”）：到点那一刻提醒
  return later.length || f.all_day ? later : [Math.max(f.due, f.created_at)];
}

/** 现在该不该提醒这件事？该的话返回这次对应的时刻，不该返回 0。 */
export function reminderDue(f, now = Date.now()) {
  if (f.status !== 'open' || !f.due) return 0;
  const end = f.all_day ? f.due + 24 * HOUR : f.due + 6 * HOUR; // 电脑睡过去了：六小时内还补一声
  if (now > end) return 0;
  const hit = reminderTimes(f).filter((t) => t <= now && t > f.reminded_at).pop();
  return hit || 0;
}
