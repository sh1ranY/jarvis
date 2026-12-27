// Rebuild examples/vectors.json with the local model. Vectors are stored as int8.
import fs from 'node:fs'
import {embedder,MODEL} from '../memory/embed.mjs'
import {quantize} from '../memory/vectors.mjs'
import {archive,questions} from '../examples/archive.js'
import {pages,wikiQuestions} from '../examples/wiki.js'
const e=await embedder(),pack=v=>{const a=new Int8Array(v.length);quantize(v,a);return Buffer.from(a.buffer).toString('base64')}
const out={model:MODEL,dimensions:0,titles:{},passages:{},pages:{},questions:{}}
for (const r of archive) { out.titles[r.id]=pack(await e.document(r.title)); out.passages[r.id]=pack(await e.document(r.title+'\n'+r.text)) }
for (const p of pages) out.pages[p.id]=pack(await e.document([p.name,...p.aliases,p.brief].join(' | ')))
for (const q of [...questions.map(x=>x.q),...wikiQuestions.map(x=>x.q)]) { const v=await e.query(q); out.dimensions=v.length; out.questions[q]=pack(v) }
fs.writeFileSync(new URL('../examples/vectors.json',import.meta.url),JSON.stringify(out))
await e.dispose()
