// node --experimental-strip-types --test tools/result-motion.test.mjs
import {test} from 'node:test';
import assert from 'node:assert/strict';
import { ResultFlow, asksFor } from '../src/resultMotion.ts';

const messages={type:'messages',people:19,groups:3,total:280,chats:[]};
const references={type:'references',items:[{id:'4',title:'课堂讲义',snippet:'sample'}]};
const exam={course:'ABC100',daysLeft:7};
const cases=[
  ['今天微信谁找过我？', messages],
  ['帮我找一下刚才那份课件的出处', references],
  ['今天先干什么', {type:'today',exams:[exam]}],
  ['还有几天考试', {type:'deadlines',exams:[exam],upcoming:[],overdue:[]}],
  ['看一下复习进度', {type:'study',courses:[{course:'A',attempts:5,accuracy:60}]}],
  ['这两周精力都花在哪了', {type:'attention',total:10,days:[],byProject:[{project:'课程',n:5}]}],
  ['任务做完了吗', {type:'task',jobs:[{id:'0',state:'completed',changed:[]}]}],
  ['贾维斯你把我的数据板打开', {type:'board',library:{files:20,chunks:200,vectorChunks:151}}],
];
for (const [q,c] of cases) test(c.type+' · 已确认请求与卡片须匹配',()=>{
  const f=new ResultFlow();
  assert.equal(f.accept({card:c}).cue,undefined);
  f.begin('turn_1',q);
  assert.equal(f.accept({turn:'turn_1',card:c}).cue?.type,c.type);
  assert.equal(f.accept({turn:'turn_1',card:c}).cue,undefined);
});
for(const q of ['你好','别打开微信','不要显示消息','微信怎么接进来的','我说的是这个词，群聊','比如说我想查微信','你跟别人说的微信是什么','如果我说帮我找一条消息','解释一下消息通知机制','我没让你看微信']) test('不弹隐私摘要 · '+q,()=>{
  assert.equal(asksFor('messages',q),false);
});
test('半包、负值、NaN、字段矛盾和空引用，不能顶掉完整卡',()=>{
  const f=new ResultFlow();
  f.begin('t','帮我查一下消息和资料');
  for (const card of [{...messages,total:undefined},{...messages,people:-1},{...messages,groups:NaN},
    {...messages,total:21},{...messages,chats:[{}]},{...references,items:[]},{type:'study'}, {type:'attention'}]) {
    assert.equal(f.accept({turn:'t',card}).skip,true);
  }
  assert.equal(f.accept({turn:'t',card:messages}).cue?.type,'messages');
});
test('无通知及不足五次作答，显示原来的空状态',()=>{
  const f=new ResultFlow();
  f.begin('t','看消息和学习情况');
  assert.deepEqual(f.accept({turn:'t',card:{...messages,total:0,people:0,groups:0}}),{});
  assert.deepEqual(f.accept({turn:'t',card:{type:'study',courses:[{course:'A',attempts:4,accuracy:100}]}}),{});
});
test('打断、关闭、换轮和迟到包',()=>{
  const f=new ResultFlow();
  f.begin('a','课件');
  assert.ok(f.accept({turn:'a',card:references}).cue);
  f.close('references');
  assert.ok(f.accept({turn:'a',card:references}).skip);
  f.begin('b','微信消息');
  assert.equal(f.cancel('a'),false);
  assert.ok(f.accept({turn:'a',card:references}).skip);
  assert.ok(f.accept({turn:'b',card:messages}).cue);
  f.cancel('b');
  assert.ok(f.accept({turn:'b',card:messages}).skip);
  f.request('messages');
  assert.ok(!f.accept({card:messages}).skip);
});
test('自动问候、非活动窗口和后台刷新不弹',()=>{
  const f=new ResultFlow();
  f.begin('t','看微信消息');
  assert.deepEqual(f.accept({turn:'say_123',card:messages}),{});
  assert.deepEqual(f.accept({turn:'t',card:messages},false),{});
  assert.deepEqual(f.accept({refresh:true,card:messages}),{});
});
test('手动点击可选模板，相同结果不重播，只有新消息数动一下',()=>{
  const f=new ResultFlow();
  f.request('messages');
  assert.ok(f.accept({card:messages},true,0).cue);
  f.begin('t','看一下微信');
  assert.equal(f.accept({turn:'t',card:messages},true,7000).cue,undefined);
  f.begin('u','消息呢');
  assert.deepEqual(f.accept({turn:'u',card:{...messages,total:281}},true,7100).cue.changed,[2]);
  assert.equal(f.accept({turn:'u',card:{...messages,total:282}},true,7200).cue,undefined);
});
test('先到 Wiki，再到多条相关文件，每轮只弹一次',()=>{
  const f=new ResultFlow();
  f.begin('t','帮我查一下资料');
  assert.equal(f.accept({turn:'t',card:references}).cue.type,'references');
  assert.deepEqual(f.accept({turn:'t',card:{...references,items:[...references.items,{id:'5',title:'论文'}]}}),{});
});

import {samples,sampleFor} from '../src/sampleRequests.ts';
test('Public demo commands select all eight motions in English and Chinese, with no partial matches',()=>{
  const zh=['消息','微信收发','来源','今天','日程','学习','注意力','任务','贾维斯，你把我的数据板打开。'];
  const shapes=new Set();
  for (const [i,[key,{type,prompt}]] of Object.entries(samples).entries()){
    shapes.add(type);
    for(const request of [key,prompt,zh[i]]){
      assert.equal(sampleFor(request),key);
      assert.equal(asksFor(type,request),true);
    }
    assert.equal(sampleFor('Do not '+prompt),undefined);
  }
  assert.equal(shapes.size,8);
  for(const s of ['skip messages','which map?','删除消息','微信是怎么接入的','__proto__','constructor'])assert.equal(sampleFor(s),undefined);
});
