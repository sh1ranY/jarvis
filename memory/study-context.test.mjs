import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {unitSQL} from './study-context.mjs';
import {readUnit} from './study-units.mjs';
import {evidenceText} from './evidence.mjs';
function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec('CREATE TABLE units (course,layout,id,updated_at,md,videos);CREATE TABLE unit_plans (course,layout,unit_id,data);CREATE TABLE unit_plan_progress (course,layout,unit_id,item_id,completed_at)');
 const rows=[{h:'同步检测',links:[{title:'载波恢复',kind:'video',url:'https://never.example/secret',seg:'02:10—05:22'},{title:'资料说明',kind:'link'}]},
 {h:'拓展',links:[{title:'<b>包络检测</b> https://invalid.example',role:'extra',kind:'video',seg:'10:30—11:22'}]}];
 db.prepare("INSERT INTO units VALUES ('ENGR203','week','W01',4,'不需要读取讲义正文',?)").run(JSON.stringify(rows));
 db.prepare("INSERT INTO unit_plans VALUES ('ENGR203','week','W01',?)").run(JSON.stringify({groups:[{points:[{id:'a'},{id:'b'}]}]}));
 db.exec("INSERT INTO unit_plan_progress VALUES ('ENGR203','week','W01','a',1),('ENGR203','week','W01','c',1),('ENGR203','week','W01','b',null),('ENGR211','week','W01','b',2)");
 const read=async(c,l,i,{part})=>db.prepare(unitSQL(c,l,i,part)).all();
 return {db,ask:q=>readUnit(db,'练习库 ENGR203 第一周'+q,null,{read})};
}
test('视频只读取题名和片段标注，优先匹配问题，不输出不受信任的网址',async t=>{
 const {ask}=fixture(t);
 const unit=await ask('有没有包络检测的视频');
 assert.equal(unit.status,'verified');
 assert.ok(unit.text.indexOf('包络检测')<unit.text.indexOf('载波恢复'));
 assert.match(unit.text,/2 条视频引用/);
 assert.match(unit.text,/10:30—11:22/);assert.match(unit.text,/未观看/);
 assert.doesNotMatch(unit.text,/https:|secret|资料说明|读取讲义正文/);
 assert.match(evidenceText({unit}),/study\.example\.org.+ENGR203\/unit\/week\/W01/);
});
test('进度只计算现有计划里的勾选项，取消、旧条目和其他课程都不计',async t=>{
 const {ask,db}=fixture(t);
 const result=await ask('学习进度');assert.equal(result.status,'verified');assert.match(result.text,/2 项里勾选了 1 项/);
 db.exec("UPDATE unit_plans SET unit_id='W02'");
 const gone=await ask('计划进度');assert.equal(gone.status,'missing');assert.doesNotMatch(gone.text,/勾选了 0/);
});
test('不允许借分区参数拼接查询，异常和空清单各有独立状态',async t=>{
 const {ask,db}=fixture(t);
 assert.equal(unitSQL('ENGR203','week','W01',"video; unknown"),undefined);
 assert.equal(unitSQL('ENGR203','week','W01','constructor'),undefined);
 assert.equal(unitSQL('ENGR203','week','W01','__proto__'),undefined);
 db.exec("UPDATE units SET videos='[]'");
 assert.equal((await ask('本周视频')).status,'empty');
 db.exec("UPDATE units SET videos='?'");
 assert.equal((await ask('本周视频')).status,'offline');
});
