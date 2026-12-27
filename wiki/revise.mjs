import {ids,unsafe,split,checkedBrief,inspect,correct,missing,evidence} from './check.mjs';
import {source,withoutRefs} from './evidence.mjs';

const status=/^(\*{0,2}现在\*{0,2}[:：][ \t]*)/;
const verify='下面每一条都要写进知识库，逐条打开它标的出处核对，只返回 JSON 字符串数组，顺序和条数不变。对的原样返回；有出入的改成对的整行，保留开头格式和编号；原文没有依据、或者和这一页的主题没关系的，返回空串。'+
  '“删掉这一行：”后是理由，确实应删才原样返回，否则回空串。keys 是各条可核对的出处编号，一句话不加编号。was 多行表示合并，全部内容都要保留。was 是它要换掉的原来那行，空的是新加：原来那行里没被新材料推翻的内容，改后的一样都不能少，漏了就补回去，编号一起带上。重点看：'+
  '日期写的是不是事情发生的那天（对话开始、文件保存、摘要整理的日期都不算）；打算、邀请、草稿、建议有没有写成已经做了或已经定了；是谁做的、谁定的，原文没说就不写；一次的数字有没有写成长期如此。\n';
const heading=s=>/^\s*#/.test(s);
const one=s=>typeof s==='string'&&!/[\r\n\u2028\u2029]/.test(s);
const date=s=>/^\s*-\s+(\d{4}-\d\d-\d\d)/.exec(s)?.[1];
const later=(a,b)=>b>a?b:a;
// 改一行、并一行，原来那行的字至少还在一半以上，普通改写才放宽短行。实测真该改的都在六成以上，掉到三成的都是把仍然成立的内容挤掉了。
const pairs=s=>{const x=withoutRefs(s).replace(/[\s\p{P}]/gu,'');return new Set(Array.from({length:Math.max(0,x.length-1)},(_,i)=>x.slice(i,i+2)));};
const keeps=(a,b,merge=false)=>{
  const was=pairs(a),now=pairs(b);
  if (merge&&!was.size) return withoutRefs(b).includes(withoutRefs(a).replace(/^-\s*/,''));
  return !merge&&was.size<10||[...was].filter(g=>now.has(g)).length>=was.size*.55;
};

