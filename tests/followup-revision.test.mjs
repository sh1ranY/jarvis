import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {reviewEvent,revisionCue} from '../inbox/followup-revision.mjs';

const base={chat_id:'group-a',source:'wechat',sender:'通知人',kind:'group',at:20,text:'周六早上九点在北门集合，参加河岸观察工坊。'};
const what='周六早上九点在北门参加河岸观察工坊';
const updated='考虑到明天的天气，河岸观察工坊延期到周日。';
const cue=(text,other={})=>revisionCue(what,base,{...base,text,at:30,...other});
test('同一事件和发言人，区分确定提示、否定、传闻、相邻活动和个人退出',()=>{
 for(const text of [updated,'河岸观察工坊改到周四了。','河岸观察工坊的地点换到北门','决定取消本次河岸观察工坊。'])assert.ok(cue(text),text);
 for(const text of ['考虑取消河岸观察工坊','河岸观察工坊正在考虑延期','如果河岸观察工坊延期怎么办？','听说河岸观察工坊延期','河岸观察工坊并没有延期。',
   '河岸观察工坊照常，城市舞会取消。','河岸观察工坊已满。另外的工作坊取消了。','那个工作坊推迟到周三。','周六早上九点在北门集合，另一场焊接课取消。',
   '河岸观察工坊是否取消','河岸观察工坊时间不变','我个人取消了河岸观察工坊的报名。','河岸观察工坊可以点这里取消报名。','河岸观察工坊取消通知是假的。','河岸观察工坊的投影仪换成新的了','河岸观察工坊请提前到场。','河岸观察工坊改到周四，验证码 123456'])
  assert.equal(cue(text),false,text);
 for(const other of [{source:'other'},{sender:'另一人'},{kind:'person'},{chat_id:'other'},{at:20},{at:10}])assert.equal(cue(updated,other),false);
 assert.equal(revisionCue('参加小组会议',{...base,text:'小组会议'}, {...base,at:30,text:'小组会议改在周三'}),false);
});

test('a correction flags a reminder for review, without editing the event', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE messages(id PRIMARY KEY, source, chat_id, kind, sender, address, subject, text, at)');
  const put = db.prepare('INSERT INTO messages VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)');
  for (const [id, text, at] of [[1,base.text,20], [2,updated,30]])
    put.run(id,base.source,base.chat_id,base.kind,base.sender,text,at);
  const event = {kind:'event', message_id:1, source:base.source, what};
  assert.deepEqual(reviewEvent(db,event,25),event);
  assert.deepEqual(reviewEvent(db,event,35),{...event,needsReview:true});
  assert.equal(event.needsReview,undefined);
});
