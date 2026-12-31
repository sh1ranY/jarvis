import {addressedToPerson} from './utterance-scope.mjs'
/**
 * 调出面板的两条路：
 *   1. 听到“把学习板调出来”这类话，本地规则立刻调（不等模型）：detectCards / parsePanelCommand
 *   2. 模型在回答里写 [[card:study]]，由 marks.mjs 挑出来
 *
 * 语音转写会把“板”听成“版/班/办”，“简报”听成“剪报”，规则按听写结果写，不按标准写法写。
 */
import {viewRequest,bankDestination,studyRepair} from './display-request.mjs'
import {restatedView} from './speech-frame.mjs'
export const CARD_TYPES = ['today', 'study', 'deadlines', 'attention', 'messages', 'board'];

const PANEL = '(?:面板|看板|板块|板子|板|版面|版块|版|班|办|卡片|卡|页面|界面)';
// “数据库、数据结构”是课程内容，不是“我的数据”
const DATA = '数据(?!库|结构|集|类型|流|源|模型|挖掘|表|包|手册)';
const SHOW = '(?:调(?:出来|出|取|一下|给|个)?|打开|显示|展示|弹(?:出来|出)?|拿出来|拉出来|放(?:出来|到屏幕|屏幕)|给我(?:看|调|开)|看(?:一下|一看|看|下)?|来(?:个|一下)?|切到|show|open)';

// 说了具体哪一块，就调那一块
const TOPIC_RULES = [
  ['study', new RegExp(`(学习${PANEL}|练习库|正确率|错题|薄弱|弱项|刷题|题库|复习(进度|情况|得怎么样)|学习(数据|情况|进度)|学得怎么样|哪(门|科).{0,8}(差|弱|危险|该先|最该|要补|先补))`, 'i')],
  ['deadlines', new RegExp(`(截止|ddl|deadline|还(有|剩)(几|多少)天|什么时候考|哪天考|考期|考试(安排|时间)|倒计时|日程${PANEL}?|待办|(要|该|得)交(什么|哪些|啥|的)|有什么要交|接下来.{0,6}(要|有|该)(交|做|考)|接下来${PANEL}|最近.{0,4}(要交|要考)|(明天|后天|这周|下周).{0,8}(有什么|要做什么|要干什么|什么事|啥事|安排))`, 'i')],
  ['attention', new RegExp(`(时间.{0,4}(去哪|花在|去向|用在)|注意力|精力.{0,4}(去哪|花在)|这(周|几天|两周|段时间).{0,6}(干|做|忙)(了)?(什么|啥|些什么))`, 'i')],
  ['today', new RegExp(`(今天.{0,8}(先做|做什么|干什么|干啥|安排|重点|该做)|(今天|今日)的?${PANEL}|现在.{0,4}(该|应该).{0,4}(做|干)|先做哪|我(现在)?(状态|情况)怎么样|现在是个?什么情况)`, 'i')],
];

// 要看“全部”：完整数据板
const BOARD_RE = new RegExp(
  `((数据|信息|总|综合|全部|完整的?|个人|我的)(数据)?${PANEL}|仪表盘|仪表板|大盘|大屏|dashboard|总览|全局(数据|情况)|整体(情况|状态)|(全部|所有|完整)的?${DATA})`,
  'i'
);
const SHOW_DATA_RE = new RegExp(`${SHOW}.{0,8}${DATA}|(我|那个|这个)的?${DATA}.{0,6}${SHOW}`, 'i');

