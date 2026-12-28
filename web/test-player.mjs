import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

for (const sampleRate of [24000, 48000]) {
  let Player, drained = 0;
  vm.runInNewContext(fs.readFileSync(new URL('./public/rt-worklet.js', import.meta.url), 'utf8'), {
    sampleRate, AudioWorkletProcessor: class { port = { postMessage(m) { if (m.drained) drained++; } }; },
    registerProcessor(name, klass) { if (name === 'jarvis-player') Player = klass; }
  });
  const p = new Player();
  const send = data => p.port.onmessage({ data });
  const pcm = ms => send({ pcm: new Int16Array(ms * 24).fill(16384).buffer });
  function render(ms) {
    const out = new Float32Array(ms * sampleRate / 1000);
    for (let i = 0; i < out.length; i += 128) p.process([], [[out.subarray(i, i + 128)]]);
    return out;
  }
  pcm(59);
  assert.ok(!render(10).some(Boolean));
  pcm(1);
  const a = render(60);
  assert.equal(a[0], 0);
  assert.equal(a[sampleRate / 200], .5);
  assert.ok(a.at(-1) < .005 && a.at(-sampleRate / 200) === .5);
  assert.equal(drained, 1);
  pcm(299);
  assert.ok(!render(90).some(Boolean));
  pcm(1);
  assert.ok(render(300).some(Boolean));
  pcm(40);
  assert.ok(!render(150).some(Boolean));
  assert.ok(render(40).some(Boolean));
  assert.equal(drained, 3);
  send({ begin: true });
  pcm(120);
  send({ gain: .35 });
  const b = render(65);
  assert.ok(b[sampleRate * .01] > .4 && Math.abs(b.at(-1) - .175) < .001);
  send({ flush: true });
  assert.equal(drained, 4);
  assert.ok(!render(40).some(Boolean));
  pcm(60);
  assert.equal(render(20).at(-1), .5);
  console.log(sampleRate, 'Hz 起播、重攒、尾包、淡入淡出、换轮、gain、flush 通过');
}

// A long overlap must not consume queued words. Sample position should move
// through the fade only. Compare a deterministic non-repeating probe sample by sample.
for (const sampleRate of [24000,44100,48000]) {
  let Player;
  vm.runInNewContext(fs.readFileSync(new URL('./public/rt-worklet.js', import.meta.url),'utf8'),{
    sampleRate,AudioWorkletProcessor:class {port={postMessage(){}}},
    registerProcessor(n,k){if(n==='jarvis-player')Player=k}
  });
  const a=new Player(),b=new Player(),send=(p,d)=>p.port.onmessage({data:d});
  const pcm=Int16Array.from({length:24000},(_,i)=>i*101%32000-16000);
  for(const p of [a,b])send(p,{pcm:pcm.buffer});
  const play=(p,n)=>{
    const out=new Float32Array(n);
    for(let i=0;i<n;i+=128)p.process([],[[out.subarray(i,i+128)]]);
    return out;
  };
  const first=sampleRate/10,fade=Math.round(sampleRate*.012),resume=Math.round(sampleRate*.06);
  const ref=play(b,first*4);
  assert.deepEqual(play(a,first),ref.slice(0,first));
  send(a,{hold:true,gain:.35});
  const released=play(a,fade+2*sampleRate);
  assert.ok(!released.slice(fade).some(Boolean));
  assert.ok(a.playing&&a.buffered>0);
  send(a,{hold:false,gain:1});
  const spoken=play(a,first*2);
  assert.deepEqual(spoken.slice(resume),ref.slice(first+fade+resume,first*3+fade));
  send(a,{hold:true,gain:.35});play(a,fade+25);
  send(a,{flush:true});send(a,{hold:false,gain:1});
  assert.ok(!play(a,first).some(Boolean));
  send(a,{begin:true});send(a,{pcm:pcm.buffer});
  assert.deepEqual(play(a,first),ref.slice(0,first));
  console.log(sampleRate,'Hz 暂停、逐样本续播、清空后无残音通过');
}
