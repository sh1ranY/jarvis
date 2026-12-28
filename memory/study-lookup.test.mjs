import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readDirectory} from './study-lookup.mjs';
import {outlineSQL} from './study-outline.mjs';
import {syncUnitIndex,catalogSQL} from './study-units.mjs';
import {studyReply} from './study-reply.mjs';
import {evidenceText} from './evidence.mjs';
function setup(t){
 const db=new DatabaseSync(':memory:'),hub=new DatabaseSync(':memory:');
 t.after(()=>{db.close();hub.close()});
 hub.exec('CREATE TABLE units(course TEXT,layout TEXT,id TEXT,updated_at INTEGER,md TEXT)');
 const put=hub.prepare('INSERT INTO units VALUES(?,?,?,?,?)');
 put.run('ENGR203','week','W00',3,'# 入学导读\n# 注意事项\n\n普通文字');
 put.run('ENGR203','week','W01',3,'');
 put.run('ENGR270','week','W02',3,'# 第 2 周\n## Convolution\n\n普通内容：不应搜索到的火星。\n## 期末题库\n# 题库 摩擦力\n');
 put.run('ENGR270','lecture','L11',4,'# Convolution and correlation\n## a "\\n#假的"\\n\\nabla\n![x](https://invalid.example/secret)');
 put.run('CSCI201','lecture','L10',3,'# Diagrams\n## Use cases\n# Convolution\n\n## <a>诱导</a> https://invalid.example/secret');
 const sync=()=>syncUnitIndex(db,hub.prepare(catalogSQL).all());
 assert.equal(sync(),'ok');
 const seen=[];
 const read=async (course,...args)=>{
   seen.push([course,...args]);
   return hub.prepare(outlineSQL(course)).all();
 };
 const ask=(q,r=read)=>readDirectory(db,q,{read:r});
 return {db,hub,put,seen,read,ask};
}
test('只读课号，收回标题后才用检索词。未指定讲次也能查到对应周',async t=>{
 const {ask,seen,db}=setup(t);
 const n=db.prepare('SELECT total_changes() n').get().n;
 for(const q of ['练习库 ENGR270 哪周讲卷积？','练习库的 ENGR270 卷积是哪一周讲的','练习库 ENGR270 在哪周提到过卷积','练习库 ENGR270 卷积在哪周？']){
   const res=await ask(q);
   assert.deepEqual(res?.matches,['W02'],q);
   const reply=studyReply(res,q);
   assert.match(reply.text,/第2周.*\n\n.*ENGR270\/unit\/week\/W02/);
   assert.doesNotMatch(reply.spoken,/http|L11|Convolution/);
   assert.doesNotMatch(JSON.stringify(res),/Convolution|普通内容|火星|假的|secret/);
   assert.doesNotMatch(evidenceText({unit:res,results:[]}),/Convolution|火星|secret/);
 }
 assert.deepEqual(seen,Array(4).fill(['ENGR270',{signal:undefined}]));
 assert.equal(db.prepare('SELECT total_changes() n').get().n,n);
});
test('讲、周、混合布局不串课，动态新周也能查到',async t=>{
 const {ask,put,hub}=setup(t);
 assert.deepEqual((await ask('练习库 CSCI201 哪一讲提到“用例图”'))?.matches,['L10']);
 assert.deepEqual((await ask('在练习库 ENGR270 哪里有卷积'))?.matches,['L11','W02']);
 const q='练习库 ENGR203 课程目录';
 const intro=await ask(q);assert.deepEqual(intro.available,['W00']);
 assert.match(studyReply(intro,q).spoken,/第0周/);
 put.run('ENGR203','week','W13',5,'## 自适应波束形成');
 const updated=await ask('练习库 ENGR203 哪一周讲自适应波束形成');
 assert.deepEqual(updated?.matches,['W13']);
 assert.doesNotMatch(studyReply(await ask(q),q).spoken,/只有/);
 hub.prepare("UPDATE units SET md='# 替代条目',updated_at=9 WHERE id='W13'").run();
 assert.deepEqual((await ask('练习库 ENGR203 哪一周讲自适应波束形成'))?.matches,[]);
});
test('主题只在正文或题目索引里，说明标题搜索的局限',async t=>{
 const {ask}=setup(t);
 for(const term of ['火星','摩擦力','声波']){
  const q='练习库 ENGR270 哪周讲'+term;
  const r=await ask(q);
  assert.deepEqual(r?.matches,[]);
  assert.match(studyReply(r,q).text,/标题.*正文里还可能有/);
 }
});
test('不扩大读取范围，拒绝异常、版本倒退、跨课和中止',async t=>{
 const {db,ask,seen,read}=setup(t);
 for (const q of ['只看本地课件 ENGR270 哪周讲卷积','不要查练习库 ENGR270 哪周讲卷积','练习库 ENGR270 第一周讲的卷积','练习库 ENGR270 哪周有卷积题库','练习库 CSCI201 和 ENGR270 哪周讲卷积','ENGR270 哪周讲卷积','练习库 哪周讲卷积','练习库课程目录','帮我修改 ENGR270 练习库目录','我做了哪些练习库试题 ENGR270']){
  assert.equal(await ask(q),null,q);
 }
 assert.equal(seen.length,0);
 const q='练习库 ENGR270 哪周讲卷积';
 const sample=(await read('ENGR270'))[0];
 for(const bad of [null,[{}],[{...sample,id:'../W01'}],[{...sample,course:'CSCI201'}],[{...sample,updated_at:1}],[{...sample,headings:'bad'}],[sample,sample]]){
   const r=await ask(q,async()=>bad);
   assert.equal(r.status,'offline');
   assert.match(studyReply(r,q).text,/没能核实/);
 }
 const res=await readDirectory(db,q,{signal:AbortSignal.abort(),read});
 assert.equal(res.status,'offline');assert.equal(seen.length,1);
 for (const c of ["ENGR270' OR 1=1 --",null,{},'W01','ENGR007','../','CSCI207 L01']) assert.equal(outlineSQL(c),undefined);
});
