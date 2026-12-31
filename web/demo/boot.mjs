// The demo runs in the browser with recorded, fictional data. It replaces the
// gateway: /api requests and the realtime socket are answered here.
import {atlasMock,snapshot} from './atlas.mjs'
import {wikiMock} from './wiki.mjs'
import {exampleView} from '../src/workshopView.ts'
import {samples,sampleFor} from '../src/sampleRequests.ts'

const NOW=Date.parse('2026-06-14T14:20:00Z'),H=3600e3,D=24*H
const Clock=Date
window.Date=class extends Clock { constructor(...a){super(...(a.length?a:[NOW]))} static now(){return NOW} }

const exams=[{course:'SYS310',date:'2026-06-30',daysLeft:16},{course:'NET204',date:'2026-07-04',daysLeft:20},{course:'HCI112',date:'2026-07-10',daysLeft:26}]
const courses=[
  {course:'SYS310',daysLeft:16,questions:410,attempts:126,ok:91,accuracy:72,attention14d:40},
  {course:'NET204',daysLeft:20,questions:528,attempts:214,ok:175,accuracy:82,attention14d:66},
  {course:'HCI112',daysLeft:26,questions:240,attempts:88,ok:51,accuracy:58,attention14d:31}]
const focus={course:'SYS310',title:'Redo the two deadlock diagrams, then one paging question'}
const insights=[
  {kind:'near_exam',course:'SYS310',text:'SYS310 is 16 days away. At the current pace half the bank stays untouched.'},
  {kind:'low_practice',course:'HCI112',text:'HCI112 is at 58%. Most misses are about sampling participants.'}]
const followups=[
  {id:'f1',kind:'ask',person:'Yu Fan',source:'mail',what:'Send the tide figure with the time zone on the axis',due:NOW+5*H,allDay:false},
  {id:'f2',kind:'promise',person:'Lin Cheng',source:'wechat',what:'Hand over the importer code',due:NOW-D,allDay:true},
  {id:'f3',kind:'event',person:'Harbour office',source:'mail',what:'Collect the pier permit extension',due:NOW+3*D,allDay:false}]
const today={type:'today',title:'Today',date:'2026-06-14',exams,focus,insights,courses,awaitingApproval:{title:'delete old-draft.txt'},followups}
const study={type:'study',title:'Study',courses,focus,weakTopics:[
  {course:'SYS310',title:'Which process releases the lock first?',result:'no',at:'2026-06-13'},
  {course:'NET204',title:'Window size after a lost packet',result:'half',at:'2026-06-12'}]}
const deadlines={type:'deadlines',title:'Next',date:'2026-06-14',exams,followups,upcoming:[{title:'Survey report, water level chapter',project:'North Bay',due:'2026-06-20'},{title:'Return the hydrophone',project:'North Bay',due:'2026-06-20'}],overdue:[],overdueCount:0,lastChecked:'2026-06-13',staleDays:1}
const attention={type:'attention',title:'Attention',windowDays:14,total:412,latest:'2026-06-14',note:'Assistant conversations only',byProject:[['North Bay',96],['Jarvis',88],['NET204',66],['SYS310',40],['HCI112',31],['Reading',18]].map(([project,n])=>({project,n})),
  days:Array.from({length:14},(_,i)=>({date:new Clock(NOW-(13-i)*D).toISOString().slice(0,10),n:[18,26,9,34,41,22,30,52,37,12,44,29,8,50][i]}))}
const chat=(source,name,kind,n,ago,text,sender=name)=>({source,name,kind,n,lastAt:NOW-ago,items:[{at:NOW-ago,sender,text}]})
const messages={type:'messages',title:'Messages',scope:'inbox',label:'Last 24 hours',people:3,groups:1,total:27,note:'',followups:[],chats:[
  chat('mail','Yu Fan','person',3,.4*H,'The axis on the tide figure is missing its time zone. Can you resend it tonight?'),
  chat('wechat','Survey group','group',19,1.2*H,'Weather window looks good for Monday.','Lin Cheng'),
  chat('mail','Harbour office','person',1,3*H,'Your permit extension is ready for collection.'),
  chat('wechat','Gu Yan','person',4,6*H,'The spare battery is in the survey kit.')]}
