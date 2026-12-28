import assert from 'node:assert/strict';
import { test,after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMemoryDb } from './db.mjs';
import { ensureLibrarySchema } from './library.mjs';
import { records } from './records.mjs';
import { refreshCatalog } from './catalog.mjs';
import { encoder,syncTitles,loadTitles,titleText } from './title-index.mjs';
import { fuse,retrieve } from './fusion.mjs';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'title-test-'));
const {db}=openMemoryDb(dir);
ensureLibrarySchema(db);
const {put,remove}=records(db,path.join(dir,'corpus'));
after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
function add(key,type,title,sender='') {
  put({key,source:type,type,sig:title,title,at:Date.now(),meta:{subject:title,sender},
    res:{ok:true,text:title+' synthetic body for local testing '+key}});
}
for (let i=0;i<65;i++) add('study://'+i,'study_questions',i===4?'Telescope':'Unit '+i);
add('mail://1','mail','Astronomy newsletter','Rowan');
add('mail://2','mail','An unrelated heading','Keira Moon');
add('mail://2/file','mail_attachment','diagram.pdf');
refreshCatalog(db);
const embed=async texts=>texts.map(t=>({embedding:t==='Telescope'?[0,2]:[1,0]}));
test('Qwen 格式和标题来源',async()=>{
  const model=await encoder({internal:{llm:{
    embedBatch:async texts=>texts,embed:async text=>({embedding:text})
  }}});
  assert.deepEqual(await model.docs(['plain']),['plain']);
  assert.match(await model.query('needle'),/^Instruct: .*\nQuery: needle$/);
  assert.equal(titleText({path:'/x/room/09_notes.pdf',source_type:'documents',title:'A'}),'notes | room | x | A');
  assert.equal(titleText({path:'mail://1',source_type:'mail',metadata:'{"subject":"A","sender":"B"}'}),'邮件 A 发件人 B');
});
test('批次中断、续跑、无改动、更新和删除',async()=>{
  let n=0;
  await assert.rejects(syncTitles(db,embed,async()=>{if (++n===2) throw Error('pause');}));
  assert.equal(await syncTitles(db,embed),4);
  assert.equal(await syncTitles(db,embed),0);
  remove('study://7');
  add('study://8','study_questions','Revised');
  assert.equal(await syncTitles(db,embed),1);
  assert.equal(db.prepare('SELECT count(*) n FROM title_vectors').get().n,67);
  const search=loadTitles(db);
  assert.equal(search([0,1],0)[0],'study://4');
  assert.equal(search([1,0],0).length,60);
  assert.deepEqual(search([1,0],2),['mail://2/file']);
});
test('三路共享一次问句向量、分流和发件人优先',async()=>{
  const vector=[0,1],calls=[];
  const file=db.prepare("SELECT corpus_file c FROM library_files WHERE path='study://4'").get().c;
  const model={query:async()=>{calls.push('query');return vector;},
    titles:(v,k)=>{calls.push(v);return loadTitles(db)(v,k);},
    body:async(q,v)=>{calls.push(v);return [{file},{file}];}};
  const result=await retrieve(db,dir,'Telescope',null,5,null,model);
  assert.deepEqual(calls,['query',vector,vector]);
  assert.equal(result.rows[0].row.source_path,'study://4');
  assert.ok(result.rows[0].score>.16);
  assert.equal(new Set(result.rows.map(x=>x.row.source_path)).size,result.rows.length);
  const mails=fuse(db,'Keira Moon 回我的那封',[],['mail://1','mail://2','study://4','mail://2/file'],[],5);
  assert.deepEqual(mails.map(x=>x.row.source_path),['mail://2','mail://1']);
  assert.deepEqual(fuse(db,'附件',[],['mail://1','mail://2/file'],[],5).map(x=>x.row.source_path),['mail://2/file']);
});
test('慢正文也参与排序',async()=>{
  const start=performance.now();
  const {rows}=await retrieve(db,dir,'Telescope',null,5,null,{query:async()=>[0,1],titles:loadTitles(db),body:()=>new Promise(resolve=>setTimeout(()=>resolve([]),310))});
  const elapsed=performance.now()-start;
  assert.equal(rows[0].row.source_path,'study://4');
  assert.ok(elapsed>=300,String(elapsed));
});

test('同内容跨通道只计一份，未指定来源时邮件一起比',()=>{
  db.exec("UPDATE library_files SET content_sha=(SELECT content_sha FROM library_files WHERE path='study://1') WHERE path='study://2'");
  const paths=['mail://1','mail://2/file','study://1','study://2','study://3'];
  const file=db.prepare("SELECT corpus_file c FROM library_files WHERE path='study://2'").get().c;
  const results=fuse(db,'查资料',[],paths,[{file}],5);
  assert.equal(results.length,4);
  assert.ok(Math.abs(results[0].score-(1/13+.08-.04-.03))<1e-8);
  assert.ok(results[0].copies.includes('study://1'));
  assert.equal(results[1].row.source_path,'mail://1');
});

