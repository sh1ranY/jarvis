import { SourceIndex } from '../src/index.js'
import { sources } from './sources.js'

// Purposely small regression set, authored with the fixtures. No holdout claim.
export const checks=[
  ['beacon timing revision','bench-02'], ['脉冲校准','bench-02'],
  ['supply rail','power-03'], ['电源电压','power-03'],
  ['enclosure window','case-04'], ['外壳尺寸','case-04'],
  ['clock divider','clock-05'], ['时钟分频','clock-05'],
  ['cold chamber','temp-06'], ['低温记录','temp-06'],
  ['spare LED','log-07'], ['备用指示灯','log-07']
]
const index=new SourceIndex(sources)
try {
  const results=checks.map(([query,expected])=>{
    const hits=index.search(query,3)
    const rank=hits.findIndex(h=>h.id===expected||h.copies.includes(expected))+1
    return {query,expected,first:hits[0]?.id,rank:rank||null}
  })
  console.table(results)
  const n=results.length
  const top1=results.filter(r=>r.rank===1).length
  const top3=results.filter(r=>r.rank).length
  console.log({records:sources.length,distinctBodies:new Set(sources.map(s=>s.text)).size,n,top1,top3})
  if (top3!==n) process.exitCode=1
} finally { index.close() }
