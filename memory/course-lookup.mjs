// A bounded, lexical course locator. The caller owns the read-only connection.
// Never resolve or open a path supplied by a student, a slide or a model.
import {common,coursePhrases} from './course-glossary.mjs'
import {courseMaterial} from './course-material.mjs'
import {courseGuard} from './course-identity.mjs'
import {parseTopic,contentWords} from './query.mjs'
import {names,courseOf,isCode} from './courses.mjs'
import {anchorRequest,getPage,pageViews} from './passages.mjs'
import {unitInTitle} from './units.mjs'
import {isPathBlacklisted,sensitiveSentence} from './security.mjs'

const material=/课件|资料|讲义|幻灯片|课本|教材|课上|[哪那]一?页|实验指导|第.{1,4}页|\b(?:slides?|lectures?|pptx?|pdf)\b/i
const find=/拿给我|帮我打开|检索|搜|查|找|看(?:一?下|看)|翻(?:到|出|一下|翻)|调出|定位|有没|在哪|哪一?[篇份页节个讲里门本]|第几页|讲过|提到|\b(?:find|locate|search|which|where|show)\b/i
const deny=/不(?:用|要|想|是|必|需要)|别[给帮找搜查看]|取消|算了|停止|转[给发]|发给|发我|分享|下载|上传|删除|移走|清空|总结|邮件|聊天记录|微信|密码|密钥|题库|真题|试卷|成绩|作答|作业|截图|反馈一下|[他她你]说|假[如设]|如果|怎么.{0,9}(?:切分|入库|索引|同步)|(?:外|上)网|网络上|https?:|[\\@]|\.{2}/i
// Remove only a contrast with a named subject. Rejections of an action such
// as “不是要你查” and a cancellation at the end must remain denials.
function focused(raw){
 const q=String(raw||'').normalize('NFKC').trim()
 if(q.length>144||/别搜|先别|不查|不找|不是.{0,5}(?:你|查|找|搜)|算了|取消|不用|不要/.test(q))return q
 return q.replace(/^不是(?:数据库|软件工程|信号处理|控制系统)[^,，。]{0,25}[,，]\s*(?=帮我[查搜找])/,'')
     .replace(/[,，]不是(?:软件|控制|数据库|信号)[^,，。]{1,22}$/, '')
}
// A textbook can describe a system stopping or a method not using
// something. Only separate that clause between a course attribution and
// an explicit lookup. The original wording stays intact for verification.
const lecture=/^((?:(?:csci|engr)\s*\d{3}|[\u4e00-\u9fff]{2,9}课)\s*(?:(?:本地|本机)?(?:资料|讲义|幻灯片|课件|教材)?(?:里|中)?)(?:学过|讲解|提到|介绍|讲过|讲))(.{7,94}?)((?:[,，]\s*(?:请)?帮我(?:定位|找|查|搜|翻出).{0,21}(?:页|课件|讲义|幻灯片|资料))|(?:(?:的)?是?哪一?页(?:课件|讲义|资料|幻灯片)?))[。?？!！]*$/iu
const outsideTask=/[我你您咱他她]|助手|别再|不想|不要|别[帮找查搜翻]|暂时|算了|取消|不必|停下|到此|作废|帮忙|给我|再帮|命令|叫停|例句|原话|台词|转述|听说|说话|查找|找[一课讲资]|搜[索一课讲资]|翻到|发给|发出|提醒|点开|点击|打开|读取|启动|删除|移除|清空|退出|关掉|关闭|设置|暂停|终止|播放|切换|执行命令|隐私|资料|课件|讲义|数据板|练习库|搜索|[“”「」"'<>]/iu
function lookupScope(q){
 const m=lecture.exec(q)
 if(!m||outsideTask.test(m[2])||/[我你他她咱]|不要|不用|不想|如果|假设|停止|取消|别|算了/.test(m[1]))return q
 // Keep the denial verb attached to the action if it is ambiguous.
 const body=m[2].replace(/如果(?=[一-龥]{2})/g,'若')
   .replace(/停止(?=积分|迭代|采样|振荡|计数|传输|增长|收敛|充电|放电|导通|运算|响应|计时|运行的条件)/g,'中止')
   .replace(/不用(?=[一-龥a-z]{2,13}的[一-龥a-z]{2})/gi,'无须')
   .replace(/而不是(?=[一-龥a-z]{3})/gi,'而非')
 if(body===m[2]||/(?:查|搜|找|翻|看|管|帮|读|讲|换|说|问|确认|处理)/.test(m[2]))return q
 return m[1]+body+m[3]
}
export function courseRequest(raw){
 const q=focused(raw)
 // Distinguish a concept in a clause ("转发机制") from asking to send a file.
 const command=lookupScope(q)
    // A description of an index-only scan can include an operation which
    // is unnecessary, alongside an explicit request to find a local slide.
    .replace(/不用(?:再)?(?=(?:回(?:到)?(?:堆表|主表|基表)|回表|访问堆表)(?:取|读|查|拿|获取|访问)?(?:行|原始|额外|表中)?数据.{0,14}帮我(?:搜|找|查|定位))/,'无须')
    // A mathematical condition inside a lookup is not withdrawal. Avoid
    // stripping negations on lookup verbs, side effects or follow-up clauses.
    .replace(/(讲|解释|分析|看)([^,，。]{1,34})是不是(?!(?:不|别|让|帮|你|还|应该|可以|要|查|找|搜|开|先|再|发|转))(?=[一-龥]{2})/,'$1$2是否')
    .replace(/(讲义|课件|幻灯片|资料)(里|中|内)不用(?=求|计算|解方程|做积分|先算)/g,'$1$2无须')
    .replace(/不想在(?=[^,，。]{0,18}(?:代码|对象|程序|函数|算法|公式)(?:中|里|内)[^,，。]{1,16}[,，]帮我(?:从|查|搜|找))/,'避免在')
    .replace(/把总结(?=[^,，。]{1,16}的那一?页(?:查|找|搜)出)/,'把概括')
    .replace(/(?:结果|分组|数据包|操作数)转发(?=避免|技术|机制|规则|路径|逻辑|到下一级)/g,'')
    .replace(/(讲|说|提到|介绍)([^，,。！？!?]{2,28})不用(?!(?:再|你|帮|给|去|了|找|搜|查|看|开|读取|翻|发|管|显示|定位))(?=[一-龥]{2})/,'$1$2')
 if(!q||q.length>144||deny.test(command)||!(find.test(q)||/\b(?:pdf|slides?|pptx?)\s*$/i.test(q))||!material.test(q)||sensitiveSentence(q))return
 const request=searchTerms(q)
 if(/打开/.test(q)){
   const file=request.filename&&/^(?:请|麻烦你)?帮我打开/.test(q)
   const slide=request.course&&(request.page||request.unit)&&
     /^(?:请|麻烦你)?(?:去|在)?本(?:地|机)(?:课件|资料|讲义)(?:里|中)?帮我打开[^。！？,，]{1,96}(?:那一?页|幻灯片)[。！？]?$/.test(q)
   if(!file&&!slide)return
 }
 return {...request,locateOnly:q.includes('打开')}
}
const pagePattern=/(?:第\s*([零〇一二三四五六七八九十两]{1,3}|\d{1,4})\s*(?:页|张(?:幻灯片|投影片))|\b(?:page|slide)\s*#?\s*(\d{1,4})(?!\d))/giu
const han=/[一-龥]/
const tidy=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/([一-龥]+)(?=[a-z0-9])|([a-z0-9]+)(?=[一-龥])/g,'$& ').replace(/[^a-z0-9一-龥]+/g,' ').trim()
const technical=new Map()
// Additional academic equivalents for this locator only. Existing ranking
// for correspondence and free-form chat uses the original glossary.
const aliases=[
 '信号抽取|抽取降采样|信号抽取降采样|decimation|signal decimation',
 '加性高斯白噪声|高斯白噪声|awgn|additive white gaussian noise','匹配滤波器|匹配滤波|matched filter',
 '双边带抑制载波|dsb sc|double sideband suppressed carrier','调幅|am|amplitude modulation',
 '相移键控|psk|phase shift keying','正交相移键控|qpsk|quadrature phase shift keying',
 '频移键控|fsk|frequency shift keying','脉冲编码调制|pcm|pulse code modulation',
 '本地存储|local storage','布隆过滤器|bloom filter','哈希连接|hash join','物化视图|materialized view|materialised view',
 '观察者模式|observer','策略模式|strategy','适配器模式|adapter','装饰器模式|decorator','代理模式|proxy pattern',
 '单例模式|singleton','工厂模式|factory pattern','白盒测试|white box','黑盒测试|black box',
 '等价类划分|equivalence partitioning|equivalence class','边界值分析|boundary value',
 '可用性|可用性指标|availability|usability','可靠性|reliability','可维护性|maintainability',
 '持续集成|continuous integration','版本控制|revision control|version control','分支|branch|branches',
 '应用程序接口|应用编程接口|api','系统测试|system testing','可重复读|repeatable read',
 '读已提交|已提交读|read committed','读未提交|未提交读|read uncommitted','共享锁|shared lock',
 '乐观锁|optimistic locking','悲观锁|pessimistic locking','多版本并发控制|mvcc',
 '笛卡尔积|cartesian product','交叉连接|cross join','右连接|右外连接|right outer join|right join',
 '投影|projection','关系模型|relational model','正则化|regularization|regularisation',
 '频谱泄漏|谱泄漏|spectral leakage','加窗|窗函数|windowing|window function',
 '快速傅里叶变换|快速傅立叶变换|fft|fast fourier transform','采样频率|采样率|sample rate|sampling frequency|sampling rate',
 '脉冲序列|冲激串|impulse train','阶跃响应|step response','极点图|pole plot','信噪比|snr|signal to noise',
 '单位反馈|unity feedback','超前校正|相位超前|phase lead','滞后校正|相位滞后|phase lag','系统辨识|system identification',
 '阶跃信号|阶跃函数|step function|step signal','振荡频率|oscillation frequency','闭环系统|closed loop','开环系统|open loop',
].map(t=>t.split('|'))
for(const g of [...common,...coursePhrases,...aliases])for(const term of g){
 const alts=technical.get(term)||new Set()
 for(const alt of g)alts.add(alt)
 technical.set(term,alts)
}
const labels=[...technical.keys()].sort((a,b)=>b.length-a.length).map(w=>[w,han.test(w)?w:new RegExp('(?<![a-z0-9])'+w+'(?:s)?(?![a-z0-9])','g')])
const exclude=/^(?:help|the|for|in|and|on|about|to|of|where|show|me|with|find|an|it|search|file|which|page|chapters?|chapter|pdf|pptx?|slides?|lecture|notes?|讲义|课件|资料|文件|课程|相关|关于|提及|出现|内容|原文|介绍|数据库|讲解|那份|概念|章节|那个|那页|哪个|例子|那张|部分|哪份|那节|课堂|标题|名字|英文|中文|原版|对应|搜索|提到|涉及|知识点)$/
// Keep quoted concepts literal. Only remove a location when it attaches to
// a source, not when it describes a concept (e.g. local storage).
function subjectText(t){
 return t.replace(/“[^”]*”|「[^」]*」|"[^"]*"|(?:我(?:的)?(?:这台)?)?(?:这台电脑|电脑|本地|本机)(?:里|上|中)?(?:存(?:着|放|了|下)?|保存)?(?:的)?(?=\s*(?:本地|本机|那份|已有|这个|课件|讲义|幻灯片|资料|[a-z]{2,5}\s*\d{3}\b))/giu,
   x=>/^[“「"]/.test(x)?x:' ')
}
// An underscore in an identifier is not sufficient by itself. Require
// explicit filename wording or a standalone title followed by a file format.
function namedFile(q){
 const hit=q.match(/\b[a-z][a-z0-9-]*(?:_[a-z0-9-]+){1,10}\b/i)?.[0]
 if(!hit||hit.length<6||hit.length>86)return
 const [before,after]=q.split(hit)
 if(/(?:名[字称]?为?|那[个份张]|这[个份张]|叫(?:做|作)?|标题(?:是)?|文件名(?:是)?)\s*$/.test(before)||
    !before.trim()&&/^\s*(?:pdf|pptx?|slides?)\b/i.test(after))return hit
}
export function searchTerms(text){
 const q=focused(text).toLowerCase()
 const anchor=anchorRequest(q)
 const titlePart=q.match(/(?:名字|标题|文件名)(?:中|里)?(?:带有?|包含|含有?|有)\s*([a-z][a-z0-9_ -]{3,64})(?![a-z0-9])/i)?.[1]?.trim()||namedFile(q)
 const filename=q.match(/\b[a-z0-9][a-z0-9_-]{3,86}\.(?:pptx?|pdf)\b/)?.[0]
 const clean=subjectText((filename?q.replace(filename,' '):q).replace(pagePattern,' '))
 const {rest,project,unit,several}=parseTopic(clean)
 if(q.length>144||several||anchor&&anchor.pages?.length!==1||unit?.ns?.length>1)return {issue:'scope'}
 const inferred=/控制课|控制系统里/.test(q)?'ENGR223':/信号处理里|信号课/.test(q)?'ENGR270':/软件测试里/.test(q)?'CSCI201':undefined
 const course=isCode(project)?project:inferred
 const page=anchor?.pages[0]
 if(filename||titlePart)return {groups:[[tidy(filename||titlePart)]],filename,titlePart,course,page,unit,query:q}
 const literals=[]
 // Keep short, concept-like phrases intact through segmentation. A quoted
 // English operator or punctuation is still data, never FTS syntax.
 const keep=rest.replace(/“([^”]{2,42})”|「([^」]{2,42})」|"([^"]{2,42})"/g,(word,a,b,c)=>{
   const token=tidy(a||b||c)
   if(token.length<2||technical.has(token)||/[。？！,，?!]/.test(word)||!han.test(token))return word
   literals.push(token);return ' '
 })
 let source=tidy(keep.replace(/(?:实验指导|实验资料|课件|讲义|幻灯片|资料|教材)(?:里面|里|中|内)?(?:的)?|定位(?:一下)?|文件名|那一?页|在?哪一?页|第几页|相关的?|帮我|给我|搜一?下|查一?下|找一?下|一份|那一?份|有没有|提到过?|里面|内容|介绍|关于|写着|课上|在哪|讲了|讲过|讲的|关键词|凡是|引起|引发|有关/g,' '))
 if(names[course])source=source.replaceAll(names[course],' ')
 const groups=[]
 for(const [term,needle] of labels){
   const next=source.replaceAll(needle,' ')
   if(next===source)continue
   if(!groups.some(g=>g.includes(term)||g.some(s=>han.test(term)&&s.includes(term))))groups.push([...technical.get(term)])
   source=next
 }
 const known=groups.length
 for(const literal of new Set(literals))groups.push([literal])
 for(const token of contentWords(source,{dropAboutSearch:true})){
   const w=tidy(token)
   if(w.length>=2&&w.length<46&&!exclude.test(w)&&!groups.some(g=>g.includes(w)))groups.push([w])
 }
 if(!groups.length&&!(course&&unit))return {issue:'topic',course,page,unit}
 // Bound the FTS expression. Preserve the full wording for semantic retrieval.
 const prose=groups.length>8
 const ordered=/先.{1,50}(?:然后|随后|接着|再|才|后(?=将|把|由|对))|(?:之|以)前(?:还|先|必须|需要|应当|应该|须|要)|(?:之|以)后(?:必须|需要|再|才|就|方能|要|应|将|把)|(?:先后顺序|顺序颠倒)|\b(?:before|after|prior to|then|followed by|precedes?)\b/i.test(q)
 const claim=ordered||lookupScope(q)!==q||/宣称|断言|指出|结论|每次必|一定会|就能让|证(?:明|实)|一定|必定|必然|总是|完全|必[须需]|只能|不可能|始终|永远|无条件|保证|[为是等于]零|恒等于|绝对|肯定|恰好|一定不|总能/.test(q)
 return {groups:groups.slice(0,8),course,page,unit,known:Math.min(8,known),query:q,prose,claim}
}
const plural=t=>/[a-z]{4,}$/.test(t)&&!/(?:s|ing|ity|al|ous|ed)$/.test(t)
const forms=g=>[...new Set(g.flatMap(t=>/(?:dependenc|quer)$/.test(t)?[t+'y',t+'ies']:plural(t)?[t,t+'s']:[t]))]
const quote=t=>'"'+t.replaceAll('"','""').replace(/[一-龥]+/g,h=>[...h].join(' '))+'"'
function expression(spec,related=false){
 const terms=spec.groups.map(g=>'('+forms(g).map(quote).join(' OR ')+')')
 const clauses=related?['('+terms.slice(0,spec.known).join(' OR ')+')']:terms
 if(spec.course)clauses.push('project:'+quote(spec.course))
 if(spec.unit&&!spec.groups.length){
   const {kind,n}=spec.unit
   const labels={lecture:['lecture','lec','l'],tutorial:['tutorial','ttl'],week:['week','wk','w'],workshop:['workshop']}[kind]
   if(!labels)return
   const terms=labels.flatMap(l=>[String(n),String(n).padStart(2,'0')].flatMap(x=>[l+' '+x,l+x]))
   clauses.push('title:('+terms.map(quote).join(' OR ')+')')
 }
 return clauses.join(' AND ')
}
const hit=(s,g)=>g.some(t=>han.test(t)?s.includes(t):(' '+s+' ').includes(' '+t+' '))
export function namedEvidence(spec,row){
 // An explicitly requested identifier, e.g. a protocol or tool name, is a
 // stronger condition than semantic proximity. Do not drop unknown acronyms.
 const all=tidy(row.title+' '+row.text)
 const known=spec.groups.slice(0,spec.known).map(g=>hit(all,forms(g)))
 if(known.length>=2&&!known.some(Boolean))return false
 return spec.groups.slice(spec.known??0).every(g=>!g.some(w=>/^[a-z0-9]{2,}$/i.test(w))||hit(all,forms(g)))
}
export function coursePages(db,spec,limit=3){
 if(spec?.claim||spec?.prose)return []
 const exact=lookup(db,spec,false,limit)
 if(exact.length||!spec?.known||spec.issue||spec.filename||spec.groups.length===1)return exact
 return lookup(db,spec,true,limit)
}
function lookup(db,spec,related,limit){
 if(!spec||spec.issue||!spec.groups?.length&&!spec.unit)return []
 const expr=expression(spec,related)
 if(!expr)return []
 const guard=courseGuard(db)
 const pages=new Map()
 const groups=spec.groups.map(forms)
 // Match before ranking and before taking the candidate limit. A generic
 // lecture title or course code alone cannot satisfy a concept request.
 const sql=`SELECT c.id,c.title,c.project,c.source_path,c.source_type,c.heading_path,
   c.meta_json,c.text,c.chunk_index,bm25(chunks_fts,0,3,2,0,0,1) AS cost
   FROM chunks_fts CROSS JOIN chunks c ON c.rowid=chunks_fts.rowid AND c.id=chunks_fts.chunk_id
   WHERE chunks_fts MATCH ? AND c.source_type='course_doc'
   AND length(c.text)>0 AND json_valid(c.meta_json) AND coalesce(json_extract(c.meta_json,'$.filenameOnly'),0)=0
   ORDER BY cost,c.rowid LIMIT ${spec.page||spec.unit?360:96}`
 const rows=db.prepare(sql).all(expr)
 for(const r of rows){
   if(!courseMaterial(r)||isPathBlacklisted(r.source_path)||guard(r)||sensitiveSentence(r.title+' '+r.text))continue
   for(const view of restrictedViews(r,spec)){
    const {course,unit,page,text}=view
    const title=tidy(r.title),heading=tidy(view.heading),body=tidy(text)
    const evidence=groups.map(g=>hit(title,g)||hit(heading,g)||hit(body,g))
    if(!related&&!evidence.every(Boolean))continue
    if(related){
      const required=groups.slice(0,spec.known),n=evidence.slice(0,spec.known).filter(Boolean).length
      if(groups.slice(spec.known).some((g,i)=>g.some(t=>!han.test(t))&&!evidence[i+spec.known]))continue
      const strong=required.some(g=>g.some(t=>t.includes(' ')&&t.length>=12&&hit(body,[t])||han.test(t)&&t.length>=4&&body.includes(t)))
      if(n<Math.max(strong?1:2,Math.ceil(required.length*.6)))continue
    }
    const seen=groups.filter(g=>hit(body,g)).length
    const named=groups.filter(g=>hit(title,g)).length
    const headed=groups.filter(g=>hit(heading,g)).length
    const score=unit*8+6*seen+2*named+headed+(page&&seen ? 2.25 : 0)+Math.log1p(Math.max(0,-r.cost))
    if(score<=(pages.get(r.source_path)?.score??-1))continue
    pages.set(r.source_path,{id:r.id,course,title:r.title,page,text,score,seen,named,related})
   }
 }
 return [...pages.values()].sort((a,b)=>b.score-a.score).slice(0,Math.min(5,limit))
}

