/**
 * 中文问英文课件。课号限制检索范围，词表和文内括注只给出同义检索词，
 * 打分必须命中实际正文。不会从词表生成回答，也不读对话或练习记录。
 */
import {courseMaterial} from './course-index.mjs';
import {isCode,matchesCourse,courseOf} from './courses.mjs';
import {parseTopic,contentWords} from './query.mjs';
import {asksMail} from './terms.mjs';
import {compareIndicators} from './course-contrast.mjs';
import {excerpts} from './passages.mjs';

const common=[
  '状态转换|状态转移|state transition','守卫条件|守卫|guard condition|guard','泳道|swimlane',
  '风险管理|risk management','风险分析|risk analysis','冲刺|sprint','待办列表|backlog',
  '测试用例|test case','分支覆盖|branch coverage','语句覆盖|statement coverage',
  '基数|cardinality','数据库触发器|触发器|trigger|triggers','存储过程|stored procedure',
  '无损连接|lossless join|lossless decomposition','公理|axiom','巴斯科德范式|bcnf|boyce codd',
  '相关子查询|correlated subquery|correlated subqueries','嵌套查询|nested quer',
  '平衡树|多路平衡树|b tree|b plus tree','预写日志|先写日志|write ahead log|wal',
  '影子分页|shadow paging','连接算法|join algorithm','死锁检测|deadlock detection',
  '有界输入有界输出|bibo|bounded input bounded output','卷积积分|convolution integral',
  '吉布斯|吉布斯现象|gibbs','帕塞瓦尔|帕斯瓦尔|parseval','零阶保持器|zero order hold|zoh',
  '初值定理|初始值定理|initial value theorem','终值定理|final value theorem','零极点图|极零图|pole zero',
  '离散时间傅里叶变换|dtft|discrete time fourier transform','离散傅里叶变换|dft|discrete fourier transform',
  '循环卷积|circular convolution','双线性变换|bilinear transform|tustin','重建|reconstruction',
  '需求分析|需求工程|requirements engineering|requirements analysis',
  '功能需求|functional requirement','非功能需求|非功能性需求|non functional requirement|nonfunctional requirement',
  '用户故事|user story|user stories','需求规格|requirements specification|srs',
  '统一建模语言|uml','用例图|用例|use case','参与者|执行者|actor','前置条件|precondition',
  '后置条件|postcondition','状态机|状态图|state machine|statechart|state diagram',
  '类图|class diagram','顺序图|时序图|序列图|sequence diagram','活动图|activity diagram',
  '聚合|aggregation','组合关系|组合|composition','关联|association','多重性|多重度|multiplicity',
  '泛化|generalisation|generalization','继承|inheritance','封装|encapsulation','多态|polymorphism',
  '瀑布模型|瀑布|waterfall','敏捷开发|敏捷|agile','迭代模型|iterative','螺旋模型|spiral',
  '测试驱动开发|tdd|test driven','白盒|white box','黑盒|black box','单元测试|unit testing|unit test',
  '集成测试|integration testing','回归测试|regression testing|regression test','验收测试|acceptance testing',
  '边界值|boundary value','等价类|等价划分|equivalence partitioning|equivalence class',
  '覆盖率|coverage','耦合|coupling','内聚|cohesion','抽象|abstraction','设计模式|design pattern',
  '彼得里网|佩特里网|petri net','可达性|reachability','版本控制|version control','维护|maintenance',
  '关系代数|relational algebra','主键|primary key','外键|foreign key','候选键|candidate key',
  '实体关系|实体联系|entity relationship|er diagram','参照完整性|referential integrity',
  '数据库模式|schema','规范化|范式|正规化|normalisation|normalization|normal form',
  '函数依赖|functional dependenc','传递依赖|transitive dependenc','分解|decomposition',
  '索引|index|indices','视图|view','连接查询|联接|join','左连接|左外连接|left outer join|left join',
  '外连接|outer join','内连接|inner join','自然连接|natural join','半连接|semijoin|semi join',
  '子查询|subquer','聚合函数|aggregate function','分组|group by','空值|null',
  '事务|transaction','隔离级别|isolation level','原子性|atomicity','一致性|consistency',
  '持久性|durability','并发控制|concurrency control','可串行化|可串行性|serializability|serialisability|serializable|serialisable',
  '脏读|dirty read','丢失更新|更新丢失|lost update','不可重复读|non repeatable read','幻读|phantom',
  '两阶段锁|两段锁|two phase locking|2pl','死锁|deadlock','锁定|加锁|locking','排他锁|exclusive lock',
  '时间戳|timestamp','回滚|回退|rollback|roll back','检查点|checkpoint','恢复|recovery',
  '日志|logging|log file','两阶段提交|二阶段提交|two phase commit|2pc','分布式|distributed',
  '分片|fragmentation|sharding','复制|replication','查询优化|query optimisation|query optimization',
  '离散时间|discrete time','连续时间|continuous time','脉冲响应|冲激响应|impulse response',
  '单位阶跃|unit step','单位冲激|单位脉冲|unit impulse|dirac delta',
  '周期信号|periodic signal','能量信号|energy signal','功率信号|power signal',
  '线性时不变|lti|linear time invariant','时不变|时不变性|time invariant|time invariance',
  '因果性|因果|causal','稳定性|稳定|stability|stable|bibo','线性性|线性|linearity|linear',
  '卷积|convolution','相关函数|correlation','傅里叶级数|傅立叶级数|fourier series',
  '傅里叶变换|傅立叶变换|fourier transform|ctft|dtft','傅里叶|傅立叶|fourier',
  '拉普拉斯|拉氏变换|laplace','z变换|z transform','逆变换|inverse transform',
  '收敛域|收敛区间|region of convergence|roc','差分方程|difference equation','微分方程|differential equation',
  '零点|zero','极点|pole','传递函数|transfer function','频率响应|频响|frequency response',
  '频谱|spectrum|spectra','时域|time domain','频域|frequency domain','相位|phase',
  '采样定理|抽样定理|sampling theorem','采样|抽样|sampling','奈奎斯特|奈氏|nyquist','混叠|频谱混叠|aliasing',
  '滤波器|filter','低通|low pass','高通|high pass','带通|band pass','截止频率|cutoff frequency|cut off frequency',
  '带宽|bandwidth','幅度调制|调幅|amplitude modulation','调频|frequency modulation',
  '调制|modulation','解调|demodulation','信噪比|snr|signal to noise','误码率|bit error rate',
  '微处理器|microprocessor','时钟|clock','触发器|flip flop','状态寄存器|status register',
  '布尔代数|boolean algebra','卡诺图|karnaugh map|k map','组合逻辑|combinational logic',
  '时序逻辑|sequential logic','中断|interrupt','存储器|memory','汇编|assembly',
  '微控制器|单片机|microcontroller','串行|serial','闭环|closed loop','开环|open loop',
  '反馈|feedback','稳态误差|steady state error','根轨迹|root locus','波特图|伯德图|bode',
  '增益裕度|gain margin','相位裕度|phase margin','阻尼比|damping ratio',
  '超调量|overshoot','调节时间|settling time','状态空间|state space','可控性|controllability',
  '可观性|可观测性|observability','比例积分微分|pid'
].map(line=>line.split('|'));

