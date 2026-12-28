import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openMemoryDb} from './db.mjs';
import {syncFiles,proseInManual,ensureLibrarySchema} from './library.mjs';
const fence=String.fromCharCode(96).repeat(3);
const prose='这是仪表控制的软件开发说明。将表针接在输入端，指针稳定后读出带单位的数值。'.repeat(12);
const example='{"parameter":"machineOnly","b":"v","c":"v","d":"v","e":"v","f":"v","g":"v"}';
const raw=['# 台架测试','',prose,'',fence+'json',example,fence,'','## 接线',prose].join('\n');

test('带 JSON 的工程手册可以保留成段正文，不能把配置样例或未闭合代码带进去',()=>{
 const text=proseInManual(raw);
 assert.ok(text.includes('仪表控制'));
 assert.ok(!text.includes('machineOnly'));
 assert.ok(!proseInManual(raw+'\n~~~\nmachineOnly\n').includes('machineOnly'));
 assert.equal(proseInManual(example.repeat(4)),'');
 assert.equal(proseInManual('# Table\n\n'+fence+'\n'+example.repeat(4)+'\n'+fence),'');
 assert.equal(proseInManual('# Spec\n'+prose+'\n'+fence+'\n'+example.repeat(50)+'\n'+fence),'');
});
test('仅重试旧空记录。导图和手册可搜，重复扫描、无效网页与同文不会扩库',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'map-review-'));
 const root=path.join(dir,'ENGR320');
 fs.mkdirSync(root);
 const data=path.join(dir,'data'),corpusDir=path.join(data,'corpus');
 fs.mkdirSync(data);
 const {db}=openMemoryDb(data);
 try {
   ensureLibrarySchema(db);
   const map='<iframe data-srcdoc="&lt;h2&gt;第一个单元&lt;/h2&gt;&lt;p&gt;电信号实验的电压读数为7.245伏。'+prose+'&lt;/p&gt;&lt;script&gt;alert(1000)&lt;/script&gt;"></iframe>';
   const files=[['MindMap.html',map],['笔记.md',raw],['旧版.md',raw],['演示思维导图.html','<script>run()</script>'],['普通网页.html',map],['机器.md',example.repeat(5)]];
   const put=db.prepare('INSERT INTO library_files(path,source_type,status,detail,size,mtime_ms,reader_version,updated_at) VALUES(?,?,"empty",?,?,?,?,?)'.replace('"empty"',"'empty'"));
   for(const [name,data] of files){
    const file=path.join(root,name);
    fs.writeFileSync(file,data);
    const stat=fs.statSync(file);
    put.run(file,'course_doc',name.endsWith('md')?'机器输出':'没有文字',stat.size,Math.round(stat.mtimeMs),9,new Date().toISOString());
   }
   const run=()=>syncFiles({db,corpusDir,roots:[{root,type:'course_doc',col:'synthetic'}]});
   const a=await run();
   assert.equal(a.ok,2);assert.equal(a.dup,1);assert.equal(a.empty,2);
   const text=db.prepare('SELECT text FROM chunks').all().map(r=>r.text).join('\n');
   assert.ok(text.includes('7.245'));
   assert.ok(text.includes('仪表控制'));
   assert.doesNotMatch(text,/machineOnly|alert\(1000\)/);
   const later=await run();
   assert.equal(later.changed,0);
   assert.equal(later.chunks,0);
 }finally {db.close();fs.rmSync(dir,{recursive:true,force:true});}
});


import {chunkSemanticDocument} from './chunker.mjs';
test('上层标题继承，正文中的同一句话、无子标题的孤立小节和页码分别保留',()=>{
 const read=rawText=>chunkSemanticDocument({rawText,sourcePath:'/fixtures/ENGR333/demo.md',sourceType:'course_doc'}).chunks;
 const a=read('# 脉冲响应\n## 单位冲击\n### 第 1 页\n测量电压 1.245 伏。\n### 第 2 页\n测量电压 3.481 伏。');
 assert.equal(a.length,2);assert.deepEqual(a.map(r=>r.chunk_index),[0,1]);
 assert.deepEqual(a.map(r=>JSON.parse(r.meta_json).page),[1,2]);
 for(const r of a){assert.match(r.heading_path,/脉冲响应 > 单位冲击 > 第/);assert.match(r.fts_text,/脉冲/)}
 const b=read('# 核对原件\n核对原件\n## 标题\n校准电源电压。');
 assert.equal(b.length,2);assert.equal(b[0].text,'核对原件');
 const c=read('# 总览\n## 仅有标题\n## 下一节\n这是下一节。');
 assert.equal(c.length,2);assert.equal(c[0].text,'仅有标题');
 assert.equal(JSON.parse(c[0].meta_json).headingOnly,true);
 const d=read('# 总览\n## 低质量片段\n{"a": "x", "b": "1"}');
 assert.equal(d.length,1);assert.equal(d[0].text,'总览');
});
