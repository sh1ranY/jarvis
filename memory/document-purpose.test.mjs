import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRequest,purposeBoost,wrongEdition,purposeHint,mapRequest,mapFit,diverseWorks} from './document-purpose.mjs';
import {evidenceText} from './evidence.mjs';
import {DatabaseSync} from 'node:sqlite';
import {insertChunksBatch,initialiseSchema} from './db.mjs';
import {ensureLibrarySchema} from './library.mjs';
import {refreshCatalog} from './catalog.mjs';
import {chunkSemanticDocument} from './chunker.mjs';
import {quickRows} from './quick.mjs';
import {fuse} from './fusion.mjs';
const doc=p=>({source_type:'project_doc',source_path:'/work/'+p,project:'General'});
test('同项目不同届的说明书、验证计划和复现方法用项目编号区分',()=>{
 const req=projectRequest('ATLAS2029 的复现说明在哪？');
 assert.ok(purposeBoost(req,doc('ATLAS2029/reproduction/README.md'))>0);
 assert.equal(purposeBoost(req,doc('ATLAS2028/reproduction/README.md')),0);
 assert.equal(wrongEdition(req,doc('ATLAS-2028/reproduction/README.md')),true);
 assert.equal(wrongEdition(req,doc('ATLAS_2029/README.md')),false);
 assert.equal(wrongEdition(projectRequest('对照 ATLAS2028 和 ATLAS2029 的验证计划'),doc('ATLAS2028/validation_plan.md')),false);
 assert.equal(wrongEdition(projectRequest('查 STM32 项目的验证计划'),doc('STM33/validation_plan.md')),false);
 assert.equal(projectRequest('邮件里提到的验证计划呢？'),undefined);
});
test('证据边界只提示核实，不能认定未做、已提交或已验收',()=>{
 const f=title=>({title,sourceType:'project_doc',sourcePath:'/example/'+title,text:'The planned measurement goal is 50 units.'});
 assert.match(evidenceText({results:[f('validation_plan.md')]}),/拟议/);
 assert.match(evidenceText({results:[f('protocol.md')]}),/完成记录/);
 assert.match(evidenceText({results:[f('试验说明初稿.md')]}),/不能据此/);
 assert.match(evidenceText({results:[f('reproduction/README.md')]}),/运行记录/);
 assert.match(evidenceText({results:[f('simulation.txt')]}),/实测/);
 assert.match(evidenceText({results:[f('short-paper.pdf')]}),/录用/);
 assert.equal(purposeHint({...f('protocol.md'),sourceType:'course_doc'}),'');
 assert.equal(purposeHint(f('2028/README.md')),'');
});
test('同名方案跨届查询，关键词与向量召回都不得带回错误版本',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  initialiseSchema(db);
  ensureLibrarySchema(db);
  const files=['ATLAS2028','ATLAS2029'].map((code,i)=>{
   const p=doc(code+'/validation_plan.md').source_path;
   const {chunks}=chunkSemanticDocument({sourceType:'project_doc',sourcePath:p,title:'validation_plan.md',rawText:'Plan '+code+' with an example of testing in January, no outcomes yet.'});
   insertChunksBatch(db,chunks);
   db.prepare("INSERT INTO library_files(path,source_type,size,mtime_ms,status,updated_at,content_sha,chunks,corpus_file) VALUES (?,'project_doc',1,1,'ok','2030-03-01',?,1,?)").run(p,code,code);
   return p;
  });
  refreshCatalog(db);
  const q='ATLAS2029 的验证计划在哪里？';
  const rows=quickRows(db,q,null,8,undefined,true);
  assert.deepEqual(rows.map(h=>h.row.source_path),[files[1]]);
  assert.deepEqual(fuse(db,q,rows,files,[{file:'ATLAS2028'}],6).map(h=>h.row.source_path),[files[1]]);
  const miss='ATLAS2030 的验证计划呢？';
  assert.equal(quickRows(db,miss,null,8,undefined,true).length,0);
  assert.equal(fuse(db,miss,rows,files,[],6).length,0);
 }finally{db.close()}
});