const history={type:'messages',title:'Message history',scope:'wechat_history',label:'Last 24 hours',
  people:2,groups:1,total:32,sent:9,received:21,note:'',followups:[],chats:[
    chat('wechat','Lin Cheng','person',8,.5*H,'The replacement gauge arrived this morning.'),
    chat('wechat','Survey group','group',19,1.2*H,'Weather window looks good for Monday.','Lin Cheng'),
    chat('wechat','Gu Yan','person',5,6*H,'The spare battery is in the survey kit.')]}
const references={type:'references',title:'Buoy calibration',items:[
  {id:'calibration',title:'Tide staff calibration.pdf',meta:'North Bay · Field notes · p. 4',local:false,
    snippet:'The post had leaned during the storm. After we tightened the base on 3 May, we compared each reading on the tide staff with the buoy at station A7. The difference stayed below 0.5 cm over a complete tidal cycle. The logger interval and sensor calibration were unchanged.'},
  {id:'permit',title:'Recheck at A7',mail:true,meta:'Field team · 4 May',local:false,
    snippet:'The staff and buoy agree again. Keep the original readings and note when the post was fixed.'},
  {id:'w6',kind:'Wiki',page:'w6',title:'North Bay buoy',local:false,
    snippet:'The earlier 3 cm offset came from a leaning post.'}]}
const library={accounts:[],files:snapshot.totals.files,chunks:snapshot.totals.ftsChunks,waitingOcr:2,vectorPct:92,vectorDocs:782,vectorTotal:850,vectorChunks:snapshot.totals.vectorChunks,generatedAt:snapshot.generatedAt,lastSync:'2026-06-14T14:19:00Z'}
const sources={sources:{notifications:{ok:true,state:'ok'},mail:{ok:true,state:'ok'}},since:NOW-26*H,mode:'live'}
const board={type:'board',title:'Board',date:'2026-06-14',now:NOW,today,study,deadlines,attention,followups,messages,sources,library}
let jobId=0
const job=o=>({id:'example-'+(++jobId),title:'',who:'Codex',state:'running',doing:'',startedAt:NOW-9000,ms:null,spoken:'',detail:'',note:'',error:'',changed:[],asks:[],...o})
const jobs={type:'task',title:'Jobs in hand',jobs:[
  job({title:'Redraw the tide figure with UTC on the axis',doing:'editing plot_tide.py'}),
  job({who:'Claude',state:'awaiting_approval',ms:41000,title:'Tidy the survey folder',changed:[{path:'/demo/README.md',how:'new'},{path:'/demo/raw/tide-march.csv',how:'moved'}],asks:['Delete old-draft.txt']}),
  job({who:'Gemini',state:'completed',ms:8600,title:'Summarise the resurvey',spoken:'The north ridge lost a third of its height, and the inlet moved back 2 m.',detail:'Compared 40 quadrats from April and June.',changed:[{path:'/demo/resurvey.md',how:'new'}]})]}