const collapse=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^a-z0-9一-龥]+/g,'');
const safe=s=>/^[a-z0-9一-龥][a-z0-9 一-龥]{1,48}$/.test(s);
const han=s=>/[一-龥]/.test(s);
const noise=/^(?:第[一二三四五六七八九十\d]+[章讲次页周]|材料|有没有|哪些|有哪些|内容|知识点|要点|重点|怎么学|说什么|讲什么|讲了什么|课件|课程|讲义|课上|哪[份门些讲里]|提到|介绍|解释|概念|部分|内容|什么|课本|原文|课文|章节|整理|资料|文件|相关|出现|对应|例子|那份|英文|哪里|笔记|帮我|关于|意思|复习|课上讲|考试|多少|lecture|tutorial|workshop|week|slide|notes?|pptx?|pdf|the|in|on|of|and|or|to|is|for|me|csci|engr|chapter|page|[0-9]+)$/i;
const lookup=(q,term)=>han(term)?collapse(q).includes(collapse(term)):
  new RegExp('(?:^|[^a-z0-9])'+term.replaceAll(' ','[\\s-]+')+'(?:s)?(?:$|[^a-z0-9])','i').test(q);
const restricted=/题库|试卷|真题|考卷|考试安排|成绩|错题|做过|我做的|刷题|作答|聊天记录|讨论过|跟谁|雅思|谁发|收到|哪一天|什么时候交|作业要求|评分标准|课表|大纲|课程概览|这门课讲什么|往年|去年|上学期|只看历史/;
const excluded=/题目册|卷子|解析册|题库|试卷|收录清单|考试记录|旧版|历史补充|归档|往年|\/90 |quiz|kahoot|mock|transcript|\/\.codex\//i;
const fts=t=>'"'+t.replace(/[一-龥]+/g,h=>[...h].join(' '))+'"'+(/[a-z]{4,}$/.test(t)?'*':'');
const expr=(project,terms)=>'project:"'+project+'" AND fts_text:('+terms.filter(safe).map(fts).join(' OR ')+')';
const raw=(db,project,terms,max)=>{
  if(!terms.some(safe)) return [];
  // 固定从全文索引回查主键。Node 的 SQLite 若反向遍历全库，对每个分段都做一次词匹配，会阻塞实时语音。
  const sql="SELECT c.id,c.source_path,c.heading_path,c.text,c.title,c.source_type,c.project,c.chunk_index FROM chunks_fts CROSS JOIN chunks c ON c.rowid=chunks_fts.rowid AND c.id=chunks_fts.chunk_id WHERE chunks_fts MATCH ? AND c.source_type IN ('course_doc','obsidian') AND coalesce(json_extract(c.meta_json,'$.filenameOnly'),0)=0 LIMIT ?";
  return db.prepare(sql).all(expr(project,terms),max).filter(c=>matchesCourse(c,project)&&courseMaterial(c)&&!excluded.test(c.source_path));
};

