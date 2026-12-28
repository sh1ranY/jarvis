import { buildFtsMatchQuery } from './chunker.mjs';
import { latestRE } from './temporal.mjs';
import { parseTopic } from './query.mjs';

// Each line is a concept. Variants within a concept are alternatives, so
// documents mentioning several distinct concepts beat repeated synonyms.
export const senderNames = {谷歌:'Google',领英:'LinkedIn',苹果:'Apple',微软:'Microsoft',亚马逊:'Amazon',推特:'X'};
const concepts = `软工|软件工程|csci201|software engineering
数据库|csci207|databases|database
信号与系统|信号和系统|信号|engr270|signals and systems
电子实践|engr281|electronic engineering practice
通信系统|通讯系统|engr203|communication systems
数字电子与微处理器|engr211|digital electronics and microprocessors
控制系统|engr223|control systems
研讨课|工作坊|workshop|workshop seminar
习题课|辅导课|tutorial
雅思|ielts
课件|讲义|lecture|slides|lectures
结题|最终汇报|结题汇报|final presentation|final report
中期汇报|中期报告|interim report|mid term report
期中|midterm|mid term
期末|final exam|final
真题|往年卷|历年卷|past paper|past papers
习题|练习题|problem sheet|exercise|exercises|practice questions
答案|解析|solution|solutions|answers
评分标准|marking criteria|marking scheme|rubric
作业|coursework|assignment|homework
反思|reflection|reflections
反馈|feedback
交了|提交|已交|submitted|submission
分数|成绩|出分|grade|mark|marks|graded
海报|poster
讲稿|演讲稿|speaker script|script
会议纪要|会议记录|minutes|meeting notes
摘要|abstract
商业计划书|business plan
简历|cv|resume
成绩单|transcript
推荐信|reference letter|recommendation letter
奖学金|scholarship|bursary
课表|时间表|timetable
房租|租房|租约|tenancy|rent
收据|receipt
发票|invoice
合同|contract|agreement
报名|注册|registration|registered
申请|application
面试|interview
录取|offer
截止|deadline|due`.split('\n').map(s=>s.split('|'));
const digits='零一二三四五六七八九';
const han=n=>n<10?digits[n]:(n<20?'':digits[Math.floor(n/10)])+'十'+(n%10?digits[n%10]:'');
'january february march april may june july august september october november december'.split(' ').forEach((m,i)=>{
  concepts.push([han(i+1)+'月',(i+1)+'月',m,m.slice(0,3)]);
});
'monday tuesday wednesday thursday friday saturday sunday'.split(' ').forEach((d,i)=>{
  const n='一二三四五六日'[i];
  concepts.push(['周'+n,'星期'+n,d,d.slice(0,3)]);
});
export const asksMail = (q) => /邮件|邮箱|收件箱|来信|附件|那封(?!装)|[几两一二三四五六七八九十\d]封(?!装)|e-?mail|inbox|outlook|gmail/i.test(q);
export function intent(q,unit) {
  if (asksMail(q)) return 'mail';
  if (unit || /课件|讲义|哪一?讲|那一?讲|第几讲|lecture|slides|\bL\d+/i.test(q)) return 'course_doc';
}
const quote=s=>'"'+s.replace(/[\u3400-\u9fff]+/g,r=>[...r].join(' '))+'"';
/** 他的雅思微课按 写作 W、听力 L、阅读 R、口语 S 编号：“雅思写作第十二节”就是 W12。 */
export function lesson(q,unit=parseTopic(q).unit) {
  const skill=/雅思|ielts|微课/i.test(q) && {写作:'w',听力:'l',阅读:'r',口语:'s'}[q.match(/写作|听力|阅读|口语/)?.[0]];
  return skill && unit?.kind==='lecture' ? (unit.ns||[unit.n]).map(n=>skill+String(n).padStart(2,'0')) : null;
}
export function expand(query,context) {
  const q=query.toLowerCase().replace(/星期天|周天/g,'周日');
  const topic=parseTopic(q);
  const code=lesson(q,topic.unit);
  const unit=code?null:context?.unit||topic.unit, project=context?.project||topic.project;
  const route=intent(q,unit);
  const groups=[];
  let rest=q.replace(latestRE,' ');
  if (!latestRE.test(q)) rest=rest.replaceAll('老师',' ');
  if (route==='mail') for (const [cn,en] of Object.entries(senderNames))
    if (q.includes(cn)) groups.push([cn,en.toLowerCase()]);
  const matches=[];
  for (const group of concepts) for (const word of group) {
    const re=new RegExp('(?<![a-z0-9])'+word+'(?![a-z0-9])','g');
    if (/[一-龥]/.test(word) ? q.includes(word) : re.test(q)) matches.push({word,group,re});
  }
  for (const {word,group,re} of matches.sort((a,b)=>b.word.length-a.word.length)) {
    const next=/[一-龥]/.test(word)?rest.replaceAll(word,' '):rest.replace(re,' ');
    if (next!==rest && !groups.includes(group)) {
      groups.push(group);
    }
    rest=next;
  }
  if (code) groups.unshift(code);
  if (unit) {
    const labels=unit.kind==='week'?['week','w','wk']:unit.kind==='tutorial'?['tutorial','ttl']:unit.kind==='workshop'?['workshop','workshop seminar','工作坊','研讨课']:['lecture','lec','l'];
    groups.unshift((unit.ns||[unit.n]).flatMap(n=>labels.flatMap(l=>[l+n,l+' '+n,l+String(n).padStart(2,'0'),l+' '+String(n).padStart(2,'0')])));
  }
  if (project && !groups.some(g=>g.includes(project.toLowerCase()))) groups.push([project.toLowerCase()]);
  rest=rest.replace(/把那封|那封|帮我|找出来|找一下|带附件|附件|邮件|来信|邮箱|上周|发的|关于|里说过什么|说了什么|的那份|资料|文件|那一讲|第几讲|笔记|谁跟我说过|回我/g,' ');
  const raw=buildFtsMatchQuery(rest).split(' OR ').filter(t=>t.length>3).slice(0,10);
  const terms=groups.slice(0,8).map(g=>'('+g.map(quote).join(' OR ')+')');
  return {route,unit,project,groups,raw,terms};
}

