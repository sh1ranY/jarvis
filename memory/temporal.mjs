/**
 * Temporal query understanding for Jarvis memory (Europe/London calendar).
 * Parses relative / explicit Chinese + English dates ("昨天", "前天", "最近3天", "本周",
 * "12月24号", "2026-12-24", "yesterday") and decides whether the query is an
 * ACTIVITY-TIMELINE question ("我昨天干什么了") rather than a topical lookup.
 */

const CN_NUM = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

export function cnToInt(s) {
  if (!s) return NaN;
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.length === 1) return CN_NUM[s] ?? NaN;
  if (s.startsWith('十')) return 10 + (CN_NUM[s[1]] ?? NaN);
  if (s.endsWith('十')) return (CN_NUM[s[0]] ?? NaN) * 10;
  if (s.length === 3 && s[1] === '十') return (CN_NUM[s[0]] ?? NaN) * 10 + (CN_NUM[s[2]] ?? NaN);
  return NaN;
}

const number = '(?:\\d{1,3}|[零〇一二两三四五六七八九十]{1,3})';
const NUM = '('+number+')';

export function londonDateString(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function weekdayIndex(dateStr) {
  // Monday=0 … Sunday=6
  const [y, m, d] = dateStr.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (wd + 6) % 7;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// Words that signal "tell me what happened / what I did" (as opposed to a topical lookup of a dated fact)
const ACTIVITY_INTENT_RE =
  /干(?:了)?(?:什么|啥|嘛)|做(?:了|过)|聊(?:了|过|的)|说(?:了|过)|讲(?:了|过)|写(?:了|过)|忙|讨论|发生|记录|完成|进展|学(?:了|过)|看(?:了|过)|用(?:了|过)|问(?:了|过)|商量|安排|折腾|搞(?:了|过)|推进|动(?:了|过)|干嘛|在干|做什么|做啥|活动|回顾|复盘|总结|汇总|summar|recap|what did i|what have i|did i|talked|discuss|work(?:ed)? on/i;

const FILLER_STRIP_RE =
  /帮我|给我|告诉我|请问|请|麻烦|查一下|查查|查|看看|看下|说说|讲讲|回忆一下|回忆|想想|我|你|咱们|我们|的|了|吗|呢|吧|啊|呀|都|还有|一下|干什么|干啥|干嘛|做了什么|做了啥|做了|做过|做什么|做啥|聊了什么|聊了啥|聊了|聊过|聊什么|说了什么|说了|说过|讲了|写了什么|写了|忙了什么|忙什么|忙了|忙|讨论了什么|讨论了|讨论|发生了什么|发生了|发生|什么|哪些|有什么|有哪些|记录|进展|完成了什么|完成|学了什么|学了|活动|总结|汇总|回顾|复盘|在|是|and|the|what|did|i|do|about|me|my/gi;

export const latestRE = /最近的?一[次封]|上一次|上次|最后一[次封]|最新一封|最新的邮件/;
const holidays = {圣诞节:'12-25',平安夜:'12-24',元旦:'01-01',万圣节:'10-31',国庆:'10-01',暑假:'06-15'};
const monthStart = (y,m) => new Date(Date.UTC(y,m-1,1)).toISOString().slice(0,10);

// Keep the matched span for topic extraction and distinguish unknown dates from future ones.
export function calendarRange(q,today) {
  q=q.replace(/基本周期/g,' ');
  const [year,month]=today.split('-').map(Number);
  const ahead=/要|会|将|截止|考试|期末|deadline|ddl|之前交|安排在/i.test(q);
  const future={future:true}, unclear={unclear:true,start:addDays(today,-13),end:today,label:'最近两周'};
  if (/(?<!一)下+个?(?:周|星期|礼拜|月)|明天|后天|明年/.test(q)) return future;
  if (latestRE.test(q)) return {latest:true};
  let m;
  function range(start,end=start,kind=start===end?'relative':'range') {
    if (!Number.isFinite(Date.parse(start)) || addDays(start,0)!==start) return unclear;
    if (start>today) return future;
    return {start,end:end>today?today:end,label:m[0],kind,eveningOnly:/昨晚|昨夜|今晚|晚上|晚间/.test(q)};
  }
  function explicit(y,mo,d,fixed=false) {
    if (!(mo>=1 && mo<=12 && d>=1 && d<=31)) return unclear;
    for (let i=0;i<9;i++) {
      const date=(y-i)+'-'+pad(mo)+'-'+pad(d);
      if (addDays(date,0)===date && (date<=today || ahead || fixed)) return range(date,date,'explicit');
      if (fixed) break;
    }
    return unclear;
  }
  if ((m=q.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/)))
    return explicit(+m[1],+m[2],+m[3],true);
  if ((m=q.match(new RegExp('(去年|今年)?'+NUM+'\\s*月\\s*'+NUM+'\\s*[日号]?'))))
    return explicit(year-Number(m[1]==='去年'),cnToInt(m[2]),cnToInt(m[3]),!!m[1]);
  if ((m=q.match(/(?<![\d.\/])([01]?\d)[.\/](\d{1,2})(?!\d|\s*(?:分|节))/)) &&
      (!m.index || /^(那天|当天|上午|下午|晚上|我|谁|有)/.test(q.slice(m.index+m[0].length))))
    return explicit(year,+m[1],+m[2]);
  if ((m=q.match(new RegExp('(?<!管家|第|[\\d零〇一二两三四五六七八九十])'+NUM+'\\s*号(?!\\s*(?:活|线|楼|方案|字体))')))) {
    const day=cnToInt(m[1]);
    for (let i=0;i<3 && day>=1 && day<=31;i++) {
      const first=monthStart(year,month-i),date=addDays(first,day-1);
      if (date.slice(0,7)===first.slice(0,7) && (date<=today || ahead)) return range(date,date,'explicit');
    }
    return unclear;
  }
  const mon=addDays(today,-weekdayIndex(today));
  if ((m=q.match(new RegExp('(?:最近|过去|近|这)\\s*('+number+'|半)\\s*个?(天|日|周|星期|礼拜|月|年)(?:内|里)?')))) {
    const n=(m[1]==='半' ? 0.5 : cnToInt(m[1]))*({天:1,日:1,月:30,年:360}[m[2]]||7);
    return n>=1 && n<=366 ? range(addDays(today,1-n),today,'range') : unclear;
  }
  if ((m=q.match(new RegExp('('+number+'|半)\\s*个?(天|周|星期|礼拜|月)前')))) {
    const n=m[1]==='半' ? 0.5 : cnToInt(m[1]);
    if (!Number.isFinite(n)) return unclear;
    if (m[2]==='天') return range(addDays(today,-n));
    if (m[2]!=='月') return range(addDays(mon,-7*n),addDays(mon,6-7*n));
    if (n===0.5) return range(addDays(today,-18),addDays(today,-12));
    const last=addDays(monthStart(year,month-n+1),-1);
    const center=last.slice(0,8)+pad(Math.min(+today.slice(-2),+last.slice(-2)));
    return range(addDays(center,-7),addDays(center,7));
  }
  if ((m=q.match(/(上上|上|本|这一|这)?个?(?:星期|礼拜|周)(?!期(?!末|中)|长|波|频率)([一二三四五六七日天末1-7])?|\b(last|this) week\b/i)) && (m[1]||m[2]||m[3])) {
    const offset=m[1]==='上上'?14:m[1]==='上'||m[3]?.toLowerCase()==='last'?7:0;
    const first=addDays(mon,-offset);
    if (!m[2]) return range(first,addDays(first,6));
    const day={末:6,日:7,天:7}[m[2]]||cnToInt(m[2]);
    let date=addDays(first,day-1);
    if (date>today && !ahead) date=addDays(date,-7);
    return range(date,m[2]==='末'?addDays(date,1):date);
  }
  if ((m=q.match(/大前天|前天|昨天|昨日|昨晚|昨夜|今天(?!线|窗|然|气层)|今日|今晚|今早|今晨|当天|\bthe day before yesterday\b|\byesterday\b|\btoday\b/i)))
    return range(addDays(today,/大前天/.test(m[0])?-3:/前天|before/i.test(m[0])?-2:/昨|yesterday/i.test(m[0])?-1:0));
  if ((m=q.match(/(去年|今年)?(圣诞节|平安夜|元旦|万圣节|国庆节?|暑假)/))) {
    const name=m[2].replace('国庆节','国庆'),md=holidays[name];
    const y=year-Number(m[1]==='去年'||(!m[1]&&!ahead && year+'-'+md>today));
    return range(y+'-'+md,y+'-'+({国庆:'10-07',暑假:'09-15'}[name]||md));
  }
  if ((m=q.match(new RegExp('(?:(去年|今年)?'+NUM+'\\s*月(?!天)份?|(上|这|本)个?月|月(?=[初中底]))([初中底])?')))) {
    let y=year-Number(m[1]==='去年'),mo=m[2]?cnToInt(m[2]):month-Number(m[3]==='上');
    if (m[2] && !(mo>=1 && mo<=12)) return unclear;
    const part={初:0,中:10,底:20}[m[4]]||0;
    if (!m[1]&&!m[3]&&!ahead && addDays(monthStart(y,mo),part)>today) {
      if (m[2]) y--; else mo--;
    }
    const first=monthStart(y,mo);
    return range(addDays(first,part),m[4] && part<20?addDays(first,part+9):addDays(monthStart(y,mo+1),-1));
  }
  if ((m=q.match(/去年|今年/))) return m[0]==='去年'?range((year-1)+'-01-01',(year-1)+'-12-31'):range(year+'-01-01',today);
  if ((m=q.match(/前两天|前二天|前2天|前几天|前阵子|前段时间|这阵子|这几天|近几天|近来|近期|最近(?!邻|点|距离)/))) {
    const n=/阵子|段时间/.test(m[0])?30:m[0]==='前几天'?7:3;
    return range(addDays(today,1-n),today);
  }
  return /月|号|周|星期|礼拜|前|那天|\d+日|\d+[./]\d+/.test(q)?unclear:null;
}

export function parseTemporalQuery(rawQuery,opts={}) {
  const q=String(rawQuery||'').normalize('NFC').trim();
  const r=calendarRange(q,opts.today||londonDateString(opts.now));
  if (!r && opts.mail && /刚才/.test(q)) {
    const now=Number(opts.now??Date.now()),bounds=[now-7200000,now+60000];
    return {label:'刚才',startDate:londonDateString(bounds[0]),endDate:londonDateString(now),bounds};
  }
  if (!r?.start || r.unclear) return null;
  const {start,end,label,kind,eveningOnly}=r;
  const dates=[];
  for (let d=start;d<=end;d=addDays(d,1)) dates.push(d);
  const intent=ACTIVITY_INTENT_RE.test(q);
  const topic=q.replace(label,' ').replace(/上午|早上|下午|晚上|晚间|(?:和|跟|让|问|找|叫)\s*(?:Codex|Claude|Gemini|Antigravity|cloud|AI|贾维斯)|主要|大概|大致|到底|究竟|具体|整体|平时|那天|这天|那几天|哪些事|什么事|事情/gi,' ')
    .replace(FILLER_STRIP_RE,' ').replace(/[?？!！,，.。;；:：、"'“”‘’()（）\s]+/g,' ').trim();
  const isTopical=(topic.match(/[\u3400-\u9FFF]/g)||[]).length>=2 || /[A-Za-z0-9][A-Za-z0-9_.-]+/.test(topic);
  return {label,startDate:start,endDate:end,dates,eveningOnly,kind,intent,topicText:topic,isTopical};
}
