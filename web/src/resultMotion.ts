import {sampleFor,samples} from './sampleRequests.ts';
import type { Card, MessagesCard } from './types';

// 入口是已经通过权限检查的结构化卡片。局部匹配只决定如何展示，绝不发命令、查询或打开窗口。
type Shape = 'messages' | 'references' | 'today' | 'deadlines' | 'study' | 'attention' | 'task' | 'board';
export type Cue = { type: Shape; changed?: number[] };
type Delivery = { skip?: true; cue?: Cue };
type Frame = { card: Card; refresh?: boolean; turn?: string };

const signals: Record<Shape, RegExp> = {
  messages: /微信|消息|邮件|收件箱|群聊|通知|谁.*(?:找|联系|发|@)|私聊|未读|来信|几个人/,
  references: /找|搜索|查(?:一?下|看|找)|资料|来源|出处|原文|在哪|哪一?[页份讲]|讲义|课件|文件|论文|笔记|邮件|题库|整卷|考试卷|知识库|向量|切分|索引|wiki|pdf|ppt|(?:sys|net|hci)\s?\d/i,
  today: /今天|今日|先做|先补|先学|状态|现在.*(?:做|干)|简报|复习安排/,
  deadlines: /什么时候|哪天|考试|几天|多久|要[交考]|要做|安排|倒计时|截止|待办|接下来|日程|提醒|deadline|ddl/i,
  study: /学[习得]|做题|刷题|复习|做了.?题|题库|练习|正确率|薄弱|弱项|哪[门科]|错题|要补|先补/,
  attention: /注意力|精力|时间.*(?:花|哪|用)|最近.*忙|这(?:周|几天|两周|段时间).*(?:干|做|忙)/,
  task: /任务|手头的活|进度|进展|做完|派给|交给|让.{0,6}(帮|去)|codex|claude|antigravity/i,
  board: /数据[板版]|面板|看板|资料库|数据分析|仪表|总览|dashboard|星图|可视化|向量|收录|同步|索引/i,
};

const negative = /(?:不用|不要|不必|取消|别|别再|先不|不想|禁止|无需).{0,10}(?:打[开開]|展[开示]|弹|显[示出]|给我看|看|查|调出|放|读|找|汇总|统计)|(?:关掉|关上|关闭|收起|合上|退下)|^(?:算了|停[下止]?|闭嘴)/;
const mention = /(?:是什么|什么是|什么意思|怎么(?:做出来|接入|接进|接上|实现|开发|设计|制作)|这个词|这句话|举个例子|假设|假如|比如说|关键词|如果我说|我没让你)/;
const clean = (s:string) => s.replace(/[\s，。！？、,.!?“”‘’]/g, '').slice(0, 400);
export function asksFor(type: string, request: string) {
  const sample=sampleFor(request);
  if (sample) return samples[sample].type===type;
  const text = clean(request);
  if (!Object.hasOwn(signals,type) || !text || negative.test(text)) return false;
  if (/如果我说|举个例子|假设|假如|比如说|我没让你|(?:消息|通知|微信).{0,8}(?:机制|原理|协议|怎么接)/.test(text)) return false;
  if (mention.test(text) && !/(?:帮我找|查一下|看一下|看看|从.{0,10}(?:讲义|文件|课件|资料|原文))/.test(text)) return false;
  // “微信怎么接入”与“微信有谁找我”不同，讨论功能本身不展示私人数据。
  if (type==='messages' && /怎么|为什么|能不能|可不可以/.test(text)
    && !/谁|几[个人条封]|多少|哪些|什么消息|查一下|汇总|总结|看看|打开|显示/.test(text)) return false;
  return signals[type as Shape].test(text);
}