// Old passages record the slide in a heading and can straddle two pages.
// A page is evidence only for the part between its own heading and the next.
export function restrictedViews(r,spec){
 const course=courseOf({path:r.source_path,project:r.project})
 if(r.source_type!=='course_doc'||!courseMaterial(r)||!course||spec.course&&course!==spec.course)return []
 const name=r.source_path.split('/').at(-1)
 const unit=spec.unit?unitInTitle(r.title+' '+name,spec.unit):0
 if(spec.unit&&!unit)return []
 if(spec.titlePart&&![r.title,name].some(s=>hit(tidy(s),[tidy(spec.titlePart)])))return []
 if(spec.filename&&![r.title,name].some(s=>s.toLowerCase().replace(/^\d{6,}__/,'')===spec.filename))return []
 let meta
 try{meta=JSON.parse(r.meta_json||'{}')}catch{return []}
 if(!meta||meta.filenameOnly||!r.text?.trim())return []
 const given=Number.isSafeInteger(meta.page)&&meta.page>0?meta.page:null
 const initial=getPage({heading:r.heading_path})
 if(given&&initial&&given!==initial)return []
 const views=pageViews({heading:r.heading_path,text:r.text})
 return views.flatMap(v=>{
    const page=getPage(v)??(views.length===1?given:null)
    if(spec.page&&spec.page!==page)return []
    return [{...v,course,unit,page}]
 })
}
