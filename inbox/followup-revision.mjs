// A possible change is a cue to check the conversation, never authority to
// change, cancel, or replace an event. No free text leaves this matcher.
import {sensitiveNotice,withdrawn} from './notify-policy.mjs';

const plain=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}·]+/gu,'');
const generic=/^(?:今天|明天|后天|下周|我们|大家|本次|本周|下次|本场|小组|课程|项目|实验室|社团|学校|学院|线下|线上|周末|参加|出席|下午|上午|晚上|举办|召开|工作|学生|学习|集体|全体|定期|春季|秋季|年度|原定|预定|这个|那个|例行|周会|活动|会议|实验|开会|培训|例会|讲座|比赛|研讨会|讨论会|工作坊|沙龙|小组会|集会|聚会|演出|安排|见面|面试|讨论|汇报|展览|课件|测试|时间|会议室|组会){1,8}$/;
function eventTitle(what){
 const text=String(what||'').normalize('NFKC').trim();
 if(!text||text.length>80)return '';
 // A compact subject may be embedded in a longer item containing a room
 // number and time. Use anchored titles only. No fuzzy or substring match
 // against the original event's other words such as the venue or weekday.
 const book=text.match(/[《「【]([^》」】]{4,26})[》」】]/)?.[1];
 const tail=text.match(/.*(?:参加|出席|参与|准时前往|主持|报名|观看|听取|走访|加入|体验一下|去听|去看|去上|举办|组织|召开|进行)(.{4,40})$/)?.[1]||
   text.match(/(?:点半?|分|\d{1,2}:\d\d|上午|下午|晚上|礼堂|报告厅|教室|讲堂)(?:去)?(?:听|观看|看|学|参加|出席|参与)(.{4,26})$/)?.[1]||
   text.match(/(?:[零一二三四五六七八九十百\d楼室厅])上([一-龥]{3,14}课)$/)?.[1];
 const core=(book||tail||text).replace(/^(?:记得|需要|准备|请|去|要|前往|准时|到场|明天|今天|本周|到时候|约好|提醒我|一起|下周){0,5}/,'');
 const name=plain(core.split(/[,，。；;（(]|(?:记得|请|务必|需要)?(?:准时|按时|提前到场|按时到场|带上|提前集合)|(?:将于|定于|安排在|时间是|时间为|地点是|地点在)|(?<=.{4})(?:本周|下周|周[一二三四五六日天]|星期[一二三四五六日天]|早上|下午|晚上|明天|今天|\d{1,2}月\d{1,2}日|\d{1,2}[:：]\d{2})/u)[0]);
 if(name.length>26||name.length<4||generic.test(name)||!/[一-龥]{3,}/.test(name))return '';
 return name;
}
const revision=/取消|改到|改至|改在|调往|改成|改为|改期|更改|已改|移到|移至|调整为|调整到|调至|调到|挪到|挪至|换到|换成|换至|变更|推迟|顺延|延期|延后|延迟|改去|临时停办|停办|推到|暂停举行|另择时间|提前(?:到|至)|暂停举办|另行通知|不再举办|不办了|作废|延至|时间有变|地点有变|往后推|临时有变/;
const uncertain=/[?？]|请问|想问|问一下|有没有|有无|是否|是不是|要不要|会不会|可以吗|真的吗|听说|据说|传言|谣言|辟谣|假消息|假如|如果|万一|可能|考虑(?!到)|建议|准备改|打算|变动吗|了吗|了没|呢$|吗$|吧$|还是原|计划不变|保持不变|照常|照旧|如期|按原|不用|照原|没有|并未|不必|无须|无需|并无|别再|未曾|未被|别担心|并不|不要|不会|不改|别改|不开玩笑|不推迟|不延|不打算|不取消|从未|不是|没(?:有|被)?(?:改|变|调|取|延|推)|未(?:改|变|调|取|延|推)|无需|不需|并非|传闻|会取消吗|不再取消|不予|是假的|假通知|假消息|仅限个人|我个人|取消了?(?:报名|申请|预约|个人|订单)|(?:报名|申请|预约|本人).{0,4}取消|提前到(?:场|达|校)|提前到.{0,4}(?:集合|准备)|(?:投影仪|设备|教材|台灯|礼品|纪念品|物料|图案|文案|主持人|主讲人|颜色|字体|二维码|菜单|海报|宣传册|群名|名称|主题|课程名|标题|奖品|图片|原料|午餐|食材|配方|登记表|公示|号码|报名费|单价|价格)(?:临时|已经|需要|要|已)?(?:换|改|调)/;
// Dates after 改到/顺延到 belong to the destination, not the event being
// revised. Reject incompatible *explicit* occurrences. Never invent a date
// from "tomorrow", the receipt time, or the date the reminder was created.
function sameOccurrence(original,scope) {
 const labels=s=>[
   [...s.matchAll(/(?:星期|周|礼拜)([一二三四五六日天])/g)].map(m=>m[1].replace('天','日')),
   [...s.matchAll(/(\d{1,2})月(\d{1,2})[日号]/g)].map(m=>Number(m[1])+'-'+Number(m[2])),
   [...s.matchAll(/第([一二三四五六七八九十\d]{1,3})场/g)].map(m=>/^[一二三四五六七八九十]$/.test(m[1])?1+'一二三四五六七八九十'.indexOf(m[1]):Number(m[1])||m[1])
 ];
 const a=labels(plain(original)),b=labels(scope);
 return a.every((xs,i)=>!xs.length||!b[i].length||xs.some(s=>b[i].includes(s)));
}
const forwarded=/转发(?:自|消息|内容|通知|了|的)|合并转发|[【\[]转发[】\]]|^转发[:：\s]|引用(?:消息|内容|通知|原文)|聊天记录|原消息[:：]|以上通知(?:已|已经)?作废|撤回(?:了)?(?:该|上一条|以上)?通知/i;
export function revisionCue(what,original,later){
 if(!original||!later||!original.chat_id||!original.sender||original.kind==='official')return false;
 if(['source','chat_id','sender','kind','address'].some(k=>(original[k]||'')!==(later[k]||'')))return false;
 if(later.at<=original.at||!Number.isFinite(later.at)||!Number.isFinite(original.at))return false;
 if([original,later].some(m=>sensitiveNotice(m)||withdrawn(m)))return false;
 const title=eventTitle(what);
 if(!title||!plain(original.text).includes(title))return false;
 // A fixed time with a new place, or vice versa, is still a change.
 // Remove only a final field-specific reassurance, never a denial.
 const raw=String(later.text||'').trim().replace(/[，,；;。]\s*(?:时间|日期|开始时间|集合时间|位置|地点|场地|集合地点|举行地点)(?:仍然|依旧)?(?:照旧|照常|保持不变|按原计划)[。.!！]?\s*$/u,'');
 if(!raw||raw.length>200||forwarded.test(raw)||forwarded.test(original.text)||uncertain.test(raw)||uncertain.test(plain(raw)))return false;
 // The specific event title and its change must be in the same short clause.
 // Never link “it was moved”, a matching time, or a sender name alone.
 return raw.split(/[。！？!?；;\n]/u).some(line=>{
   const v=plain(line),at=v.indexOf(title);
   if(at<0||v.length>100||uncertain.test(v))return false;
   const before=v.slice(0,at),tail=v.slice(at+title.length);
   const cue=revision.exec(tail);
   const scope=before+tail.slice(0,cue?.index??0);
   if(!sameOccurrence(original.text,scope))return false;
   if(cue&&cue.index<=18&&!/(?:另外|但|而|以及|其他|只是|只有|另一个|另有|同时|至于|顺便|旁边|隔壁)/.test(tail.slice(0,cue.index)))return true;
   return /(?:取消|推迟|延期|暂停举办|更改|调整|改期|延后)(?:原定于?|今天|明天|后天|本周|下周|(?:周|星期|礼拜)[一二三四五六日天]|\d{1,2}月\d{1,2}[日号]|本次|这次|的|了|举行|举办|原计划){0,5}$/.test(before);
 });
}
export function reviewEvent(db,f,now=Date.now()){
 if(f.kind!=='event'||!f.message_id||f.source==='me'||f.source==='mail'||!eventTitle(f.what))return f;
 const cols='source,chat_id,kind,sender,address,subject,text,at';
 const origin=db.prepare('SELECT '+cols+' FROM messages WHERE id=? AND source=?').get(f.message_id,f.source);
 if(!origin?.chat_id||!origin.sender||!(Number.isFinite(origin.at)&&origin.at<now))return f;
 // The pre-existing chat index bounds the lookup. Don't store new labels or
 // add links between the private archive and the general library.
 const rows=db.prepare('SELECT '+cols+' FROM messages WHERE source=? AND chat_id=? AND at>? AND at<=? ORDER BY at DESC LIMIT 64')
     .iterate(origin.source,origin.chat_id,origin.at,now);
 for(const m of rows)if(revisionCue(f.what,origin,m))return {...f,needsReview:true};
 return f;
}
