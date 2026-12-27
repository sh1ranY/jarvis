import { DatabaseSync } from 'node:sqlite'
import { ranks } from './helpers.js'

// The private connectors and vector index are deliberately absent. Build the
// three rank lists from explicit input, with no filesystem or network fallback.
export function terms(input, indexSingles=false) {
  const text = String(input).normalize('NFKC').toLowerCase()
  const words = text.match(/\p{Script=Han}+|[[\p{Letter}\p{Number}]--\p{Script=Han}]+/gv) || []
  return [...new Set(words.flatMap(word => {
    if (!/\p{Script=Han}/u.test(word)) return [word]
    const letters = [...word]
    if (letters.length === 1) return letters
    const pairs = letters.slice(1).map((c,i) => letters[i] + c)
    return indexSingles ? [...pairs,...letters] : pairs
  }))]
}

// Preserve zero-based ranks and weights from the working retrieval pipeline.
export function fuse({ title, body, lexical }) {
  const aggregate = new Map()
  for (const [name,list,weight] of [['title',title,1],['body',body,0.8],['lexical',lexical,0.6]]) {
    for (const [id,i] of ranks(list)) {
      if (!aggregate.has(id)) aggregate.set(id, { id, score:0, contributions:{} })
      const hit = aggregate.get(id)
      const score = weight / (10 + i)
      hit.contributions[name] = score
      hit.score += score
    }
  }
  return [...aggregate.values()].sort((a,b) => b.score - a.score || a.id.localeCompare(b.id,'en'))
}

export class SourceIndex {
  #db = new DatabaseSync(':memory:')
  #byId = new Map()
  #copies = new Map()
  constructor(records) {
    try {
      this.#db.exec('CREATE VIRTUAL TABLE docs USING fts5(id UNINDEXED, title, body)')
      const insert = this.#db.prepare('INSERT INTO docs(id,title,body) VALUES (?, ?, ?)')
      for (const {id,date,title,text} of records) {
        if (typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id)||this.#byId.has(id))
          throw new TypeError('Missing, invalid or duplicate source ID')
        if (typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
            !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
          throw new TypeError('Expected a valid ISO calendar date')
        if (![title,text].every(v=>typeof v==='string'&&v.trim())) throw new TypeError('Empty source')
        const row = Object.freeze({id,date,title,text})
        this.#byId.set(id,row)
        if (!this.#copies.has(text)) this.#copies.set(text,[])
        this.#copies.get(text).push(id)
        insert.run(id,terms(title,true).join(' '),terms(text,true).join(' '))
      }
    } catch (err) { this.close(); throw err }
  }
  get(id) { return this.#byId.get(id) }
  search(query,limit=5) {
    if (typeof query!=='string'||query.length>2048) throw new TypeError('Expected a short text query')
    if (!Number.isInteger(limit)||limit<1||limit>100) throw new RangeError('Limit must be 1–100')
    const parts = terms(query)
    if (!parts.length) return []
    if (parts.length>64) throw new RangeError('At most 64 distinct search terms')
    const match = this.#db.prepare('SELECT id FROM docs WHERE docs MATCH ? ORDER BY rank, id')
    const expression = parts.map(x=>'"'+x+'"').join(' OR ')
    const ranked = col => match.all(col+' : ('+expression+')').map(row=>row.id)
    const title = ranked('title'), body = ranked('body')
    const lexical = [...new Set([...title,...body])].map(id=>{
      const row=this.get(id), tokens=new Set(terms(row.title+' '+row.text,true))
      return {id,matches:parts.filter(x=>tokens.has(x)).length}
    }).sort((a,b)=>b.matches-a.matches||a.id.localeCompare(b.id,'en')).map(x=>x.id)
    const seen = new Set(), hits = []
    for (const hit of fuse({title,body,lexical})) {
      const doc=this.get(hit.id)
      if (seen.has(doc.text)) continue
      seen.add(doc.text)
      hits.push({...hit, title:doc.title, date:doc.date, copies:this.#copies.get(doc.text).filter(id=>id!==hit.id)})
      if (hits.length===limit) break
    }
    return hits
  }
  close(){ if (this.#db.isOpen) this.#db.close() }
}

