import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import assert from 'node:assert/strict';
import {dictation} from '../voice/dictation.mjs';

const localURL='http://127.0.0.1:7078';
async function submit({size=8000,type='application/octet-stream',local=true,url=localURL,length=8000}={}){
  const req=Readable.from([Buffer.alloc(length)]);
  req.headers={'content-type':type,'content-length':String(size)};
  const res=new EventEmitter();
  let result;
  await dictation(req,res,local,url,(_res,status,body)=>{result={status,body}});
  assert.equal(res.listenerCount('close'),0);
  return result;
}
test('dictation rejects remote clients, remote targets and invalid payloads before inference',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('unexpected request')});
  for(const [args,status] of [[{local:false},403],[{type:'text/plain'},415],[{size:7998},413],
      [{size:8001},413],[{size:5760002},413],[{size:'invalid'},413],[{url:'http://example.invalid'},503],
      [{url:'https://localhost'},503],[{length:7998},400],[{length:8002},413]]){
    assert.deepEqual(await submit(args),{status,body:{ok:false}});
  }
  assert.equal(fetch.mock.calls.length,0);
});
test('only one active draft, no raw audio or extra service fields returned',async t=>{
  let end,started;
  const ready=new Promise(resolve=>{started=resolve});
  const pending=new Promise(resolve=>{end=resolve});
  const fetch=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    started();
    assert.equal(url.href,localURL+'/asr/dictation');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.body.length,8000);
    await pending;
    return {ok:true,json:async()=>({ok:true,text:'draft',hints:[],private:'ignore'})};
  });
  const first=submit();
  await ready;
  assert.equal((await submit()).status,429);
  end();
  assert.deepEqual(await first,{status:200,body:{ok:true,text:'draft',hints:[]}});
  assert.equal((await submit()).status,200);
  assert.equal(fetch.mock.calls.length,2);
});
test('failed transcriptions remain retryable and do not reveal backend details',async t=>{
  const fn=t.mock.method(globalThis,'fetch',async()=>{throw new Error('secret')});
  assert.deepEqual(await submit(),{status:503,body:{ok:false}});
  fn.mock.mockImplementation(async()=>({ok:false,status:429}));
  assert.equal((await submit()).status,429);
});