export async function revise(db,prior,notes,context,{src,text},ask,check,review=ask) {
  Object.assign(check,{changed:0,added:0,dropped:0,refused:0,flagged:0});
  const {markdown:old,topic,...meta}=prior;
  const head=old.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)[0],eol=head.endsWith('\r\n')?'\r\n':'\n';
  const lines=old.slice(head.length).split(eol);
  const now=lines.findIndex(s=>status.test(s));
  if (now<0) throw Error('缺少现在');
  const questions=[...new Set(notes.map(n=>n.text))];
  const prompt=[context,'这一页已经核对过。只返回 JSON 改动清单，不改的项省略，不要输出整页。示例：',
    '{"notes":{"1":"改在哪、怎么改的，或者原文本来就对的理由"},"now":"新的现在整段（不含现在标签）","brief":"新的一句话","aliases":["新增的别名"],"edits":[{"line":12,"text":"改后的整行","why":"理由"},{"line":15,"text":"","why":"被〔M41〕推翻"},{"section":"时间线","text":"- 2026-12-26 进展〔M41〕"}]}',
    '只有新材料推翻、更新了的才改。要紧的新事补进已有二级标题下，页面里已经写了的不要换个说法再加一遍。无关材料忽略，全都无关且没有问题返回 {}。有问题时按编号逐项回复 notes。',
    '新旧按材料自己的日期算：比页面里的说法早的材料，不能拿来改掉页面，只能补页面没有的事。改一行时只动变了的地方，那行里仍然成立的内容都要留着。每条一行，改、加和现在都要引用新编号，删除在 why 引用新编号，最多删六行。',
    '现在和一句话只在有更新的进展时才改，材料比它旧就不动。改了现在，一句话对不上的也要一起改：35 字以内，里面的日期和数字要和正文写的一样。现在只用 now 改。旧状态按规则在时间线留一条。正文超过 7000 字时可把说同一件事的几行并成一行，被并掉的行写 {"line":n,"text":"","into":m}。',
    '要改的问题：'+questions.map((q,i)=>(i+1)+'. '+q).join('\n'),'一句话：'+(prior.brief||''),'别名：'+prior.aliases.join('、'),
    '上一版正文',...lines.map((s,i)=>(i+1)+'| '+s),'新材料',text].join('\n');
  const patch=JSON.parse((await ask(prompt)).trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g,''));
  if (!patch||typeof patch!=='object'||Array.isArray(patch)) throw Error('需要对象');
  // 丢掉的都记下为什么，日志里能查。
  const drop=(why='不合格式')=>{check.dropped++;(check.why??=[]).push(why);};
  for (const key of Object.keys(patch)) if (!['now','brief','aliases','edits','notes'].includes(key)) drop();
  const fresh=k=>src.has(k),all=new Map(src);
  const latest=(s,newOnly=false)=>ids(s).filter(k=>!newOnly||fresh(k)).reduce((d,k)=>later(d,all.get(k)?.date||prior.refs[k]?.date),'');
  const seen=new Set(),removed=new Set(),targets=new Set(),merged=new Map(),pending=[];
  const valid=n=>Number.isInteger(n)&&n>0&&n<=lines.length&&!heading(lines[n-1])&&!!lines[n-1].trim();
  const section=s=>/^##[ \t]+(.+)$/.exec(s)?.[1].trim();
  const sections=lines.map(section);
  // 这一页自己的名字和别名，出处里不一定写着，不用再找。
  const own=[prior.name,...prior.aliases].join(' ');
  function known(k) {
    if (all.has(k)) return true;
    const r=Object.hasOwn(prior.refs,k)&&prior.refs[k],body=r?.path&&source(db,r.path);
    if (body) all.set(k,{...r,text:body});
    return !!body;
  }
  function propose(edit,s) {
    const keys=ids(s),was=edit.now?lines[now].replace(status,''):edit.line?lines[edit.line-1]:'';
    const at=edit.now?'现在':edit.line?'第 '+edit.line+' 行':'新加';
    if (!keys.some(fresh)||!keys.every(known)) return drop(at+' 没引用新材料或编号不认得');
    const item={edit,s,was,at,keys:[...new Set([...keys,...ids(was).filter(known)])]},ok=inspect(s,true,all,true,was+' '+own);
    if (ok===false) return drop(at+' 有不该写的话或编号不对');
    if (ok===null) check.flagged++;
    pending.push(item);
  }
  if ('now' in patch) {
    if (one(patch.now)) propose({now:true},patch.now.replace(status,''));
    else drop();
  }
  if ('edits' in patch&&!Array.isArray(patch.edits)) drop();
  for (const e of Array.isArray(patch.edits)?patch.edits:[]) {
    check.total++;
    if (!e||typeof e!=='object'||('line' in e)===('section' in e)) { drop(); continue; }
    const {line,section:name,text:s,why,into}=e;
    if ('into' in e&&(!('line' in e)||s!=='')) { drop(); continue; }
    if ('line' in e) {
      if (!valid(line)||line===now+1||seen.has(line)) { drop(); continue; }
      seen.add(line);
      if (s==='') {
        const merge='into' in e;
        if (merge&&(!valid(into)||into===line||into===now+1||removed.has(into))) { drop(); continue; }
        if (removed.size>=6||targets.has(line)||!merge&&!(one(why)&&ids(why).some(fresh))) drop();
        else if (merge) { removed.add(line); targets.add(into); merged.set(line,into); }
        else {
          const n=pending.length;
          propose({line,del:true},'删掉这一行：'+why);
          if (pending.length>n) removed.add(line);
        }
        continue;
      }
    } else if (!one(name)||!sections.includes(name)) { drop(); continue; }
    if (!one(s)||heading(s)||status.test(s)) drop();
    else propose({line,section:name},s);
  }
  for (const [from,to] of merged) {
    const target=pending.find(x=>x.edit.line===to&&!x.edit.del);
    if (!target) continue;
    target.was+='\n'+lines[from-1];
    target.keys=[...new Set([...target.keys,...ids(lines[from-1]).filter(known)])];
  }
  if ('brief' in patch) {
    const current=pending.find(x=>x.edit.now)?.s??lines[now];
    const keys=ids(current).filter(known);
    if (one(patch.brief)&&keys.length&&('now' in patch||notes.length))
      pending.push({edit:{brief:true},s:patch.brief,was:prior.brief||'',keys,at:'一句话'});
    else drop('一句话 缺少依据或格式不对');
  }
  // 写进页面之前，每一条都再对着原文查一遍。实测不查的话，两成会错在日期、状态或谁做的。
  if (pending.length) {
    const shown=new Map(all);
    for (const k of new Set(pending.flatMap(x=>x.keys))) if (!fresh(k))
      shown.set(k,{...all.get(k),text:source(db,all.get(k).path,pending.filter(x=>x.keys.includes(k)).map(x=>withoutRefs(x.s)).join(' '))});
    const checked=await correct(pending,shown,review,verify);
    if (checked.length!==pending.length) throw Error('复核没回全');
    pending.forEach((item,i)=>{
      const s=item.edit.now&&typeof checked[i]==='string'?checked[i].replace(status,''):checked[i];
      if (item.edit.del) {
        if (s!==item.s) { removed.delete(item.edit.line); drop(item.at+' 删除未获确认'); }
        return;
      }
      if (s==='') { item.s=null; return; }
      if (item.edit.brief) { item.s=one(s)?s:''; return; }
      const fine=one(s)&&ids(s).some(fresh)&&ids(s).every(k=>item.keys.includes(k));
      item.s=fine&&inspect(s,true,all,true,item.was+' '+own)?s:'';
      if (!item.s) item.bad=fine?'原文里找不到 '+missing(s,[item.was.replace(/〔[^〕]*〕/g,' '),own,...ids(s).map(k=>evidence(all.get(k)))].join('\n'),new Set(ids(s).map(k=>all.get(k).date))).map(t=>t.v||t.y+'-'+t.m+'-'+t.d).slice(0,5).join('、'):'复核改乱了编号';
    });
  }
  const append=[],written=new Set();
  let briefText,timeline=false,part;
  const inTime=sections.map(name=>(part=name||part)==='时间线');
  let changedNow=false;
  for (const {edit,s,at,bad} of pending) {
    if (edit.del) continue;
    if (s===null) { check.refused++; continue; }
    if (!s||heading(s)||status.test(s)) { drop(at+' '+(bad||'不合格式')); continue; }
    if (edit.brief) briefText=s;
    else if (edit.now) {
      if (latest(s,true)<latest(lines[now])) { drop('现在 材料比原来的旧'); continue; }
      lines[now]=lines[now].match(status)[0]+s;
      meta.now=s;
      changedNow=true;
      check.changed++;
    } else if (edit.line) {
      if (!keeps(lines[edit.line-1],s,targets.has(edit.line))) { drop(at+' 挤掉了原来的内容'); continue; }
      if (inTime[edit.line-1]&&date(lines[edit.line-1])&&!date(s)) { drop(); continue; }
      timeline||=inTime[edit.line-1];
      written.add(edit.line);
      lines[edit.line-1]=s;
      check.changed++;
    } else if (edit.section==='时间线'&&!date(s)) drop();
    else append.push({name:edit.section,s});
  }
  for (const [line,into] of merged) if (!written.has(into)||!keeps(lines[line-1],lines[into-1],true)) { removed.delete(line); drop('第 '+line+' 行 并过去的那行没写全'); }
  check.deleted=removed.size;
  const body=lines.map((s,i)=>({s,keep:targets.has(i+1)})).filter((_,i)=>!removed.has(i+1));
  for (const {name,s} of append) {
    let end=body.findIndex(l=>section(l.s)===name)+1;
    while (end<body.length&&!section(body[end].s)) end++;
    while (end>0&&!body[end-1].s.trim()) end--;
    body.splice(end,0,{s});
    timeline||=name==='时间线';
    check.added++;
  }
  if (timeline) {
    let inside=false;
    const dated=body.filter(row=>{
      if (section(row.s)) inside=section(row.s)==='时间线';
      return inside&&date(row.s);
    });
    const sorted=[...dated].sort((a,b)=>date(b.s).localeCompare(date(a.s)));
    let slots=25-sorted.filter(r=>r.keep).length;
    const kept=sorted.filter(r=>r.keep||slots-- > 0).map(r=>r.s);
    check.deleted+=dated.length-kept.length;
    dated.forEach((r,i)=>{r.s=kept[i];});
  }
  const content=body.map(r=>r.s).filter(s=>s!==undefined).join(eol);
  let header=head;
  function field(key,value) {
    const re=new RegExp('^('+key+'[ \\t]*[:：][ \\t]*).*','m');
    header=re.test(header)?header.replace(re,(_,prefix)=>prefix+value):
      header.slice(0,-3-eol.length)+key+': '+value+eol+'---'+eol;
  }
  if (briefText) {
    const allowed=changedNow||(!('now' in patch)&&notes.length);
    const brief=allowed&&checkedBrief(briefText,content);
    if (brief) { meta.brief=brief; field('一句话',brief); }
    else drop('一句话 '+(allowed?'和正文对不上或太长':'“现在”没改，不单独改'));
  }
  // 这句是开口先念的。“现在”换了、它说这句也该换却没换成，就先不留旧的，免得一开口就念错。
  if (changedNow && 'brief' in patch && meta.brief===prior.brief && patch.brief!==prior.brief) {
    delete meta.brief;
    header=header.replace(/^一句话[ \t]*[:：].*(?:\r?\n)/m,'');
  }
  const aliases=[...prior.aliases];
  if ('aliases' in patch&&!Array.isArray(patch.aliases)) drop();
  for (const a of Array.isArray(patch.aliases)?patch.aliases:[]) {
    if (!one(a)||unsafe(a)||/[@〔〕]/.test(a)||!a.trim()) drop();
    else for (const name of split(a)) if (!aliases.includes(name)) aliases.push(name);
  }
  if (aliases.length>prior.aliases.length) {
    meta.aliases=aliases; field('别名',meta.aliases.join('、'));
  }
  meta.refs={};
  for (const k of new Set(ids(content))) {
    if (fresh(k)) {
      const {path,title,date,kind}=src.get(k);
      meta.refs[k]={path,title,date,kind};
      meta.updated=later(meta.updated,date);
    } else if (Object.hasOwn(prior.refs,k)) meta.refs[k]=prior.refs[k];
  }
  if (meta.updated!==prior.updated) field('更新',meta.updated);
  const replies=patch.notes&&typeof patch.notes==='object'&&!Array.isArray(patch.notes)?patch.notes:{};
  const answered=questions.filter((_,i)=>one(replies[i+1])&&replies[i+1].trim());
  return {markdown:header+content,meta:{...meta,check},answered};
}
