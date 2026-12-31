import test from 'node:test';
import assert from 'node:assert/strict';
import {charge, exampleView, sinusoid, views} from '../web/src/workshopView.ts';
import {studioCommand} from '../voice/studio-intent.mjs';

test('sample commands only select one built-in example', () => {
  for (const view of views) assert.equal(exampleView(view),view);
  assert.equal(exampleView('Jarvis, show RC charging!'),'lesson');
  assert.equal(exampleView('贾维斯，演示导航。'),'route');
  assert.equal(exampleView('打开一道例题'),'practice');
  for (const raw of [null, {}, '取消演示导航', '我听见他说演示电容充电', 'show the route and open a file',
      '打开题库并提交答案', 'https://example.org/', '我的学习进度', 'route'+' '.repeat(80)]) {
    assert.equal(exampleView(raw), undefined);
  }
});

test('the host distinguishes a view request from a report, quotation or a second action', () => {
  assert.deepEqual(studioCommand('演示电容充电'),{op:'lesson',topic:'rc'});
  assert.deepEqual(studioCommand('打开一道例题'),{op:'example'});
  assert.deepEqual(studioCommand('打开空白导航地图'),{op:'routeForm'});
  assert.deepEqual(studioCommand('打开 CSCI207 题库'),{op:'study',course:'CSCI207',view:'bank'});
  for (const s of ['他说打开题库','不要打开空白导航地图','演示电容充电然后发送消息','打开题库并替我提交','「打开一道例题」']) {
    assert.ok(!studioCommand(s),s);
  }
});

test('the RC slider is in milliseconds and the supply is 5 V', () => {
  assert.equal(Math.abs(charge(0)),0);
  assert.equal(charge(100).toFixed(2),'3.16');
  assert.equal((charge(500)/5*100).toFixed(1),'99.3');
  for (let t=1;t<=500;t++) assert.ok(charge(t)>charge(t-1) && charge(t)<5);
});

test('sampling at 5 Hz preserves the marked points of two different cosines', () => {
  for (let n=0; n<=5; n++) assert.ok(Math.abs(sinusoid(2,n/5)-sinusoid(3,n/5))<1e-12);
  for (const hz of [1,4]) assert.ok(Math.abs(sinusoid(hz,.2)-sinusoid(3,.2))>1);
  assert.ok(Math.abs(sinusoid(2,.5)-sinusoid(3,.5))>1);
});
