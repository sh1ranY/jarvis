// 目录和进度直接用本轮读取的值。屏幕附入口、保留多个候选，口头只说最重要的一个。
const landing=u=>'https://study.example.org/#/'+u.project+'/unit/'+u.unit.kind+'/'+u.id;
const clean=s=>String(s||'').replace(/[\r\n\p{Cc}\p{Cf}<>\[\]\x60*]/gu,' ').replace(/\s+/g,' ').trim().slice(0,240);
function directoryReply(r){
  const code=r.project;
  if(!/^(?:CSCI|ENGR)[1-9]\d{2}$/.test(code))return;
  const fail={text:'这次没能核实练习库上 '+code+' 的目录，暂时无法判断。'};
  if(r.status!=='checked'||![r.available,r.matches].every(a=>Array.isArray(a) && a.every(id=>typeof id==='string'&&/^[LW]\d{1,3}$/.test(id))) ||
    !Number.isSafeInteger(r.listed)||!Number.isSafeInteger(r.indexed)||r.indexed<0||r.indexed>r.available.length||
    r.listed<r.available.length||r.matches.some(id=>!r.available.includes(id)))return fail;
  if(!r.listed)return {text:'练习库这次没有返回 '+code+' 的单元目录。'};
  if(!r.available.length)return {text:'练习库上 '+code+' 这次没有可核对的'+(r.layout==='lecture'?'分讲':r.layout==='week'?'分周':'')+'讲义条目。'};
  const fmt=id=>'第'+Number(id.slice(1))+(id[0]==='L'?'讲':'周');
  const join=ids=>ids.map(fmt).join('、');
  const link=id=>'['+fmt(id)+'](https://study.example.org/#/'+code+'/unit/'+(id[0]==='L'?'lecture':'week')+'/'+id+')';
  if(r.browse){
    const ls=r.available.filter(t=>t.startsWith('L')),ws=r.available.filter(t=>t.startsWith('W'));
    const counts=[ws.length&&ws.length+' 个周单元',ls.length&&ls.length+' 讲'].filter(Boolean).join('、');
    const onlyIntro=r.available.length===1&&Number(r.available[0].slice(1))===0;
    const spoken=onlyIntro?code+' 在练习库上目前只有'+fmt(r.available[0])+'有正文。还没看到后续单元的讲义。':
      '练习库上 '+code+' 有正文的条目包括 '+counts+'。';
    const list=[ws,ls].filter(a=>a.length).map(a=>a.slice(0,5).map(link).join(' · ')+(a.length>5?' … '+link(a.at(-1)):'')).join('\n');
    return {text:spoken+'\n\n'+list,spoken};
  }
  if(!r.matches.length)return {text:'练习库上 '+code+' 有 '+r.available.length+' 个相关单元。这次查了其中 '+r.indexed+' 个单元的标题，没定位到这个主题。正文里还可能有。'};
  const first=r.matches.slice(0,2);
  const spoken=code+' 的'+join(first)+'有匹配的标题。'+(r.matches.length>2?'一共找到 '+r.matches.length+' 个相关单元。':'');
  const more=r.matches.length>6?'以下是前六个入口。\n':'';
  return {text:spoken+'\n\n'+more+r.matches.slice(0,6).map(link).join(' · '),spoken};
}
function listeningReply(r,q) {
  if(!/^(?:CSCI|ENGR)[1-9]\d{2}$/.test(r.project))return;
  const p=r.project+' 的本地精听';
  const valid=t=>Number.isFinite(t)&&t>=0&&t<=14400;
  const stamp=t=>{const n=Math.round(t*100);return Math.floor(n/6000)+':'+String(Math.floor(n/100)%60).padStart(2,'0')+(n%100?'.'+String(n%100).padStart(2,'0'):'')};
  const span=r=>valid(r.a)&&valid(r.b)&&r.a<r.b;
  const range=r=>stamp(r.a)+'–'+stamp(r.b);
  const title=clean(r.title);
  const list=Array.isArray(r.items)?r.items.slice(0,10):[];
  const choices=list.filter(a=>typeof a==='string').map(clean).filter(Boolean);
  const numbered=choices.map((t,i)=>(i+1)+'. '+t).join('\n');
  if(r.status==='locations'&&list.length&&list.every(t=>t&&span(t)&&clean(t.title))){
    const brief='这组词在'+p+'字幕中出现了 '+r.n+' 次。';
    return {text:brief+'以下时间从各自的短片开头算起。\n\n'+list.map(t=>'- '+clean(t.title)+' · '+range(t)).join('\n'),spoken:brief+'我把片名和时间放在屏幕上了。'};
  }
  if(r.status==='directory'&&choices.length&&Number.isSafeInteger(r.n)&&r.n>=choices.length){
    const brief=p+'里找到了 '+r.n+' 个片段有定时字幕。';
    return {text:brief+(choices.length<r.n?'先列前 '+choices.length+' 段。':'')+'\n\n'+numbered,spoken:brief+'目录在屏幕上。'};
  }
  if(['unmatched','ambiguous'].includes(r.status)&&choices.length){
    const ask=r.status==='ambiguous'?'有几个片段都符合，想看哪一段？':'没对上具体片名。可以说片名里的关键词和时间。';
    return {text:p+'中，'+ask+'\n\n'+numbered,spoken:ask};
  }
  if(title&&r.status==='outside'&&valid(r.at))return {text:'《'+title+'》在 '+stamp(r.at)+' 没有对应字幕。我没用相邻那句代替。'};
  if(title&&r.status==='invalid')return {text:'找到了《'+title+'》，但没能确认时间。请用短片里的分、秒再说一次。'};
  if(title&&r.status==='selected')return {text:p+'有《'+title+'》。给我短片里的时间，就可以定位到那一句。'};
  if(title&&r.status==='located'&&valid(r.at)&&span(r)&&r.a<=r.at&&r.at<r.b&&clean(r.line)){
    const cn=clean(r.line),en=clean(r.original),request=/英语|英文|原话|原文/.test(q);
    const missing='这条只提供了中文字幕，英文原话还不能确认。';
    return {text:p+' · 《'+title+'》 · '+range(r)+'（短片内）\n\n'+cn+(en?'\n\n'+en:request?'\n\n'+missing:''),
      spoken:request?en||missing:'这句字幕是，'+cn};
  }
  return {text:'没能核实'+p+'字幕。这里查的是本地片段，线上课程目录另算。'};
}
export function studyReply(unit,q) {
  if(unit?.part==='listening')return listeningReply(unit,q);
  if(unit?.part==='directory')return directoryReply(unit);
  if(!unit?.status || !/^(?:CSCI|ENGR)[1-9]\d{2}$/.test(unit.project) || !['week','lecture'].includes(unit.unit?.kind)
    || !Number.isInteger(unit.unit.n) || unit.unit.n<0 || unit.unit.n>999
    || !/^[LW]\d{1,3}$/.test(unit.id) || Number(unit.id.slice(1))!==unit.unit.n ||
    (unit.id[0]==='W')!==(unit.unit.kind==='week')|| unit.url!==landing(unit))return;
  const loc=unit.project+' 第'+unit.unit.n+(unit.unit.kind==='week'?'周':'讲');
  if(unit.status==='unlocated')return {text:loc+' 的练习库原文里找不到所说的位置，我还不能确认这段内容。'};
  if(unit.status==='offline')return {text:'这次没连上或没能核实练习库，'+loc+' 的最新内容我还不能确认。'};
  if(unit.status==='missing')return {text:loc+(unit.part==='progress'&&unit.revision!=null?' 还没有可核对的计划清单。':' 在这次查到的练习库目录里没有对应单元。')};
  if(unit.status==='empty')return {text:loc+(unit.part==='video'?' 的练习库页面还没列视频。':' 在练习库有条目，但我还没读到可核对的正文。')};
  if(unit.status!=='verified')return;
  const link='\n\n[在练习库查看原页]('+unit.url+')';
  if(unit.part==='progress' && Number.isSafeInteger(unit.checked)&&Number.isSafeInteger(unit.total)
    && unit.checked>=0 && unit.total>=unit.checked && unit.total>0 && !/为什么|怎么学|安排|建议|详细|解释/.test(q)){
    const spoken=loc+' 的计划共 '+unit.total+' 项，已勾选 '+unit.checked+' 项'+
      (unit.total===unit.checked?'，全部勾完了。':'，还剩 '+(unit.total-unit.checked)+' 项。');
    return {text:spoken+link,spoken};
  }
  if(unit.part==='video' && Array.isArray(unit.videoOptions) && Number.isSafeInteger(unit.videoCount) && unit.videoCount>0){
    const list=unit.videoOptions.slice(0,4).map(clean).filter(Boolean);
    if(!list.length)return;
    const lead=loc+' 的网课目录有 '+unit.videoCount+' 条视频引用。';
    const first=list[0].replace(/^(?:补充|主列表)/,'').split(' · ')[0].slice(0,66);
    const pos=list[0].match(/ · 标注 ([\d:：.~到至—– -]{3,50})$/)?.[1]?.trim();
    const duration=pos && pos.replace(/(?<![\d:])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?![\d:])/g,
      (_,h,m,s)=>(h&&+h?+h+'小时':'')+(+m)+'分'+(+s)+'秒').replace(/\s*[-–—~至]\s*/g,'到');
    const inquiry=/说了什么|讲了什么|里面讲|讲的什么|怎么讲|讲了啥|为什么|演示了什么|总结|字幕|逐字|说的对不对/.test(q);
    const brief=inquiry?'我只核对了目录，还不能确认视频里实际讲了什么。':unit.matched?
      '标题最相关的是'+first+'。'+(duration?'目录标注的片段是 '+duration+'。':''):
      '我把目录里的'+(unit.videoCount>list.length?'前几条':'标题')+'放在屏幕上了。';
    return {text:lead+brief+'\n\n'+list.map(s=>'- '+s).join('\n')+link,spoken:lead+brief};
  }
}
