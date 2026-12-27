// Search time at the private archive's scale, using random unit vectors.
// Random data has no neighbours, so this measures time and memory only.
import fs from 'node:fs'
import os from 'node:os'
import {VectorIndex} from '../memory/vectors.mjs'
const n=103503,dim=1024,runs=30
let s=7
const rnd=()=>((s=Math.imul(s^s>>>15,2246822507)^Math.imul(s^s>>>13,3266489909))>>>0)/2**32-.5
const make=()=>Float32Array.from({length:dim},rnd)
const flat=new Float32Array(n*dim)
for (let i=0;i<flat.length;i++) flat[i]=rnd()
const index=new VectorIndex(Array.from({length:n},(_,i)=>flat.subarray(i*dim,(i+1)*dim)))
const exact=q=>{const out=new Float64Array(n);for (let i=0;i<n;i++) {let d=0;for (let j=0,k=i*dim;j<dim;j++) d+=q[j]*flat[k+j];out[i]=d}return Array.from(out,(v,i)=>[v,i]).sort((a,b)=>b[0]-a[0]).slice(0,60)}
const time=f=>{const t=[];for (let r=0;r<runs+3;r++) {const q=make(),a=performance.now();f(q);if (r>2) t.push(performance.now()-a)}t.sort((a,b)=>a-b);return {medianMs:+t[runs>>1].toFixed(1),p95Ms:+t[Math.floor(runs*.95)].toFixed(1)}}
const mb=b=>+(b/2**20).toFixed(1),b=index.bytes
const result={machine:os.cpus()[0].model,node:process.version,vectors:n,dimensions:dim,runs,
  float32:{...time(exact),mib:mb(b.float32)},int8:{...time(q=>index.scan(q,60)),mib:mb(b.int8)},
  twoStage:{...time(q=>index.nearest(q,60,1500)),shortlist:1500,mib:mb(b.int8+b.bits),scannedFirstMib:mb(b.bits)}}
console.log(JSON.stringify(result,null,1))
fs.writeFileSync(new URL('./latency.json',import.meta.url),JSON.stringify(result,null,1)+'\n')
