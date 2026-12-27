import { SourceIndex, propose } from '../src/index.js'
import { sources } from './sources.js'

const index = new SourceIndex(sources)
try {
  const query=process.argv.slice(2).join(' ') || 'LUMA beacon 脉冲校准'
  console.log('Search:',query)
  console.table(index.search(query).map(h=>({id:h.id,score:h.score.toFixed(4),copies:h.copies.join(', '),title:h.title})))
  const current={ version:1,sentence:'The LUMA beacon uses a 40 ms pulse on the indoor bench. 〔bench-01〕' }
  for (const ms of [35,25]) {
    const sentence=`The LUMA beacon uses a ${ms} ms pulse on the indoor bench. 〔bench-02〕`
    console.log(propose(index,current,{baseVersion:1,sentence}))
  }
} finally { index.close() }