// 发现原文新术语，如「荧光寿命（fluorescence lifetime）」。不依赖固定课程词表，限定在同课同一条括注内。
export function explicitPairs(text) {
  const s=String(text).normalize('NFKC').replace(/[*\u0060]/g,'');
  const out=[];
  const pair=(cn,en)=>{
    cn=cn.replace(/^.*(?:叫做|称为|表示|介绍|就是|中的|理解|例如|关于|一个|可以|描述|学习|这个|的)/,'');
    en=en.toLowerCase().replace(/[\s-]+/g,' ').trim();
    if(cn.length>=2&&safe(cn)&&safe(en)&&!noise.test(cn)&&!noise.test(en)&&!/\d{5,}/.test(en)) out.push([cn,en]);
  };
  for (const m of s.matchAll(/([一-龥]{2,14})[ \t]*\(([a-zA-Z][a-zA-Z0-9 -]{1,42})\)/g)) pair(m[1],m[2]);
  for (const m of s.matchAll(/\b([A-Za-z][A-Za-z0-9-]*(?: [A-Za-z][A-Za-z0-9-]*){0,4})[ \t]*\(([一-龥]{2,14})\)/g)) pair(m[2],m[1]);
  return out;
}
// Return matchers for a directory lookup. Evidence must occur in the heading
// returned by the live course. Never synthesize a week from a synonym.
export function headingTerms(needle) {
  const key=collapse(needle);
  if(key.length<2 || key.length>54 || noise.test(key))return [];
  const terms=new Set();
  const literal=String(needle).toLowerCase().replace(/[^a-z0-9 一-龥]+/g,' ').trim().replace(/\s+/g,' ');
  if(safe(literal))terms.add(literal);
  for(const g of common)if(g.some(v=>collapse(v)===key))
    for(const word of g)if(safe(word)&&word.length>=2)terms.add(word);
  return [...terms].map(term=>t=>lookup(t,term));
}
// Explicit technical names provide a check on very plausible but unsupported
// semantic matches. Only inspect the retrieved text; titles are navigation.
const indicatorAliases=[
 ['第一范式','1nf','first normal form'],['第二范式','2nf','second normal form'],
 ['第三范式','3nf','third normal form'],['第四范式','4nf','fourth normal form'],
 ['第五范式','5nf','fifth normal form'],['esp32','esp 32'],
 ['微处理器','microprocessor','microprocessors']
];
const ignoreIndicator=/^(?:mc\d+|ca\d+|hw\d+|csci|engr|lecture|lec\d*|week\d*|wk\d*|lab\d*|w\d+|l\d+|p\d+|pdf|pptx?|docx?|mp4|csv|jpg|png|md|srt|vtt|txt|wiki|url|web|uk|what|where|how|can|do|please|and|not|like|the|as|vs|by|at|it|to|you|my|or|on|of|is|in|for|an|from|id|no|ppt)$/i;
export function explicitIndicators(question,context) {
 const s=String(question||'').normalize('NFKC');
 const parsed=parseTopic(s),project=parsed.project||context?.project;
 if(!isCode(project)||parsed.several||asksMail(s)||restricted.test(s)||s.length>640)return [];
 const names=new Map();
 const pair=compareIndicators(s,project,[...indicatorAliases,...common],ignoreIndicator);
 for(const m of pair)names.set(m.name.toLowerCase(),m);
 function add(name) {
   const key=name.toLowerCase().trim();
   if(!safe(key)||ignoreIndicator.test(key)||isCode(key.toUpperCase())||noise.test(key)||names.size>=5)return;
   const terms=indicatorAliases.find(g=>g.includes(key))||common.find(g=>g.includes(key))||[key];
   if([...names.values()].some(row=>row.terms.includes(key)))return;
   const probes=terms.filter(safe);
   if(!probes.length)return;
   names.set(key,{name,project,terms:probes,test:body=>probes.some(t=>lookup(String(body||'').normalize('NFKC'),t))});
 }
 for(const m of s.matchAll(/(?<![a-zA-Z0-9])(?:[A-Z]{2,10}[0-9]{0,4}|[0-9]{1,2}[A-Z]{2,6})(?![a-zA-Z0-9])/g))add(m[0]);
 for(const m of s.matchAll(/[“「『"]([a-zA-Z0-9一-龥][a-zA-Z0-9 一-龥]{1,25})[”」』"]/g))add(m[1]);
 for(const terms of indicatorAliases)for(const term of terms)if(lookup(s,term))add(term);
 return [...names.values()];
}

