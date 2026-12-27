// Wiring check on the fictional archive: words only, then all three lists.
import {SourceIndex} from '../memory/search.js'
import {cosine} from '../memory/vectors.mjs'
import {selectPages} from '../wiki/select.mjs'
import {vectors} from '../examples/load.mjs'
import {archive,questions} from '../examples/archive.js'
import {pages,wikiQuestions} from '../examples/wiki.js'
export function evaluate() {
  const v=vectors(),index=new SourceIndex(archive,v)
  const rank=(q,want,vector)=>index.search(q,24,vector).findIndex(h=>want.includes(h.id))+1||null
  const rows=questions.map(({q,want})=>({q,words:rank(q,want),fused:rank(q,want,v.questions[q])}))
  const count=(k,n)=>rows.filter(r=>r[k]&&r[k]<=n).length
  const withVectors=pages.map(p=>({...p,vector:v.pages[p.id]}))
  const wiki=wikiQuestions.map(({q,want})=>{const s=selectPages(withVectors,q,v.questions[q]);return {q,want,got:s.map(x=>x.page.id),sim:+(Math.max(0,...withVectors.map(p=>cosine(v.questions[q],p.vector)))).toFixed(3)}})
  index.close()
  return {questions:rows.length,words:{top1:count('words',1),top3:count('words',3)},fused:{top1:count('fused',1),top3:count('fused',3)},rows,wiki}
}
if (import.meta.filename===process.argv[1]) { const r=evaluate(); console.table(r.rows); console.log(r.words,r.fused); console.table(r.wiki) }
