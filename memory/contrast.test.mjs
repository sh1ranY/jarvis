import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {balanceContrast,explicitIndicators as names,unsupportedIndicators} from './academic.mjs';
const q='ENGR299 fluorescence lifetime 和 optical gain 怎么区分？';
const row=(id,text,other={})=>({id,text,source_type:'course_doc',source_path:'/root/ENGR299/p'+id+'.pdf',project:'ENGR299',meta_json:'{}',title:'Versions',...other});
const hit=(id,text,other,meta)=>({row:row(id,text,other),passages:[{id,text,...meta}],score:20-id});
const missing=(...hits)=>unsupportedIndicators(q,null,hits);
test('两个未知术语和一个虚构的新课号，正文不够时明确缺的是哪一个',()=>{
 assert.deepEqual(names(q).map(m=>m.name),['fluorescence lifetime','optical gain']);
 assert.deepEqual(missing(hit(1,'Longer fluorescence lifetimes'),hit(2,'OPTICAL-GAIN')) ,[]);
 assert.deepEqual(missing(hit(1,'Fluorescence lifetime'),hit(2,'OPTICAL-GAIN',{}, {catalogOnly:true})),['optical gain']);
 assert.deepEqual(missing(hit(1,'Fluorescence lifetime'),hit(2,'OPTICAL-GAIN',{source_path:'/root/ENGR255/k.pdf'})),['optical gain']);
 assert.deepEqual(missing(hit(1,'The fluorescence lifetime'),hit(2,'Optical gain',{meta_json:'{"filenameOnly":true}'})),['optical gain']);
 assert.deepEqual(missing(hit(1,'fluorescence life'),hit(2,'lifetime')),['fluorescence lifetime','optical gain']);
});
test('子串、反义前缀、近似缩写不能同时证明两侧',()=>{
 for(const [query,only,which] of [
 ['功能需求和非功能需求','非功能需求',1],
 ['functional和non-functional requirement','only non-functional requirements are reviewed',1],
 ['B+ tree 与 B tree','evidence of the B+ tree',0],
 ['黑盒测试和白盒测试','black-box testing',0],
 ['线性与非线性','非线性系统',1],
 ['DTFT 和 CTFT','DTFT',0],
 ['Fourier transform 和 DTFT','discrete-time Fourier transform',1],
 ['因果和非因果','非因果时变系统',1],
 ['primary key vs foreign key','foreign keys',1],
 ['group delay 和 phase','phased array with group delay',0]
 ]) {
   const mods=names('ENGR299 '+query).filter(m=>m.contrast);
   assert.equal(mods.length,2,query);
   assert.deepEqual(mods.map(m=>m.test(only)),[which===0,which===1],query);
 }
});
test('目录字段、多课请求、非课程请求不能直接拼出比较结果',()=>{
 for(const s of ['ENGR299 W5 和 W6','ENGR299 lecture 1 和 lecture 3','ENGR299 的 PDF 与 PPT','今天的邮件和文档','ENGR299 和 CSCI202 谁的课件更多？','ENGR299 今年试卷的码率与信噪比','ENGR299 题库里查 ABC 和 XYZ'])assert.ok(!names(s).some(m=>m.contrast),s);
});
function setup(t){
 const d=new DatabaseSync(':memory:');t.after(()=>d.close());
 d.exec("CREATE TABLE chunks(id TEXT PRIMARY KEY,source_path TEXT,source_type TEXT,project TEXT,text TEXT,title TEXT,heading_path TEXT,speaker_label TEXT,timestamp TEXT,meta_json TEXT,chunk_index INTEGER); CREATE VIRTUAL TABLE chunks_fts USING fts5(chunk_id UNINDEXED,project,fts_text); CREATE TABLE library_files(path TEXT PRIMARY KEY,status TEXT)");
 const add=(o,status='ok')=>{
    const r=d.prepare("INSERT INTO chunks VALUES(?,?,?,?,?,?,'Page',NULL,NULL,?,?)").run(String(o.id),o.source_path,o.source_type,o.project,o.text,o.title,o.meta_json,Number(o.id));
    d.prepare("INSERT INTO chunks_fts(rowid,chunk_id,project,fts_text) VALUES(?,?,?,?)").run(r.lastInsertRowid,String(o.id),o.project,o.text);
    d.prepare('INSERT OR IGNORE INTO library_files VALUES(?,?)').run(o.source_path,status);
 };
 return {d,add};
}
test('第二项必需当前正文，失效、旧卷、目录冲突、标题和其他课不补位',t=>{
 const {d,add}=setup(t);const rows=[hit(1,'Fluorescence lifetime'),hit(2,'noise'),hit(3,'overview')];
 add(row(4,'optical gain'),'error');add(row(5,'optical gain',{source_path:'/root/ENGR299/试卷 1.pdf'}));
 add(row(6,'optical gain',{source_path:'/root/ENGR211/optical.pdf'}));
 add(row(7,'optical gain',{meta_json:'{"filenameOnly":true}'}));
 add(row(8,'optical gain'));
 const opts={allowed:r=>Number(r.id)!==8,limit:3,cap:2};
 assert.deepEqual(balanceContrast(d,q,null,rows,opts),rows);
 add(row(9,'A measurable optical gain inside the instrument.'));
 const a=balanceContrast(d,q,null,rows,opts);
 assert.equal(a.length,3);assert.deepEqual(missing(...a),[]);
 assert.deepEqual(a.map(x=>Number(x.row.id)),[1,9,2]);
 assert.equal(Number(a[1].passages[0].id),9);
 assert.deepEqual(balanceContrast(d,q,{unit:{n:3}},rows,opts),rows);
 assert.deepEqual(balanceContrast(d,q+' 只看我的笔记',null,rows,opts),rows);
 assert.deepEqual(balanceContrast(d,q,null,rows,{...opts,limit:1}),rows);
});
test('同一原件中两段分别讲两个术语，补充时保留两段，不能生成重复原件',t=>{
 const {d,add}=setup(t),p=hit(1,'Fluorescence lifetime');
 add(p.row);add(row(2,'optical gain',{source_path:p.row.source_path}));
 const a=balanceContrast(d,q,null,[p],{allowed:()=>true,limit:3,cap:2});
 assert.equal(a.length,1);assert.deepEqual(missing(...a),[]);
 const b=balanceContrast(d,q,null,[p],{allowed:()=>true,limit:3,cap:1});
 assert.equal(b.length,1);assert.deepEqual(missing(...b),['optical gain']);
});
