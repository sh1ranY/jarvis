// 语义分数只能建议让出话头或静默。永远不能批准请求、发送、搜索、修改或解除静默。
// 公开版不含参数。NLEmbedding 没有安装时跳过，不请求下载。
import {mentionScore} from './mention-filter.mjs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const binary=fileURLToPath(new URL('./bin/sentence_vector',import.meta.url));
export function features(text) {
  return [...String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')].slice(0,200).join('');
}
function classify(word,vec,m) {
  let norm=0;
  for (const v of vec) norm+=v*v;
  if (!norm || !Number.isFinite(norm)) return;
  norm=Math.sqrt(norm);
  const score=m.intercept.map((b,k)=>{
    const w=m.weight[k];
    for(let i=0;i<vec.length;i++) b+=vec[i]*w[i]/norm;
    return b;
  });
  const chars=Array.from(word),counts=new Map();
  for (let i=0;i<chars.length;i++) {
    for (let j=1;j<=3 && i+j<=chars.length;j++) {
      const item=m.grams[chars.slice(i,i+j).join('')];
      if (Array.isArray(item)) counts.set(item,(counts.get(item)||0)+1);
    }
  }
  let den=0;
  for (const [item,n] of counts) {
    const weight=item[0]*(1+Math.log(n));
    counts.set(item,weight);
    den+=weight*weight;
  }
  for (const [item,weight] of counts)
    for (let i=0; i<score.length; i++) score[i]+=m.scale*weight*item[i+1]/Math.sqrt(den||1);
  const ex=score.map(x=>Math.exp(x-Math.max(...score))),total=ex.reduce((a,b)=>a+b,0);
  return Object.fromEntries(m.keys.map((k,i)=>[k,ex[i]/total]));
}
export class LocalDirection {
  constructor(program=binary, {speech, mention}={}) {
    this.speech=speech;
    this.mentions=mention;
    this.program=program;this.cooldown=0;this.pending=new Map();this.seq=0;
  }
  threshold(mode) { return this.mentions?.[mode]; }
  warm() {
    if (!this.speech||this.child||this.closed||Date.now()<this.cooldown||!existsSync(this.program)) return;
    try {
      const m=this.speech;
      const c=this.child=spawn(this.program,[],{stdio:['pipe','pipe','ignore'],env:{LANG:'zh_CN.UTF-8'}});
      const fail=()=>{ if (this.child===c) this._stop(true) };
      c.once('exit',fail); c.on('error',fail);c.stdin.on('error',fail);c.stdout.on('error',fail);
      const rl=createInterface({input:c.stdout});
      rl.on('line',raw=>{
        if (this.child!==c) return;
        try {
          const msg=JSON.parse(raw);
          if (m.revision!==msg.revision || m.dimension!==msg.dimension) return fail();
          if (msg.id===0) return;
          const job=this.pending.get(msg.id);
          if (!job) return;
          const buf=Buffer.from(msg.vector,'base64');
          const arr=new Float32Array(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength));
          job.finish(arr.length===m.dimension?(job.asMention?mentionScore(job.text,arr,this.mentions):classify(job.text,arr,m)):undefined);
        }catch{ fail() }
      });
      this._linger();
    } catch { this._stop(true) }
  }
  _linger() {
    clearTimeout(this.idle);
    this.idle=setTimeout(()=>this._stop(false),90000);
    this.idle.unref?.();
  }
  _stop(broken) {
    const c=this.child;this.child=null;
    if (broken) this.cooldown=Date.now()+90000;
    clearTimeout(this.idle);
    for (const job of this.pending.values()) job.finish();
    if(c) {c.stdin.destroy(); c.kill()}
  }
  async mention(input) {
    const m=this.mentions;
    if(!m)return;
    const text=features(input).slice(0,160);
    if(!m.scale)return mentionScore(text,undefined,m);
    const prior=this.speech;
    if(!prior)return;
    if(prior.revision!==m.revision||prior.dimension!==m.dimension)return;
    return this.predict(text,true);
  }
  async predict(input,asMention=false) {
    const text=features(input);
    if(!text||this.pending.size>=4) return;
    this.warm();
    if(!this.child) return;
    this._linger();
    const id=++this.seq;
    return new Promise(resolve=>{
      const timer=setTimeout(()=>this._stop(true),270);
      const finish=x=>{clearTimeout(timer);this.pending.delete(id);resolve(x)};
      this.pending.set(id,{finish,text,asMention});
      try{this.child.stdin.write(JSON.stringify({id,text})+'\n')}catch{this._stop(true)}
    });
  }
  close() {this.closed=true;this._stop(false)}
}
