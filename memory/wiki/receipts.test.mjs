import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,writeFileSync,appendFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {submissionClue} from './receipts.mjs';
const ref='JEX-2031-P-7812',d='2031-02-13';
function fixture(t) {
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE chunks (source_type TEXT,source_path TEXT,title TEXT,timestamp_ms INTEGER,text TEXT);CREATE TABLE library_files (source_type TEXT,path TEXT,size INTEGER,mtime_ms INTEGER,status TEXT);');
 const file=join(mkdtempSync(join(tmpdir(),'review-event-')),'event.md');
 const line=d+' 上午已经提交，稿件编号 '+ref+'。';
 writeFileSync(file,line,{mode:0o600});
 const st=statSync(file);
 db.prepare('INSERT INTO library_files VALUES(?,?,?,?,?)').run('project_doc',file,st.size,st.mtimeMs,'ok');
 const insert=db.prepare('INSERT INTO chunks VALUES(?,?,?,?,?)');
 insert.run('project_doc',file,'file',Date.parse(d),line);
 const receipt=(body='This letter goes to the contributing authors upon manuscript submission. Many thanks.',subject='manuscript submitted - '+ref,time=Date.parse(d))=>insert.run('mail','mail:test',subject,time,subject+'\n'+body);
 const doc={id:'A',type:'项目',name:'JEX 论文',underReview:true,refs:{F2:{path:file}},now:'投稿，编号 '+ref+'〔F2〕',markdown:'**现在**：稿件编号 '+ref+'\n昨天还未投。'};
 const check=(items=[doc],q='JEX 那篇论文投了吗？')=>submissionClue(db,items,q);
 return {db,doc,receipt,check,file};
}
test('待核页上，同号的带日期原始记录与回执交叉核对，不输出编号或个人信息',t=>{
 const {check,doc,receipt}=fixture(t);
 assert.equal(check(),undefined);receipt();receipt();
 const proof=check();
 assert.equal(proof.date,d);assert.equal(proof.key,'A');
 assert.match(proof.text,/当[天日].+投稿/);assert.match(proof.text,/不能.+录用/);
 assert.ok(!proof.text.includes(ref)&&!proof.text.includes('event.md'));
 assert.equal(doc.underReview,true);
 assert.equal(check([doc,{...doc,id:'B',type:'人'}]).key,'A');
 assert.equal(check([doc],'jex 录用了吗').date,d);
});
test('标题像回执但正文缺失、失败或另一日期，保留未确认',t=>{
 const {check,receipt}=fixture(t);
 receipt('');receipt('Paper submission failed. Thank you for submitting the form. No receipt was generated for this manuscript.');
 receipt(undefined,'Re: manuscript submitted - '+ref);receipt(undefined,undefined,Date.parse('2031-02-12'));
 receipt(undefined,'manuscript submitted - '+ref+'1');
 assert.equal(check(),undefined);
});
test('不是当页当前事实、竞争项目或更正未对应原文时不可借用回执',t=>{
 const {check,receipt,doc,file}=fixture(t);receipt();
 const others=[{...doc,now:'历史 〔F2〕'},{...doc,now:doc.now.replace('F2','F5')},{...doc,markdown:'# 历史\n'+ref},
  {...doc,underReview:false},{...doc,type:'人'}];
 for(const page of others)assert.equal(check([page]),undefined);
 assert.equal(check([doc,{...doc,id:'B'}]),undefined);
 const other=JSON.parse(JSON.stringify(doc).replaceAll(ref,'JEX-2031-P-2340'));other.id='C';
 assert.equal(check([doc,other]),undefined);
 for(const q of ['我投了吗','JEXC 收稿了吗','请帮我投稿到 JEX','JEX 那封邮件提到几个作者','JEX 的草稿投了吗','JEX-2031-P-2388 论文录用了吗','JEX 在 2031-02-10 投稿了吗','JEX-2031-P-7812 撤稿了没有？'])assert.equal(check([doc],q),undefined,q);
 appendFileSync(file,'\n内容变化');
 assert.equal(check(),undefined);
});
test('原件不合格、否认提交、多个编号、无日期或日期不合法时不作结论',t=>{
 const {check,receipt,db}=fixture(t);receipt();
 for(const s of ['2029-01-01 已提交','2031-02-31 已提交','已提交','2031-02-13 尚未提交','2031-02-13 这是模板，已提交','2031-02-13 已提交 JEX-2031-P-1122 和']){
   db.prepare("UPDATE chunks SET text=? WHERE source_type='project_doc'").run(s+' '+ref);
   assert.equal(check(),undefined,s);
 }
});
