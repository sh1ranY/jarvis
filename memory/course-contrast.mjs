/**
 * When a course question explicitly names two terms, each needs its own
 * evidence. Matching a name establishes only that it occurred in a passage.
 * Do not use title text, document similarity, or the presence of one side to
 * infer the other. Never evaluate expressions supplied in the question.
 */
const norm=s=>String(s||'').normalize('NFKC').toLowerCase()
 .replace(/[\u2010-\u2015\u2212-]/g,' ').replace(/\s+/g,' ').trim();
const chinese=/[\u4e00-\u9fff]/u;
const frame=/^(?:the|and|or|what|explain|show|please|on|about|in|is|why|lecture|slide|slides|quiz|file|page|chapter|lab|week|tutorial|grading|pptx?|pdf|chapter|unit|example|video|pdfs?)$/;
const disallow=/^(?:(?:csci|engr|lec|lab|week|day|year|unit|l|w|p|mc|ca|hw|part|lecture|wk|assignment)\s*\d[ a-z0-9]*|https?|www|email|course|lecture notes|slides|note|notes|recordings?)$/;
const safe=t=>t&&t.length>=2&&t.length<=46&&!frame.test(t)&&!disallow.test(t)&&!/\d{5,}/.test(t)&&/^[a-z0-9一-龥][a-z0-9 一-龥+]*$/.test(t);
const shape=t=>norm(t).replace(/\bnon functional\b/g,'nonfunctional').replace(/\bb\s*\+\s*tree\b/g,'b plus tree');
const words=t=>shape(t).replace(/[^a-z0-9+一-龥]/g,' ').replace(/\s+/g,' ');
const aliasSets=[
 ['functional requirement','功能需求','功能性需求'],
 ['white box','白盒测试','白盒'],['black box','黑盒测试','黑盒'],
 ['system testing','系统测试'],['acceptance testing','验收测试'],
 ['nonfunctional requirement','非功能需求','非功能性需求'],
 ['fourier transform','傅里叶变换','傅立叶变换'],
 ['ctft','continuous time fourier transform','连续时间傅里叶变换'],
 ['b plus tree','b+ tree','b+tree','b加树'],
 ['b tree','b树'],['dft','离散傅里叶变换','discrete fourier transform'],
 ['dtft','离散时间傅里叶变换','discrete time fourier transform'],
 ['fdm','frequency division multiplexing','频分复用'],['tdm','time division multiplexing','时分复用'],
 ['bcnf','boyce codd normal form','巴斯科德范式'],
 ['superkey','super key','超键'],['trigger','triggers','数据库触发器'],['flip flop','flipflop'],
 ['semi join','semijoin','半连接','半联接'],['time invariant','时不变性','时不变'],
 ['linearity','线性','线性性'],['nonlinearity','非线性'],['linear','线性的'],['nonlinear','非线性的'],
 ['causality','因果性','因果'],['noncausal','非因果'],['stability','稳定性'],['instability','不稳定性'],
 ['low pass','低通','低通滤波器'],['high pass','高通','高通滤波器']
];
const shorthand=s=>/^[\dA-Za-z][+A-Za-z0-9]*$/.test(s);
function namesFor(item,dict) {
 const key=shape(item),fixed=aliasSets.find(g=>g.some(v=>shape(v)===key));
 if(fixed)return [...new Set(fixed.map(shape))];
 const from=dict.filter(g=>g.some(x=>shape(x)===key));
 if(from.length!==1)return [key];
 // A search expansion is not always an equivalent name. Only unambiguous
 // families qualify; never reuse a stem as proof of a complete phrase.
 const family=from[0].map(shape).filter(v=>safe(v)&&!/(?: dependenc| quer|subquer)$/.test(v));
 return [key,...family.filter(v=>v!==key&&!aliasSets.some(g=>g.includes(v)))];
}
function side(value,left,cn) {
 const s=value.trim().replace(/^[「『“"‘(（]+|[”’」』")）]+$/g,'').trim();
 const chineseTerm=cn.find(key=>left?s.endsWith(key):s.startsWith(key));
 if(chineseTerm)return chineseTerm;
 const a=left?s.match(/[A-Za-z0-9][A-Za-z0-9 +\u2010-\u2015-]*$/):s.match(/^[A-Za-z0-9][A-Za-z0-9 +\u2010-\u2015-]*/);
 if(!a)return;
 let v=a[0].trim().replace(/^(?:compare|comparing|contrast|what(?:'s| is) the difference between|difference between|explain|the|please compare|how about|between)\s+(?:the\s+)?/i,'');
 if(!left)v=v.replace(/\s+(?:in|differ|different|work|compare|examples?|please|for|from|mean|which)\b.*$/i,'');
 if(v.split(/\s+/g).length>5||!/[a-z]/i.test(v)||!safe(norm(v)))return;
 return v;
}
function term(name,dict,project){
 const variants=namesFor(name,dict);
 const matchers=variants.map(a=>{
   if(chinese.test(a)){
     return s=>{
       if(a==='功能需求'||a==='功能性需求')s=s.replace(/非功能性?需求/g,'');
       if(/^(线性|因果|稳定)/.test(a))s=s.replace(/(?:非线性|非因果|不稳定)/g,'');
       if(a==='傅里叶变换'||a==='傅立叶变换')s=s.replace(/(?:快速|离散(?:时间)?|连续时间)傅[里立]叶变换/g,'');
       return s.includes(a);
     };
   }
   if(!/^[a-z0-9 +]+$/.test(a))return ()=>false;
   const pattern=a.replace(/\+/g,'\\+').replace(/ /g,' +');
   const re=new RegExp('(?:^|[^a-z0-9+])'+pattern+(a.endsWith('s')||a.length<=2?'':'s?')+'(?=$|[^a-z0-9+])');
   return v=>{
     // A qualified subtype must not prove that both sides were discussed.
     if(a==='functional'||a==='functional requirement')v=v.replace(/\bnonfunctional\b/g,'');
     if(/^(linear|linearity|causality|causal)$/.test(a))v=v.replace(/\bnon *(?:linear|linearity|causal|causality)\b/g,'');
     if(a==='join')v=v.replace(/\b(?:semi|anti) +join\b/g,'');
     if(a==='fourier transform')v=v.replace(/\b(?:fast |discrete |continuous )(?:time )?fourier transforms?\b/g,'');
     return re.test(v);
   };
 });
 return {name,project,terms:variants,contrast:true,test:raw=>{
   const s=words(raw);
   return matchers.some(f=>f(s));
 }};
}
export function compareIndicators(question,project,dictionary,skip) {
 if(!question||question.length>640||!project)return [];
 const s=question.replace(/(?:CSCI|ENGR)[\s_.-]*\d{3}(?!\d)/gi,' ');
 if(!/(?:和|与|跟|对比|以及|还是|相比|[vV][sS]\.?\s|\bversus\b|\band\b)/i.test(s))return [];
 const cn=[...new Set([...aliasSets,...dictionary].flat().filter(s=>safe(s)&&chinese.test(s)))].sort((a,b)=>b.length-a.length);
 for(const m of s.matchAll(/(?:和|与|跟|对比|以及|还是|相比|\bvs\.?(?=\s)|\bversus\b|\band\b)/ig)){
   let a=side(s.slice(0,m.index),true,cn),b=side(s.slice(m.index+m[0].length),false,cn);
   if(!a||!b||skip.test(norm(a))||skip.test(norm(b)))continue;
   if(/^(?:unit|part|section|lab|lecture|week|paper|test|paper|file|grading|chapter|day|exercise|sheet|worksheet|semester|slide)[ ._-]*[0-9]/i.test(a+' '+b))continue;
   if(!chinese.test(s)&&!/compare|contrast|differ|versus|\bvs\b/i.test(s))continue;
   if(shorthand(a)&&/^[a-z]/i.test(a)&&norm(b).startsWith('non '+norm(a)+' '))a+=norm(b).slice(4+norm(a).length);
   const first=term(a,dictionary,project),second=term(b,dictionary,project);
   if(first.terms.some(x=>second.terms.includes(x)))continue;
   return [first,second];
 }
 return [];
}
