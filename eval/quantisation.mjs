// How much ranking quality do the int8 and sign-bit stages give up?
//   JARVIS_EMBED_MODEL=... node eval/quantisation.mjs <folder with Markdown files>
// Every heading becomes a query. Exact float32 cosine is the reference.
import fs from 'node:fs'
import path from 'node:path'
import {embedder,MODEL} from '../memory/embed.mjs'
import {VectorIndex,cosine} from '../memory/vectors.mjs'

const files=fs.readdirSync(process.argv[2],{recursive:true}).filter(f=>f.endsWith('.md')&&!/node_modules/.test(f)).sort()
const passages=[],queries=[],seen=new Set()
for (const f of files) for (const part of fs.readFileSync(path.join(process.argv[2],f),'utf8').split(/^(?=#{1,4} )/m)) {
  const heading=part.match(/^#{1,4} (.+)/)?.[1].trim(),text=part.replace(/```[\s\S]*?```/g,'').trim().slice(0,1200)
  if (text.length<120||seen.has(text)) continue
  seen.add(text)
  passages.push(text)
  if (heading&&heading.length>8&&!queries.includes(heading)) queries.push(heading)
}
const e=await embedder(),vectors=[],asked=[]
for (const p of passages) vectors.push(await e.document(p))
for (const q of queries) asked.push(await e.query(q))
await e.dispose()
const index=new VectorIndex(vectors),K=10
const exact=asked.map(q=>vectors.map((v,i)=>[cosine(q,v),i]).sort((a,b)=>b[0]-a[0]).slice(0,K).map(x=>x[1]))
const overlap=run=>asked.reduce((s,q,n)=>{const got=new Set(run(q));return s+exact[n].filter(i=>got.has(i)).length/K},0)/asked.length
const share=[.0145,.05,.1,.2]   // 1,500 of 103,503 passages is 1.45%
const result={model:MODEL,files:files.length,passages:passages.length,queries:queries.length,k:K,
  int8:+overlap(q=>index.scan(q,K).map(h=>h.i)).toFixed(4),
  twoStage:share.map(s=>{const shortlist=Math.max(K,Math.round(s*passages.length));return {share:s,shortlist,overlap:+overlap(q=>index.nearest(q,K,shortlist).map(h=>h.i)).toFixed(4)}})}
console.log(JSON.stringify(result,null,1))
fs.writeFileSync(new URL('./quantisation.json',import.meta.url),JSON.stringify(result,null,1)+'\n')
