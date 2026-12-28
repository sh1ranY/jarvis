import {test} from 'node:test';
import assert from 'node:assert/strict';
import {explicitIndicators,unsupportedIndicators} from './academic.mjs';
const doc=(text,opts={},meta={})=>({row:{title:'BCNF 3NF',source_type:'course_doc',source_path:'/test/CSCI207/Lecture.pdf',...opts},passages:[{text,...meta}]});
const q='CSCI207 的 BCNF 和第三范式有什么不同？';
const missing=(...r)=>unsupportedIndicators(q,null,r);
test('课程术语需要正文支持，标题、别课、旧卷、定位符都不算',()=>{
 assert.deepEqual(missing(doc('这里写有一个一般例子。')),['BCNF','第三范式']);
 assert.deepEqual(missing(doc('介绍 3NF。')),['BCNF']);
 assert.deepEqual(missing(doc('Boyce-Codd normal form is stronger than Third Normal Form.')),[]);
 assert.deepEqual(missing(doc('BCNF 3NF',{source_path:'/tmp/ENGR206/Week 1'}),doc('BCNF 3NF',{source_type:'mail'}),doc('BCNF 3NF',{source_path:'/test/CSCI207/题库.txt'}),doc('BCNF 3NF',{},{catalogOnly:true})),['BCNF','第三范式']);
 assert.deepEqual(missing(doc('notBCNF 23NF')),['BCNF','第三范式']);
 assert.deepEqual(missing(doc('BCNF'),doc('3NF')),[]);
});
test('只核对特定课程的术语，不把学号、文件格式、问句、讲次当作概念',()=>{
 for(const q of ['明天读 PDF 和 PPT 吗','CSCI207 W03 的 PDF 和课件','ENGR281 MC2 的 PPT','ENGR281 的试卷 ESP32','COMPARE CSCI201 AND CSCI207 SQL','问一下邮件里的 BCNF','CSCI207 题库里的 3NF'])assert.deepEqual(explicitIndicators(q),[],q);
 assert.equal(explicitIndicators('CSCI201 “故障注入” 的课程内容')[0].name,'故障注入');
 assert.equal(explicitIndicators('IIR 与 FIR 哪个？',{project:'ENGR270'}).length,2);
 assert.equal(explicitIndicators('CSCI207 的 “BCNF” 和 BCNF 都出现了吗？').length,1);
 assert.ok(explicitIndicators('ENGR281 ESP32')[0].test('Esp 32'));
});
