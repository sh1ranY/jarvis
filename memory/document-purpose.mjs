// 证据用途从标题和相邻目录名得到。只用于检索和提示核验，不能凭文件名推出完成、发表或批准。
// 跨语言文件名按用途匹配。普通邮件、聊天、指定讲次仍走专用路由。
const rules=[
 ['validation',/验证(?:计划|方案|设计)|校验计划|validation[ _-]?plan/i,['验证计划','validation plan','verification plan','validation protocol']],
 ['protocol',/(?:试验|实验|研究)(?:方案|流程|设计)|预注册|protocol|preregistration/i,['实验方案','研究方案','protocol','preregistration','study design']],
 ['reproduce',/复现(?:实验|方法|说明|步骤|指南|流程)|怎么复现|如何复现|重现实验|reproduc/i,['复现','重现','reproduction','replication','reproducibility','reproduce']],
 ['draft',/(?:初稿|草稿|文稿草案|起草的|草案|draft)/i,['草稿','初稿','草案','draft']],
 ['slides',/演示文稿|汇报幻灯|答辩幻灯|汇报材料|演讲幻灯|幻灯片|演示稿|presentation/i,['演示','汇报','presentation','ppt','pptx','slides']],
 ['manuscript',/短文(?:章|稿)|论文(?:正文|原文|全文|稿|版本|\s*pdf)|短论文|长论文|研究论文|manuscript|short[ _-]paper/i,['论文','paper','manuscript','preprint']],
 ['review',/复核说明|复核记录|评审意见|审稿记录|审稿意见|评审反馈|peer review/i,['复核','审稿','评审','review','response to reviewers']],
 ['summary',/项目(?:说明|首页|介绍|概览)|仓库说明|使用说明|说明文档|readme/i,['说明','概览','readme','overview','introduction']],
 ['simulation',/仿真|模拟结果|simulation/i,['仿真','simulation','simulated']],
 ['measure',/实地测试|实测|测量记录|试验记录|实验日志|测试日志|measurement/i,['实测','测量','实验日志','test log','measurement','measurements','field test']],
 ['experiments',/消融|ablation/i,['消融','ablation']],
 ['sensitivity',/敏感性|灵敏度分析|sensitivity/i,['敏感性','灵敏度','sensitivity']],
 ['robustness',/稳定性实验|稳健性|鲁棒性|robustness/i,['稳健性','鲁棒性','robustness']],
 ['generalization',/泛化|generalization/i,['泛化','generalization','generalisation']],
 ['spread',/离散程度|离散性分析|离散度|dispersion/i,['离散程度','离散度','dispersion','variability']],
 ['transfer',/迁移实验|迁移学习|迁移.*笔记|transfer[ _-](?:test|study|note|experiment)/i,['迁移','transfer','domain shift']],
 ['matching',/匹配(?:分析|实验|笔记|方案|研究|记录)|match(?:ing)?[ _-](?:study|analysis|note|experiment)/i,['匹配','match','matching']],
 ['extension',/扩展(?:说明|实验|笔记|方案|研究|分析)|extension[ _-](?:study|note|experiment)/i,['扩展','extension','extensions']],
 ['selection',/筛选(?:计划|标准|方案|实验|笔记)|选样(?:计划|规则|标准)|selection[ _-]plan/i,['筛选','选样','selection','screening']],
 ['control',/对照(?:方案|实验|研究|设计|记录)|control[ _-]group/i,['对照','control','comparison']],
 ['conclusions',/结果(?:分析|文件|总表|汇总)|实验结论|主要发现|findings/i,['结果','结论','findings','results']],
 ['data',/数据字典|数据说明|字段定义|data[ _-]dictionary/i,['数据字典','字段说明','data dictionary','schema','codebook']],
];
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9一-龥]+/g,' ').replace(/([a-z\d])(?=[一-龥])|([一-龥])(?=[a-z\d])/g,'$& ').trim();
const includes=(s,t)=>/[一-龥]/.test(t)?s.includes(t):(' '+s+' ').includes(' '+t+' ');
export function projectRequest(q,project){
 if(!q||q.length>600||/收件箱|微信|邮件|电话|上课|周次|课本|日程|刚才我|跟谁|对话|聊天|提醒我|下单|设置闹钟/.test(q))return;
 const requests=rules.filter(([,re])=>re.test(q));
 // A named plan may be the only English phrase in a Chinese question.
 const subject=q.match(/(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]{3,28})\s*(?:的)?(?:计划书?|方案)/i)?.[1];
 if(subject&&!/^(?:project|plan|test|research|study|task|file|csci\d+|engr\d+)$/i.test(subject)){
   const name=subject.toLowerCase();
   requests.push(['named',null,[name+' plan',name+' protocol',name+' 计划',name+' 方案']]);
 }
 if(!requests.length)return;
 const markers=String(q).match(/(?<![a-z0-9])[a-z]{2,}(?:[._-]?[0-9]{2,}| +20[0-9]{2})[a-z0-9]*(?![a-z0-9])/gi)||[];
 return {project,phrase:norm(q).replaceAll(' ',''),groups:requests.map(r=>r[2]),keys:requests.map(r=>r[0]),markers:markers.map(norm)};
}
// Keep an explicit edition token together across common spelling variations.
// Long names and a second marker stay separate when the user is comparing projects.
export function markerForms(marker) {
 const parts=marker.match(/^([a-z]{2,}) ?(20[0-9]{2})$/);
 return parts?[parts[1]+parts[2],parts[1]+' '+parts[2]]:[marker];
}
export function purposeBoost(req,r){
 if(!req||!['project_doc','documents'].includes(r.source_type))return 0;
 const p=String(r.source_path||''), [file,dir='']=p.split('/').reverse();
 const title=norm(file),parent=norm(dir);
 const matches=req.groups.map(g=>g.some(t=>includes(title,t)) ? 1 : g.some(t=>includes(parent,t)) ? .83 : 0);
 let fit=Math.max(0,...matches);
 if(!fit)return 0;
 // A different project with a generic README must not win on name alone.
 const loc=norm(p);
 if(req.project && req.project!==r.project && !req.markers.length && !includes(loc,norm(req.project)))return 0;
 if(req.markers.length&&!req.markers.some(s=>markerForms(s).some(key=>includes(loc,key))))return 0;
 // Both the project identifier and the requested document role matched.
 // A role alone must not overrule project evidence in other directories.
 if(req.markers.length===1 && fit>=.83)fit+=1;
 // If the user named a full folder, its document outranks a generic label elsewhere.
 const folder=p.split('/').slice(-3,-1).some(name=>{
   const key=norm(name).replaceAll(' ','');
   return key.length>=6 && req.phrase?.includes(key) && !/^(?:documents|downloads|desktop|outputs|projects|research|general)$/.test(key);
 });
 if(!req.markers.length && folder)fit+=1;
 if(matches.filter(Boolean).length>1)fit+=.18;
 if(/^(?:readme|说明|index|overview)(?: |$)/.test(title)&&matches.includes(.83))fit+=.16;
 if(req.keys.includes('manuscript')&&/\.pdf$/i.test(file))fit+=.2;
 return fit;
}
export function purposeHint(h){
 if(!['project_doc','documents'].includes(h.sourceType))return '';
 const name=norm(h.sourcePath?.split('/').slice(-2).join('/')||h.title);
 if(/草稿|初稿|草案|\bdraft\b/.test(name))return '文件名标为草稿，不能据此认定已发送、提交或发表。';
 if(/计划书|验证计划|实验方案|研究方案|拟议|预注册|\b(?:protocol|preregistration|proposal|plan)\b/.test(name))
    return '名称提示可能是计划或方案。核对正文中的完成记录，不把拟议当成结果。';
 if(/复现|\b(?:reproduction|replication|reproducibility)\b/.test(name))
    return '复现说明只能表明做法，实际完成情况需核对运行记录。';
 if(/仿真|\b(?:simulation|simulated)\b/.test(name))return '注意区分模拟条件和实测记录。';
 if(/\b(?:paper|manuscript|preprint)\b|论文|预印本/.test(name))
    return '文稿不证明已经录用、发表或独立复核。';
 return '';
}


