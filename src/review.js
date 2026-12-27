import { ids, keeps, later, one, withoutRefs } from './helpers.js'

// Extract surface facts only. Number checks include a sign and common units.
// Upper-case project codes and mixed alphanumeric IDs are matched in full.
export function tokens(sentence) {
  const value=withoutRefs(sentence).normalize('NFKC').replace(/−/g,'-')
  const re=/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)|(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*(?![A-Za-z0-9])|(?<![a-zA-Z\d])[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*(?:kHz|MHz|Hz|ms|mV|mA|kWh|kW|mW|cm|mm|kg|V|A|W|s|m|g|%|°C|秒|米|次)(?![a-zA-Z]))?/gu
  return [...new Set([...value.matchAll(re)]
    .map(m=>m[0]).filter(v=>/\d/.test(v)||/^[A-Z]{2,}$/.test(v))
    .map(v=>v.replace(/[,\s]/g,'')))]
}

export function inspect(index,sentence) {
  const reject=(reason,details=[])=>({ok:false,reason,details})
  if (!one(sentence)||sentence.length>1200||!withoutRefs(sentence)) return reject('invalid-line')
  if (!/^(?:[^〔〕]|〔[A-Za-z0-9_.-]+(?:[、,，\s]+[A-Za-z0-9_.-]+)*〕)+$/u.test(sentence))
    return reject('invalid-citation')
  const refs=[...new Set(ids(sentence))]
  if (!refs.length) return reject('missing-citation')
  const missingRefs=refs.filter(id=>!index.get(id))
  if (missingRefs.length) return reject('unknown-source',missingRefs)
  const evidence=refs.map(id=>index.get(id))
  const required=tokens(sentence)
  const supported=new Set(evidence.flatMap(row=>tokens([row.title,row.text,row.date].join(' '))))
  const missing=required.filter(t=>!supported.has(t))
  if (missing.length) return reject('unsupported-token',missing)
  return {ok:true,refs,checked:required,latest:evidence.map(r=>r.date).reduce(later)}
}

// A pure compare-and-propose operation. The caller owns persistence and review.
// Passing an unchanged citation through the edit does not make old evidence new.
export function propose(index,current,{baseVersion,sentence}) {
  const stop=reason=>({ok:false,reason})
  if (!Number.isSafeInteger(baseVersion)||baseVersion<0||baseVersion!== (current?.version??0))
    return stop('stale-version')
  const review=inspect(index,sentence)
  if (!review.ok) return review
  if (current) {
    const prior=inspect(index,current.sentence)
    if (!prior.ok) return stop('invalid-prior')
    if (withoutRefs(current.sentence)===withoutRefs(sentence)) return stop('unchanged')
    const fresh=review.refs.filter(id=>!prior.refs.includes(id))
    if (!fresh.length) return stop('no-new-evidence')
    if (!fresh.some(id=>index.get(id).date>=prior.latest)) return stop('older-evidence')
    const old=new Set(tokens(current.sentence))
    const additions=review.checked.filter(t=>!old.has(t))
    const support=new Set(fresh.flatMap(id=>{
      const r=index.get(id)
      return r.date<prior.latest?[]:tokens([r.title,r.text,r.date].join(' '))
    }))
    if (additions.some(t=>!support.has(t))) return stop('unsupported-update')
    if (!keeps(current.sentence,sentence,true)) return stop('too-much-replaced')
  }
  return {
    ok:true, decision:'human-review', evidence:review,
    candidate:{version:baseVersion+1,sentence}, previous:current?{...current}:null
  }
}
