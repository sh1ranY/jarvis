// Explicit page references only. Multiple requested pages must all be present
// in a single source. A duration or a clock time is not a video seek.
import {cnToInt} from './temporal.mjs';

const number='(?:[零〇一二三四五六七八九十两]{1,3}|\\d{1,4})';
const gap='(?:到|至|~|–|—|-|to\\b)';
const sep='(?:、|,|和|与|及|以及|或|&|and\\b)';
const span=new RegExp('(?:第\\s*('+number+')\\s*页?\\s*'+gap+'\\s*第?\\s*('+number+')\\s*页|\\b(?:pages?|slides?)\\s*#?\\s*(\\d{1,4})\\s*'+gap+'\\s*(?:page|slide)?\\s*#?\\s*(\\d{1,4})(?!\\d))','giu');
const series=new RegExp('(?:第\\s*'+number+'(?:\\s*页?\\s*'+sep+'\\s*第?\\s*'+number+'){1,7}\\s*页|\\b(?:pages?|slides?)\\s*#?\\s*\\d{1,4}(?:\\s*'+sep+'\\s*(?:(?:pages?|slides?)\\s*)?#?\\s*\\d{1,4}){1,7}(?!\\d))','giu');
const denied=(q,i)=>/(?:不要|不是|别看|跳过|不看|排除|忽略|except|skip|not)\s*$/i.test(q.slice(0,i));
export function requestedPages(q,single){
 const pages=new Set(),excluded=[];
 const skip=m=>{
    if(excluded.some(([lo,hi])=>m.index>=lo&&m.index<hi))return true;
    if(!denied(q,m.index))return false;
    if(/页\s*,\s*第/.test(m[0]))return true;
    excluded.push([m.index,m.index+m[0].length]);return true;
 };
 for(const m of q.matchAll(span)){
   if(skip(m))continue;
   const start=cnToInt(m[1]||m[3]),end=cnToInt(m[2]||m[4]);
   if(!(start>=1&&end>=start))return {invalidPages:true};
   if(end-start>=6)return {manyPages:true};
   for(let i=start;i<=end;i++)pages.add(i);
 }
 for(const m of q.matchAll(series)){
   if(skip(m))continue;
   for(const v of m[0].match(new RegExp(number,'gu'))||[])pages.add(cnToInt(v));
 }
 for(const m of q.matchAll(single)){
   if(!skip(m))pages.add(cnToInt(m[1]||m[2]));
 }
 if([...pages].some(n=>!Number.isInteger(n)||n<=0))return {invalidPages:true};
 if(pages.size>6)return {manyPages:true};
 if(pages.size)return {pages:[...pages]};
}
export function playbackAnchor(q){
 const video=/(?:视频|回放|网课|字幕|录像|录音|时间戳|播放|音频|跳到|那一段|片段|video|timestamp|playback|recording)/.test(q);
 const time=video&&q.match(/(?<![\d:])(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)(?![\d:])/);
 const length=(m)=>/(?:时长|一共|总共|共计|长达?|总长|耗时|持续|用时|还有|剩下|还有多|倒数|截取|剪出|length|duration)\s*(?:为|是|约)?\s*$/i.test(q.slice(0,m.index)) ||
   /^\s*(?:后[提醒叫再]|以后再|以内|时长|长的|的[视音]频|开门|上课|出发|开会)/.test(q.slice(m.index+m[0].length));
 if(time && (!time[1]||Number(time[2])<60) && !length(time))return {at:Number(time[1]||0)*3600+Number(time[2])*60+Number(time[3])};
 const t=q.match(/(?<![.\d])([零〇一二三四五六七八九十两]{1,3}|\d{1,3})\s*分(?:钟)?(?:\s*([零〇一二三四五六七八九十两]{1,3}|\d{1,2})\s*秒)?/);
 if(t&&!length(t)){
   const prefix=q.slice(0,t.index);
   const explicit=/第\s*$/.test(prefix);
   if(!((t[2]&&(explicit||video))||video&&/(?:第|到|从|在|视频|字幕|回放)\s*$/.test(prefix)))return;
   const mins=cnToInt(t[1]),secs=cnToInt(t[2]||'0');
   if(Number.isInteger(mins)&&Number.isInteger(secs)&&secs<60)return {at:mins*60+secs};
 }
}
