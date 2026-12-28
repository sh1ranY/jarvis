import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {scheduleFor,LibraryKeeper} from './library-keeper.mjs';
const ROOTS=[{root:'/example',type:'course_doc'}];
function fake(t) {
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-watch-'));
  const changes=[],tasks=[];
  const launch=(file,args,opts)=>{
    const worker=new EventEmitter();worker.send=()=>{};worker.kill=()=>{worker.emit('close',null,'SIGTERM')};
    tasks.push({file,args,worker,opts});
    return worker;
  };
  const keeper=new LibraryKeeper({dataDir,onChange:x=>changes.push(x),onTextReady:()=>keeper.textEvents=(keeper.textEvents||0)+1,roots:ROOTS,launch});
  t.after(()=>{keeper.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  return {dataDir,changes,keeper,tasks};
}
test('课程成批变更，静候 8 秒，最迟 45 秒排队；普通文件另计',()=>{
  const f=100000;
  const delay=(patch,now=f,last=0,retry=0)=>scheduleFor({kind:'course',first:f,touched:f,...patch},now,last,retry);
  assert.equal(delay({}),8000);
  assert.equal(delay({touched:f+41000},f+42000),3000);
  assert.equal(delay({touched:f+87000},f+90000),0);
  assert.equal(delay({},f,f-2000),43000);
  assert.equal(delay({kind:'full'}),60000);
  assert.equal(delay({kind:'full'},f,f-3000),297000);
  assert.equal(delay({},f,0,f+130000),130000);
});
test('局部任务不吞后来的变动，完成消息和正常退出两者缺一不可',t=>{
  const {keeper,changes,tasks}=fake(t);
  const p=ROOTS.find(r=>r.type==='course_doc').root+'/ENGR211/Week_02/Lecture_2.pdf';
  keeper.touch(p);keeper.touch(p);
  assert.equal(keeper.pending.size,1);
  assert.ok(keeper.pending.has('course'));
  keeper.run('模拟课件更新','course');
  assert.deepEqual(tasks[0].args,['--courses-only']);
  keeper.touch(p);
  const w=tasks[0].worker;
  w.emit('message',{t:'textReady',changed:1});
  assert.equal(keeper.textEvents,1);
  w.emit('message',{t:'done',summary:{files:{ok:1}}});
  assert.equal(changes.length,0);
  w.emit('close',0,null);
  assert.deepEqual(changes,[{kind:'course',stage:'done'}]);
  assert.ok(keeper.pending.has('course')&&keeper.pending.has('full'));
  keeper.run('下一次补全','full');
  tasks[1].worker.emit('close',0,null);
  assert.equal(changes.length,1);
  assert.ok(keeper.failures===1&&keeper.pending.has('full'));
});
test('被系统中断、有错误或关闭时不发送成功信号，重试合并，旧进程消息失效',t=>{
  const {keeper,changes,tasks}=fake(t);
  keeper.run('模拟中断');
  const w=tasks[0].worker;
  w.emit('message',{t:'done',summary:{files:{ok:1}}});
  w.emit('close',null,'SIGTERM');
  assert.equal(changes.length,0);
  assert.ok(keeper.retryAt>Date.now()&&keeper.pending.has('full'));
  keeper.run('重试');assert.equal(tasks.length,1);
  keeper.retryAt=0;keeper.run('重试');
  tasks[1].worker.emit('error',Error('spawn'));
  tasks[1].worker.emit('close',1,null);
  assert.equal(keeper.failures,2);
  keeper.retryAt=0;keeper.run('最后重试');
  keeper.close();
  w.emit('message',{t:'done',summary:{}});
  assert.deepEqual(changes,[]);
  assert.equal(keeper.pending.size,0);
  assert.ok(!keeper.running);
});

test('资料同步给听、想、说让路，空闲等下句时可以继续，兼容旧引擎',async()=>{
  const {idleGate}=await import('./ingest.mjs');
  const states=[
    [{state:'listening'}],
    [{state:'listening',busy:true}],
    [{state:'speaking',busy:false}],
    [{state:'thinking'},{state:'listening',busy:false}],
    [{state:'listening',busy:false},{state:'standby'}],
  ];
  let n=0;
  await idleGate(async()=>({sessions:states[n++]||[]}),0,1)();
  assert.equal(n,5);
});
