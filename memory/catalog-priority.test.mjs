import {test} from 'node:test';
import assert from 'node:assert/strict';
import {catalogQuestion as parse} from './catalog-question.mjs';
import {triage,priorityReport,matchesRecord} from './catalog-priority.mjs';
const f=(leaf,type='course_doc',opt={})=>({path:'/fixtures/'+leaf,type,size:320,mtimeMs:50,ctimeMs:70,...opt});
const r=(file,props={})=>({status:'ok',source_type:file.type,path:file.path,chunks:1,mtime_ms:50,ctime_ms:70,size:320,...props});
const index=a=>new Map(a.map(x=>[x.path,x]));
const check=(a,b,opts={})=>triage(index(a),index(b),opts);
const total=a=>Object.values(a).reduce((x,y)=>x+y,0);
test('recommendations stay local and distinct from ordinary inventory',()=>{
 const yes=['我现在数据库还有没有值得放进去的数据？','有没还没做切分的数据但是值得放进去','哪些新资料值得优先补进数据库','本机资料库还有哪些新资料值得优先补录？','哪些文件还没做切分，值得优先放进去？','本地有多少份没切分的文件值得补录？','我现在数据库你看一下还有没有就是它是否是全部都给我弄好了还有没有值得放进去的数据就是还没有做切分的数据但是值得放进去的'];
 for(const q of yes)assert.deepEqual(parse(q),{scope:'library',priorities:true},q);
 assert.equal(parse('下学期哪些课件值得优先补进资料库？').next,true);
 assert.equal(parse('ENgR 315 第三讲的课件哪些值得优先补进资料库？').unit.n,3);
 assert.deepEqual(parse('我的资料库还有哪些文件没入库？'),{scope:'library'});
});
test('does not take over subject questions or actions',()=>{
 const no=['这课件哪些内容值得记进笔记？','CSCI207 数据库有哪些索引？','ENGR223 的课件哪些值得优先学习','哪些课件值得记住？','线上有哪些新文件值得补录？','微信还有哪些数据值得补录？','本机哪些文件值得补录，直接导入','帮我把值得收录的课件入库','帮我把值得的都加进资料库','课件哪些值得买？','哪些内容值得记进个人笔记','哪些课件值得入库？然后补录','本地课件有哪些值得重新切分？','去网上找哪些课程值得入库','哪些课件值得优先放进报告？','哪些内容值得放进包里？','怎样做数据库索引','哪些论文值得加进我的数据库？并发给同学','哪些课件值得先切分然后提交','我有哪些课程要复习？'];
 for(const q of no)assert.equal(parse(q),null,q);
});
test('metadata distinguishes replacing a file, duplicate, changed, missing, conflict and recovery',()=>{
 const v=[f('ENGR315/lecture 2.pdf'),f('ENGR315/lecture 3.pdf'),f('ENGR315/lecture 4.pdf'),f('ENGR315/lecture 5.pdf'),f('ENGR315/lecture 6.pdf'),f('ENGR315/lecture 7.pdf'),f('ENGR315/lecture 8.pdf')];
 const z=[r(v[0]),r(v[1],{status:'dup'}),r(v[2],{size:1}),r(v[3],{mtime_ms:1}),r(v[4],{ctime_ms:1}),r(v[5],{status:'error'})];
 const a=check(v,z);
 assert.equal(a.add.course,1);assert.equal(a.modified.course,3);assert.equal(a.problem,1);
 assert.equal(matchesRecord(z[4],v[4]),false);
 const empty=[f('ENGR315/思维导图.html'),f('ENGR315/raw.log.txt'),f('Methods.md','project_doc'),f('ENGR315/blank.pdf'),f('ENGR315/scan.pdf'),f('ENGR315/empty.md','obsidian',{size:0})];
 const n=check(empty,empty.map((x,i)=>r(x,{status:'empty',size:x.size,detail:i===4?'扫描件未识别':'没有文字'})));
 assert.equal(n.recover,3);assert.equal(total(n.add)+total(n.modified),0);
});
test('screens known sensitive names, non-lecture files, and ambiguous courses',()=>{
 const paths=['ENGR315/sample exam.pdf','ENGR315/Quiz.md','ENGR315/习题.txt','ENGR315/answer sheet.doc','ENGR315/课后题.pdf','ENGR315/往年/lecture.pdf','ENGR315/护照.pdf','ENGR315/secret.md','ENGR315/复习计划.pdf','ENGR315/vendor/README.md','练习库/CSCI399/lecture 1.md','ENGR315/成绩单.pdf','ENGR315/quiz.vtt'];
 const rows=[...paths.map(p=>f(p)),f('readme.md','profile'),f('实验设计说明.md','wechat_file'),f('personal diagrams.png','obsidian'),f('lecture 2.md','course_doc'),f('ENGR315/CSCI312 slides.pdf'),f('ENGR315/MATH103 lecture.pdf'),f('ENGR315/lesson.pdf')];
 const a=check(rows,[r(rows.at(-1))],{guard:()=>true});
 assert.equal(total(a.add),0);assert.equal(a.conflict,3);assert.equal(a.uncertain,1);assert.ok(a.blocked>=paths.length);
});
test('no filenames, private identifiers, course titles or contents in the preview',()=>{
 const rows=[f('ENGR315/hidden-personal-identifier.md'),f('project/hidden-personal-identifier-验证计划.md','project_doc'),f('project/hidden-personal-identifier-README.md','documents'),f('movie/hidden-personal-identifier.vtt','documents')];
 const a=check(rows,[]);
 assert.deepEqual(a.add,{course:1,project:1,evidence:1,captions:1});
 const t=priorityReport(index(rows),new Map());
 assert.match(t.spoken,/4 份/);
 assert.doesNotMatch(t.text+t.spoken,/hidden|personal|identifier|\.md|ENGR|\/Users|Desktop/i);
 assert.match(t.text,/未自动导入/);
});
