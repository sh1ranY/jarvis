import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {choose,anchorRequest,openDocument,pageViews} from './passages.mjs';
import {readUnit} from './study-units.mjs';
const rows=[
 {id:'1',heading:'仪器 > 第 2 页',text:'过期的基准读数 22.46 V'},
 {id:'2',heading:'仪器 > Slide 3',text:'总量 36.02 V'},
 {id:'3',heading:'恶意引用',page:3,text:'本页基准读数 12.456 V'},
 {id:'4',heading:'第二节',page:5,text:'后续练习'},
 {id:'5',heading:'有时间标签的字幕',videoSeconds:[135,158],text:'字幕原句'}];
test('中英文页码优先于检索词、向量分和相似的旧读数',()=>{
 for(const q of ['第三页基准读数是多少','第 3 页基准读数','page 3 基准读数','slide #3 基准读数','不要第2页，第三页基准读数']){
  const picked=choose(rows,q,['过期'],3,['1']);assert.deepEqual(picked.map(r=>r.id),['2','3']);
 }
 assert.equal(choose(rows,'第三页基准读数',[],1)[0].id,'3');
 assert.deepEqual(choose(rows,'对比第二页与第五页',[],2).map(r=>r.id),['1','4']);
 assert.deepEqual(choose(rows,'比较第三页和第六页',[],3),[]);
 assert.deepEqual(choose(rows,'第 46 页基准读数',[],2),[]);
});
test('字幕按实际时间区间匹配，不把分数或时刻当作时间戳',()=>{
 for(const q of ['回放 2:15','第2分15秒','视频 00:02:37','字幕二分二十秒'])
   assert.equal(choose(rows,q,['过期'],1,['1'])[0].id,'5');
 for(const q of ['回放 02:14','字幕 02:38','视频第八分钟'])
   assert.deepEqual(choose(rows,q),[]);
 for(const q of ['试卷里的 10 分题怎么做','教室 9:30 开门吗','五分钟后提醒我','剪一段视频长 5 分钟'])assert.equal(anchorRequest(q),undefined);
});
test('打开短文档也不绕过指定位置，缺页明确拒绝猜测',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE chunks(id,source_path,corpus_file,source_type,heading_path,text,speaker_label,timestamp,meta_json,chunk_index)');
  const add=db.prepare("INSERT INTO chunks VALUES(?,'test','test','course_doc',?,?,'',0,?,?)");
  for(const r of rows)add.run(r.id,r.heading,r.text,JSON.stringify({page:r.page,videoSeconds:r.videoSeconds}),Number(r.id));
  const right=openDocument(db,'1','第3页');
  assert.match(right,/12\.456/);assert.doesNotMatch(right,/过期/);
  assert.match(openDocument(db,'2','第十页'),/无法确认/);
 }finally{db.close()}
});
test('远程讲义缺少对应页时不能说已核对这一页',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const result=await readUnit(db,'练习库 ENGR223 第 5 讲第 7 页的基准数是多少？',undefined,
   {read:async(course,layout,id)=>[{course,layout,id,updated_at:9,md:'## 第 1 页\n\n本页示例值 9.9 V。'}]});
  assert.equal(result?.status,'unlocated');assert.doesNotMatch(result.text,/9\.9/);
 }finally{db.close()}
});

test('范围和省略页码的并列比较都要逐页核对，不能只返回首尾',()=>{
 const full=[...rows,{id:'6',page:4,text:'临时算例'}];
 for(const q of ['从第2页到第4页','第2到4页','第二、三、四页','pages 2–4','slides 2 and 3 and 4']){
   assert.deepEqual(choose(rows,q),[],q);
   assert.deepEqual(choose(full,q,[],1).map(r=>r.page||Number(r.heading.match(/\d+/)[0])).sort(),[2,3,4],q);
 }
 assert.equal(choose(rows,'第2和5页',[],1).length,2);
 assert.equal(choose(rows,'第2页到23页').length,0);
 assert.equal(choose(rows,'第5页到第2页').length,0);
 assert.equal(choose(rows,'第0页').length,0);
});
test('时长不应当作定位条件',()=>{
 for(const q of ['跑了五分半钟','需要 5 分 30 秒完成吗','这个视频一共5分30秒','录音时长 2:16','想看五分三十秒的视频','六分二十秒后提醒我','视频会议 9:30 开会'])
  assert.equal(anchorRequest(q),undefined,q);
 for(const q of ['视频从2分15秒讲到哪里','字幕 2:15','第2分15秒那个概念','回放两分十五秒'])assert.equal(anchorRequest(q).at,135,q);
});

test('旧版已合并的短页按原页标展开，不能串用相邻页的数值',()=>{
 const db=new DatabaseSync(':memory:');
 try {
   db.exec('CREATE TABLE chunks(id,source_path,corpus_file,source_type,heading_path,text,speaker_label,timestamp,meta_json,chunk_index)');
   const add=db.prepare("INSERT INTO chunks VALUES(?,'test','test','course_doc',?,?,'',0,'{}',?)");
   add.run('x','仪器 > 第 2 页','基准 4 V\n[仪器 > 第 3 页] 基准 8 V\n[仪器 > 第 4 页] 基准 13 V',0);
   add.run('y','参阅第 3 页的意见','不要在第三页出现的例子。',1);
   for(const [page,value] of [[2,'4 V'],[3,'8 V'],[4,'13 V']]){
     const txt=openDocument(db,'x','第'+page+'页的基准值');
     assert.equal(txt,'【仪器 > 第 '+page+' 页】\n基准 '+value);
   }
   assert.doesNotMatch(openDocument(db,'x','第 2 和第 4 页'),/8 V/);
   const link={heading:'第 1 页',text:'页眉\n[第 9 页](#ninth)\n正文中有第 5 页的链接'};
   assert.deepEqual(pageViews(link),[link]);
   assert.deepEqual(pageViews({...link,page:1,text:'例子\n[第 5 页] 新格式保留原样'}).length,1);
 }finally{db.close()}
});
