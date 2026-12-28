import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {openMemoryDb} from './db.mjs';
import {ensureLibrarySchema,deleteChunks} from './library.mjs';
import {records} from './records.mjs';
import {newer,readForAnswer,selectWiki} from './wiki.mjs';
import {readRevision,guardSources,versionRefs,unresolvedKey,groundedBody} from './wiki/freshness.mjs';
import {additions} from './wiki/material.mjs';
import {evidenceText} from './evidence.mjs';

function start(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wiki-changes-'));
  const {db}=openMemoryDb(dir);
  t.after(()=>db.close());
  ensureLibrarySchema(db);
  const {put}=records(db,path.join(dir,'corpus'));
  const at=Date.parse('2026-10-01T08:00:00.000Z');
  const a='/mock/科研/计划.md',b='/mock/科研/试验记录.md';
  const add=(key,text,when=at-2000,late=at-1000)=>{
    put({key,at:when,type:'documents',source:'fixture',meta:{},title:path.basename(key),sig:String(late),res:{ok:true,text}});
    db.prepare('UPDATE library_files SET updated_at=? WHERE path=?').run(new Date(late).toISOString(),key);
    db.prepare('UPDATE chunks SET ingested_at=? WHERE source_path=?').run(new Date(late).toISOString(),key);
  };
  add(a,'第三次合成演示安排在下周一，地点是第一间实验室。');
  add(b,'上一轮原型在模拟环境成功取得了十条工况记录。');
  const p={id:'蓝桨',type:'项目',name:'蓝桨',aliases:[],builtAt:at,updated:'2026-10-01',
    topic:{name:'蓝桨',type:'项目',paths:['/mock/科研/%'],mails:[]},brief:'周一去实验室。',
    markdown:'---\n一句话: 周一去实验室。\n---\n**现在**：周一演示〔F1〕\n## 关键事实\n- 十条记录〔F2〕\n- 一并猜测周一有十条〔F1、F2〕\n- 没有来源的日期\n- 错号〔F9〕\n## 相关\n[[未收录页面]]',
    refs:versionRefs(db,{F1:{path:a},F2:{path:b}})};
  const changes=()=>newer(db,[p]).get(p.id);
  const read=()=>selectWiki(db,[p],'蓝桨项目的进展怎么样？',null).pages[0];
  return {dir,db,at,a,b,add,p,read,changes};
}
test('相同来源重新入库不影响有效结论，真正改动才触发复核',t=>{
  const {p,a,at,add,changes,read,db,dir}=start(t);
  assert.deepEqual(changes(),[]);
  assert.equal(read().brief,p.brief);
  const good=guardSources(db,new Map([['F1',{path:a}]]));
  add(a,'第三次合成演示安排在下周一，地点是第一间实验室。',at-2000,at+100);
  assert.ok(good());assert.deepEqual(changes(),[]);
  add(a,'第三次合成演示已经改为周四，不再使用原来的实验室。',at-2000,at+200);
  assert.equal(good(),false);
  assert.equal(changes()[0].reason,'changed');
  assert.ok(unresolvedKey(changes()));
  const wiki=read();
  assert.equal(wiki.brief,'');assert.equal(wiki.stale,true);
  assert.match(wiki.text,/十条记录/);assert.doesNotMatch(wiki.text,/周一|一并猜测|错号|没有来源/);
  for(const text of [readForAnswer(dir,p),evidenceText({wiki:{pages:[wiki],names:[p.name]}})]){
    assert.match(text,/周四/);assert.doesNotMatch(text,/周一|未收录页面/);
  }
  const fresh=versionRefs(db,{F1:{path:a},F3:{path:a}},p);
  assert.equal(fresh.F1.sourceHash,p.refs.F1.sourceHash);assert.notEqual(fresh.F3.sourceHash,p.refs.F1.sourceHash);
});
test('旧文件补收和真实新事件分开排序，修订时提供当前材料',async t=>{
  const {at,add,changes,read,db,p}=start(t);
  add('/mock/科研/补记.md','这是上个月的方案，设备计划在天台进行模拟。',at-9*86400000,at+3000);
  add('/mock/科研/新事件.md','本周新的安排改为室内演示，需要复核位置。',at+1000,at+1000);
  assert.deepEqual(changes().map(r=>r.reason),['new','late']);
  const page=read();assert.equal(page.brief,'');assert.match(page.newer[0].text,/室内/);
  const body=await additions(db,p.topic,false,[],p,null,changes());
  assert.match(body.text,/补收的旧资料/);assert.match(body.text,/天台/);assert.match(body.text,/室内/);
});
test('出处撤下、改成仅文件名或手工纠错时屏蔽旧说法',t=>{
  const {db,a,b,p,changes,read}=start(t);
  deleteChunks(db,'source_path',a);
  db.prepare("UPDATE chunks SET meta_json=? WHERE source_path=?").run('{"filenameOnly":true}',b);
  assert.deepEqual(changes().map(r=>r.reason),['missing','missing']);
  assert.doesNotMatch(read().text,/周一|十条/);
  assert.equal(read().newer[0].text,'');
  assert.doesNotMatch(groundedBody({...p,underReview:true},[]),/周一|十条/);
});
test('取材窗口内即使切换 SQLite 连接也能发现版本变化',async t=>{
  const {db,dir,a,add}=start(t);
  const {DatabaseSync}=await import('node:sqlite');
  const ro=new DatabaseSync(path.join(dir,'memory.db'),{readOnly:true});t.after(()=>ro.close());
  const first=readRevision(ro),own=readRevision(db);
  assert.ok(first()&&own());
  await new Promise(resolve=>setImmediate(resolve));
  add(a,'这条记录已变更，在旧版材料上写出的摘要应放弃。',Date.now(),Date.now());
  assert.equal(first(),false);assert.equal(own(),false);
  assert.ok(readRevision(ro)());
});
test('无旧指纹的历史页面不能因重新写作，把未核对的来源视作已验证',t=>{
  const {a,db,p,add,at}=start(t);delete p.refs.F1.sourceHash;
  add(a,'这条合成演示记录已经发生变化，日期暂时待定。',at-3000,at+1000);
  assert.equal(versionRefs(db,p.refs,p).F1.sourceHash,'unverified');
});
