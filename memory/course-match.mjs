// Accuracy path for descriptive questions. Optional, entirely local, off the
// realtime process. Only *existing* quantized vectors are read on a live Mac.
import fs from 'node:fs'
import path from 'node:path'
import {courseInstruction} from './title-index.mjs'
import {usableCourseVector,revision} from './course-index.mjs'
import {courseGuard} from './course-identity.mjs'
import {coursePages,restrictedViews,namedEvidence} from './course-lookup.mjs'
import {isPathBlacklisted,sensitiveSentence} from './security.mjs'

export async function localReader(folder,offlineModels){
 const file=name=>{
   const p=path.join(folder,name)
   if(fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile())throw Error('local retrieval model unavailable')
   return p
 }
 const embedding=file('hf_Qwen_Qwen3-Embedding-0.6B-Q8_0.gguf')
 const reranking=file('hf_ggml-org_qwen3-reranker-0.6b-q8_0.gguf')
 const {getLlama}=offlineModels||await import('node-llama-cpp')
 const llama=await getLlama({gpu:'metal',logger:()=>{},build:'never',skipDownload:true,progressLogs:false})
 const objects=[llama],keep=x=>{objects.unshift(x);return x}
 const close=async()=>{for(const obj of objects.splice(0))await Promise.resolve().then(()=>obj.dispose()).catch(()=>{})}
 try{
   const options={threads:3,contextSize:1024}
   const m=keep(await llama.loadModel({modelPath:embedding,gpuLayers:'max'}))
   const encoder=keep(await m.createEmbeddingContext(options))
   const r=keep(await llama.loadModel({modelPath:reranking,gpuLayers:'max'}))
   const checker=keep(await r.createRankingContext(options))
   const vector=async s=>Array.from((await encoder.getEmbeddingFor(s)).vector)
   return {query:q=>vector(courseInstruction+q),rank:(q,docs)=>checker.rankAll(q,docs),close}
 }catch(e){await close();throw e}
}

// Cache only bounded vector bytes and chunk keys. Never carry text or a ranking
// between turns. Check each candidate against its source digest before reading.
export function vectors(db,store=db){
 let cache,revisionId
 const stamp=store.prepare('PRAGMA data_version')
 const chunk=db.prepare('SELECT id,text,title,heading_path,source_type,source_path,meta_json,project FROM chunks WHERE id=?')
 const rows=store.prepare('SELECT id,course,model,digest,v FROM course_vectors WHERE model=? AND length(v)=1024 LIMIT 50001')
 function sync(){
   const version=stamp.get().data_version
   if(cache&&revisionId===version)return
   const next=[]
   for(const x of rows.iterate(revision)){
     const v=new Int8Array(x.v.buffer,x.v.byteOffset,x.v.byteLength)
     let n=0
     for(let i=0;i<v.length;i++)n+=v[i]*v[i]
     if(n>0)next.push({id:x.id,indexedCourse:x.course,model:x.model,digest:x.digest,v,norm:Math.sqrt(n)})
   }
   if(next.length>50000)throw Error('oversize vector set')
   cache=next;revisionId=version
 }
 function nearest(spec,input,cap=4){
   const norm=Math.hypot(...input)
   if(!Number.isFinite(norm)||norm===0||input.length!==1024)return []
   sync()
   const ranked=[]
   for(const x of cache){
     if(spec.course&&spec.course!==x.indexedCourse)continue
     let dot=0
     for(let j=0;j<1024;j++)dot+=input[j]*x.v[j]
     const cosine=dot/(x.norm*norm)
     if(cosine>=0.38)ranked.push({x,cosine})
   }
   const guard=courseGuard(db),chosen=[]
   for(const {x,cosine} of ranked.sort((a,b)=>b.cosine-a.cosine).slice(0,100)){
     const row=chunk.get(x.id)
     if(!row||row.source_type!=='course_doc'||isPathBlacklisted(row.source_path)||!usableCourseVector({...row,...x},x.indexedCourse)||guard(row))continue
     const views=restrictedViews(row,spec)
     // A vector may summarize a merged chunk. Recheck the proposed single
     // page below and do not assign its neighbor's number.
     for(const view of views){
       if(x.indexedCourse!==view.course||sensitiveSentence(row.title+' '+view.text)||!namedEvidence(spec,{title:row.title,text:view.text}))continue
       chosen.push({id:x.id,title:row.title,course:view.course,page:view.page,text:view.text,cosine})
       if(chosen.length===cap)return chosen
     }
   }
   return chosen
 }
 return {sync,nearest,version:()=>stamp.get().data_version}
}
export async function locate(db,spec,dense,valid=()=>true){
 if(!spec||spec.issue||!valid())return []
 const hits=coursePages(db,spec)
 if(spec.filename||spec.titlePart||!spec.groups.length||!dense||!valid())return hits
 if(hits.length&&!hits[0].related&&hits[0].seen===spec.groups.length&&spec.groups.length<=3)return hits
 const q=spec.query
 if(!q||q.length>144||!valid())return []
 const source=dense.vectors,epoch=source.version()
 const v=await dense.query(q)
 if(!valid()||source.version()!==epoch)return []
 const options=source.nearest(spec,v)
 if(!options.length)return hits.filter(x=>!x.related)
 const best=await dense.rank(q,options.map(r=>r.title.slice(0,128)+'\n'+r.text.slice(0,560)))
 if(!valid()||source.version()!==epoch)return []
 const selected=[]
 for(const [i,page] of options.entries()){
   const score=best[i]
   if(!Number.isFinite(score)||score<.68||page.cosine<.46)continue
   selected.push({...page,score,semantic:true})
 }
 const results=[],names=new Set()
 for(const p of selected.sort((a,b)=>b.score-a.score||b.cosine-a.cosine)){
   const key=p.course+'\n'+p.title
   if(names.has(key))continue
   names.add(key)
   results.push(p)
 }
 return results.length?results.slice(0,3):hits.filter(h=>!h.related)
}
