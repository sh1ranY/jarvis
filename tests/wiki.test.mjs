import test from 'node:test'
import assert from 'node:assert/strict'
import {SourceIndex} from '../memory/search.js'
import {archive} from '../examples/archive.js'
import {buoyPage} from '../examples/wiki.js'
import {reply,reviseBuoyPage} from '../examples/revision.mjs'
import {missing} from '../wiki/check.mjs'
import {sensitiveSentence} from '../wiki/privacy.mjs'
const index=new SourceIndex(archive)
test.after(()=>index.close())

test('supported edits are written and untouched lines stay byte for byte',async()=>{
  const {markdown,meta}=await reviseBuoyPage(index)
  assert.match(markdown,/2026-05-03 起水位尺和浮标的差在 0\.5 cm 以内/)
  assert.doesNotMatch(markdown,/原因未知/)
  for (const line of ['- 浮标在 A7 点位，水深 14 米。〔F1〕','- 2026-03-02 布放到 A7。〔F1〕']) assert.ok(markdown.split('\n').includes(line))
  assert.equal(meta.updated,'2026-05-03')
  assert.ok(meta.refs.F7&&!meta.refs.M5)
})
test('an invented number and an uncited line are refused with a reason',async()=>{
  const {markdown,meta}=await reviseBuoyPage(index)
  assert.doesNotMatch(markdown,/0\.2 cm/)
  assert.ok(meta.check.why.some(w=>w.includes('0.2')))
  assert.ok(meta.check.why.some(w=>w.includes('没引用')))
})
test('an edit that squeezes out an existing fact is refused',async()=>{
  const old='- 2026-04-20 换电池，新电池组 12.9 V。〔F4〕'
  const line=buoyPage.markdown.split('---\n').at(-1).split('\n').indexOf(old)+1
  const {markdown,meta}=await reviseBuoyPage(index,{edits:[{line,text:'- 2026-05-03 零点复核。〔F7〕'}]})
  assert.ok(markdown.split('\n').includes(old))
  assert.ok(meta.check.why.some(w=>w.includes('挤掉了原来的内容')))
})
test('dates, numbers and names have to appear in the cited source',()=>{
  const src='On 3 May the staff and the buoy agreed within 0.5 cm at A7.'
  assert.deepEqual(missing('2026-05-03 差 0.5 cm〔F7〕',src,new Set()),[])
  assert.equal(missing('2026-05-04 差 0.7 cm〔F7〕',src,new Set()).length,2)
})
test('credentials are never written, and the word alone is fine',()=>{
  assert.ok(sensitiveSentence('password: hunter2024'))
  assert.ok(sensitiveSentence('卡号 4111 1111 1111 1111'))
  assert.ok(!sensitiveSentence('密钥放在保险柜，下周更换'))
})
