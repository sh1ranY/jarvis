import {after} from 'node:test';
import {rmSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {retrieve} from './fusion.mjs';
import {openMemoryDb} from './db.mjs';
import {ensureLibrarySchema} from './library.mjs';
import {records,syncStudy} from './records.mjs';
import {openDocument,selectedSlices} from './passages.mjs';
import {studyProjection} from './study-projection.mjs';
import {newer,selectWiki,content} from './wiki.mjs';
import {evidenceText} from './evidence.mjs';
const dataDir=mkdtempSync(join(tmpdir(),'catalog-study-'));
const {db}=openMemoryDb(dataDir);ensureLibrarySchema(db);
const corpusDir=join(dataDir,'corpus');
const hub=new DatabaseSync(':memory:');
after(()=>{hub.close();db.close();rmSync(dataDir,{recursive:true,force:true})});
const inject=records(db,corpusDir).put;
const path='study://questions/q3',prefix='历史缓存不得回答';
const meta={course:'ENGR203',qid:'q3',title:'错误答案9999',topics:['测试桁架','测试桁架']};
inject({key:path,source:'study_questions',sig:'old',type:'study_questions',title:'测试桁架 错误答案9999',meta,at:Date.now(),res:{ok:true,text:'测试桁架 '+prefix+' 答复8912\n\n'+prefix.repeat(180)}});
const q='测试桁架',row=db.prepare('SELECT * FROM chunks WHERE source_path=? LIMIT 1').get(path);
function clear(o) {
 const s=JSON.stringify(o);
 assert.match(s,/测试桁架/);assert.match(s,/本机练习库目录/);assert.doesNotMatch(s,/历史缓存|错误答案|答复8912/);
}
test('旧资料可发现，答案、引用、展开和整页不带出缓存正文',async()=>{
 assert.match(row.text,/历史缓存/);
 clear(studyProjection(db,row));
 clear(openDocument(db,row.id,q));
 clear(selectedSlices(db,q,path));
 const {rows}=await retrieve(db,dataDir,q,null,5);
 const h=rows.find(x=>x.row.source_path===path)?.row;
 assert.ok(h?.catalogOnly);
 clear(h);
 clear(evidenceText({results:[{...h,sourcePath:h.source_path,sourceType:h.source_type}]}));
 assert.match(db.prepare('SELECT text FROM chunks WHERE id=?').get(row.id).text,/历史缓存/);
});
test('练习库缓存引用不再作为原文给 Wiki 使用',()=>{
 const p={topic:{paths:[],mails:[]},aliases:[],name:'桁架',type:'课程',id:'t',builtAt:Date.now()+100,
   refs:{F1:{path,kind:'study_questions'}},brief:'错误答案9999',markdown:'# 课程\n- 错误答案9999〔F1〕'};
 assert.equal(content(db,{path,kind:'study_questions'}),'');
 assert.equal(newer(db,[p]).get('t')[0].reason,'catalog');
 const page=selectWiki(db,[p],q,null).pages[0];
 assert.ok(page.stale);assert.doesNotMatch(JSON.stringify(page),/错误答案/);
});
test('兼容旧目录。正文数据与题目字段不能冒充标题',async()=>{
 hub.exec('CREATE TABLE lectures(id INTEGER PRIMARY KEY, data TEXT); CREATE TABLE papers(id INTEGER PRIMARY KEY, data TEXT)');
 const add=(name,data)=>hub.prepare('INSERT INTO '+name+' VALUES(1,?)').run(JSON.stringify(data));
 add('lectures',{title:'虚构导学目录'});add('papers',{title:'错误答案9999',problems:[prefix]});
 const state=await syncStudy({db,corpusDir,idle:async()=>{}},sql=>hub.prepare(sql).all());
 assert.equal(state.study_lectures,'ok');
 const get=name=>db.prepare('SELECT title,text FROM chunks WHERE source_path=?').all('study://'+name+'/1');
 assert.match(JSON.stringify(get('lectures')),/虚构导学目录/);
 assert.doesNotMatch(JSON.stringify(get('papers')),/错误答案|历史缓存/);
});
