// Optional on-demand triage. Rank pending paths, not people or truth. No filename, path,
// source text or document title can enter the generated answer. Never read pending content.
import {extname,basename} from 'node:path';
import {courseMaterial,otherCourseFile} from './course-index.mjs';
import {courseOf,codes} from './courses.mjs';

export const matchesRecord=(r,f)=>!!r && r.size===f.size && r.mtime_ms===f.mtimeMs &&
  (r.ctime_ms==null||r.ctime_ms===f.ctimeMs);
const privateOrTest=/密码|密钥|凭证|身份证|支付|银行|护照|签证|健康|医疗|病历|成绩单|微信|聊天|联系人|工资|面试记录|合同|财务|简历|private|passport|password|secret|token|credential|invoice|wxid_|receipt|salary|transcript|题库|真题|试卷|考卷|试题|题解|题目册|习题|考试|模考|整卷|错题|答题|练习库|旧版|归档|往年|往届|模拟题|参考答案|解析册|卷子|question.?bank|exam.?paper|study.?hub|mock.?exam|quiz|kahoot|sample.?paper|past.?paper|solution|(?:^|[ _/.-])exam(?:[ _/.-]|$)/i;
const machineOrTemp=/(?:^|\/)(?:out|build|node_modules|dist|vendor|tmp|temp|cache|assets|archive|__pycache__|generated|临时|备份)(?:\/|$)|(?:^|[ _./-])(?:debug|log|copy|dependency|changelog|license|third.?party|vendor|backup|boilerplate|dump|template|bibliography|example)(?:[ _./-]|$)|副本|数值宏|模板|缓存|拷贝|临时产物/i;
const labels={
 course:'带课号的课件与个人笔记',evidence:'实验记录、验证或复现材料',
 project:'项目研究说明与文稿',captions:'字幕文件'
};
const titleSignal=/复现|实验方案|实验设计|测量记录|实测|实验记录|测试结果|验证计划|验证报告|方法说明|原始证据|实验结论|数据字典|protocol|reproduc|measurement|test[ _-]?report|validation|evaluation|methods|results|findings|ablation|data[ _-]?dictionary/i;
const projectSignal=/项目说明|研究|文献|论文|短文|技术报告|交付说明|项目介绍|设计方案|复核说明|原理图|(^|[ _.-])(readme|research|paper|manuscript|protocol|report|whitepaper|design|proposal|introduction|abstract|preprint|study)(?:$|[ _.-])/i;
const kindDocument=/^\.(?:pdf|docx?|rtf|md|txt|tex|pptx?|html?|ipynb)$/;
const grp=()=>({course:0,evidence:0,project:0,captions:0});
const recheckText=(f,r,ext)=>f.size>0 && (
  ext==='.md' || /思维导图|知识导图|脑图|概念图|(?:mind|concept)[ _-]?map/i.test(basename(f.path))&&/^\.html?$/.test(ext) ||
  /^\.(?:docx?|pdf|pptx?)$/.test(ext)&&r.detail==='扫描件未识别');
export function triage(files,ledger,{guard=()=>false}={}){
 const add=grp(),modified=grp();
 let problem=0,unclassified=0,recover=0,conflict=0,blocked=0,uncertain=0;
 for(const f of files.values()){
   const view=f.path.replace(/^\/(?:Users|home)\/[^/]+\//,'/').replace(/^\/(?:private\/)?tmp\/[^/]+\//,'/');
   const r=ledger.get(f.path),same=matchesRecord(r,f),academic=['course_doc','obsidian'].includes(f.type);
   const code=academic&&courseOf(f),ext=extname(f.path).toLowerCase();
   const eligible=['project_doc','documents','course_doc','obsidian'].includes(f.type);
   if(!eligible||privateOrTest.test(view)||machineOrTemp.test(view)){
     if(!same)blocked++;
     continue;
   }
   if(same&&r.status==='dup')continue;
   if(code&&(otherCourseFile(f.path,code)||codes(basename(f.path)).some(n=>n!==code)||(same&&r.status==='ok'&&guard(r)))){
     conflict++;continue;
   }
   if(same){
     if(r.status==='empty'&&recheckText(f,r,ext))recover++;
     else if(!['empty','ok'].includes(r.status)||r.status==='ok'&&!(r.chunks>0))problem++;
     continue;
   }
   const target=r?modified:add;
   const file=basename(f.path);
   if(f.size<=0){unclassified++;continue}
   if(academic&&code&&!courseMaterial({source_type:f.type,source_path:f.path,project:code})){blocked++;continue}
   if(ext==='.vtt'||ext==='.srt'){target.captions++;continue}
   if(!kindDocument.test(ext)){unclassified++;continue}
   if(academic&&code)target.course++;
   else if(academic){uncertain++}
   else if(titleSignal.test(file))target.evidence++;
   else if(projectSignal.test(file)||/\/(?:paper|papers|论文|研究报告)\/(?:main|overview|introduction|discussion|conclusion)\./i.test(f.path))target.project++;
   else unclassified++;
 }
 return {add,modified,conflict,blocked,uncertain,problem,recover,unclassified};
}
export function priorityReport(files,ledger,options={}){
 const t=triage(files,ledger,options);
 const groups=Object.keys(labels).map(k=>({label:labels[k],n:t.add[k]+t.modified[k],a:t.add[k],m:t.modified[k]})).filter(x=>x.n);
 const total=groups.reduce((sum,r)=>sum+r.n,0);
 const most=groups[0];
 const spoken=total?'有 '+total+' 份新资料或改动值得先核对。先看'+most.label+'，共 '+most.n+' 份。':
   t.conflict?'先核对 '+t.conflict+' 份课号不一致的材料，再决定归到哪门课。':
   t.problem||t.recover?'没筛出优先的新文件。可以先查 '+(t.problem+t.recover)+' 份读取有问题或没提取出正文的文档。':
   '按当前能查看的目录，没有筛出值得优先补录的新文件。';
 const notes=[
   t.conflict&&t.conflict+' 份课号需要核对，不建议直接作为课程依据',
   t.uncertain&&t.uncertain+' 份新增或改动过的学习材料还缺明确课号',
   t.recover&&t.recover+' 份未读出正文的笔记、导图或扫描文档可先重查',
   t.problem&&t.problem+' 份读取或登记异常，先查原件',
   t.unclassified&&t.unclassified+' 份新文件或改动缺少足够的用途线索'
 ].filter(Boolean);
 const text=[spoken,...groups.map(x=>x.label+'，未登记 '+x.a+' 份，已有变动 '+x.m+' 份。'),
 ...notes.map(x=>x+'。'),'这是按路径、格式和登记状态初筛的候选数。没有打开待补文件或按正文去重，不能凭文件名确认内容。已排除独立聊天来源和可识别的敏感文件、题卷等。未自动导入。'].join('\n');
 return {spoken,text};
}
