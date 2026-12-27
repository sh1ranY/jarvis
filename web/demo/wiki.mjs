// Fifty-six fictional wiki pages for the demo.
const groups=[
  ['Tide observation','Chartwork','Optics lab','Coastal landforms','Sound capture','Field statistics'],
  ['North Bay buoy','Fog Island light','Shallows soundscape','Sail workshop','Tide pool atlas','White Sand Bank resurvey'],
  ['Lin Cheng','Yu Fan','Tao Xiaoman','Gu Yan','Xu Xia'],
  ['Winter passage','Hydrophone rental','Chart returns','Pier permit','Specimen transfer','Workshop sign-up'],
  ['Observation habits','Hand-drawn maps','Ship diary'],
  ['Chart GIS','Wave mechanics','Underwater photography','Data analysis in R','Coastal weather','Beacon recognition','Marine writing','Sonar principles'],
  ['Echo Survey','Blue Reef plan','B3 transect','Moon Harbour night survey','Salt spray trial','Reef 3D model','Seabird routes','Drift ice log'],
  ['Su He','Wen Zhou','Jiang Shiyu','Meng Yao','Zhou Nan','Luo Beixing'],
  ['Battery swap','Recover A7','Sort RAW photos','Vessel inspection','Winter brief'],
  ['Night notes','Colour cards','Shore sketches']
];
const names=groups.flat(),types=groups.flatMap((g,i)=>g.map(()=>['Courses','Projects','People','Matters','About me'][i%5]));
const links=names.map(()=>[]);
const connect=(i,j)=>{links[i].push(j);links[j].push(i)};
for (let i=0;i<names.length;i++) { for (const d of [1,6,11,19]) connect(i,(i+d)%names.length); if (i<16) connect(i,i+25); }
const updated='2026-06-14',builtAt=updated+'T03:00:00Z';
const now={6:'The tide staff and the buoy have agreed within 0.5 cm since 3 May.〔F7〕 The earlier 3 cm offset came from a leaning post, not from the sensor.〔F7〕 The A7 battery was swapped on 29 May.〔F19〕'};
const pages=names.map((name,i)=>({id:'w'+i,name,type:types[i],updated,builtAt,aliases:i===6?['A7','the sentinel']:[],links:links[i].map(n=>'w'+n),refs:3+i%9,newer:i===6?2:0,now:now[i]??name+' is up to date.'}));
export function wikiMock(path) {
  if (path==='/api/wiki') return {ok:true,pages,building:false};
  const p=pages.find(p=>path==='/api/wiki/page/'+p.id);
  if (!p) return;
  const F={F1:['Buoy deployment','2026-03-02'],F3:['Sampling interval changed','2026-03-16'],F7:['Zero offset resolved','2026-05-03'],F19:['Second battery swap','2026-05-29'],M5:['Re: zero offset','2026-04-22']};
  const refs=Object.fromEntries(Object.entries(F).map(([k,[title,date]])=>[k,{title,date,kind:k[0]==='M'?'Mail':'Note'}]));
  const own=p.id==='w6'?['## Key facts','- The buoy sits at A7 in 14 m of water.〔F1〕','- It has sampled every **10 minutes** since 16 March.〔F3〕','- [[Lin Cheng]] is responsible for calibration.〔F1〕','## Timeline','- 2026-05-29 The A7 battery was swapped a day early.〔F19〕','- 2026-05-03 The post was tightened and the offset disappeared.〔F7〕','- 2026-04-22 Yu Fan reported a 3 cm mismatch at low water.〔M5〕','- 2026-03-02 The buoy was deployed.〔F1〕','## Open or conflicting','- The spare buoy has no number yet.〔F19〕']
    :['## Key facts','- The first record has been checked.〔F1〕','## Timeline','- 2026-03-02 First observation logged.〔F1〕'];
  const markdown=['**Now**: '+p.now,...own,'## Related',...links[+p.id.slice(1)].slice(0,3).map((n,i)=>'- [['+names[n]+']] '+['shares the same observation log','supplied data for comparison','takes part in the next check'][i]+' 〔F1〕')].join('\n');
  return {ok:true,page:{...p,markdown,refs,newer:p.id==='w6'?[{title:'Biofouling on the float',kind:'Note',date:'2026-06-02'},{title:'Figure checklist',kind:'Note',date:'2026-06-14'}]:[],back:pages.filter(x=>x.links.includes(p.id)).map(x=>x.id)}};
}
