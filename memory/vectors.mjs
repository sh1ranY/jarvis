// Quantised vector search with no native dependency.
// Titles use int8 vectors. Passages are shortlisted by sign bits (Hamming
// distance), then ranked again with int8 dot products.

export function quantize(v,matrix=new Int8Array(v.length),offset=0,bits) {
  let max=0,sum=0;
  for (let j=0;j<v.length;j++) {
    max=Math.max(max,Math.abs(v[j]));
    if (bits&&v[j]>0) bits[j>>5]|=1<<(j&31);
  }
  for (let j=0;j<v.length;j++) {
    const x=Math.round(v[j]*127/(max||1));
    matrix[offset+j]=x;
    sum+=x*x;
  }
  return Math.sqrt(sum)||1;
}

export function cosine(a,b) {
  let dot=0,x=0,y=0;
  for (let j=0;j<a.length;j++) { dot+=a[j]*b[j]; x+=a[j]*a[j]; y+=b[j]*b[j]; }
  return dot/(Math.sqrt(x*y)||1);
}

const pop=v=>{
  v-=(v>>>1)&0x55555555;
  v=(v&0x33333333)+((v>>>2)&0x33333333);
  return (((v+(v>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
};

export class VectorIndex {
  constructor(vectors) {
    const n=vectors.length,dim=vectors[0]?.length??0,words=Math.ceil(dim/32);
    Object.assign(this,{n,dim,words,matrix:new Int8Array(n*dim),bits:new Uint32Array(n*words),norm:new Float32Array(n)});
    vectors.forEach((v,i)=>{
      if (v.length!==dim) throw new TypeError('Vectors must share one dimension');
      this.norm[i]=quantize(v,this.matrix,i*dim,this.bits.subarray(i*words,(i+1)*words));
    });
  }
  get bytes() { return {bits:this.bits.byteLength,int8:this.matrix.byteLength,float32:this.n*this.dim*4}; }
  #score(q,i) {
    const {dim,matrix}=this;
    let s=0;
    for (let j=0,k=i*dim;j<dim;j++) s+=q[j]*matrix[k+j];
    return s/this.norm[i];
  }
  // Exhaustive int8 ranking, used for titles.
  scan(q,limit=this.n) {
    this.#check(q);
    return this.#top(Array.from({length:this.n},(_,i)=>i),q,limit);
  }
  // Two stages: keep the `shortlist` nearest by sign bits, then rescore them.
  nearest(q,limit=10,shortlist=1500) {
    this.#check(q);
    const {n,dim,words,bits}=this,b=new Uint32Array(words);
    for (let j=0;j<dim;j++) if (q[j]>0) b[j>>5]|=1<<(j&31);
    const dist=new Uint16Array(n),hist=new Uint32Array(dim+1);
    for (let i=0;i<n;i++) {
      let d=0;
      for (let j=0,k=i*words;j<words;j++) d+=pop(b[j]^bits[k+j]);
      dist[i]=d;
      hist[d]++;
    }
    let cut=0,left=shortlist;
    while (cut<dim&&left>hist[cut]) left-=hist[cut++];
    const keep=[];
    for (let i=0;i<n;i++) if (dist[i]<cut||(dist[i]===cut&&left-->0)) keep.push(i);
    return this.#top(keep,q,limit);
  }
  #top(rows,q,limit) {
    return rows.map(i=>({i,score:this.#score(q,i)})).sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,limit);
  }
  #check(q) { if (this.n&&q.length!==this.dim) throw new TypeError('Query has '+q.length+' dimensions, index has '+this.dim); }
}