test('正文粗筛、同文件去重、原子替换后重新加载',async()=>{
  const {buildBody,saveBody,loadBody,nearest,bodyReader}=await import('./body-search.mjs');
  const {DatabaseSync}=await import('node:sqlite');
  const store=new DatabaseSync(':memory:');
  store.exec(`CREATE TABLE vectors_by_collection(embedding BLOB);
    CREATE TABLE vector_rows(id INTEGER PRIMARY KEY,collection_id,hash,seq);
    CREATE TABLE vector_collection_ids(id,name);
    INSERT INTO vector_collection_ids VALUES(1,'course');
    CREATE TABLE documents(id,hash,collection,path,active);
    CREATE TABLE content_vectors(hash,seq,pos);
    CREATE TABLE content(hash,doc);`);
  const put=store.prepare('INSERT INTO vectors_by_collection VALUES(?)');
  for (let i=1;i<=1602;i++) {
    put.run(new Float32Array([i===1602?1:-1,1]));
    store.prepare('INSERT INTO vector_rows VALUES(?,1,?,0)').run(i,i);
    store.prepare('INSERT INTO documents VALUES(?,?,?, ?,1)').run(i,i,'course',String(i>>1));
    store.prepare('INSERT INTO content_vectors VALUES(?,0,0)').run(i);
    store.prepare('INSERT INTO content VALUES(?,?)').run(i,'text'+i);
  }
  saveBody(dir,buildBody(store));
  const first=nearest(loadBody(dir),[1,1]);
  assert.equal(first.length,1500);
  assert.equal(first[0],1602);
  const read=bodyReader(dir,store);
  const hits=read('',[1,1]);
  assert.equal(new Set(hits.map(h=>h.file)).size,60);
  assert.equal(hits[0].anchor,'text1602');
  store.prepare('UPDATE vectors_by_collection SET embedding=? WHERE rowid=1').run(new Float32Array([1,1]));
  saveBody(dir,buildBody(store));
  assert.equal(read('',[1,1])[0].anchor,'text1');
  store.close();
});

test('课程标题、练习库、候选名额和同课排名',async()=>{
  assert.equal(titleText({path:'/CSCI207/01 本年Canvas/Tutorial/14762846__Tutorial_2.pdf',source_type:'course_doc'}),'CSCI207 数据库 | Tutorial 2 | Tutorial | 01 本年Canvas');
  assert.match(titleText({path:'study://questions/3',source_type:'study_questions',title:'练习',metadata:'{"course":"ENGR270"}'}),/^ENGR270 信号与系统/);
  add('/CSCI207/tutorial','course_doc','Telescope');
  await syncTitles(db,embed);
  const search=loadTitles(db);
  assert.equal(db.prepare('SELECT length(v) n FROM title_vectors LIMIT 1').get().n,2);
  assert.equal(search([1,0]).size,43);
  assert.equal(search([1,0],undefined,'CSCI207').get('/CSCI207/tutorial'),0);
  const [first]=fuse(db,'CSCI207 讲义',[],['study://1','/CSCI207/tutorial'],[],2);
  assert.equal(first.row.source_path,'/CSCI207/tutorial');
  assert.ok(Math.abs(first.score-(1/11-.03))<1e-8);
});

test('资料入库流程的问法可补充检索词，但不改查课、当前状态和操作请求', async()=>{
  const {libraryProcessQuery}=await import('./fusion.mjs');
  for(const q of ['如果今天又有新的课件进来，你会做什么？','下学期我有新课件，你是怎么样处理的？',
    '然后每天如果有新的数据进来，你是怎么样判断的？','你怎么识别重复的课件？','有了新的讲义后你多久能更新？',
    '你会自动更新资料库吗？','是谁给你做的向量切分？','你怎么判断文件要不要重新切分？']){
    assert.ok(libraryProcessQuery(q).startsWith(q),q);
    assert.match(libraryProcessQuery(q),/资料入库规则/,q);
    assert.equal(libraryProcessQuery(q,{project:'CSCI207'}),q);
  }
  for(const q of ['今天新课件进来了吗？','这个文件切分好了吗？','你帮我打开上周的讲义','你会把这些课件发给谁？',
    '新课件进来，老师多久会更新？','这个新课件进来，你能给我讲下卷积吗？','老师说你怎么知道新资料进来了？',
    '帮我删掉资料库里的重复文档','我的新邮件你一般多久能更新？','CSCI207 新课件你是怎么处理的？','课件讲的增量更新怎么做？',
    '向量切分与矩阵分解有什么区别？','你能不能把新课件导入？','有新数据进来，你会怎么判断股票涨跌？',
    '你怎么判断新资料是否可信？','以后的新课件你会做几道题？','下学期怎么查资料？','我的新课件有几份？'])
    assert.equal(libraryProcessQuery(q),q,q);
});
test('假设新资料今天进入与询问实际处理历史分别检索',async()=>{
  const {parseTemporalQuery}=await import('./temporal.mjs');
  const seen=[];
  const model={query:async q=>{seen.push(q);return [0,1]},body:async()=>[]};
  const questions=['如果今天又有新的课件进来，你会做什么？','今天新课件进来你怎么处理的？',
    '假如今天有新的讲义，你会自动同步吗？','如果今天有新的讲义，你能打开给我看吗？',
    '请你自动更新资料库','新课件你要处理','你会不会自动更新今天收到的课件？','如果今天我说了你会自动更新资料库吗'];
  for(const q of questions)await retrieve(db,dir,q,parseTemporalQuery(q,{mail:false}),4,null,model);
  assert.deepEqual(seen.map((s,i)=>s!==questions[i]),[true,false,true,false,false,false,false,false]);
});
