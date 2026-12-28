// Answer explicit questions about the Study Hub directory without copying
// courseware or sending search phrases. Only unit IDs leave this function.
import {parseTopic} from './query.mjs';
import {headingTerms} from './academic.mjs';
import {isCode} from './courses.mjs';

const online=/练习库|study\s*hub/i;
const restricted=/别查|不(?:要|用)?查|不(?:要|用)?(?:上|联)网|(?:不|别)(?:要|用)?(?:从|去|访问|用|打开|看).{0,3}(?:练习库|线上)|本地|离线|题库|错题|成绩|做题|考试|课程表|课表|作业要求|打卡|哪一天|计划进度|我学到|邮件|聊天|总结|为什么|怎么做|讲一讲|解释一下|更新一下|写进|加到|加进|同步一下|修改|上传|推送|上架|删除|发给/;
const where=/哪[一几些]?(?:周|讲|个单元|节课|个星期|一?课|一?章)|哪里|在哪[儿里]?|出现在哪|有没有(?:讲|提到|介绍)|讲过没有|找(?:一?下|到)|定位|查一?下|搜一?下|which\s+(?:lecture|week)/i;
const inventory=/(?:课程|讲义|周次|单元|资料|课件|学期)?目录|(?:一共|现在|已经|目前)?(?:有(?:没)?有|有|收录|上线|更新|到|出了?|备好|准备了?|发布了?)(?:几|多少|哪些)(?:[个节份]|一)?(?:周|讲|单元|课件|讲义|资料|内容)|更新到(?:哪|第几)|(?:课件|讲义|资料|单元)(?:有了吗|齐了吗|更新了吗|有几份|准备好了没|都有哪些|都放进去了吗)|(?:有|有没有|出了?)新(?:的)?(?:课件|讲义|单元)/;
function spec(q) {
  if(typeof q!=='string'||!online.test(q)||q.length>150||restricted.test(q))return;
  const parsed=parseTopic(q);
  if(!isCode(parsed.project)||parsed.unit||parsed.several)return;
  const label=parsed.project;
  // Only names or codes explicitly identifying one course, no inferred label from subject matter.
  const bare=q.toUpperCase().replace(/[\s_-]/g,'');
  if(!bare.includes(label) && !bare.includes(label.slice(-3)))return;
  const rest=parsed.rest.replace(online,' ');
  const lecture=/哪[一几些]?讲|哪[一几些]?节课|which lecture/i.test(rest);
  const weekly=/哪[一几些]?周|哪[一几些]?个星期|which week/i.test(rest);
  if(inventory.test(rest)&&!/提到|涉及|包含|讲到|讲过/.test(rest))return {project:label,browse:true};
  if(!where.test(rest))return;
  const quoted=rest.match(/[「“‘《"']([^」”’》"']{2,65})[」”’》"']/)?.[1];
  const subject=quoted||rest.replace(/在?哪[一几些]?(?:个星期|个单元|节课|周|讲|一?课|一?章)|(?:出现)?在哪[里儿]?|哪里|which\s+(?:lecture|week)/gi,' ')
    .replace(/(讲义|能不能|帮我|给我|麻烦|请问|请|我想(?:知道|查|找|看)|想知道|能否|可以|关于|有没有|有没|包含|介绍了?|说到|提到过?|提及|讲(?:过|了|到|解|的是|的)?|学过|涉及|出现|找一?下|查一?下|搜一?下|定位|课件|课程|单元|资料|第几|哪个|这个概念|这一块|这部分|标题|章节|知识点|具体|内容|什么地方|所在|那份|那篇|对应|里面|查找|搜索|单独|原文|这个|哪儿|[「」“”《》?？。，、])/g,' ')
    .replace(/^[的呢吗是有过了在上里和中这帮我请找看说查从去\s]+|[的呢吗是有过了在上里和中这呀吧啊\s]+$/g,'').replace(/\s+/g,' ').trim();
  const terms=headingTerms(subject);
  if(!terms.length)return;
  return {project:label,terms,layout:lecture!==weekly?(lecture?'lecture':'week'):null};
}
const validId=r=>typeof r.id==='string' && ((r.layout==='week'&&/^W\d{1,3}$/.test(r.id)) || (r.layout==='lecture'&&/^L\d{1,3}$/.test(r.id)));
export async function readDirectory(db,q,{read,signal}={}) {
  const x=spec(q);
  if(!x)return null;
  const {project,layout,browse,terms}=x;
  const fail={project,part:'directory',status:'offline'};
  if(signal?.aborted||typeof read!=='function')return fail;
  try{
    const rows=await read(project,{signal});
    if(signal?.aborted||!Array.isArray(rows))return fail;
    const prior=db.prepare("SELECT 1 FROM sqlite_master WHERE name='study_unit_index'").get()
      ?db.prepare('SELECT id,rev FROM study_unit_index WHERE course=?').all(project):[];
    const seen=new Set(),rev=new Map(),eligible=[],matches=[];
    let indexed=0;
    for(const r of rows){
      if(r?.course!==project||!validId(r)||!Number.isSafeInteger(r.updated_at)||r.updated_at<0||
         !Number.isSafeInteger(r.chars)||r.chars<0 || typeof r.headings!=='string' || r.headings.length>1000000)return fail;
      const key=r.layout+'/'+Number(r.id.slice(1));
      if(seen.has(key))return fail;
      seen.add(key);rev.set(r.id,r.updated_at);
      const headings=JSON.parse(r.headings);
      if(!Array.isArray(headings) || !headings.every(h=>typeof h==='string'&&h.length<=360))return fail;
      if(!r.chars||layout && r.layout!==layout)continue;
      const names=headings.filter(h=>/^#{1,4} /.test(h)&&!/题库|quiz|试卷|question bank/i.test(h)).map(h=>h.replace(/<[^>]*>|https?:\S+|[\x60*_]/gi,' '));
      if(names.length)indexed++;
      eligible.push(r.id);
      if(!browse&&terms.some(match=>names.some(match)))matches.push(r.id);
    }
    // A regressing revision is not evidence that a heading disappeared.
    if(prior.some(r=>rev.has(r.id)&&rev.get(r.id)<r.rev))return fail;
    const rank=(a,b)=>a[0].localeCompare(b[0])||Number(a.slice(1))-Number(b.slice(1));
    return {part:'directory',status:'checked',project,layout,browse:!!browse,indexed,
      listed:rows.length,available:eligible.sort(rank),matches:matches.sort(rank)};
  }catch{return fail}
}