const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number)>=0;
export function completeCounts(c: Pick<MessagesCard,'people'|'groups'|'total'>) {
  return count(c.people) && count(c.groups) && count(c.total) && c.people + c.groups <= c.total;
}
const array = (a:unknown): any[] => Array.isArray(a) ? a : [];
// 不让半包顶掉上一张可用的结果。保留已有的空状态和缺数据文案。
export function presentable(card:Card) {
  const c=card as Record<string,any>;
  const rows=(x:unknown)=>Array.isArray(x) && x.every(r=>r && typeof r==='object');
  const exams=()=>rows(c.exams) && c.exams.every((e:any)=>e.course && count(e.daysLeft));
  switch(card.type) {
    case 'messages':
      return completeCounts(c as MessagesCard) && rows(c.chats)
        && c.chats.every((r:any)=>count(r.n) && rows(r.items));
    case 'references':
      return rows(c.items) && c.items.some((r:any)=>typeof r.title==='string' && r.title);
    case 'study': return rows(c.courses);
    case 'today': return exams();
    case 'deadlines': return exams() && rows(c.upcoming) && rows(c.overdue);
    case 'attention': return rows(c.days) && rows(c.byProject) && count(c.total);
    case 'task': return rows(c.jobs) && c.jobs.every((j:any)=>rows(j.changed));
    default: return true;
  }
}
// 只保留与呈现有关的数值和不透明 ID，不复制通知、文件名、摘录、问题或回答到本地存储。
function values(card:Card): (string|number)[] {
  const c=card as Record<string,any>;
  switch (card.type) {
    case 'messages':
      return completeCounts(c as MessagesCard) && c.total>0 && c.people+c.groups>0 ? [c.people,c.groups,c.total,c.scope??'',c.sent??'',c.received??''] : [];
    case 'references':
      return array(c.items).filter(i=>i?.title && (i.id || i.page)).slice(0,12).map(i=>i.id || i.page);
    case 'study':
      return array(c.courses).filter(r=>count(r?.attempts) && r.attempts>=5 && Number.isFinite(r.accuracy)
        && r.accuracy>=0 && r.accuracy<=100).flatMap(r=>[r.course,r.attempts,r.accuracy]);
    case 'today':
    case 'deadlines':
      return array(c.exams).filter(r=>r?.course && count(r.daysLeft)).map(r=>r.course+'@'+r.daysLeft).slice(0,3);
    case 'attention':
      return count(c.total) && c.total>0 ? array(c.byProject).slice(0,8).filter(r=>count(r?.n) && r.n>0).map(r=>r.n) : [];
    case 'task':
      return array(c.jobs).filter(j=>j?.id && j.state).map(j=>j.id+'@'+j.state);
    case 'board':
      return !c.library?.error && count(c.library?.files) && c.library.files>0 ?
        [c.library.files,c.library.chunks,c.library.vectorChunks].filter(count) : [];
    default: return [];
  }
}

// 每个窗口仅保存本轮和每种模板上次的少量元数据。重绘、模型补交引用和后台刷新均不重播。
export class ResultFlow {
  private turn?: string;
  private allowed = new Set<string>();
  private manual = new Set<string>();
  private closed = new Set<string>();
  private played = false;
  private previous = new Map<string,{ at:number; values:(string|number)[] }>();

  begin(turn:string, text:string) {
    if (!turn || turn===this.turn) return;
    this.turn=turn;
    this.allowed=new Set(Object.keys(signals).filter(type=>asksFor(type,text)));
    this.played=false;
    this.closed.clear();
  }
  cancel(turn?:string) {
    if (turn && turn!==this.turn) return false;
    this.turn=undefined;
    this.allowed.clear();
    this.closed.clear();
    this.played=true;
    if (!turn) this.manual.clear();
    return true;
  }
  request(type:string) { this.manual.add(type); }
  requested(type:string) { return this.manual.has(type); }
  close(type:string) {
    this.manual.delete(type);
    if (this.turn) this.closed.add(type);
  }
  accept({card,turn,refresh}:Frame, active=true, now=Date.now()): Delivery {
    const type=card.type;
    if (!presentable(card)) return {skip:true};
    // 主动简报带 say_，按钮和本机开板不带 turn。它们与常规对话的有效期不同。
    if (turn && !turn.startsWith('say_') && (turn!==this.turn || this.closed.has(type))) return {skip:true};
    if (refresh || turn?.startsWith('say_')) return {};
    const clicked=!turn && this.manual.delete(type);
    if (!clicked && (!this.turn || this.played || !this.allowed.has(type))) return {};
    if (!active || !Object.hasOwn(signals,type)) return {};
    const next=values(card);
    if (!next.length) return {};
    const last=this.previous.get(type);
    const fresh=last && now-last.at < (type==='today'||type==='deadlines' ? 24*3600_000 : 90_000);
    const changed=next.flatMap((v,k)=>v!==last?.values[k] ? [k] : []);
    if (!clicked) this.played=true;
    if (fresh && !changed.length && next.length===last.values.length) return {};
    this.previous.set(type,{at:now,values:next});
    return {cue:{type:type as Shape,changed:fresh && type==='messages' ? changed : undefined}};
  }
}