export function unsupportedIndicators(q,context,rows) {
 const marks=explicitIndicators(q,context);
 if(!marks.length)return [];
 const text=rows.flatMap(h=>{
   if(!courseMaterial(h.row)||!matchesCourse(h.row,marks[0].project))return [];
   return (h.passages||[]).filter(p=>!p.filenameOnly&&!p.catalogOnly).map(p=>p.text||'');
 });
 return marks.filter(m=>!text.some(m.test)).map(m=>m.name);
}

// Prefer complementary evidence when two named concepts are being compared.
// Keep the same output budget and leave scoped, dated, or pinned requests alone.
export function balanceContrast(db,q,context,rows,{allowed,limit=5,cap=3}={}) {
 if(!rows.length||limit<2||context?.unit||typeof allowed!=='function')return rows;
 if(!/(?:和|与|跟|还是|对比|以及|相比|\bvs\b|\band\b|\bversus\b)/i.test(q)||
    /(?:哪份|哪一份|课件名|讲义上|我(?:自己|的)|只看|这个|这份|根据|指定|这篇|这本|这张|那张|作业|笔记|邮件|板书|原件|原文|第.{1,6}[页周次章节讲]|文档里|当前文档|上面|时间点|学期|视频|录音|字幕|答案|试题|模拟卷|推送|下载|文件名|路径|引用|出处|哪一讲|哪一页|大纲|哪份材料|实验报告|\.pdf|\.docx|\.ppt|slides?|lecture|chapter|week|workshop|tutorial)/i.test(q))return rows;
 const parsed=parseTopic(q);
 if(parsed.unit||parsed.several||!isCode(parsed.project))return rows;
 const marks=explicitIndicators(q,context).filter(m=>m.contrast);
 if(marks.length!==2)return rows;
 const project=parsed.project;
 const usable=r=>!!r&&courseMaterial(r)&&courseOf({path:r.source_path})===project&&matchesCourse(r,project)&&allowed(r);
 const coverage=h=>!usable(h.row)?0:marks.reduce((v,m,i)=>v|(h.passages?.some(p=>!p.filenameOnly&&!p.catalogOnly&&m.test(p.text))?1<<i:0),0);
 const take=Math.min(3,limit);
 const mask=xs=>xs.slice(0,take).reduce((v,h)=>v|coverage(h),0);
 let chosen=rows;
 const install=(h,i)=>{
    const old=mask(chosen),out=chosen.slice();
    if(i>=0)out.splice(i,1);
    // Do not disturb the first source that already covers the other side.
    const primary=out.findIndex(r=>coverage(r)&old);
    out.splice(primary<0?0:Math.min(primary+1,take-1),0,h);
    const next=mask(out);
    if((next&old)===old&&old!==next)chosen=out.slice(0,limit);
 };
 for(const [i,mark] of marks.entries()){
    const flag=1<<i;
    if(mask(chosen)&flag)continue;
    const idx=chosen.findIndex((h,j)=>j>=take&&(coverage(h)&flag));
    if(idx>=0)install(chosen[idx],idx);
    if(mask(chosen)&flag)continue;
    const terms=mark.terms.filter(safe);
    const probes=raw(db,project,terms,64).filter(r=>mark.test(r.text));
    // A rare concept can be absent from the top documents. Check exact body
    // occurrences, course identity and the current ledger before using it.
    if(!probes.length)continue;
    const rowById=db.prepare("SELECT c.* FROM chunks c JOIN library_files f ON c.source_path=f.path AND f.status='ok' WHERE c.id=?");
    const byDoc=new Map();
    for(const p of probes)if(!byDoc.has(p.source_path))byDoc.set(p.source_path,p);
    for(const probe of [...byDoc.values()].sort((a,b)=>Number(marks[1-i].test(b.text))-Number(marks[1-i].test(a.text))).slice(0,5)){
       const row=rowById.get(probe.id);
       if(!usable(row))continue;
       const index=chosen.findIndex(h=>h.row.source_path===row.source_path);
       const old=index>=0?chosen[index]:null;
       const existing=(old?.passages||[]).filter(p=>p.id&&marks[1-i].test(p.text)).map(p=>p.id);
       const preferred=[probe.id,...existing,...(old?.preferred||[])];
       const passages=excerpts(db,row,q,[],Math.max(1,cap||3),preferred);
       const primary=passages.find(p=>p.id===probe.id&&mark.test(p.text));
       if(!primary)continue;
       install({row,anchors:[],score:old?.score||chosen.at(-1)?.score||0,passages,preferred},index);
       if(mask(chosen)&flag)break;
    }
 }
 return chosen;
}

