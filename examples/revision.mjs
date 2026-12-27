import {revise} from '../wiki/revise.mjs'
import {buoyPage} from './wiki.js'
// A model reply written by hand, so that the demo needs no account. Two edits
// follow the notes. One invents a reading of 0.2 cm, and one drops a citation.
const unknown=buoyPage.markdown.split('---\n').at(-1).split('\n').findIndex(s=>s.includes('原因未知'))+1
export const reply={
  now:'2026-05-03 起水位尺和浮标的差在 0.5 cm 以内。之前差 3 cm 是岸边固定桩歪了，不是传感器的问题。〔F7〕',
  brief:'零点对上了，差在 0.5 cm 以内，之前是固定桩歪了',
  edits:[
    {section:'时间线',text:'- 2026-05-03 拧紧固定桩后复核，全潮差在 0.5 cm 以内。〔F7〕'},
    {line:unknown,text:'',why:'原因已经查清，是岸边的固定桩歪了。〔F7〕'},
    {section:'关键事实',text:'- 复核后的零点差是 0.2 cm。〔F7〕'},
    {section:'时间线',text:'- 2026-04-25 检查固定桩，西侧那根歪了大约两度。'}
  ]
}
export async function reviseBuoyPage(archive,patch=reply) {
  const src=new Map([['F6','log-06'],['F7','log-07']].map(([k,id])=>{const r=archive.get(id);return [k,{path:id,title:r.title,date:r.date,kind:'note',text:r.text}]}))
  const text=[...src].map(([k,r])=>`〔${k}〕${r.date} ${r.title}\n${r.text}`).join('\n\n')
  const check={total:0}
  // The second call asks a model to compare each line with its source. Here it
  // returns the lines unchanged, so only the programmatic checks can object.
  const review=async prompt=>JSON.stringify(JSON.parse(prompt.slice(prompt.indexOf('{"sentences"'))).sentences)
  const page={...buoyPage,topic:{id:'buoy'}}
  return revise(archive,page,[],'',{src,text},async()=>JSON.stringify(patch),check,review)
}