// 同一项目不同届的同名方案尤其容易串用。别把上一届的 README 当成本届文件。
// 型号、课程数字及两个项目的对照查询不属于此约束。
export function wrongEdition(req,r){
 if(!req?.markers||req.markers.length!==1 || !['project_doc','documents'].includes(r.source_type))return false;
 const wanted=req.markers[0].replace(/ /g,'');
 const key=wanted.match(/^([a-z]{2,})20\d{2}$/)?.[1];
 if(!key)return false;
 const occurrences=(String(r.source_path||'').toLowerCase().match(/(?<![a-z0-9])[a-z]{2,}[ _.-]?20\d{2}(?![a-z0-9])/g)||[])
   .map(t=>t.replace(/[ ._-]/g,'')).filter(t=>t.slice(0,-4)===key);
 return occurrences.length>0&&!occurrences.includes(wanted);
}

// Only explicit requests for an existing mind map get a language preference.
const maps=/思维导图|概念图|脑图|(?:mind|concept)[ _-]?map/i;
const english=/(?:英[文语]|(?:^|[^a-z])(?:en|english)(?![a-z]))/i;
const chinese=/(?:中[文语]|汉语|(?:^|[^a-z])(?:zh|chinese)(?![a-z]))/i;
export function mapRequest(q,project) {
 if(!project||!maps.test(q)||q.length>400||/中英|英中|双语|翻译|对照|生成|画一|做一|制作|整理成/i.test(q))return;
 const en=english.test(q),zh=chinese.test(q);
 if(en===zh)return;
 const keys=(q.toLowerCase().match(/[a-z][a-z0-9]{2,}/g)||[])
   .filter(k=>!/^(?:csci\d+|engr\d+|english|chinese|mind|concept|mindmap|map|the|for|find|show|where|open|version|file|please)$/.test(k));
 return {project,accept:en?english:chinese,other:en?chinese:english,keys};
}
export function mapFit(req,row) {
 if(!req||!['course_doc','obsidian'].includes(row.source_type))return false;
 const p=row.source_path||'', file=p.split('/').pop();
 if(row.project!==req.project&&!includes(norm(p),norm(req.project)))return false;
 const name=norm(file);
 return maps.test(file)&&req.accept.test(name)&&!req.other.test(name)&&req.keys.every(k=>includes(name,k));
}