// 只有整句、明确的本机面板指令才走这条路。不得从转述、否定、
// 复合请求或对别人的吩咐中摘出“打开”执行。普通内容匹配仍走 detectCards。
const panelObject = '(?:(?:我|你|这边|我们)的|我(?=这|那))?(?:这|那)?(?:个|块|张)?(?:数据'+PANEL+'|学习'+PANEL+'|(?:今天|今日)的?学习[板版]|仪表盘|仪表板|dashboard|总览面板|今日面板|今天的?面板|待办面板|注意力面板)';
const panelVerb = '(?:看一下|打开|调出(?:来)?|显示|展示|切到|调取|拉出来|弹出来|给我看(?:看)?)';
const panelPrefix = /^(?:嗯|哦|呃|那个|然后|就是|好[的吧]?|那|再|现在|我(?:想要?|要)(?=看一下)|麻烦你?|请你?|你|能不能|可不可以|能|可以|先|帮我|给我(?!看)|一下|就|顺便|来){0,8}/;
const onlyPanel = new RegExp('^(?:'+panelVerb+'(?:一下|下)?'+panelObject+'|(?:把|将)?'+panelObject+'(?:给我|帮我|先|再)?'+panelVerb+')(?:一下|下|给我看看?|让我看看?|我看(?:看|一下)|好吗|可以吗|行吗|吧|啊|呀|嘛|呗|吗|谢谢){0,3}$');
// 显式指令和回答随附的卡片走不同路径。两处都尊重“不显示”和被引用的指令。
// 完整的替代对象（数据盘、数据表等）不能被 SHOW_DATA_RE 截短成“数据”。
const panelAction=/(?:打开|调出|显示|展示|看|给我开|弹出|切到|收起|关掉|关闭|关上|隐藏|拉出来|发给|发出去)/;
const panelRef=/(?:数据|学习[板版班办]|仪表[板盘]|看板|面板|卡片|维基|wiki|dashboard)/i;
const deniedAction=/(?:不要|不用|不必|不准|不许|不能|不想|不需要|不让|不希望|不可以|先?别|没有?|暂缓|禁止|取消|勿).{0,18}(?:开|调|显示|展示|看|弹|切到|收起|关|隐藏|拉出来)/;
function unrequested(text) {
  const t=String(text||'').normalize('NFKC').replace(/\s/g,'');
  // The negative in “数据没看完，把数据板打开” describes the
  // reading, not the requested action. Keep every other veto intact.
  if(viewRequest(text)==='board')return false;
  const clean=t.replace(/能不能|可不可以|能否/g,'')
    .replace(/^(?:(?:手头|今天|我)的?)?(?:数据|统计|进度)(?:还)?没看[全完][，,]?(?=(?:再|请|帮我|先|直接){0,3}(?:把数据[板版]|打开数据[板版]))/,'');
  return deniedAction.test(clean) || /^(?:[“「『"‘]|(?:他|她|别人|有人|刚才[他她我])(?:刚才)?(?:说|问|叫|让)|[小老][\u4e00-\u9fff][，,]?你)/.test(t)
    || /(?:为什么|为何|怎么)(?:还|又|没|不能|不|自动|会|自己){1,4}(?:开|打开|弹|关|收起)/.test(t);
}
// “版”可指面板，也可以是软件发行版。卡片回退和收起指令共用此判断。
const editionRef=/(?:学习|数据)版(?:本|号|权|的?(?:协议|说明|软件|安装包|文件|程序|客户端))|(?:软件|应用|程序|产品|客户端|app)(?:的)?(?:学习|数据)版/i;
export function blockCardDisplay(text) {
  const t=String(text||'').normalize('NFKC').replace(/\s/g,'');
  if(editionRef.test(t)||addressedToPerson(t))return true;
  if(t.includes('学习')&&(viewRequest(t)==='home'||studyRepair(t)))return true;
  if(t.includes('题库') && (bankDestination(t)||viewRequest(t)==='bank'||
    /(?:学习|数据库|软件工程|信号与系统|课程).{0,12}题库/.test(t)&&/(?:打开|调出|切到|进入|点开|要开|开学习|(?:想|准备|打算|开始)刷题|不对.{0,9}题库)/.test(t)))return true;
  return panelRef.test(t) && panelAction.test(t) && (unrequested(t)
    || /数据(?:盘|表|包|本|库|文件|结构|集|源|线|手册)/.test(t) && !/(?:数据[板版]|仪表盘|面板)/.test(t)
    || /(?:转发|发给|发出去|发送|删除|清空|上传|发布)/.test(t));
}
export function parsePanelCommand(text, cfg={}) {
  if(blockCardDisplay(text))return null;
  const compact=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');
  let t=compact(text);
  if(!t || t.length>48)return null;
  const main=compact(cfg.assistantName)||'贾维斯';
  const names=[main,compact(cfg.wakePhrase),...(/^(贾维斯|jarvis)$/.test(main)?['贾维斯','jarvis','heyjarvis']:[])].filter(n=>n.length>1);
  for(const lead of [t,t.replace(/^(?:嗨|嘿|你好|喂|嗨喽|hi|hey)/,'')]){
    const call=names.find(n=>lead.startsWith(n));
    if(call){
      // 紧跟已配置的名字，且后面仍须是完整的“把…打开”等指令。
      t=lead.slice(call.length).replace(/^尼(?=把)/,'你');
      break;
    }
  }
  if(viewRequest(text)==='board')return 'board';
  const framed=restatedView(t);
  if(framed && /数据[板版]/.test(framed))t=framed;
  // Require a complete panel instruction. A purpose clause alone never
  // requests action and cannot grant authority to an unrelated suffix.
  if(/^(?:我(?:想|想要|要|得|的)?(?:瞄一?眼|看一?下|核对|看看|查一?下)(?:最近的?|几项|一下|这些|几个)?(?:统计汇总|数据汇总|指标|数据|统计))?(?:麻烦你?|请你?|你|帮我|给我|先){0,3}(?:把|将)(?:那个|我的|这个)?数据[板版](?:给我|帮我)?(?:切出来|摆到屏幕上|放到屏幕上|放出来|摆出来)(?:给我(?:看看|瞅瞅|看一眼))?(?:呗|吧|啊|啦)?$/.test(t))return 'board'
  // "屏幕" is the output surface here, not a request to inspect the desktop.
  if(/^(?:(?:我想|我准备|我要)(?:先|再)?(?:核对|对一?遍|看一?眼|看下)(?:手头|今天|这周)?(?:各项|一下|全部)?(?:指标|数据|进度)|(?:桌面|窗口|屏幕)(?:空着|太小了?)(?:不方便|不好)(?:看|核对)(?:整体|当前|全部)?(?:状态|情况|数据))?(?:麻烦你?|请你?|你|帮我|给我|先){0,3}(?:把|将)(?:那个|我的|这个)?数据[板版](?:给我|帮我|直接|先)?(?:(?:切到|放到|调到|摆到)(?:屏幕|桌面)上)?(?:亮出来|展出来|显示出来|展示出来|摆出来|展示一下|(?:展示|显示)在(?:我的)?屏幕上)(?:呗|吧|啊|啦)?$/.test(t))return 'board'
  const request=t.replace(panelPrefix,'');
  if(!onlyPanel.test(request))return null;
  return detectCards(request)[0] || null;
}

export function detectCards(text) {
  if(blockCardDisplay(text))return [];
  if (parseAnalyticsCommand(text)) return ['board'];
  const t = String(text || '');
  const topics = TOPIC_RULES.filter(([, re]) => re.test(t)).map(([type]) => type);
  // “把今天的学习板调出来”说的是学习板，不用再叠一张“今天”
  if (topics.includes('study') && new RegExp(`学习${PANEL}`).test(t)) return ['study'];
  if (BOARD_RE.test(t) && !topics.length) return ['board'];
  if (!topics.length && SHOW_DATA_RE.test(t)) return ['board'];
  return topics.slice(0, 2);
}

/** “把数据板关掉”“卡片都收起来”。返回要关的类型，'all' 是全部；不是这类话返回 null。 */
export function parseCloseCommand(text) {
  if(unrequested(text)||blockCardDisplay(text))return null;
  const t = String(text || '').replace(/[，。！？,.!?\s]/g, '');
  if (t.length > 16) return null;
  if (!/(关掉|关了|关上|关闭|收起来|收起|收了|收掉|隐藏|不看了|拿掉)/.test(t)) return null;
  if (/数据分析/.test(t)) return 'board';
  if (/数据|总/.test(t) && new RegExp(PANEL).test(t)) return 'board';
  if (/学习/.test(t)) return 'study';
  if (/今天|今日/.test(t)) return 'today';
  if (/接下来|日程|待办/.test(t)) return 'deadlines';
  if (/注意力/.test(t)) return 'attention';
  if (/消息|微信|邮件/.test(t)) return 'messages';
  if (new RegExp(PANEL).test(t) || /^(把)?(它|这个|这些|全部|都)?(关掉|关了|收起来|收起)(吧)?$/.test(t)) return 'all';
  return null;
}

// Only explicit lookups. “讲讲数据库里的死锁” should still be a teaching turn.
export function parseAnalyticsCommand(text) {
  if(blockCardDisplay(text))return null;
  const q = String(text || '').normalize('NFKC').trim().replace(/[。！？!?,，\s]+$/,'')
    .replace(/^(?:嗯[，,\s]*)?(?:请问|请|帮我|给我|麻烦你|我想|我要)*\s*/,'').replace(/(?:吧|呢|啊)$/,'').trim();
  const compact = q.replace(/[\s，,]/g,'');
  if (String(text).replace(/\s/g,'').length <= 30 && !/改|写|更新|编辑|删除|新建|生成|制作|不看|别开|(?:不要|别|不想)打开|讲讲|是什么|进度|做数据分析/.test(compact)
      && /打开|调出|看|弹出|进入?|切到|显示|展示|wiki里都有什么/i.test(compact)) {
    // “维基”常被听成“危机、微机”。只有紧挨着“我的、把、打开”、后面又是动作时才算。
    if (/^(?:打开|调出|看看?|切到|进入)(?:一下)?(?:我的)?知识库的?(?:危机|微机|维基|wiki)(?:页面|目录)?$/i.test(compact))return {view:'wiki'};
    if (/wiki|维基|知识库那个页面|(?:我的|把|打开|看看?|调出)(?:危机|微机|威基)(?=打开|页|目录|给我|调|看|$)/i.test(compact)) {
      const name = compact.match(/^(?:把|打开|调出|看看?|切到|进入?)?(?:我的)?(.+?)(?:那页|这页|的)(?:wiki|维基)/i)?.[1]
        || compact.match(/(?:wiki|维基)(?:里的|里|的)?(.+?)(?:那|这)页/i)?.[1];
      return name && name !== '我' ? {view:'wiki',name} : {view:'wiki'};
    }
    if (/数据分析/.test(compact) && !/报告|课件|资料|文件|讲义|笔记/.test(compact)) return {view:'overview'};
  }
  if (/^我?最近(?:都|主要)?在忙(?:什么|啥)(?:方向|项目)?$/.test(q)) return {view:'recent'};
  const count = /^(?:查一下|看看|看一下|请问)?(.{1,80}?)(?:的资料有多少|(?:一共|总共)?有(?:多少|几)(?:份|个)?(?:资料|文件|文档))$/i.exec(q);
  if (count) {
    const name = count[1].replace(/(?:这门课|这个项目|项目里|里面|的)?\s*$/,'').trim()
      .replace(/^([A-Z]{2,6})[\s-]*([〇零一二三四五六七八九\d]{3,4})$/i,(_,prefix,n)=>prefix.toUpperCase()+n.replace(/[〇零一二三四五六七八九]/g,d=>d==='〇'?0:'零一二三四五六七八九'.indexOf(d)));
    const aliases={'201':'CSCI201','207':'CSCI207','270':'ENGR270','281':'ENGR281',软工:'CSCI201',软件工程:'CSCI201',数据库:'CSCI207',信号:'ENGR270',信号与系统:'ENGR270',电子实践:'ENGR281'};
    if (name) return {view:'course',name:Object.hasOwn(aliases,name)?aliases[name]:name};
  }
  const explicit=/星图|数据分析/.test(q);
  if (!explicit && !(/都|全部|所有|哪些/.test(q) && /[找列圈标]出/.test(q))) return null;
  const filter=q.replace(/(?:在|从)?(?:资料)?(?:星图|数据分析)(?:里|中|上)?/g,'').replace(/都|全部|所有|哪些/g,'').trim();
  const find = /^(?:把|调出|[找列圈标]出来?|打开|找一下|查一下|显示|筛选)?(?:讲|关于|包含|涉及)?(.{1,60}?)的(课件|讲义|笔记|资料|文件|PDF|PPTX?|Word|Markdown|HTML)(?:都|全部|给我)*(?:调出来|[找列圈标]出来?|打开|拿出来|给我看)?$/i.exec(filter);
  if (find) {
    const kind = {讲义:'课件',文件:'资料',pptx:'PPT',ppt:'PPT',pdf:'PDF',html:'HTML',word:'Word',markdown:'Markdown'}[find[2].toLowerCase()] || find[2];
    return {view:'filter',term:find[1].trim(),kind};
  }
  return null;
}
