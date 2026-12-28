import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Realtime} from '../voice/session.mjs';
import {audible,shouldSpeak} from '../inbox/notify-policy.mjs';

function connect(rt,id,local=true) {
  const sent=[];
  const client={readyState:1,send:wire=>sent.push(JSON.parse(wire))};
  const frame=rt.attachClient(id,client,{local,noticeReceipts:true});
  frame.receive({t:'surface',native:true,active:true,visible:true});
  return {...frame,sent};
}
const draft=id=>({t:'draft',on:true,id});
const inbox={turn:'t',current:()=>true};

test('a draft belongs to one local window and never becomes a chat turn', async t=>{
  const turns=[];
  const rt=new Realtime({onTurn:(_s,job)=>turns.push(job.text)});
  t.after(()=>rt.shutdown());
  const a=connect(rt,'a'), b=connect(rt,'b'), remote=connect(rt,'remote',false);
  remote.receive(draft(1));
  assert.deepEqual(remote.sent,[]);
  a.receive(draft(2));
  b.receive(draft(3));
  assert.deepEqual(a.sent.at(-1),{t:'draft_ready',ok:true,id:2});
  assert.deepEqual(b.sent.at(-1),{t:'draft_ready',ok:false,id:3});
  assert.equal(await rt.announce('test',{session:'b',inbox}),0);
  a.close();
  b.receive(draft(4));
  assert.equal(b.sent.at(-1).ok,true);
  b.receive({t:'draft',on:false});
  assert.deepEqual(turns,[]);
  rt.submitText('b','edited');
  await rt.sessions.get('b').chain;
  assert.deepEqual(turns,['edited']);
});

test('only the intended, visible client can commit a receipt',async t=>{
  const rt=new Realtime();
  t.after(()=>rt.shutdown());
  const a=connect(rt,'a'), b=connect(rt,'b');
  const pending=rt.announce('demo',{session:'a',inbox});
  const {receipt,turn}=a.sent.at(-1);
  assert.ok(receipt);
  const ack={t:'notice_ack',turn,receipt};
  b.receive(ack);
  a.receive({...ack,turn:'other'});
  a.receive({...ack,receipt:'other'});
  assert.equal(a.sent.length,1);
  a.receive(ack);
  assert.equal(await pending,1);
  assert.deepEqual(a.sent.at(-1),{t:'notice_state',turn,ticket:receipt,keep:true});
  assert.deepEqual(b.sent,[]);
});

test('hide, reconnect or shutdown while a receipt is pending cannot confirm delivery',async t=>{
  const rt=new Realtime();
  t.after(()=>rt.shutdown());
  const a=connect(rt,'a');
  const pending=rt.announce('demo',{inbox});
  const {turn,receipt}=a.sent.at(-1);
  a.receive({t:'surface',native:true,active:false,visible:false});
  a.receive({t:'notice_ack',turn,receipt});
  assert.equal(await pending,0);
  assert.equal(a.sent.at(-1).keep,false);
  const b=connect(rt,'a');
  const next=rt.announce('demo',{inbox});
  const c=connect(rt,'a');
  b.receive({t:'notice_ack',turn,receipt:b.sent.at(-1).receipt});
  b.close();
  assert.equal(await next,0);
  const final=rt.announce('demo',{inbox});
  assert.ok(c.sent.at(-1).receipt);
  rt.shutdown();
  assert.equal(await final,0);
});

test('handoff invalidates a late commit from a previous microphone owner',async t=>{
  const turns=[];
  const rt=new Realtime({onTurn:(_s,job)=>turns.push(job.text)});
  t.after(()=>rt.shutdown());
  const frame=connect(rt,'main');
  await rt.acceptVoice({t:'speech_start',session:'main',utt:'old'});
  frame.receive({t:'surface',native:true,active:false,visible:false});
  frame.receive({t:'surface',native:true,active:true,visible:true});
  await rt.acceptVoice({t:'commit',session:'main',utt:'old',text:'stale'});
  assert.deepEqual(turns,[]);
  assert.equal(rt.sessions.get('main').consumed.has('old'),true);
});

test('sensitive, recalled, old or unsolicited group messages stay silent',()=>{
  const now=Date.UTC(2030,2,9,12);
  const m={kind:'person',sender:'Sam',text:'Bring a notebook',at:now};
  assert.equal(shouldSpeak([m],{now}),true);
  for(const data of [{restricted:true},{text:'verification code'},{at:now-660000},{kind:'group'},{source:'mail',address:'news@example.org'}])
    assert.equal(shouldSpeak([{...m,...data}],{now}),false);
  const other={...m,sender:'Jo'};
  assert.deepEqual(audible([m,other,{...m,at:now+1,text:'recalled a message'}],{now}),[other]);
});

test('a remote frame cannot change local silence and synthesis errors omit private text',async t=>{
  const lines=[], packets=[];
  const rt=new Realtime({log:msg=>lines.push(msg),transport:{send:raw=>packets.push(JSON.parse(raw))}});
  t.after(()=>rt.shutdown());
  const frame=connect(rt,'main');
  const remote=connect(rt,'remote',false);
  frame.receive({t:'quiet',on:true});
  remote.receive({t:'quiet',on:false});
  assert.equal(rt.settings().quiet,true);
  assert.ok(packets.some(p=>p.t==='settings' && p.quiet));
  await rt.acceptVoice({t:'tts_error',session:'main',error:'private transcript'});
  assert.deepEqual(lines,['[realtime] synthesis failed']);
});
