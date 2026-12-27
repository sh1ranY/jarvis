// Synthetic, deterministic and independent of the memory package.
const at=Date.parse('2026-06-14T14:20:00Z');
const generatedAt=new Date(at).toISOString();
const day=86400000;
const seeds=[
  ['SYS310',['Deadlock','Concurrency','Scheduling','Paging','Memory','Messaging'],[9,7,6,5,4,3]],
  ['NET204',['Routing','Flow control','Packet switching'],[8,7,5]],
  ['Acoustics lab',['Echo cancelling','Sound field','Sampling'],[7,5,4]],
  ['HCI112',['Usability tests','Information architecture','Interaction'],[6,4,2]],
  ['Telemetry',['Acquisition','Calibration','Power tests'],[4,3,2]],
  ['Graphics lab',['Texture mapping','Lighting'],[3,2]],
];
for (const name of ['Reading notes','Design studio','Robotics club','Optics bench','Audio','Field sensing','Electronics','Other files'])
  seeds.push([name,['Sources','Design log','Exercises'],[3,2,1]]);
const kinds=['PDF','PPT','PDF','Word','Markdown','HTML','Other','PDF','PPT'];
const ext={PDF:'pdf',PPT:'pptx',Word:'docx',Markdown:'md',HTML:'html',Other:'txt'};
const nodes={},children={};
const courses=seeds.map(([name,topics,sizes],i)=>{
  const id='c'+i;
  const c={id,name,chunks:0,files:0,updatedAt:0,topicCount:topics.length,formats:{PDF:0,PPT:0,Word:0,Markdown:0,HTML:0,Other:0},
    study:/\d/.test(name)?{questions:125-i*8,done:62-i*7,attempts:100,accuracy:78-i*3,weakest:{name:topics[0],accuracy:40,attempts:5}}:null};
  children[id]=[];
  c.topics=topics.map((topic,j)=>{
    const t={type:'topic',id:'t'+i+j,parent:id,course:id,name:topic,count:sizes[j]*98,updatedAt:0,chunks:0};
    children[id].push(t.id);
    nodes[t.id]=t;
    children[t.id]=[];
    for (let k=0;k<t.count;k++) {
      const format=kinds[k%kinds.length];
      const file={type:'file',id:'f'+(i<10?i:'x'+i)+j+k,position:k,parent:t.id,course:id,format,
        name:(i===3 && j===0 && k>=100 && k<110?'Round '+k+' observations and next steps · ':'')+topic+' · '+['handout','key slides','reading','discussion outline','revision notes','further reading','class notes','exercises','case slides'][k%9]+' '+(k+1)+'.'+ext[format],
        chunks:1+Math.floor(65*((k*13%97)/97)**4),
        updatedAt:at-day*(k%13===0?(k%40)/10:((i*71+j*39+30)%190+1)*(.79+(k*23%83)/210))};
      nodes[file.id]=file;
      children[t.id].push(file.id);
      t.chunks+=file.chunks;
      t.updatedAt=Math.max(t.updatedAt,file.updatedAt);
      c.files++;
      c.formats[format]++;
    }
    c.updatedAt=Math.max(c.updatedAt,t.updatedAt);
    c.chunks+=t.chunks;
    return t;
  }).slice(0,3);
  nodes[id]={type:'course',id,name,count:c.files,updatedAt:c.updatedAt,chunks:c.chunks};
  return c;
});
const sources=[
  ['course_doc','Courses',66],['project_doc','Projects',24],['obsidian','Obsidian',4],['shared_file','Shared files',2],
  ['study','Study hub',553],['codex','Codex',204],['claude','Claude',96],
].map(([key,name,indexed])=>({key,name,indexed,missing:key==='course_doc'?3:0}));
for (let i=0;i<2;i++) sources.push({key:'mail:demo'+i,name:'Mailbox · sample '+(i+1),account:'demo'+i,indexed:i?0:74,
  missing:i?0:1,total:i?0:75,latest:i?0:at-1200000,unreadable:i?0:1,note:i?'not synced yet':''});
const missing=[
  {reason:'Scan not recognised',items:[{source:'Courses',name:'Lab layout.pdf'},{source:'Courses',name:'Scanned handout.pdf'}]},
  {reason:'Duplicate content',items:[{source:'Courses',name:'Slides copy.pptx'}]},
  {reason:'No mail index',items:[{source:'Mailbox · sample 1',name:'Sample 07'}]},
];
const daily30=[5,10,0,6,2,3,17,8,0,4,7,13,5,4,11,0,0,6,3,10,12,6,15,7,3,8,13,22,9,6].map((n,i)=>({date:new Date(at-day*(29-i)).toISOString().slice(0,10),n}));
const stars=courses.map(c=>({id:c.id,name:c.name,topics:children[c.id].map(id=>({
  id,name:nodes[id].name,points:children[id].map(f=>[Math.floor(nodes[f].updatedAt/60000),nodes[f].chunks])
}))}));
const total=courses.reduce((sum,c)=>sum+c.files,0);
sources[0].indexed+=total-sources.reduce((sum,s)=>sum+s.indexed,0);
export const snapshot={
  stars,
  generatedAt,local:true,courses,sources,daily30,added30:daily30.reduce((n,d)=>n+d.n,0),
  totals:{files:sources.reduce((n,s)=>n+s.indexed,0),ftsChunks:courses.reduce((sum,c)=>sum+c.chunks,0),vectorChunks:76514,embeddedFiles:782,vectorTotal:850,
    vectorPct:92,missingCount:4,lastSyncAt:new Date(at-1000).toISOString()},
  recentDays:14,recent:[{name:'SYS310',n:39},{name:'Acoustics lab',n:25}],arrivals:[],arrivalCount:0,
  missing:missing.map(({reason,items})=>({reason,count:items.length})),
};
export function atlasMock(params) {
  const offset=Number(params.get('offset')||0),limit=Number(params.get('limit')||48);
  if (params.has('reason')) {
    const list=missing[Number(params.get('reason'))]?.items || [];
    return {items:list.slice(offset,offset+limit),total:list.length};
  }
  if (params.has('files')) {
    const items=params.get('files').split(',').map(id=>nodes[id]).filter(Boolean);
    return {items,total:items.length};
  }
  const parent=params.get('parent');
  if (parent || params.has('term')) {
    const ids=parent ? children[parent] || [] : params.get('term')==='Deadlock' ? ['f000','f001','f008'] : [];
    const items=ids.slice(offset,offset+limit).map(k=>nodes[k]);
    const trail=Object.fromEntries(items.map(n=>[n.parent,nodes[n.parent]]));
    return {items,trail,total:ids.length};
  }
  return {analytics:snapshot};
}

