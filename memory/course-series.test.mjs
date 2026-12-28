import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {referenceOverview} from './course-series.mjs';
import {courseConflict} from './course-identity.mjs';
import {findUnitDocs,describeUnit,currentPaths} from './units.mjs';

function make(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE library_files(path,source_type,status,chunks); CREATE TABLE chunks(source_path,source_type,chunk_index,heading_path,text);');
 const add=(n,header,dir='/fixture/unmarked')=>{
   const path=dir+'/Lecture '+n+'.pdf';
   db.prepare("INSERT INTO library_files VALUES(?,'course_doc','ok',1)").run(path);
   db.prepare("INSERT INTO chunks VALUES(?,'course_doc',0,'第 1 页',?)").run(path,header);
   return path;
 };
 const topic={project:'ENGR207',unit:{kind:'lecture',n:2}};
 return {db,add,topic};
}
test('marked by the content of each document, never promoted to official or another course',t=>{
 const {db,add,topic}=make(t);
 add(1,'ENGR 207, Part B Lecture 1');add(2,'Lecture 2\nENGR207');add(3,'ENGR 207');add(4,'Unmarked material');
 assert.deepEqual(referenceOverview(db),[{code:'ENGR207',documents:3,chunks:3,lecture:[1,2,3]}]);
 const docs=findUnitDocs(db,topic);assert.equal(docs.length,1);
 assert.equal(currentPaths([{topic,docs}]).size,0);
 assert.match(describeUnit(db,topic,docs),/参考资料.*未核实/);
 assert.equal(findUnitDocs(db,{...topic,project:'ENGR223'}).length,0);
 assert.equal(findUnitDocs(db,{...topic,unit:{kind:'lecture',n:4}}).length,0);
 add(2,'ENGR207 — Lecture 2','/fixture/ENGR207');
 assert.ok(!findUnitDocs(db,topic)[0].unassigned);
});
test('reject mixed codes, a single mention, a range, a prerequisite or the wrong lecture number',t=>{
 const {db,add}=make(t);
 add(1,'ENGR 207');add(2,'ENGR207');add('3 - 5','ENGR207');
 add(6,'ENGR207 Lecture 5');add(7,'Prerequisite ENGR207');
 assert.equal(referenceOverview(db).length,0);
 add(8,'ENGR207');add(9,'ENGR207');add(10,'ENGR207');
 assert.equal(referenceOverview(db)[0].documents,5);
 add(11,'ENGR207 ENGR223');
 assert.equal(referenceOverview(db).length,0);
});
test('a recognised slide heading disagrees with the folder',()=>{
 const file={path:'/fixture/ENGR223/Lecture 1.pdf',source_type:'course_doc'};
 assert.deepEqual(courseConflict(file,'第 1 页','图里的字： ENGR 207 Part B Control Theory'),{folder:'ENGR223',declared:'ENGR207'});
 assert.equal(courseConflict(file,'第 1 页','先修 ENGR 207'),undefined);
});
