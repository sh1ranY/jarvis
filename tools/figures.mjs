// Draw the README figures from eval/*.json. Each one has a light and a dark file.
import fs from 'node:fs'
const load=f=>JSON.parse(fs.readFileSync(new URL('../eval/'+f,import.meta.url)))
const results=load('results.json'),speed=load('latency.json')
const themes={
  light:{bg:'#ffffff',ink:'#191919',dim:'#666666',line:'#d9d9d6',panel:'#f6f5f1',blue:'#257de0',orange:'#f47230',aqua:'#00b894',gray:'#c9c8c3',on:'#ffffff'},
  dark:{bg:'#0d1117',ink:'#efefef',dim:'#9c9c9c',line:'#343941',panel:'#161b22',blue:'#338ced',orange:'#e76624',aqua:'#00a888',gray:'#4b515b',on:'#ffffff'}}
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;')
const T=(x,y,s,o={})=>`<text x="${x}" y="${y}" fill="${o.c}" font-size="${o.s??15}" font-weight="${o.w??400}" text-anchor="${o.a??'start'}">${esc(s)}</text>`
const R=(x,y,w,h,f,o={})=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.r??4}" fill="${f}"${o.st?` stroke="${o.st}"`:''}${o.d?` stroke-dasharray="${o.d}"`:''}/>`
const L=(d,c,o={})=>`<path d="${d}" fill="none" stroke="${c}" stroke-width="${o.w??1.5}"${o.d?` stroke-dasharray="${o.d}"`:''}${o.m?` marker-end="url(#${o.m})"`:''}${o.n?` marker-start="url(#${o.n})"`:''}/>`
const svg=(w,h,t,body,label)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" font-family="-apple-system,'Helvetica Neue',Arial,sans-serif"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" fill="${t.dim}"/></marker></defs><rect width="${w}" height="${h}" fill="${t.bg}"/>${body}</svg>\n`

function architecture(t) {
  const box=(x,y,w,h,title,lines,accent)=>R(x,y,w,h,t.panel,{r:10,st:t.line})+(accent?R(x,y+16,4,24,accent,{r:2}):'')+T(x+20,y+34,title,{c:t.ink,s:18,w:600})+lines.map((l,i)=>T(x+20,y+62+i*23,l,{c:t.dim,s:14.5})).join('')
  let b=R(20,64,848,556,'none',{r:14,st:t.line,d:'5 6'})+T(40,46,'On the Mac',{c:t.ink,s:16,w:600})+R(904,64,276,556,'none',{r:14,st:t.line,d:'5 6'})+T(924,46,'Cloud models',{c:t.ink,s:16,w:600})
  b+=box(44,92,240,132,'You',['Mac app, always listening','Phone, paired, text only'],t.aqua)
  b+=box(330,92,512,132,'Voice engine',['Silero VAD   →   Whisper small   →   end-of-turn rules','Breeze TTS 2, one sentence at a time','Python and MLX, on the GPU'],t.aqua)
  b+=box(330,272,512,146,'Gateway',['Decides whether you are speaking to it','Gathers evidence, streams the reply, handles interruption','Checks every command before a job may run it','Node.js, one port'],t.blue)
  b+=box(44,272,240,146,'Interface',['Orb and captions','Cards, library map, wiki','React'],t.blue)
  b+=box(44,460,376,136,'Archive',[`${results.archive.files.toLocaleString('en-GB')} files in SQLite`,`${results.archive.wordPassages.toLocaleString('en-GB')} word passages (FTS5)`,`${results.archive.vectorPassages.toLocaleString('en-GB')} vectors (Qwen3-Embedding 0.6B)`],t.orange)
  b+=box(466,460,376,136,'Wiki',[`${results.archive.wikiPages} pages, one per course, project or person`,'Every sentence cites a source','Revised line by line at night'],t.orange)
  b+=box(928,92,228,132,'Answers',['Gemini','Claude Haiku as backup'])
  b+=box(928,272,228,146,'Jobs',['Codex','Gemini','Claude'])
  b+=box(928,460,228,136,'Wiki writing',['Gemini drafts an edit list','and reviews it again'])
  const A={m:'a'},B={m:'a',n:'a'}
  b+=L('M284 158H326',t.dim,B)+L('M586 224V268',t.dim,B)+L('M284 342H326',t.dim,B)+L('M164 224V268',t.dim,B)+L('M430 418V456',t.dim,B)+L('M654 418V456',t.dim,B)+L('M466 528H424',t.dim,A)
  b+=L('M842 306H884V158H924',t.dim,B)+L('M842 346H924',t.dim,B)+L('M842 528H924',t.dim,B)
  return svg(1200,640,t,b,'Architecture: voice, gateway, interface, archive and wiki run on the Mac. Cloud models answer, run jobs and draft wiki edits.')
}

function turn(t) {
  const x0=250,W=880,max=5,X=s=>x0+s/max*W,rows=[
    ['Is the sentence finished?',0,.45,t.blue,'0.45 s after a question or command'],
    ['Search archive and wiki',.45,.56,t.orange,'about 0.1 s'],
    ['Holding phrase, if needed',.8,1.7,t.aqua,'first sound after 0.8–1.7 s'],
    ['Model writes sentence one',.56,3.6,t.gray,'2–3.5 s through a subscription CLI'],
    ['Voice speaks sentence one',3.6,4.0,t.aqua,'first packet in 0.23–0.48 s']]
  let b=T(20,34,'From your last word to the answer',{c:t.ink,s:18,w:600})
  for (let s=0;s<=max;s++) b+=L(`M${X(s)} 62V330`,t.line,{w:1})+T(X(s),352,s+' s',{c:t.dim,s:13.5,a:'middle'})
  rows.forEach(([n,a,e,c,l],i)=>{const y=78+i*50;b+=T(20,y+20,n,{c:t.ink,s:15})+R(X(a),y+4,Math.max(5,X(e)-X(a)),22,c,{r:4})+T(X(e)+10,y+20,l,{c:t.dim,s:14})})
  return svg(1200,372,t,b,'Timeline of one spoken turn, from the end of speech to the first sentence of the answer.')
}

function search(t) {
  let b=T(20,34,'One search, narrowed in steps',{c:t.ink,s:18,w:600})
  const steps=[['103,503 passages','1,024 sign bits each',360,t.blue],['1,500 left','int8 dot products',250,t.blue],['60 files','merged with titles and words',180,t.orange],['20 with text','sent as evidence',120,t.aqua]]
  steps.forEach(([a,c,w,f],i)=>{const y=64+i*66;b+=R(20,y,w,40,f,{r:6})+T(34,y+26,a,{c:t.on,s:15.5,w:600})+T(w+36,y+26,c,{c:t.dim,s:15})})
  const x=690,W=360,max=100
  b+=T(x,34,'Median search time over 103,503 random vectors',{c:t.ink,s:18,w:600})
  ;[['float32, every vector',speed.float32],['int8, every vector',speed.int8],['sign bits, then int8',speed.twoStage]].forEach(([n,d],i)=>{
    const y=64+i*84,w=d.medianMs/max*W
    b+=T(x,y+12,n,{c:t.ink,s:15})+R(x,y+22,Math.max(4,w),20,i===2?t.blue:t.gray,{r:4})+T(x+w+10,y+38,d.medianMs+' ms',{c:t.ink,s:15,w:600})+T(x+w+84,y+38,`${Math.round(d.mib)} MiB`,{c:t.dim,s:14.5})})
  return svg(1200,330,t,b,`Search narrows 103,503 passages to 20 files. Median search time: float32 ${speed.float32.medianMs} ms, int8 ${speed.int8.medianMs} ms, two stages ${speed.twoStage.medianMs} ms.`)
}

function wiki(t) {
  const x0=330,W=640,n=results.questions,parts=[['correct','Correct',t.blue],['partly','Partly',t.aqua],['none','No answer',t.gray],['wrong','Wrong',t.orange]]
  let b=T(20,34,`Answers to the same ${n} private questions`,{c:t.ink,s:18,w:600}),lx=x0
  for (const [,l,c] of parts) { b+=R(lx,56,12,12,c,{r:3})+T(lx+18,67,l,{c:t.dim,s:14}); lx+=l.length*8+48 }
  b+=T(1180,67,'Time to find sources',{c:t.dim,s:14,a:'end'})
  results.methods.forEach((m,i)=>{
    const y=92+i*50; let x=x0
    b+=T(20,y+20,m.name,{c:t.ink,s:15,w:i>2?600:400})
    for (const [k,,c] of parts) { const w=m[k]/n*W; if (!w) continue; b+=R(x,y,w-2,30,c,{r:3}); if (w>26) b+=T(x+w/2-1,y+20,m[k],{c:k==='none'?t.ink:t.on,s:14,w:600,a:'middle'}); x+=w }
    b+=T(1180,y+20,m.findMs==null?'not timed':m.findMs>1000?(m.findMs/1000).toFixed(1)+' s':(m.findMs/1000).toFixed(1)+' s',{c:t.ink,s:15,a:'end'})
  })
  return svg(1200,350,t,b,results.methods.map(m=>`${m.name}: ${m.correct} correct, ${m.wrong} wrong`).join('. '))
}

const dir=new URL('../docs/figures/',import.meta.url)
for (const [name,draw] of Object.entries({architecture,turn,search,wiki})) for (const mode of Object.keys(themes)) fs.writeFileSync(new URL(`${name}-${mode}.svg`,dir),draw(themes[mode]))