const cards={today,study,deadlines,attention,messages,board,task:jobs,references}
// Mutate only the sample state in this tab. No filesystem, service or agent calls.
function sampleJob({id,act}) {
  const item=cards.task.jobs.find(j=>j.id===id)
  if (!item) return
  const waiting=item.state==='awaiting_approval'
  if (waiting ? !['approve','reject'].includes(act) : item.state!=='running'||act!=='cancel') return
  const next={...item,state:act==='approve'?'completed':'cancelled',asks:[],ms:item.ms??NOW-item.startedAt,
    spoken:act==='approve'?'Approved in the demo. No files were changed.':'Stopped in the demo. No files were changed.'}
  cards.task={...cards.task,jobs:cards.task.jobs.map(j=>j.id===id?next:j)}
  if (waiting) {
    cards.today={...cards.today,awaitingApproval:null}
    cards.board={...cards.board,today:cards.today}
    emit({...card(cards.today),refresh:true})
  }
  emit({...card(cards.task),refresh:true})
}
const results={
  messages:[messages,'You have 27 notifications and emails from 3 contacts and 1 group.'],
  history:[history,'There are 32 records across 2 contacts and 1 group. You sent 9 and received 21. Two records have no direction.'],
  sources:[references,'A leaning post caused the offset. Three sources describe the repair.'],
  today:[today,'Resend the tide figure with the time zone, then review the deadlock diagrams.'],
  deadlines:[deadlines,'The first exam is SYS310 on 30 June.'],
  study:[study,'NET204 has the highest accuracy. Review HCI112 first.'],
  attention:[attention,'North Bay had the most activity, with 96 entries in the past two weeks.'],
  jobs:[jobs,'One job is running, one needs approval and one has finished.'],
  map:[{...board,analyticsFocus:{view:'overview'}},'The library map is open.'],
}
function sampleTurn(key,turn,text=samples[key].prompt) {
  let [result,reply]=results[key]
  if (key==='jobs' && cards.task!==jobs) {
    result=cards.task
    const count=state=>result.jobs.filter(j=>j.state===state).length
    reply=count('running')+' running, '+count('awaiting_approval')+' awaiting approval, '+count('completed')+' completed, '+count('cancelled')+' stopped.'
  }
  if (key==='today') result=cards.today
  if (key==='map') result={...result,today:cards.today}
  return [{t:'user',turn,text},{t:'card',turn,originUtt:turn,openedBy:'sample',card:result},{t:'reply_delta',turn,text:reply},{t:'reply_done',turn,text:reply}]
}

const talk=[['What fixed the offset at the buoy?','A leaning post. After it was tightened on 3 May, the tide staff and the buoy agreed within 0.5 cm across a full cycle.'],
  [samples.today.prompt,'Resend the tide figure to Yu Fan with the time zone on the axis. Then redo two deadlock diagrams, because SYS310 is 16 days away.']]
const said=([user,reply],i)=>[{t:'user',turn:'t'+i,text:user},{t:'reply_delta',turn:'t'+i,text:reply},{t:'reply_done',turn:'t'+i,text:reply}]
const card=c=>({t:'card',card:c}),st=state=>({t:'state',state}),mic={t:'_mic',on:true}
const focusOn=analyticsFocus=>card({...board,analyticsFocus})
const hits={t:'analytics_hits',hits:[1,2,5,7,9,12].map((position,i)=>({used:i<2,course:'c0',topic:'t00',file:'f00'+position,position}))}
export const scenes={
  talk:[mic,...talk.flatMap(said),{...card(today),turn:'t1'},st('listening')],
  standby:[mic,st('standby')],
  ...Object.fromEntries(Object.keys(samples).map(key=>[key,[mic,...sampleTurn(key,'sample-'+key),st('listening')]])),
  search:[mic,st('thinking'),focusOn({view:'overview'}),hits],
  daily:[mic,st('listening'),card({...board,initialTab:'daily'})],
  wiki:[st('standby'),focusOn({view:'wiki'})],
  page:[st('standby'),focusOn({view:'wiki',page:'w6'})]
}

