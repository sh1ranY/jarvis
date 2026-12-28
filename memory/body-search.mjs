import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {quantize} from './title-index.mjs';

const filename=dir=>path.join(dir,'body-v1.bin');
const view=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength);
export function buildBody(db) {
  const {n,bytes}=db.prepare('SELECT count(*) n,length(embedding) bytes FROM vectors_by_collection').get();
  const dim=bytes/4, words=Math.ceil(dim/32);
  const bits=new Uint32Array(n*words),matrix=new Int8Array(n*dim),norm=new Float32Array(n),ids=new Float64Array(n);
  let i=0;
  for (const {id,v} of db.prepare('SELECT rowid id,embedding v FROM vectors_by_collection').iterate()) {
    if (v.length!==bytes || i>=n) throw Error('正文向量不一致');
    const vector=new Float32Array(v.buffer.slice(v.byteOffset,v.byteOffset+bytes));
    norm[i]=quantize(vector,matrix,i*dim,bits.subarray(i*words,(i+1)*words));
    ids[i++]=id;
  }
  return {dim,ids,norm,bits,matrix};
}
export function saveBody(dir,index) {
  const file=filename(dir),temp=file+'.'+process.pid+'.tmp';
  const {dim,ids,norm,bits,matrix}=index;
  const fd=fs.openSync(temp,'w',0o600);
  try {
    for (const a of [new Uint32Array([dim,ids.length]),ids,norm,bits,matrix]) fs.writeFileSync(fd,view(a));
  } finally { fs.closeSync(fd); }
  fs.renameSync(temp,file);
}
export function loadBody(dir) {
  const data=fs.readFileSync(filename(dir));
  const dim=data.readUInt32LE(),n=data.readUInt32LE(4);
  if ((n && !dim) || data.length!==8+n*(12+4*Math.ceil(dim/32)+dim)) throw Error('正文缓存尺寸不符');
  let offset=8;
  function read(Type,count) {
    const a=new Type(data.buffer,data.byteOffset+offset,count);
    offset+=a.byteLength;
    return a;
  }
  const ids=read(Float64Array,n),norm=read(Float32Array,n);
  if (ids.some(id=>!Number.isSafeInteger(id)) || norm.some(v=>!Number.isFinite(v)||v<=0))
    throw Error('正文缓存数据无效');
  return {dim,ids,norm,bits:read(Uint32Array,n*Math.ceil(dim/32)),matrix:read(Int8Array,n*dim)};
}
const pop=v=>{
  v-=(v>>>1)&0x55555555;
  v=(v&0x33333333)+((v>>>2)&0x33333333);
  return (((v+(v>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
};
export function nearest({dim,ids,norm,bits,matrix},q) {
  if (!ids.length) return [];
  if (dim!==q.length) throw Error('正文向量维度不符');
  const words=Math.ceil(dim/32),b=new Uint32Array(words);
  for (let j=0;j<dim;j++) if (q[j]>0) b[j>>5]|=1<<(j&31);
  const dist=new Uint16Array(ids.length),hist=new Uint32Array(dim+1);
  for (let i=0;i<ids.length;i++) {
    let d=0;
    for (let j=0;j<words;j++) d+=pop(b[j]^bits[i*words+j]);
    dist[i]=d;
    hist[d]++;
  }
  let cut=0,left=1500;
  while (cut<dim && left>hist[cut]) left-=hist[cut++];
  const best=[];
  for (let i=0;i<ids.length;i++) {
    if (dist[i]>cut || (dist[i]===cut && left--<=0)) continue;
    let score=0;
    for (let j=0,k=i*dim;j<dim;j++) score+=q[j]*matrix[k+j];
    best.push({id:ids[i],score:score/norm[i]});
  }
  return best.sort((a,b)=>b.score-a.score).map(r=>r.id);
}

export function bodyReader(dir,db) {
  let version,index;
  const resolve=db.prepare(`SELECT j.key rank,d.collection||'/'||d.path file,cv.pos,d.hash
    FROM json_each(?) j JOIN vector_rows vr ON vr.id=j.value
    JOIN vector_collection_ids ci ON ci.id=vr.collection_id
    JOIN content_vectors cv ON cv.hash=vr.hash AND cv.seq=vr.seq
    JOIN documents d ON d.hash=vr.hash AND d.collection=ci.name AND d.active=1
    ORDER BY j.key,d.id`);
  const anchor=db.prepare('SELECT substr(doc,?+1,80) text FROM content WHERE hash=?');
  return (_,q)=>{
    const stat=fs.statSync(filename(dir),{throwIfNoEntry:false});
    const next=stat && stat.ino+':'+stat.mtimeMs+':'+stat.size;
    if (!index || next!==version) {
      if (!stat) throw Error('正文缓存缺失');
      index=loadBody(dir);
      version=next;
    }
    const files=new Map();
    for (const {file,pos,hash} of resolve.iterate(JSON.stringify(nearest(index,q)))) {
      if (!files.has(file) && files.size<60) {
        const positions=[];
        let anchors;
        files.set(file,{file,positions,
          get anchor() { return this.anchors[0]; },
          get anchors() {
            // Only resolve snippets for files that survive fusion.
            return anchors??=positions.map(p=>anchor.get(p,hash)?.text.trim()
              .split('\n').sort((a,b)=>b.length-a.length)[0].slice(0,32)).filter(Boolean);
          }});
      }
      const hit=files.get(file);
      if (hit && hit.positions.length<8) hit.positions.push(pos);
    }
    return [...files.values()];
  };
}

// Hash actual row IDs and embedding bytes. A deletion, replacement at the
// same ID, or interrupted previous run must also invalidate the cache.
export function refreshBody(dir,db) {
  const file=filename(dir), stamp=file+'.sha256';
  const hash=createHash('sha256');
  let n=0,dim=0;
  for (const {id,v} of db.prepare('SELECT rowid id,embedding v FROM vectors_by_collection').iterate()) {
    hash.update(id+':'+v.length+':').update(v);
    dim=v.length/4;
    n++;
  }
  const digest=hash.digest('hex');
  const stat=fs.statSync(file,{throwIfNoEntry:false});
  if (stat?.size===8+n*(12+4*Math.ceil(dim/32)+dim) && fs.existsSync(stamp) &&
      fs.readFileSync(stamp,'utf8')===digest+':'+stat.mtimeMs) return false;
  saveBody(dir,buildBody(db));
  fs.writeFileSync(stamp,digest+':'+fs.statSync(file).mtimeMs,{mode:0o600});
  return true;
}
