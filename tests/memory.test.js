import test from 'node:test'
import { strict as assert } from 'node:assert'
import { SourceIndex, terms, fuse } from '../memory/search.js'
import { inspect, propose, tokens } from '../memory/review.js'
import { sources } from './fixtures.js'
const index=new SourceIndex(sources)
test.after(()=>index.close())
const old='The LUMA beacon uses a 40 ms pulse on the indoor bench. 〔bench-01〕'
const current=Object.freeze({version:1,sentence:old})
const change=old.replace('40','25').replace('01','02')
const edit=(sentence,baseVersion=1)=>propose(index,current,{sentence,baseVersion})
test('separates mixed scripts and normalises full-width text',()=>{
  assert.deepEqual(terms('ＡＢＣ 灯标脉冲ABC'),['abc','灯标','标脉','脉冲'])
})
test('single Han characters are searchable',()=>assert.equal(index.search('壳')[0].id,'case-04'))
test('scores accumulate per channel, not per duplicate row',()=>{
  const h=fuse({title:['a','a'],body:['b','a'],lexical:['a']})
  assert.equal(h[0].id,'a')
  assert.equal(h[0].score,1/10+0.8/11+0.6/10)
  assert.deepEqual(Object.keys(h[0].contributions),['title','body','lexical'])
})
test('returns one hit per identical body and preserves other IDs',()=>{
  const hits=index.search('beacon 脉冲校准')
  assert.equal(hits[0].id,'bench-02')
  assert.deepEqual(hits[0].copies,['copy-02'])
  assert(!hits.some(h=>h.id==='copy-02'))
})
test('search has bounded input and no executable FTS syntax',()=>{
  assert.deepEqual(index.search('""!?'),[])
  assert.deepEqual(index.search('cabbages'),[])
  assert.doesNotThrow(()=>index.search('") OR * ('))
  assert.throws(()=>index.search('a',0),RangeError)
  assert.throws(()=>index.search('a'.repeat(2049)),TypeError)
  assert.throws(()=>index.search(Array.from({length:65},(_,n)=>n).join(' ')),RangeError)
})
test('invalid dates, IDs and duplicate IDs are rejected',()=>{
  const base=sources[0]
  for(const patch of [{id:'bad id'},{id:'x/y'},{date:'2026-02-29'},{text:''}]){
    assert.throws(()=>new SourceIndex([{...base,...patch}]),TypeError)
  }
  assert.throws(()=>new SourceIndex([base,base]),TypeError)
})
test('source records cannot be edited through the public view',()=>{
  assert.throws(()=>{index.get('bench-01').date='2026-12-12'})
})
test('dates, decimals, units, signs and labels are distinct',()=>{
  assert.deepEqual(tokens('LUMA 2026-01-03 -5 °C 3.3 V 12mm 2,140 Hz 〔bench-01〕'),
    ['LUMA','2026-01-03','-5°C','3.3V','12mm','2140Hz'])
})
for(const [label,line,reason] of [
 ['missing reference','A note','missing-citation'],
 ['invalid bracket','text 〔bench-01','invalid-citation'],
 ['blank label','text 〔〕','invalid-citation'],
 ['missing ID','text 〔void〕','unknown-source'],
 ['multiple lines','text\ntext 〔bench-01〕','invalid-line'],
 ['empty claim','〔bench-01〕','invalid-line'],
 ['wrong date','2025-04-02 〔bench-01〕','unsupported-token'],
 ['wrong units','LUMA 40 s 〔bench-01〕','unsupported-token'],
 ['wrong sign','5 °C 〔temp-06〕','unsupported-token'],
 ['short number','2 mm 〔case-04〕','unsupported-token'],
 ['wrong device','NOVA 3.3 V 〔power-03〕','unsupported-token']
])test('declines '+label,()=>assert.equal(inspect(index,line).reason,reason))
test('supports multiple sources and a Chinese separator',()=>{
  assert(inspect(index,'2026-04-10 电压 3.3 V，窗口 12 mm 〔power-03、case-04〕').ok)
})
test('initial proposals are explicit, versioned and reversible',()=>{
  const initial=propose(index,null,{sentence:old,baseVersion:0})
  assert.deepEqual(initial.candidate,current)
  assert.equal(initial.previous,null)
  const next=edit(change)
  assert.equal(next.decision,'human-review')
  assert.deepEqual(next.previous,current)
  assert.equal(next.candidate.version,2)
  assert.equal(current.sentence,old)
})
test('does not overwrite newer information',()=>{
  const latest=edit(change).candidate
  assert.equal(propose(index,latest,{sentence:old,baseVersion:2}).reason,'older-evidence')
  assert.equal(edit(change,0).reason,'stale-version')
})
test('attaching an unrelated new citation cannot launder an old value',()=>{
  const latest=edit(change).candidate
  const sentence=old.replace('01〕','01,power-03〕')
  assert.equal(propose(index,latest,{sentence,baseVersion:2}).reason,'unsupported-update')
})
test('unchanged text, recycled citations and unrelated rewrites are stopped',()=>{
  assert.equal(edit(old).reason,'unchanged')
  assert.equal(edit(old.replace('uses','needs')).reason,'no-new-evidence')
  assert.equal(edit('A clear window is 12 mm thick. 〔case-04〕').reason,'too-much-replaced')
})
test('known limitation: a negation can pass these surface checks',()=>{
  assert(inspect(index,'The LUMA beacon never uses a 25 ms pulse. 〔bench-02〕').ok)
})
test('empty index has no results, and close is idempotent',()=>{
  const temp=new SourceIndex([])
  assert.deepEqual(temp.search('NOVA'),[])
  temp.close()
  temp.close()
})