// Numbered copies of a long text can crowd out all other evidence. Require a
// long shared basename and matching samples throughout the smaller text.
// This is presentation only. Every version remains independently searchable.
export function diverseWorks(db,q,rows) {
 if(rows.length<2||/比较.*版本|版本|版次|修订|原版|原件|副本|同名|改动|文件|路径|在哪|打开|哪一版|拷贝|[“「"]|第.{0,3}版|[（(]\d+[)）]|copies|editions?|versions?|\.(?:docx?|pdf)\b/i.test(q))return rows;
 const groups=new Map(),skip=new Set();
 for(const h of rows.slice(0,24)){
   const r=h.row;
   if(!['wechat_file','documents','project_doc'].includes(r?.source_type))continue;
   const file=(r.source_path||'').split('/').pop().normalize('NFKC').toLowerCase();
   if(!/\.(?:docx?|pdf|rtf)$/.test(file))continue;
   const key=file.replace(/(?:\s*\(\d{1,3}\))+(?=\.[^.]+$)/,'');
   if(key.replace(/[^a-z0-9一-龥]/g,'').length<18)continue;
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push({h,numbered:key!==file});
 }
 let read;
 for(const group of groups.values()){
   if(group.length<2||group.length>8||!group.some(x=>x.numbered))continue;
   read??=db.prepare('SELECT text FROM chunks WHERE source_path=? ORDER BY chunk_index LIMIT 1601');
   const seen=[];
   for(const {h} of group){
     const chunks=read.all(h.row.source_path);
     if(chunks.length<20||chunks.length>1600)continue;
     const full=chunks.map(x=>x.text).join('');
     if(full.length>1200000)continue;
     const body=full.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
     if(body.length<12000)continue;
     const samples=new Set();
     for(let i=1;i<=24;i++){
       const start=Math.floor(body.length*i/25);
       samples.add(body.slice(start,start+24));
     }
     if(samples.size<22)continue;
     const overlaps=seen.some(other=>{
       const [needles,haystack]=body.length<other.body.length?[samples,other.body]:[other.samples,body];
       let n=0;
       for(const phrase of needles)if(haystack.includes(phrase))n++;
       return n>=Math.ceil(needles.size*.83);
     });
     if(overlaps)skip.add(h);
     else seen.push({samples,body});
   }
 }
 return skip.size?rows.filter(h=>!skip.has(h)):rows;
}
