// A walk through the four parts, on fictional data and without a model.
import {SourceIndex} from '../memory/search.js'
import {vectors} from './load.mjs'
import {archive} from './archive.js'
import {buoyPage,pages} from './wiki.js'
import {reviseBuoyPage} from './revision.mjs'
import {selectPages} from '../wiki/select.mjs'
import {judgeCommand} from '../guard/work-guard.mjs'
const h=t=>console.log('\n\x1b[1m'+t+'\x1b[0m')
const v=vectors(),index=new SourceIndex(archive,v)

const q='What caused the three centimetre mismatch?'
h('1. Search  '+q)
console.log('words only  ',index.search(q,3).map(x=>x.id).join(', ')||'nothing')
console.table(index.search(q,3,v.questions[q]).map(x=>({id:x.id,title:x.title,...Object.fromEntries(['title','body','lexical'].map(k=>['from '+k,(x.contributions[k]??0).toFixed(3)])),score:x.score.toFixed(3)})))

h('2. Which wiki page answers "Is the offset at A7 fixed yet?"')
const w='Is the offset at A7 fixed yet?'
console.log(selectPages(pages.map(p=>({...p,vector:v.pages[p.id]})),w,v.questions[w]).map(s=>`${s.page.name}  similarity ${s.sim.toFixed(2)}  named "${s.hit}"`).join('\n'))

h('3. Nightly revision of that page, with two new notes')
const {markdown,meta}=await reviseBuoyPage(index)
const before=buoyPage.markdown.split('\n'),after=markdown.split('\n')
for (const l of before) if (!after.includes(l)) console.log('\x1b[31m- '+l+'\x1b[0m')
for (const l of after) if (!before.includes(l)) console.log('\x1b[32m+ '+l+'\x1b[0m')
console.log('refused:',meta.check.why.join('; '))

h('4. Commands an agent wants to run')
for (const c of ['grep -rn "rm -rf" notes','rm -rf notes','git push origin main','trash old.txt','sudo ls'])
  { const r=judgeCommand(c,{cwd:'/Users/demo/Desktop'}); console.log((r?'ask  ':'allow')+'  '+c+(r?'   ← '+r.kind:'')) }
index.close()
