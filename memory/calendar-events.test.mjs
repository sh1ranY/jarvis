// Synthetic mailbox index only. No access to the mail reader or the system calendar.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {latestInvitations} from './calendar-events.mjs';
const day={startDate:'2027-01-04',endDate:'2027-01-04',label:'昨天'};
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE record_sources(path TEXT,source TEXT,metadata TEXT);CREATE TABLE chunks(source_path TEXT,source_type TEXT,chunk_index INT,meta_json TEXT,text TEXT);');
 let n=0;
 const save=(sequence,text,opt={})=>{
   const source_path='mail://'+(++n)+'/file.ics',source_type='mail_attachment';
   const meta={account:opt.account||'A',address:opt.address||'reader@example.invalid',
     event:{key:opt.key||'dummy-key',revision:opt.revision||'20270105T000000Z',sequence,canceled:!!opt.cancel}};
   db.prepare('INSERT INTO record_sources VALUES(?,?,?)').run(source_path,source_type,JSON.stringify(meta));
   if(opt.mismatch)meta.event.sequence=0;
   if(opt.malformed)meta.event.key=undefined;
   const meta_json=JSON.stringify(meta);
   if(!opt.missing)db.prepare('INSERT INTO chunks VALUES(?,?,0,?,?)').run(source_path,source_type,meta_json,text);
   return {row:{source_path,source_type,meta_json,text},score:1};
 };
 const original=save(1,'原定下午 2 点');
 const ask=(q,date,rows=[original])=>latestInvitations(db,rows,q,date);
 return {save,ask,original};
}
test('查询现状即使指定收件日期也要核对最新取消，原件请求则保留原文',t=>{
 const {save,ask}=fixture(t);
 save(3,'已取消',{cancel:true});save(2,'中途改期');
 for(const q of ['昨天收到的邀请现在还有效吗？','昨天那场会今天还开吗？','这周的会最后改到几点？','那封通知里的活动是否取消了？','昨天收到的会议最新时间是什么？']){
  const v=ask(q,day);assert.equal(v.rows[0].row.text,'已取消',q);assert.match(v.notice,/更新/);
 }
 for(const q of ['昨天收到的邀请原邮件是怎么写的？','改期前的时间','把昨天邮件的原文找出来','之前收到的那一封','昨天收到什么附件'])assert.match(ask(q,day).rows[0].row.text,/下午 2 点/);
});
test('最新记录在但新正文缺失或版本不符，不能以旧代新',t=>{
 const {save,ask}=fixture(t);
 save(2,'已取消',{missing:true,cancel:true});
 assert.equal(ask('最新时间').rows.length,0);assert.match(ask('最新时间').notice,/缺失|冲突/);
 save(3,'更新在索引中不完整',{mismatch:true});assert.equal(ask('现在几点').rows.length,0);
 save(4,'确认在 14 点');assert.equal(ask('现在几点').rows[0].row.text,'确认在 14 点');
});
test('重复、不同会话、例外场次和同版冲突分开，不能以到达顺序解决',t=>{
 const {save,ask,original}=fixture(t);
 save(7,'另一封',{account:'B'});save(5,'另一人',{address:'other@example.invalid'});save(9,'例外',{key:'occurrence'});
 const active=save(2,'下午三点');save(2,'下午三点');save(1,'早到的版本');
 const v=ask('现在几点',null,[original,active]);
 assert.equal(v.rows.length,1);assert.equal(v.rows[0].row.text,'下午三点');
 save(2,'下午四点');assert.equal(ask('现在几点').rows.length,0);
 save(2,'已取消',{cancel:true,revision:'20270106T000000Z'});
 assert.equal(ask('现在几点').rows[0].row.text,'已取消');
});
test('日历元数据损坏时保留普通检索结果，不能把孤立的时间当真',t=>{
 const {save,ask}=fixture(t);
 const broken=save(2,'未对上编号的时间',{malformed:true});
 const ordinary={row:{source_type:'mail_attachment',source_path:'mail://99/notes.pdf',text:'普通附件',meta_json:'{}'},score:1};
 const v=ask('活动现在几点',null,[broken,ordinary]);
 assert.deepEqual(v.rows,[ordinary]);assert.match(v.notice,/缺失|核实/);
});

test('同一邀请无法排序的版本挡住旧安排，别人的损坏记录不会误伤',t=>{
 const {save,ask}=fixture(t);
 save(4,'错误日期',{revision:'unknown',address:'other@example.invalid'});
 assert.equal(ask('现在的时间').rows.length,1);
 save(5,'时间待查',{revision:'bad-time'});
 assert.equal(ask('现在的时间').rows.length,0);
 assert.equal(ask('原文').rows.length,1);
});
