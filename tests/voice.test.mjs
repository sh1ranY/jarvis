import test from 'node:test'
import assert from 'node:assert/strict'
import {afterStop,fallback,follows,isCall,isEcho} from '../voice/addressing.mjs'

test('stop phrases and the name count as calls',()=>{
  for (const t of ['停','闭嘴','贾维斯','好了好了','stop']) assert.ok(isCall(t),t)
  for (const t of ['停车场在哪','今天天气不错','等一下我们去吃饭吧']) assert.ok(!isCall(t),t)
})
test('the request after a stop phrase is kept',()=>assert.equal(afterStop('好了暂停，帮我看下一页'),'帮我看下一页'))
test('its own voice coming back from the speaker is ignored',()=>{
  const saying='浮标的零点已经对上了，差在半厘米以内。'
  assert.ok(isEcho('零点已经对上了差在半厘米',saying))
  assert.ok(!isEcho('那电池什么时候换',saying))
})
test('a question about the current reply is a follow-up',()=>{
  const context={saying:'浮标的采样间隔从三十分钟改成了十分钟。',asked:'浮标多久采一次样'}
  assert.ok(follows({text:'为什么采样间隔要改',...context}))
  assert.ok(!follows({text:'你们几点吃饭',...context}))
})
test('without a model, speech is only accepted when it names the assistant',()=>{
  assert.ok(fallback({text:'贾维斯，电池换了吗',during:'speaking'}))
  assert.ok(!fallback({text:'那个电池换了吗',during:'speaking'}))
})
