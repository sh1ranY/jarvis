import test from 'node:test'
import assert from 'node:assert/strict'
import {VectorIndex,cosine} from '../memory/vectors.mjs'
import {SourceIndex} from '../memory/search.js'
import {selectPages,named,THRESHOLD} from '../wiki/select.mjs'
import {evaluate} from '../eval/examples.mjs'

let s=3
const rnd=()=>(s=s*48271%2147483647)/2147483647-.5
const near=(v,d)=>v.map(x=>x+rnd()*d)

test('two-stage search finds close neighbours that a full scan finds',()=>{
  const centres=Array.from({length:40},()=>Array.from({length:128},rnd))
  const vectors=centres.flatMap(c=>Array.from({length:10},()=>near(c,.3)))
  const index=new VectorIndex(vectors)
  centres.forEach((c,i)=>{
    const got=index.nearest(near(c,.1),10,60).map(h=>Math.floor(h.i/10))
    assert.deepEqual(got,Array(10).fill(i))
  })
  assert.equal(index.bytes.float32/index.bytes.bits,32)
})
test('int8 scores keep the order of exact cosine on separated vectors',()=>{
  const v=[[1,0,0],[.9,.1,0],[0,1,0]],q=[1,.02,0]
  assert.deepEqual(new VectorIndex(v).scan(q).map(h=>h.i),v.map((x,i)=>[cosine(q,x),i]).sort((a,b)=>b[0]-a[0]).map(x=>x[1]))
})
test('a dimension mismatch is an error, and no vectors means words only',()=>{
  assert.throws(()=>new VectorIndex([[1,2]]).nearest([1,2,3]),TypeError)
  const index=new SourceIndex([{id:'a',date:'2026-01-01',title:'tide',text:'water level'}])
  assert.equal(index.search('tide',3,[1,2,3])[0].id,'a')
  index.close()
})
test('the example questions behave as the README says',()=>{
  const r=evaluate()
  assert.deepEqual([r.questions,r.words.top3,r.fused.top3],[16,6,15])
  for (const w of r.wiki) w.want?assert.equal(w.got[0],w.want,w.q):assert.deepEqual(w.got,[],w.q)
})
test('a page is chosen by name, or by similarity above the threshold',()=>{
  const pages=[{id:'a',name:'北湾浮标',aliases:['North Bay buoy'],vector:[1,0]},{id:'b',name:'Pier permit',aliases:[],vector:[0,1]}]
  assert.equal(named(pages[0],'the north bay buoy?'),'North Bay buoy')
  assert.equal(named(pages[1],'pier permits'),'')
  assert.deepEqual(selectPages(pages,'nothing related',[-1,-1]),[])
  assert.deepEqual(selectPages(pages,'x',[1,THRESHOLD/2]).map(r=>r.page.id),['a'])
  assert.deepEqual(selectPages(pages,'北湾浮标').map(r=>r.page.id),['a'])
})
