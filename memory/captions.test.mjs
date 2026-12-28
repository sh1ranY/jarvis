import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {chunkSemanticDocument} from './chunker.mjs';
import {Extractor} from './library.mjs';
import {excerpts} from './passages.mjs';
import {courseMaterial} from './course-index.mjs';
import {speakable} from '../voice/session.mjs';
const raw='WEBVTT\n\nNOTE private notes\nhidden header\n\n01:00.400 --> 01:06.020 align:start\n<v A>开头介绍带宽。</v>\n第一步\n\n01:05.950 --> 01:10.000\n第一步\n观察输入信号，电压 2.75 V。\n\n02:10.050 --> 02:17.020\n后面这一步比较输出信号，电压 3.25 V。\n\n03:16.220 --> 03:01.220\n坏时标。\n';
test('新课字幕沿用真实时标，保留电压与重叠字幕，检索能定位分钟',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-cues-')),sourcePath=path.join(folder,'ENGR211 Lecture 4.vtt');
 fs.writeFileSync(sourcePath,raw,{mode:0o600});
 const ex=new Extractor(1);t.after(()=>ex.close());
 const r=await ex.run(sourcePath,{timed:true});assert.ok(r.ok);
 assert.match(r.text,/视频 00:01:00 至 00:01:10/);
 assert.match(r.text,/视频 00:02:10 至 00:02:18/);
 assert.equal(r.text.match(/第一步/g).length,1);
 assert.doesNotMatch(r.text,/hidden|NOTE|align|坏时标|<v/);
 const {chunks}=chunkSemanticDocument({sourceType:'course_doc',sourcePath,title:'ENGR211',rawText:r.text});
 assert.equal(chunks.length,2);assert.deepEqual(JSON.parse(chunks[1].meta_json).videoSeconds,[130,138]);
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE chunks(id,heading_path,text,speaker_label,timestamp,meta_json,chunk_index,source_path)');
 const stmt=db.prepare('INSERT INTO chunks VALUES (?,?,?,?,?,?,?,?)');
 chunks.forEach((c,i)=>stmt.run(i,c.heading_path,c.text,'讲义',null,c.meta_json,i,sourcePath));
 for(const q of ['第一步在视频 02:13 之后是什么','第2分13秒展示的信号叫什么']){
  const [p]=excerpts(db,{source_path:sourcePath},q,[],1);
  assert.match(p.text,/3\.25/);assert.deepEqual(p.videoSeconds,[130,138]);
  assert.equal(speakable(p.heading),'视频 2分10秒 至 2分18秒');
 }
});
test('SRT 兼容毫秒逗号，非定时文稿不虚构时间',async t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-srt-')),p=path.join(folder,'ENGR223.srt');
 const ex=new Extractor(1);t.after(()=>ex.close());
 fs.writeFileSync(p,'1\r\n00:00:02,000 --> 00:00:06,400\r\n小组讨论 &amp; 调参\r\n\r\n2\r\n00:00:07,000 --> 00:00:10,000\r\n15\r\n');
 const a=await ex.run(p,{timed:true});assert.match(a.text,/00:00:02 至 00:00:10/);assert.match(a.text,/讨论 & 调参 15/);
 fs.writeFileSync(p,'普通文稿，不是标准字幕。');
 assert.equal((await ex.run(p,{timed:true})).text,'普通文稿，不是标准字幕。');
});
test('先修课资料和往年卷不干扰普通课件检索',()=>{
 const ok=name=>courseMaterial({source_path:'/test/CSCI207/'+name,source_type:'course_doc'});
 assert.ok(ok('14433__Week 5.pdf'));
 for(const file of ['MATH103 复习资料.pdf','CSCI201 历史补充.txt','01234567__ENGR211S2.pdf','example_question.pdf','exam-paper.pdf'])assert.ok(!ok(file),file);
});