function getGroups(db,project,rest){
  const q=rest.normalize('NFKC').toLowerCase().replace(/(lec(ture)?|week|workshop|tutorial|slide)s?\s*[0-9]+/g,' ');
  const terms=contentWords(q,{dropAboutSearch:true}).map(t=>t.replace(/[^a-z0-9一-龥]+/g,''))
    .filter(t=>safe(t)&&!noise.test(t)&&!isCode(t.toUpperCase())).slice(0,8);
  const search=terms.flatMap(t=>!han(t)||t.length<=3?[t]:Array.from({length:t.length-1},(_,i)=>t.slice(i,i+2))).filter(t=>!noise.test(t)).slice(0,12);
  const candidates=[...common];
  for (const c of raw(db,project,search,150))
    candidates.push(...explicitPairs(c.heading_path+'\n'+c.text));
  const hits=[];
  let unused=q;
  for(const g of candidates){
    const term=g.filter(v=>safe(v)&&lookup(q,v)).sort((a,b)=>b.length-a.length)[0];
    if(term)hits.push({term,g});
  }
  const groups=[];
  for(const {term,g} of hits.sort((a,b)=>b.term.length-a.term.length)){
    if(!lookup(unused,term))continue;
    groups.push([...new Set(g.filter(safe))]);
    unused=unused.replaceAll(term,' ');
    if(groups.length===5)break;
  }
  // 已知概念不再叠加“内容、材料、学习”等泛词，中文问法不应让索引页压过英文原件。
  for(const term of terms) if((!han(term)||!groups.length)&&!groups.some(g=>g.some(t=>term.includes(t)||t.includes(term))) && term.length<=22 && groups.length<5)
    groups.push([term]);
  return groups;
}
function termScore(text,g) {
  const s=String(text||'').toLowerCase().replace(/[^a-z0-9一-龥]/g,' ');
  let score=0;
  for(const v of g){
    const match=han(v)?s.includes(v):new RegExp('(?:^|[^a-z0-9])'+v.replaceAll(' ',' +')+(v.length<=3?'(?:$|[^a-z0-9])':'')).test(s);
    if (match) score=Math.max(score,han(v)?1:1.2+(v.includes(' ') ? .12:0));
  }
  return score;
}
export function academicMatches(db,q,context) {
  const parsed=parseTopic(q),project=parsed.project||context?.project;
  if(!isCode(project)||parsed.several||asksMail(q)||restricted.test(q)||q.length>640)return;
  const groups=getGroups(db,project,parsed.rest);
  if(!groups.length) return;
  const rows=raw(db,project,groups.flat(),1300);
  const perDoc=new Map();
  const frequencies=groups.map(()=>0);
  const matches=rows.map(chunk=>{
    const matched=groups.map((g,i)=>{
      const s=termScore(chunk.text,g);
      if(s)frequencies[i]++;
      return s;
    });
    return {chunk,matched};
  });
  const weights=frequencies.map((n,i)=>1+.6*Math.min(3,Math.log((rows.length+2)/(n+2)))+
    (groups[i].some(t=>t.includes(' ')) ? .25 : 0));
  for(const {chunk,matched} of matches) {
    const body=matched.reduce((a,b,i)=>a+b*weights[i],0);
    if(!body)continue;
    const head=groups.filter((g,i)=>matched[i]&&termScore(chunk.heading_path,g)).length;
    const title=groups.filter((g,i)=>matched[i]&&termScore(chunk.title,g)).length;
    const count=matched.filter(Boolean).length;
    const concrete=matched.filter((s,i)=>s && groups[i].length>1).length;
    const c={id:chunk.id,score:body*4+head*.75+title*.85,concrete,count};
    const path=chunk.source_path;
    const d=perDoc.get(path)||{chunks:[],primary:chunk.source_type==='course_doc',path};
    d.chunks.push(c);perDoc.set(path,d);
  }
  const notes=/笔记|我的总结|我的复习|自己写/.test(q);
  const original=/讲义|课件|幻灯|原版|原文|讲稿|讲课|讲了|课堂|老师|哪页|pdf|ppt|slide/i.test(q);
  const rank=[...perDoc.values()].map(d=>{
    d.chunks.sort((a,b)=>b.score-a.score);
    const origin=notes ? (d.primary?0:2.6) : (d.primary ? (original?3.2:1.3) : 0);
    const penalty=/\/(?:Extracted|Images|80 原始资料)|\.txt$|综合复习|概念记忆总表|使用说明|考试与作业情报|复习计划|对应表|资料清单|索引目录/i.test(d.path)?3.5:0;
    return {...d,concepts:d.chunks[0].concrete,terms:d.chunks[0].count,weight:d.chunks[0].score+Math.min(2,Math.log(d.chunks.length)*.7)+origin-penalty,
        preferred:d.chunks.slice(0,3).map(c=>c.id)};
  }).sort((a,b)=>b.weight-a.weight);
  return rank.length?rank:undefined;
}
export function focusCourse(q,context) {
  const parsed=parseTopic(q),project=parsed.project||context?.project;
  if(!isCode(project)||parsed.several||asksMail(q)||restricted.test(q)||q.length>640)return;
  const text=parsed.rest.replace(/帮我|给我|(?:查|看|找|搜|翻|调)一?下|我想(?:找|看|复习|知道)|哪份|哪页|课件|原文|讲义|讲稿|幻灯片|的那(?:一)?(?:段|块)|具体例子|介绍|的内容|的部分|怎么说的|哪(?:里|儿)|在哪里|在哪|请问|资料|课程概览|讲了什么|讲过什么/g,' ')
    .replace(/[，？。、\s]+/g,' ').trim();
  if (parsed.unit||context?.unit)return;
  if (collapse(text).length>=3) {
    // 长口述常只说现象，没有给术语。已有中英词或短问题仍用普通检索，减少误偏。
    const descriptive=collapse(text).length>=26 && !/[a-zA-Z]{3,}/.test(text)
      && !common.some(g=>g.some(v=>han(v)&&v.length>=3&&lookup(text,v)));
    return {project,text,descriptive};
  }
}
export function academicOrder(db,q,context,rows,scoped,semantic=[]) {
  const matches=academicMatches(db,q,context);
  if (!matches&&!semantic.length) return rows;
  const loaded=new Map(rows.map((r,i)=>[r.row.source_path,{r,i}]));
  const byId=db.prepare('SELECT * FROM chunks WHERE id=?');
  const best=[];
  for (const {path,weight,preferred} of matches||[]){
    const old=loaded.get(path);
    if (scoped && (!old || old.r.score<.45&&/对应表|清单|作业/.test(path))) continue; // 讲次、周次约束先于同义词和向量相似度
    const row=old?.r.row||byId.get(preferred[0]);
    if(!row)continue;
    const prior=old?1/(1+old.i*.4):0;
    best.push({...old?.r,row,score:weight+prior,preferred});
    loaded.delete(path);
    if (best.length>=24)break;
  }
  const main=[...best,...Array.from(loaded.values(),v=>v.r)].sort((a,b)=>b.score-a.score);
  if(!semantic.length||scoped) return main;
  const prior=new Map(main.map((h,i)=>[h.row.source_path,{h,i}]));
  const sources=new Map();
  let pos=0;
  for (const {row,cosine} of semantic) {
    const path=row.source_path;
    const old=prior.get(path);
    if ((scoped&&!old)||!courseMaterial(row))continue;
    const doc=sources.get(path)||{row,cosine,rank:pos,ids:[],old};
    doc.ids.push(row.id);
    sources.set(path,doc);pos++;
  }
  if(!sources.size)return main;
  const combined=[];
  const preferNotes=/笔记|我的总结|复习清单/.test(q);
  const original=/课件|讲义|幻灯|原文|原版|哪页|ppt|slides/i.test(q);
  const mixed=/综合复习|指南|导航|复习汇总|系统复习讲义|对应表|对照表|速查表|概念记忆总表|清单|素材包|精选|索引目录|使用说明|\/\d{7,}\.txt/i;
  const max=Math.max(1,...best.map(h=>h.score));
  // 两个明确概念在同段同时出现时，主题相似不能挤掉原文证据。只有泛词时重语义。
  const precise=matches?.[0]?.concepts>=2 || (matches?.[0]?.concepts && max>=10);
  const explicit=precise && !focusCourse(q,context)?.descriptive;
  const lexWeight=explicit?2.15:precise?1.45:1;
  for (const [path,d] of sources) {
    const {h,i}=d.old||{};
    const evidence=h?.preferred||[];
    const overlap=d.ids.filter(id=>evidence.includes(id));
    const ids=[...new Set(explicit && evidence.length
      ? [evidence[0],...overlap,d.ids[0],...evidence.slice(1),...d.ids.slice(1)] :
        [...overlap,d.ids[0],d.ids[1],...evidence,...d.ids.slice(2)].filter(Boolean))];
    const literal=evidence.length?Math.min(1,h.score/max):0;
    const pref=((preferNotes?d.row.source_type==='obsidian':d.row.source_type==='course_doc')?(original||preferNotes ? .18:.035):0)
      - (mixed.test(path) && !preferNotes && !/复习|总结|汇总|概览/.test(q) ? .14:0);
    const score=(explicit?.32:precise?.55:1)/(1+d.rank*.28)+d.cosine*.3+literal*.46*lexWeight+(h?.preferred?.length ? .43*lexWeight:.16)/(1+(i||0)*.22)+
        pref+(overlap.length ? .14:0)+Math.min(.12,(d.ids.length-1)*.04);
    combined.push({...h,row:h?.row||d.row,score,preferred:ids.slice(0,5)});
    prior.delete(path);
  }
  for (const {h,i} of prior.values()) {
    if (!courseMaterial(h.row)&&!scoped) continue;
    const score=h.preferred?.length ? (explicit?.26:0)+lexWeight*(.55*Math.min(1,h.score/max)+.44/(1+i*.25)):.12/(1+i);
    combined.push({...h,score});
  }
  const ranked=combined.sort((a,b)=>b.score-a.score);
  if (ranked.length<3 || /哪份|文件名|所有版本|列出全部|只[用看要]/.test(q)) return ranked;
  // 同一文件在导出为多种格式后不挤占前三个位置。证据足够接近才补另一类来源。
  const seen=new Set(), first=[], copies=[];
  for(const h of ranked){
    const stem=h.row.source_path.replace(/\.(?:pptx?|pdf|md|docx?|html?|txt)$/i,'').replace(/\/\d{6,}__[^/]+$/i,m=>m.replace(/^\/\d+__/,'/')).normalize('NFKC').toLowerCase();
    if (seen.has(stem))copies.push(h);
    else {seen.add(stem);first.push(h);}
  }
  if(first.length>3 && !preferNotes && !original && first.slice(0,3).every(h=>h.row.source_type===first[0].row.source_type)) {
    const i=first.findIndex((h,j)=>j>=3&&h.row.source_type!==first[0].row.source_type&&
      h.preferred?.length && h.score>=first[2].score*.8);
    if(i>=3)first.splice(2,0,first.splice(i,1)[0]);
  }
  // finish 还会统一排序；保留原分值的分布，按上述次序重新分配。
  const ordered=first.concat(copies);
  return ordered.map((v,i)=>({...v,score:ranked[i].score}));

}
