import {after} from 'node:test';
import {rmSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readdirSync,readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openMemoryDb} from './db.mjs';
import {ensureLibrarySchema} from './library.mjs';
import {syncStudy} from './records.mjs';
import {parseTopic} from './query.mjs';
import {syncUnitIndex,unitCoverage,readUnit} from './study-units.mjs';
import {evidenceText} from './evidence.mjs';

const dataDir=mkdtempSync(path.join(os.tmpdir(),'unit-lookup-'));
const {db}=openMemoryDb(dataDir);
ensureLibrarySchema(db);
const hub=new DatabaseSync(':memory:');
after(()=>{hub.close();db.close();rmSync(dataDir,{recursive:true,force:true})});
hub.exec("CREATE TABLE units(course TEXT,layout TEXT,id TEXT,updated_at INTEGER,md TEXT);CREATE TABLE questions(id TEXT PRIMARY KEY,course TEXT,data TEXT);");
const add=hub.prepare('INSERT INTO units VALUES(?,?,?,?,?)');
add.run('ENGR203','week','W00',2,'# 导学\n\n独立测试片段。'+('课程介绍。'.repeat(200))+'\n\n# 基准脉冲\n\n脉冲电压设置为 7.38 V。\n\n![图片](https://invalid.example/key)\n{{question:fakeid}}');
add.run('CSCI399','lecture','L01',3,'# 系统概述\n\n调度器章节。');
add.run('ENGR203','week','W02',2,'');
hub.prepare('INSERT INTO questions VALUES(?,?,?)').run('u1','CSCI399',JSON.stringify({prompt:'不要保存这一道题',answer:'私有答案',tags:['操作系统']}));
const corpusDir=path.join(dataDir,'corpus');
const sync=()=>syncStudy({db,corpusDir,idle:async()=>{}},sql=>hub.prepare(sql).all());
const read=async(c,l,i)=>hub.prepare("SELECT * FROM units WHERE course=? AND layout=? AND id=?").all(c,l,i);

test('同步既有题号和新学期目录，正文和答案不进入语料',async()=>{
  assert.equal((await sync()).study_lectures,'ok');
  assert.equal(unitCoverage(db).find(r=>r.course==='ENGR203').nonempty,1);
  assert.deepEqual(db.prepare('PRAGMA table_info(study_unit_index)').all().map(r=>r.name),['course','layout','id','rev','chars']);
  assert.equal(db.prepare("SELECT count(*) n FROM record_sources WHERE source='study_questions'").get().n,1);
  for(const f of readdirSync(corpusDir,{recursive:true,withFileTypes:true})) if(f.isFile()){
    const s=readFileSync(path.join(f.parentPath,f.name),'utf8');
    assert.doesNotMatch(s,/7\.38|独立测试片段|不要保存这一道题|私有答案/);
  }
});
test('W00 和第一周分别查询，同一句只取一份且保留练习库出处',async()=>{
  for(const q of ['ENGR203 第零周','ENGR203 W00','练习库 ENGR203 Week 0']) assert.equal(parseTopic(q).unit.n,0);
  const r={unit:await readUnit(db,'练习库 ENGR203 第零周的基准脉冲是多少？',null,{read})};
  assert.equal(r.unit.status,'verified');
  assert.match(r.unit.url,/\/ENGR203\/unit\/week\/W00$/);
  assert.match(evidenceText(r),/7\.38/);
  assert.doesNotMatch(evidenceText(r),/fakeid|invalid\.example/);
  assert.equal((await readUnit(db,'练习库 ENGR203 第一周',null,{read})).status,'missing');
  assert.equal((await readUnit(db,'练习库 ENGR203 第二周',null,{read})).status,'empty');
  assert.equal((await readUnit(db,'练习库 CSCI399 第1讲',null,{read})).status,'verified');
});
test('修改无需同步就能看到，过期版本和离线回退都不会冒充当前读数',async()=>{
  hub.exec("UPDATE units SET md='新数值 9.15 毫伏',updated_at=4 WHERE id='W00'");
  const q='ENGR203 W00',r=await readUnit(db,q,null,{read});
  assert.equal(r.knownRevision,2);assert.equal(r.revision,4);assert.match(r.text,/9\.15/);
  assert.doesNotMatch(r.text,/7\.38/);
  await sync();
  const stale=async(...args)=>(await read(...args)).map(r=>({...r,updated_at:3}));
  for(const reader of [stale,async()=>{throw Error('raw secret')},async()=>null,async()=>[{md:'wrong origin'}]]){
    const o=await readUnit(db,q,null,{read:reader});
    assert.equal(o.status,'offline');assert.doesNotMatch(o.text,/9\.15|7\.38|secret|origin/);
  }
  assert.equal(db.prepare("SELECT count(*) n FROM chunks WHERE text LIKE '%9.15%' OR text LIKE '%7.38%'").get().n,0);
});
test('拒绝损坏的目录、空快照、歧义主键，完整同步才清理已经下架的链接',async()=>{
  const rows=hub.prepare('SELECT course,layout,id,updated_at,length(md) chars FROM units').all();
  for(const bad of [[],[...rows,rows[0]],[{...rows[0],id:'W0'},...rows],[{...rows[0],chars:-1}],[{...rows[0],layout:'unknown'}]]){
    assert.notEqual(syncUnitIndex(db,bad),'ok');assert.equal(unitCoverage(db).length,2);
  }
  hub.exec("DELETE FROM units WHERE course='CSCI399'");await sync();
  assert.equal(unitCoverage(db).length,1);
});
test('查询边界、离线和取消，私有问题不出机器',async()=>{
  let calls=0;const probe=async(c,l,i,o)=>{calls++;assert.deepEqual([c,l,i],['ENGR203','week','W00']);assert.deepEqual(Object.keys(o),['signal']);return []};
  for(const q of ['我昨天做了什么','练习库 ENGR203 第零周和第一周','练习库 ENGR203 ENGR211 W00','离线查练习库 ENGR203 W00','练习库 ENGR203 W00 错题','ENGR203 第一周','别查练习库 ENGR203 第零周'])assert.equal(await readUnit(db,q,null,{read:probe}),null,q);
  await readUnit(db,'练习库 ENGR203 W00',null,{read:probe,signal:AbortSignal.abort()});
  assert.equal(calls,0);await readUnit(db,'练习库 ENGR203 W00 ，私有关键词',null,{read:probe});assert.equal(calls,1);
});