// Keep alphanumeric identifiers intact when deciding whether a token is a name.
const stop = /^(university|of|the|campus|school|department|faculty|college|office|admin|team|support|students?|services?|course|module|canvas|csci|engr|dr|professor|prof|mr|ms|mrs|and|engineering|computer|science|database|development|noreply|data|new|event|system|centre|center|career|news|info|mail|email|account|security|group)$/;
export const personMatch = (query, sender, address, emails) => {
  if (emails?.has(address?.toLowerCase())) return true;
  const name = String(sender || '').split('<')[0].trim().toLowerCase(), q = query.toLowerCase();
  if (/^(?:[\d\s-]+)?[a-z]{2,}\d{3,}\b/.test(name) || /@/.test(name)) return false;
  if (Object.entries(senderNames).some(([cn,en])=>q.includes(cn) && name.split(/[^a-z0-9]+/).includes(en.toLowerCase()))) return true;
  const cn = name.replace(/大学|学院|办公室|教务处|学校|课程|部门|示例城市/g, ' ').match(/[一-龥]{2,}/g);
  if (cn?.some((n) => q.includes(n))) return true;
  const tok = (s) => s.match(/[a-z0-9]+/g) || [];
  const all = tok(name).filter((w) => /^[a-z]+$/.test(w)), words = all.filter((w) => !stop.test(w) && w.length >= 3);
  const asked = q.match(/[a-z0-9]+|[一-龥]+/g) || [];
  const full = all.length >= 2 && [all, [...all].reverse()].some((o) => asked.some((_, i) => o.every((w, j) => asked[i + j] === w)));
  const pair = all.some((w, k) => all[k + 1] && asked.some((a, i) => a === w && asked[i + 1] === all[k + 1]));
  return full || ((pair || words.some((w) => asked.includes(w))) && /邮件|那封|来信|回我|回复|发给我|发来/.test(q));

};