test('同一版的连写、空格和短横线都能认，跨项目笔记和同名计划不会挤掉它',()=>{
 const exact=doc('LUMEN-2031/transfer_note.md');
 const other=doc('ORBIT-2031/transfer_note.md');
 for(const q of ['LUMEN2031 的迁移笔记','LUMEN 2031 的迁移笔记','LUMEN-2031 的迁移笔记']){
   const req=projectRequest(q);
   assert.ok(purposeBoost(req,exact)>1.8);
   assert.equal(purposeBoost(req,other),0);
   assert.equal(purposeBoost(req,doc('LUMEN-2031/meeting.md')),0);
   assert.ok(wrongEdition(req,doc('LUMEN2030/transfer_note.md')));
 }
});

test('描述用途和项目名时可跨中英文匹配方案，目录和届别仍有效',()=>{
 for(const [phrase,file] of [['扩展说明','extension.md'],['匹配分析笔记','match_note.md'],
    ['筛选计划','selection_plan.md'],['NovaData 计划','novadata_plan.md']]){
   const req=projectRequest('VISTA2032 '+phrase);
   assert.ok(purposeBoost(req,doc('VISTA-2032/'+file))>1.8);
   assert.equal(purposeBoost(req,doc('VISTA-2031/'+file)),0);
   assert.equal(purposeBoost(req,doc('VISTA-2032/README.md')),0);
 }
 const r=projectRequest('城市空间的问卷研究的选样计划');
 const valid=doc('城市空间的问卷研究/审核/selection_plan.md');
 assert.ok(purposeBoost(r,valid)>purposeBoost(r,doc('另一项研究/审核/selection_plan.md')));
 assert.equal(projectRequest('收件箱里有没有匹配分析笔记'),undefined);
});
test('选择已有导图时核对课号、语言和明确的主题，不会把生成和翻译当成定位',()=>{
 const ask=mapRequest('ENGR223 Stability 的英文思维导图','ENGR223');
 const map=(topic,lang,code='ENGR223')=>({project:code,source_path:'/course/'+code+'/'+topic+' 思维导图 '+lang+'.html',source_type:'course_doc'});
 assert.ok(mapFit(ask,map('Stability','英文')));
 for(const other of [map('Stability','中文'),map('Sampling','英文'),map('Stability','英文','ENGR203')])
   assert.equal(mapFit(ask,other),false);
 assert.equal(mapRequest('把中文思维导图翻译成英文','ENGR211'),undefined);
 assert.equal(mapRequest('生成一个英文概念图','ENGR211'),undefined);
 assert.equal(mapRequest('找中英双语思维导图','ENGR211'),undefined);
});
test('同名编号必须有贯穿正文的重合才能合并显示，仍可按版本找回，正文不动',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec('CREATE TABLE chunks(source_path TEXT,chunk_index INTEGER,text TEXT)');
  const stmt=db.prepare('INSERT INTO chunks VALUES(?,?,?)');
  function source(suffix,variant){
    const h={row:doc('An introduction to orbital mechanics'+suffix+'.docx')};
    for(let i=0;i<60;i++)stmt.run(h.row.source_path,i,Array.from({length:34},(_,j)=>
       (i<15?'common':variant)+i+'section'+j).join(' '));
    return h;
  }
  const a=source('','alpha'),b=source(' (1）(2)','alpha'),c=source('(3)','beta');
  assert.deepEqual(diverseWorks(db,'轨道有哪些特点',[a,b,c]),[a,c]);
  assert.deepEqual(diverseWorks(db,'轨道有哪些特点',[c,b,a]),[c,b]);
  for(const q of ['三个版本的区别','哪个是副本','示例 (1)','原件在哪','每个文件'])
    assert.deepEqual(diverseWorks(db,q,[a,b,c]),[a,b,c]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM chunks').get().n,180);
 } finally {db.close()}
});
