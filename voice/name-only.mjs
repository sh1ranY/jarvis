// Optional local setting. Can only REMOVE permission to respond.
// A classifier score, a previous turn or the transport's "named" bit is insufficient.
import {decideTurn} from './turn-policy.mjs';
import {referredAssistant} from './speech-exchange.mjs';

const compact=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}~]+/gu,'');
const quiet=(final,action,by)=>({mine:final?false:null,action:final?action:'wait',by,ms:0,private:true});
export function namedGate(q) {
 const final=q.final!==false;
 const t=compact(q.text);
 const name=compact(q.assistantName)||'贾维斯',wake=compact(q.wakePhrase);
 const names=[name,wake,...(/^(贾维斯|jarvis)$/.test(name)?['贾维斯','jarvis']:[])].filter(x=>x.length>=2);
 const forms=[t,t.replace(/^(?:嗨|嘿|喂|你好|哎|诶|hey|hi|hello)/,'')];
 // A standalone wake can belong to the same sentence when the user
 // pauses at the comma. The gateway binds this only to the next onset.
 const split=final&&q.attachedName&&!q.away&&!q.apps?.length&&!q.appsNew;
 const report=/^(?:(?:刚才|刚刚|之前|以前|当时|昨天|刚|已经))?(?:跟你|给你|告诉你|说过|讲过|说了|说的是|问了|建议过|回复了|好像|还说|又说|这个功能|它|他的|的)/;
 const reportingVerb=/^(?:刚才|刚刚|之前|当时|上次|昨天|又|还)?(?:说|讲)(?!说|讲|错了|得再|的.{0,20}(?:什么意思|怎么|能不能|可以|什么|再|哪|你|为什么|多少)|一?下|一遍|一声|一句|一个|两句|三句|重点|清楚|快|慢|具体|简单|详细|人话|中文|英文|明一下|到哪|完|下去|给我|给大家)/;
 const form=forms.find(v=>names.some(n=>v.startsWith(n)));
 const prefix=form&&names.slice().sort((a,b)=>b.length-a.length).find(n=>form.startsWith(n));
 // Never manufacture a second name. A bound split is simply an opportunity
 // for the normal turn checker to consider the actual continuation.
 if(split&&!reportingVerb.test(t)&&!referredAssistant(t,q)&&(!report.test(t)||/^它(?:怎么|这样|这么|会不会|是不是|为什么)/.test(t)))return null;
 if(form&&prefix&&final&&!reportingVerb.test(form.slice(prefix.length))&&!report.test(form.slice(prefix.length))&&!referredAssistant(t,q)){
    // In an active conversation a clear, literal name already meets the
    // additional condition. Re-entry after silence is intentionally stricter.
    const check=decideTurn({...q,text:form,away:!!q.away,first:false,awaiting:false});
    // Continue through normal checks. A direct name never grants a new permission.
    if(check.mine&&check.returning)return null;
 }
 const r=decideTurn({...q,first:false,awaiting:false});
 if(!final&&r.action==='stop'&&!r.tail)return {...r,private:true};
 if(q.away||(!q.apps?.length&&!q.appsNew&&r.action==='ignore'&&
   ['回声','附和','背景声','空语音','转写异常'].includes(r.by)))return quiet(final,'ignore','未接话');
 return quiet(final,'away','等待当句点名');
}