const api={'/api/conversations':{messages:[]},'/api/cards/today':{card:today},'/api/rt/status':{ok:true},'/api/devices':{devices:[],waiting:false,locked:false},
}
// The public demo exercises the review step only. No audio or input leaves this tab.
window.jarvisSample = {
  text: 'The buoy now samples every ten minutes. Keep this as a draft.',
  hints: [{ at: 1200, notes: ['Check the interval against the log.'] }],
}
const settings = { speechMode: 'balanced', idleSec: 180, bargeIn: 'auto', addressMode: 'auto' }
const real=window.fetch.bind(window)
window.fetch=async(input,init)=>{
  const u=new URL(typeof input==='string'?input:input.url,location.href)
  if (!u.pathname.startsWith('/api/')) return real(input,init)
  if (u.pathname === '/api/rt/settings') {
    if (init?.body) Object.assign(settings, JSON.parse(init.body))
    return Response.json({ok:true, settings})
  }
  const json=u.pathname==='/api/analytics'?atlasMock(u.searchParams):wikiMock(u.pathname)??api[u.pathname]??{}
  return new Response(JSON.stringify(json),{headers:{'content-type':'application/json'}})
}
const emit=m=>window.__jarvisRt.emit(m)
// The cue is a cancellable illustration. Only the matching finished request may open a card.
let pending
function clearPreview() {
  if (!pending) return
  clearTimeout(pending.timer)
  emit({t:'cue',utt:pending.id})
  pending=undefined
}
function preview(key,id,text,delay) {
  clearPreview()
  const commit=()=>{
    pending=undefined
    if (document.hidden) {emit({t:'cue',utt:id});return}
    for (const item of sampleTurn(key,id,text)) emit(item)
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return commit()
  emit({t:'cue',utt:id,kind:samples[key].type})
  pending={id,timer:setTimeout(commit,delay)}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearPreview()})
window.addEventListener('keydown',e=>{if(e.key==='Escape')clearPreview()})
window.addEventListener('pointerdown',clearPreview,true)
let turn=9, sceneIndex=0
const playlist=['study','messages','sources','attention','deadlines','jobs','history','today','map']
window.WebSocket=class {
  static OPEN=1
  readyState=1
  constructor(){setTimeout(()=>this.onopen?.(),0)}
  close(){this.readyState=3}
  send(raw){
    if (typeof raw!=='string') return
    const m=JSON.parse(raw)
    if (m.t==='sample_preview') {
      const key=playlist[sceneIndex++ % playlist.length]
      return preview(key,'t'+turn++,samples[key].prompt,900)
    }
    if (['task','card','text','dismiss','stop'].includes(m.t)) clearPreview()
    if (m.t==='task') return sampleJob(m)
    if (m.t==='card'&&Object.hasOwn(cards,m.type)) setTimeout(()=>emit(card(cards[m.type])),0)
    if (m.t==='text') {
      const example=exampleView(m.text)
      if(example) {
        window.dispatchEvent(new CustomEvent('jarvis:example',{detail:example}))
        return
      }
      const id='t'+turn++,key=sampleFor(m.text)
      if (key) return preview(key,id,m.text,170)
      const reply='This demo uses sample data. Try typing messages, history, sources, today, deadlines, study, attention, jobs or map.'
      emit({t:'user',turn:id,text:m.text})
      emit({t:'reply_delta',turn:id,text:reply})
      emit({t:'reply_done',turn:id,text:reply})
    }
  }
}
// A second guard against new capture paths in the public sample.
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{throw Error('Sample only')}}})
const query=new URLSearchParams(location.search)
if (query.has('theme')) localStorage.setItem('jarvis.theme',query.get('theme'))
const wait=setInterval(()=>{
  if (!document.querySelector('.app')||!window.__jarvisRt) return
  clearInterval(wait)
  emit({t:'settings',settings})
  const key=query.get('scene')
  if (exampleView(key)) return emit(st('standby'))
  if (key==='preview') {
    emit(mic)
    emit(st('listening'))
    const first=playlist[sceneIndex++]
    return preview(first,'sample-preview',samples[first].prompt,1000)
  }
  for (const m of Object.hasOwn(scenes,key)?scenes[key]:scenes.talk) m.t==='analytics_hits'?setTimeout(()=>emit(m),700):emit(m)
},50)
