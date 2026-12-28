import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Realtime} from '../voice/session.mjs';

function setup(t) {
  const voice=[],ui=[],receipts=[];
  const rt=new Realtime({
    getConfig:()=>({assistantName:'贾维斯',wakePhrase:'Hey Jarvis'}),
    db:{ensureConversation:()=>({id:'dialog'})},engine:{handleBargeIn:async()=>assert.fail('should leave text alone')},
    mind:{situation:async()=>({}),detectCards:()=>[]},brain:{probe:async()=>false,status:()=>({})},log:()=>{}});
  rt.link={send:x=>voice.push(JSON.parse(x))};rt.linkReady=true;
  rt._toClient=(s,m)=>ui.push(m);
  t.after(()=>rt.shutdown());
  let silenced=0;
  rt.inbox={silencePending:()=>silenced++};
  function make(id,local,native) {
    return Object.assign(rt._sess(id),{client:{close(){}},local,native,voiceState:'speaking'});
  }
  const s=make("main",true,true),panel=make("panel",true,false),remote=make("other",false,false);
  const ev=(name,extra={},session=s.id)=>rt._onVoiceEvent({session,t:name,turn:'A',...extra});
  const setupActive=(peer=s)=>peer.active={turn:"A",source:"voice",text:"问句",said:['正文'],finished:true,
    result:{intent:"qa"},finishReminder:ok=>receipts.push(ok)};
  return {rt,s,panel,remote,voice,ui,ev,receipts,setupActive,silenced:()=>silenced};
}
test("only mark speech sent to local speakers",t=>{
  const {rt,voice,s,panel,remote}=setup(t);
  for (const peer of [s,panel,remote])rt._say(peer,{turn:'A'},'回答');
  rt._toVoice({t:'standby',session:s.id});
  assert.deepEqual(voice.map(x=>x.micScope),['native','browser',undefined,undefined]);
});
test("a new call stops local sound, clears pending speech and retains on-screen results",async t=>{
  const {rt,s,panel,remote,voice,ev,receipts,setupActive,silenced}=setup(t);
  const active=setupActive(),typed=setupActive(panel),far=setupActive(remote);
  typed.finished=false;typed.source='keyboard';
  const before=rt.persist.quiet;
  await ev('other_input',{unexpected:'保密名称'});
  assert.ok(rt._away(s)&&rt._away(panel)&&!rt._away(remote));
  assert.equal(rt.persist.quiet,before);
  assert.equal(s.active,null);
  assert.equal(panel.active,typed);assert.ok(typed.quiet);
  assert.equal(remote.active,far);assert.ok(!far.quiet);
  assert.equal(active.interrupted,undefined);
  assert.deepEqual(receipts,[false,false]);
  assert.equal(silenced(),1);
  assert.ok(voice.find(x=>x.session===panel.id&&x.t==='standby'));
  assert.equal(rt.metrics.length,2);
  assert.ok(rt.metrics.every(m=>m.blockedByMic));
  assert.ok(!JSON.stringify([rt.metrics,voice]).includes('保密名称'));
  await ev('spoke',{audioMs:600});
  assert.deepEqual(receipts,[false,false]);
  assert.equal(rt.metrics.length,2);
});
test("drop late or off-device events, but also silence a matching proactive announcement",async t=>{
  const {rt,s,remote,ev,setupActive,silenced}=setup(t);
  setupActive(remote);
  await ev('other_input',{},remote.id);
  s.announcement={turn:'new'};
  await ev('other_input');
  assert.equal(silenced(),0);
  assert.ok(!rt._away(s)&&!rt._away(remote));
  await ev('other_input',{turn:'new'});
  assert.equal(silenced(),1);
  assert.equal(s.announcement,null);
});
test("separate first filler, first content packet and already queued audio",async t=>{
  const {rt,ev,setupActive,receipts}=setup(t);
  const active=setupActive();
  active.held='我看一下';
  await ev('metrics',{firstAudioIsFiller:true,speechEndToFirstAudioMs:800});
  await ev('answer_audio',{turn:'stale',speechEndToContentPacketMs:500});
  await ev('answer_audio',{speechEndToContentPacketMs:-1});
  assert.equal(rt.metrics.length,0);
  await ev('answer_audio',{speechEndToContentPacketMs:2300,queuedAheadMs:120});
  await ev('spoke',{audioMs:1200});
  assert.equal(rt.metrics.length,1);
  const row=rt.metrics[0];
  assert.equal(row.firstAudioIsFiller,true);
  assert.equal(row.speechEndToFirstAudioMs,800);
  assert.equal(row.speechEndToContentPacketMs,2300);
  assert.equal(row.queuedAheadMs,120);
  assert.equal(rt.metricsSummary().medianSpeechEndToContentPacketMs,2300);
  assert.deepEqual(receipts,[true]);
});
test("settle missing content or missing audio on playback end without manufacturing a delivery",async t=>{
  const {rt,ev,setupActive,receipts}=setup(t);
  setupActive();
  await ev('metrics',{firstAudioIsFiller:true,speechEndToFirstAudioMs:800});
  await ev('tts_error',{error:'fake'});
  await ev('spoke',{audioMs:100});
  assert.equal(rt.metrics[0].speechEndToContentPacketMs,null);
  assert.equal(rt.metricsSummary().contentTurns,0);
  setupActive();
  await ev('spoke',{audioMs:0});
  assert.deepEqual(receipts,[false,false]);
  assert.equal(rt.metrics.length,2);
});

test('board confirmation describes only a delivered card', async t => {
  const {rt,s}=setup(t);
  rt.mind.card=async type=>({type,title:'数据板'});
  const cmd=rt._localCommand(s,'请打开数据板');
  assert.equal(cmd.intent,'open_panel');
  assert.equal(await cmd.run(),'数据板打开了。');
  rt._toClient=()=>false;
  assert.equal(await cmd.run(),'面板没打开，请再试一下。');
  rt.mind.card=async()=>null;
  assert.equal(await cmd.run(),'面板没打开，请再试一下。');
});

test('playback diagnostics distinguish paragraphs and underruns without storing speech', async t => {
  const {rt,ev}=setup(t);
  await ev('spoke',{audioMs:3400,playbackMode:'sentence',bodyUnits:2,betweenUnitsMs:210,underruns:0,text:'保密内容'});
  const row=rt.metricsSummary().playback.at(-1);
  assert.equal(row.playbackMode,'sentence');
  assert.equal(row.bodyUnits,2);
  assert.equal(row.betweenUnitsMs,210);
  assert.equal(row.underruns,0);
  assert.ok(!JSON.stringify(row).includes('保密'));
  await ev('spoke',{audioMs:0,playbackMode:'保密',bodyUnits:-1,betweenUnitsMs:Infinity});
  const invalid=rt.metricsSummary().playback.at(-1);
  assert.equal(invalid.playbackMode,null);
  assert.equal(invalid.bodyUnits,null);
  assert.equal(invalid.betweenUnitsMs,null);
});
