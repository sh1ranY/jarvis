import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Realtime,parseQuiet} from '../voice/session.mjs';
import {decideTurn,stopParts} from '../voice/turn-policy.mjs';

function fixture(t) {
  const logs=[],voice=[],ui=[],jobs=[];
  const rt=new Realtime({getConfig:()=>({assistantName:'贾维斯',wakePhrase:'Hey Jarvis'}),
     db:{ensureConversation:()=>({id:'dialog'})},
     engine:{handleBargeIn:async()=>{},wechat:{matches:text=>text.includes('查微信')}},
     mind:{situation:async()=>({london:{date:'2026-06-16'}}),detectCards:()=>[],card:async()=>({})},
     brain:{probe:async()=>false,status:()=>({})},log:v=>logs.push(v)});
  rt._toVoice=m=>voice.push(m);
  rt._toClient=(s,m)=>ui.push({...m,session:s.id});
  rt._runTurn=async(s,job)=>jobs.push(job);
  rt._privateWechat=async(s,job)=>jobs.push({...job,privateWechat:true});
  t.after(()=>rt.shutdown());
  const make=(id,local=true)=>Object.assign(rt._sess(id),{client:{close(){}},local,native:true,voiceState:'listening',finishedAt:Date.now()});
  const s=make('main'),panel=make('overlay'),remote=make('remote',false);
  const ev=(evt,text,utt='one',extra={})=>rt._onVoiceEvent({session:s.id,t:evt,text,utt,apps:[],...extra});
  return {s,rt,panel,remote,ev,make,voice,ui,jobs,logs};
}
const speaking={during:'speaking',final:true,n:1};
test('旁聊打断、静默共享、手动静音独立，点名恢复',async t=>{
  const {rt,s,panel,remote,ev,make,voice,ui,jobs,logs}=fixture(t);
  rt.persist.quiet=true;
  panel.active={turn:'t',said:[],privateWechat:true};
  const aside='妈，我马上就到，帮我查微信里的样本九三';
  await ev('heard',aside,'away',speaking);
  assert.ok(voice.some(m=>m.t==='verdict'&&m.away&&!m.mine&&m.private));
  assert.ok(voice.some(m=>m.t==='standby'&&m.session===panel.id));
  assert.equal(panel.active,null);
  assert.ok(rt._away(s)&&rt._away(panel)&&rt._away(make('reconnected')));
  assert.ok(!rt._away(remote));
  assert.equal(await rt.announce('排队播报',{session:panel.id}),0);
  await ev('commit','帮我查微信','second');
  await ev('commit','那个贾维斯他刚才听错了','third');
  await s.chain;
  assert.equal(jobs.length,0);
  assert.ok(!JSON.stringify([ui,voice,logs]).includes(aside));
  assert.doesNotMatch(rt.heardLines.join('\n'),/九三|查微信|贾维斯/);
  await ev('commit','贾维斯，回来继续讲刚才那一段','back');
  await s.chain;
  assert.equal(jobs.length,1);
  assert.ok(!rt._away(panel)&&rt.persist.quiet);
});
test('同一命令只有一次消费机会，快速判定不可批准另一句',async t=>{
  const {ev,s,rt,voice,jobs}=fixture(t);
  await ev('heard','停','a',{...speaking,final:false});
  assert.equal(s.approved,undefined);
  assert.ok(voice.at(-1).mine);
  await ev('heard','帮我看看进度','a',{...speaking,n:2});
  assert.equal(s.approved,'a');
  await ev('soft_end','爸，我在楼下了','a');
  await ev('commit','爸，我在楼下了','a');
  assert.ok(rt._away(s));
  await ev('commit','贾维斯，帮我看看进度','b');
  await ev('commit','贾维斯，帮我看看进度','b');
  await s.chain;
  assert.equal(jobs.length,1);
  await ev('heard','贾维斯，查微信','c',speaking);
  await ev('commit','贾维斯，查微信','c',{apps:['Meeting']});
  await s.chain;
  assert.equal(jobs.length,1);
  assert.ok(rt._away(s));
});
test('继续说话撤销临时判断，晚到结果没有副作用',async t=>{
  const {ev,s,rt,jobs}=fixture(t);
  let finish;
  rt.forMe={judge:()=>new Promise(resolve=>{finish=resolve})};
  await ev('soft_end','帮我看邮件');
  const response=ev('commit','帮我看邮件');
  await ev('resume','');
  finish({mine:true,action:'accept'});
  await response;
  await s.chain;
  assert.equal(jobs.length,0);
});
test('判别失败或超时默认不响应，也不记原话',async t=>{
  const {rt,s,ev,jobs,voice}=fixture(t);
  rt.forMe={judge:async()=>{throw Error('不可信原话')}};
  await ev('commit','帮我打开数据库','a');
  rt.forMe={judge:async()=>new Promise(()=>{})};
  await ev('heard','贾维斯，查邮件','b',speaking);
  await s.chain;
  assert.equal(jobs.length,0);
  assert.ok(voice.at(-1).private&&!voice.at(-1).mine);
  assert.doesNotMatch(rt.heardLines.join('\n'),/原话|查微信|数据库/);
});
test('等待中的主动提示和已排队的语音任务在转向他人后作废',async t=>{
  const {rt,s,ev,jobs,ui}=fixture(t);
  let release,ready;
  s.chain=new Promise(resolve=>{release=resolve});
  rt.mind.card=()=>new Promise(resolve=>{ready=resolve});
  await ev('commit','帮我看学习安排','a');
  const pending=rt.announce('旧播报',{session:s.id,card:'today'});
  await ev('commit','喂，妈，你好','b');
  await ev('commit','贾维斯，继续说','c');
  ready({type:'today'});release();
  assert.equal(await pending,0);
  await s.chain;
  assert.equal(jobs.length,1);
  assert.match(jobs[0].text,/继续说/);
  assert.ok(!ui.some(m=>m.text==='旧播报'));
});
test('数值或否定冲突只澄清，不查资料、不触发操作、不合并上一轮',async t=>{
  const {ev,s,jobs,ui}=fixture(t);
  s.continuation={at:Date.now(),text:'发给同学'};
  await ev('commit','贾维斯，提醒我九点开会','a',{uncertain:true});
  await s.chain;
  assert.equal(jobs.length,0);
  assert.ok(ui.some(m=>m.text?.includes('还没操作')));
  assert.equal(s.continuation,null);
});
test('只叫停不执行，带纠正时保留原文和数字，回声与否定不叫停',async t=>{
  const {ev,s,jobs}=fixture(t);
  await ev('commit','停停停别读了','a');
  await ev('commit','停一下，帮我看看 ENGR 203 第 4 讲','b');
  await s.chain;
  assert.deepEqual(jobs.map(j=>j.text),['帮我看看 ENGR 203 第 4 讲']);
  for(const text of ['停电通知','停车了','别停','不要暂停','停止同步文件','暂停下载','不是让你停','刚才他说停','我还没让你停呢','别念这么快，慢点讲']) assert.ok(!stopParts(text),text);
  assert.equal(decideTurn({text:'别停，继续讲',during:'speaking'}).action,'ignore');
  assert.equal(decideTurn({text:'我说的是第四讲',saying:'我说的是第四讲',during:'speaking'}).action,'ignore');
  assert.equal(decideTurn({text:'小星，继续说',assistantName:'小星',wakePhrase:'你好小星',away:true}).action,'accept');
  assert.equal(decideTurn({text:'贾维斯，继续说',assistantName:'小星',wakePhrase:'你好小星',away:true}).action,'ignore');
  const start=performance.now();
  for (const text of ['m'.repeat(1400)+'a','停'.repeat(900)+'了','好'.repeat(1799)+'吗','贾维斯'.repeat(1000)]) decideTurn({text,during:'speaking'});
  assert.ok(performance.now()-start<400);
});

test('微信本轮和半句只做进程内判断，旁聊、待机和其他录音应用即使有操作词也不放行',async t=>{
  for(const kind of ['旁聊','录音','待机','点名','半句']){
    const {rt,s,ev,jobs}=fixture(t);
    let exposed=0;rt.forMe={judge:async()=>{exposed++;return {mine:true}}};
    rt._logHeard=()=>exposed++;
    if(kind==='待机')s.voiceState='standby';
    const text=kind==='旁聊'?'妈妈，查微信，看看作业':kind==='点名'?'贾维斯，查微信':'查微信';
    const args={...speaking,apps:kind==='录音'?['Meeting']:[],final:kind!=='半句'};
    await ev('heard',text,kind,args);
    if(kind!=='半句')await ev('commit',text,kind,args);
    await s.chain;
    assert.equal(exposed,0,kind);
    assert.equal(jobs.length,kind==='点名'?1:0,kind);
    if(jobs.length)assert.ok(jobs[0].privateWechat);
  }
});
test('临时让话不改手动静音，明确的静音与恢复仍然有效',()=>{
  for(const word of ['嘘','停一下','安静一下','你先别说话','暂时别出声','先静音一下'])assert.equal(parseQuiet(word),null,word);
  for(const word of ['静音','只出文字','闭嘴'])assert.equal(parseQuiet(word),true,word);
  for(const word of ['可以说话了','解除静音'])assert.equal(parseQuiet(word),false,word);
});

// A request to discuss a control is not a request to change it.
for (const [action,cases] of Object.entries({
  "away": [
    "你别说话了，我跟外边的人确认一下时间",
    "平板，请帮我把亮度调小",
    "耳机打开降噪",
    "学长，能麻烦你再帮我看一遍吗",
    "喂，我刚到家，你到哪了",
    "我先接一下同事的电话，你别出声",
    "不是跟你说的，我在和同学聊天",
    "我正在跟别人讲话",
    "我现在正在和别人说话，麻烦你先安静",
    "我正在给同学打电话",
    "我这边在接电话",
    "我在跟他讲话，你先安静",
    "我跟同学说话呢，先别插嘴"
  ],
  "ignore": [
    "刚才楼下好像有只鸟",
    "哦不是我刚才在咳嗽，你继续讲吧",
    "他说“手机帮我打开相机”",
    "电影里说先停一下",
    "我去年自己看过那本书",
    "别停，接着讲",
    "要是我跟人说“耳机打开降噪”，不是在叫你"
  ],
  "stop": [
    "先不用念了，待会再讲吧",
    "停一下我自己看",
    "听一下",
    "安静一下"
  ],
  "accept": [
    "贾维斯，耳机怎么打开降噪",
    "能说慢一点吗",
    "帮我看看上一次改动",
    "如果我在接电话你会怎么处理",
    "怎么让你知道我正在跟别人讲话",
    "假如我跟同学说话，你会自动静音吗",
    "我希望你能知道我是不是在跟别人讲话",
    "我现在只想知道，你怎么判断我在跟别人讲话",
    "请告诉我“暂停”是什么意思",
    "我现在问的是怎么让你知道我正在跟别人讲话",
    "如果我正在跟别人说话，你该怎么处理",
    "怎样的情况才算打断",
    "你怎么知道我是在跟别人讲话而不是在跟你讲话",
    "你怎么帮我判断我在跟别人说话",
    "怎样你才能知道我是在跟别人讲话"
  ]
})) {
  test('播报中的受话对象和交互规则 · '+action,()=>{
    for(const text of cases){
      const r=decideTurn({text,during:'speaking',saying:'先来说一下常见的做法。',asked:'说说你的方法',ago:7,final:true});
      assert.equal(r.action,action,text+' · '+r.by);
      assert.equal(parseQuiet(text),null,text);
      if(action==='accept')assert.equal(decideTurn({text,during:'speaking',ago:7,away:true,final:true}).action==='accept',text.startsWith('贾维斯'),text);
    }
  });
}
test('只在本机每句点名，不能靠上一句、传输标记或别人叫名字越过限制',async t=>{
 const {rt,s,panel,remote,ev,voice,ui,jobs,logs}=fixture(t);
 assert.equal(rt.settings().addressMode,'auto');
 rt.updateSettings({addressMode:'unrecognized'});
 assert.equal(rt.settings().addressMode,'auto');
 rt.updateSettings({addressMode:'called'});
 assert.equal(rt.settings().addressMode,'called');
 assert.ok(rt._away(s)&&rt._away(panel)&&!rt._away(remote));
 assert.equal(rt._namesOnly(remote),false);
 for(const [n,text] of ['先帮我整理一下课件','贾维斯这个功能是不是有问题','你刚才是叫贾维斯帮你查微信吗','帮我查微信','查一下我的邮件','还是继续接着说吧','先把下载目录给我打开','加维斯，帮我把今天的实验报告整理一下'].entries()){
   await ev('commit',text,'reject'+n,{named:true});
 }
 await s.chain;
 assert.equal(jobs.length,0);
 assert.ok(!JSON.stringify([ui,voice,logs]).includes('整理一下课件'));
 await ev('commit','贾维斯，明天有什么安排？','call',{named:false});
 await s.chain;
 assert.equal(jobs.length,1);
 assert.ok(!rt._away(s));
 await ev('commit','那后天呢？','follow',{named:true});
 await s.chain;
 assert.equal(jobs.length,1);assert.ok(rt._away(s));
 await ev('wake','贾维斯','name',{source:'wake_phrase',named:true});
 await ev('commit','先帮我看看进度','without',{named:true});
 await s.chain;
 assert.equal(jobs.length,1);
 await ev('commit','贾维斯，帮我查今天的课表','name2',{named:true});
 await s.chain;
 assert.equal(jobs.length,2);
});
test('点名模式只收紧权限，不能取消录音提示、放过侧聊或更改手动静音',async t=>{
 const {rt,s,ev,jobs,voice}=fixture(t);
 rt.persist.quiet=true;
 rt.updateSettings({addressMode:'called'});
 await ev('commit','贾维斯，帮我查一下进度','call',{apps:['Zoom']});
 await ev('commit','贾维斯说过这件事吗','quote',{named:true});
 await ev('commit','贾维斯的模型怎么选','about',{named:true});
 await ev('commit','不用闭嘴了','control');
 await s.chain;
 assert.equal(jobs.length,0);
 assert.ok(rt.persist.quiet);
 assert.ok(!voice.some(e=>e.t==='say'));
});
test('模式切换使软结束、旧授权和主动朗读失效，不影响打字或另一设备',async t=>{
 const {rt,s,remote,ev,jobs,voice,ui}=fixture(t);
 await ev('heard','帮我查一下课表','pending',speaking);
 await ev('soft_end','帮我查一下课表','pending');
 assert.ok(s.check);
 rt.updateSettings({addressMode:'called'});
 assert.equal(s.check,null);
 await ev('commit','帮我查一下课表','pending');
 await s.chain;
 assert.equal(jobs.length,0);
 await rt.submitText(s.id,'输入文字依然可用');await s.chain;
 assert.equal(jobs.length,1);
 const before=voice.length;
 await rt.announce('这是假设的主动通知',{session:s.id});
 assert.ok(!voice.slice(before).some(e=>e.t==='say'));
 await rt.announce('另一设备未改变',{session:remote.id});
 assert.ok(voice.slice(before).some(e=>e.t==='say'&&e.session===remote.id));
 assert.ok(ui.some(e=>e.proactive));
 rt.updateSettings({addressMode:'auto'});
 await ev('wake','','back',{source:'summon'});
 await ev('commit','帮我看看进度','normal');
 await s.chain;
 assert.equal(jobs.length,2);
});
test('半句话可以停声，不能启动操作；未点名的命令不泄露给判别器',async t=>{
 const {rt,s,ev,voice,jobs}=fixture(t);
 rt.updateSettings({addressMode:'called'});
 rt._attention(s,false);
 const old=rt.forMe.judge;
 let external=0;rt.forMe.judge=async()=>{external++;return {mine:true,action:'accept'}};
 try{
  await ev('heard','停','stop',{...speaking,final:false});
  assert.equal(voice.at(-1).mine,true);
  await ev('commit','停一下，打开课表','stop');
  await s.chain;
  assert.equal(external,0);
  assert.equal(jobs.length,0);
  assert.equal(rt._away(s),true);
 }finally{rt.forMe.judge=old}
});
test('点名后短暂停顿只绑定同一会话下一次语音起点，不能借给别人',async t=>{
 const {s,panel,rt,jobs,ev}=fixture(t);
 rt.updateSettings({addressMode:'called'});
 const call=()=>ev('wake','','spoken',{source:'wake_phrase',named:true,nameAgeMs:490});
 await call();
 assert.ok(s.callUntil>Date.now());
 await rt._onVoiceEvent({session:panel.id,t:'speech_start',utt:'fromAnother'});
 assert.equal(panel.attachedName,null);
 await ev('speech_start','','matched');
 assert.equal(s.attachedName.utt,'matched');
 assert.equal(s.callUntil,0);
 await ev('commit','明天几点有实验','matched');
 await s.chain;
 assert.equal(jobs.length,1);
 assert.equal(s.attachedName,null);
 await ev('speech_start','','next');
 await ev('commit','那后天呢','next');await s.chain;
 assert.equal(jobs.length,1);
 await call();await ev('speech_start','','a');await ev('speech_start','','b');
 await ev('commit','帮我打开日历','b');
 await s.chain;assert.equal(jobs.length,1);
});
test('延迟、撤销、转述和没有独立唤醒的标记不能把旁聊变成命令',async t=>{
 const {rt,s,jobs,ev}=fixture(t);
 rt.updateSettings({addressMode:'called'});
 const wake=(age=520,source='wake_phrase')=>ev('wake','','name',{source,named:true,nameAgeMs:age});
 for(const [n,value] of [-1,1250,1300,NaN,null,280.5].entries()){
  await wake(value);await ev('speech_start','','bad'+n);
  await ev('commit','帮我查一下信号课程的进度','bad'+n,{named:true});
 }
 await wake(200,'summon');await ev('speech_start','','tap');await ev('commit','帮我看看进度','tap');
 await wake();s.callUntil=Date.now()-1;await ev('speech_start','','time');await ev('commit','帮我看看进度','time');
 await wake();await ev('state','','state',{state:'standby'});await ev('speech_start','','st');await ev('commit','帮我看看进度','st');
 await wake();await ev('speech_start','','report');await ev('commit','说过这件事吗','report');
 await wake();await ev('speech_start','','side');await ev('commit','妈我马上到家你把门开下','side');
 await s.chain;
 assert.equal(jobs.length,0);
 await ev('commit','贾维斯，刚才那段再说一遍','mine');
 await s.chain;assert.equal(jobs.length,1);
});

test('谈论助手、向另一个人发问和直接发出请求有不同对象',async t=>{
 const {s,rt,ev,jobs}=fixture(t);
 const quotes=[
 '贾维斯说这份名单已经发给过他们了',
 '贾维斯给我讲过怎么拍日出，还是听不太懂。',
 '贾维斯上次提醒过我，今天不能把课件发出去。',
 '贾维斯新版本你用过吗',
 '贾维斯这次更新大家觉得好用吗',
 '贾维斯刚才回答了他的问题',
 '贾维斯，刚才是不是说错了啊老李',
 '贾维斯刚刚跟我说今天不用去',
 '贾维斯提醒了我说明天是最后一天',
 '贾维斯又说了，查微信。',
 'Jarvis told me to cancel the meeting.',
 '贾维斯好像漏听了我的话'
 ];
 const requests=[
 '贾维斯，刚才说的什么意思？','贾维斯，给我讲一下刚才的第二条。','贾维斯，说下今天的安排。','贾维斯，说说这次更新。','贾维斯，直接说重点。','贾维斯，你说过这件事吗？','贾维斯，现在回来继续念。','贾维斯，说一下明天会不会下雨。','贾维斯，帮我写一份给老王。'
 ];
 for(const text of quotes){
    const r=decideTurn({...speaking,text,named:true,ago:5});
    assert.equal(r.mine,false,text);
    assert.equal(decideTurn({...speaking,text,named:true,away:true,ago:5}).mine,false,text);
 }
 for(const text of requests)assert.equal(decideTurn({...speaking,text,ago:4}).action,'accept',text);
 for(const mode of ['auto','called']){
   rt.persist.addressMode=mode;
   for(const [i,text] of quotes.entries()){
     rt.localAway=s.away=false;
     await ev('commit',text,mode+i,{named:true,during:'listening'});
   }
   await s.chain; assert.equal(jobs.length,0,mode);
   const utterance='tail'+mode;
   await ev('wake','','call'+mode,{source:'wake_phrase',named:true,nameAgeMs:230});
   await ev('speech_start','',utterance);
   await ev('commit','刚才跟我说今天的材料有变，下周再交。',utterance);
   await s.chain; assert.equal(jobs.length,0,'report on a second segment '+mode);
 }
});

test('对现场里的人提现实请求，和向助手咨询、提醒、翻译分开',()=>{
 for(const text of ['你进门的时候顺手带包面粉可以吗','你如果在校门口能帮我取个快递吗','今天晚饭你想吃米饭还是面条','苏扬，你去图书馆的时候帮我拿一下打印好的材料','嘉明你回宿舍的时候记得把水带上吗']){
    const r=decideTurn({...speaking,text,ago:4,asked:'说下晚饭和去图书馆的安排。',saying:'可以吃面条，再去图书馆取打印好的材料。'});
    assert.equal(r.action,'away',text);
 }
 for(const text of ['贾维斯，提醒我下楼的时候顺便买个苹果','帮我查一下楼下还有没有超市','贾维斯，把你想吃什么翻译成英语','你觉得去食堂的时候我该先看一下菜单吗']){
    const r=decideTurn({...speaking,text,ago:3,asked:'帮我看看附近有哪些地方吃饭。',saying:'可以考虑校门口的食堂。'});
    assert.notEqual(r.action,'away',text);
 }
});

test('只需让人做完手上事情的停声不能再询问，也不把他的自述变成任务',async t=>{
 const {s,rt,ev,jobs}=fixture(t);
 const actions=['先暂停，我这边在记笔记呢','等一会再说吧，我先去厨房看一眼还有没有盐','先停住，让我截一下图','等一下先不听了我手里正拿着铲子呢','先停一下，我接个思路，顺便改两行提纲','等一下，先安静，我记一下你刚刚说的数字','行行知道在哪了你先歇着别说话'];
 for(const [i,text] of actions.entries()){
   const r=decideTurn({...speaking,text,ago:4});
   assert.equal(r.action,'stop',text);
   await ev('commit',text,'pause'+i,{during:'listening'});
 }
 await s.chain;assert.equal(jobs.length,0);
 for(const text of ['等一下，我先问你个问题','先停一下，我想知道你刚才是怎么判断的','等一下，我先写，你帮我检查一下','先停住，我要记住昨天的事，你来提醒我一下','等一下，先帮我查一下作业的截止日','先停，我接个电话','等一下我正在开会']){
    assert.notEqual(decideTurn({...speaking,text,ago:3}).by,'叫停后在说自己的安排',text);
 }
 assert.equal(rt._away(s),false);
});

test('连着点名和单独点名都要核对，转述不能接话，拒收近音',async t=>{
 const {s,rt,ev,jobs}=fixture(t);rt.persist.addressMode='called';
 for(const [i,text] of ['贾维斯，你按重要程度重新列一下。','贾维斯，语气再客气一点。','贾维斯，雨伞要不要带？'].entries()){
   s.away=rt.localAway=false;
   await ev('commit',text,'yes'+i,{named:true});await s.chain;
   assert.equal(jobs.length,i+1,text);
 }
 for(const [i,text] of ['夏维斯，帮我整理资料','佳维斯，把资料查一下','贾维斯说周末不能用','贾维斯说过这件事吗','贾维斯刚刚给我讲了怎么操作','室友说贾维斯帮我写个报告'].entries()){
   s.away=rt.localAway=false;
   await ev('commit',text,'no'+i,{named:true});await s.chain;assert.equal(jobs.length,3,text);
 }
});
test('前缀可能是主语，也可能是称呼。连续点名、停顿和静默重新接话都要检查',async t=>{
 const {s,rt,ev,jobs}=fixture(t);
 const about=[
   '上回自己查了好多公交车时刻表','这版念数字比以前自然','最近的发音你们试过吗',
   '这次给我写的流程挺详细','前天陪我改项目报告','刚刚把总结排在开头了',
   '这次推荐的线还行至少没绕远','刚才听着有点奇怪','刚才是不是听错了老刘',
 ];
 const ask=[
    '上次那份会议记录在哪个目录','前天那四个结论你帮我再核对一下',
    '刚才讲到哪儿了','刚才说的是什么意思','刚才那个计划能不能改到下周',
    '这次你把用到的资料列出来','你是不是认识老李','上次那份报告能不能发给老陈',
 ];
 for(const a of ask)assert.equal(decideTurn({...speaking,text:'贾维斯，'+a}).action,'accept',a);
 for(const a of about){
   for(const away of [false,true]){
     const direct=decideTurn({...speaking,text:'贾维斯'+a,away});
     assert.equal(direct.mine,false,a);
     assert.equal(decideTurn({...speaking,text:a,afterName:true,away}).mine,false,a);
   }
 }
 for(const mode of ['called','auto']){
   rt.persist.addressMode=mode;
   for(const [i,a] of about.entries()){
     s.away=rt.localAway=false;
     await ev('commit','贾维斯'+a,'r'+mode+i,{named:true,during:'listening'});
   }
   await s.chain;assert.equal(jobs.length,0,'旁聊不应提交给助手');
 }
});

test('先叫停、解释、再强调请停下，不把中间的动作当成要求',async t=>{
 const {s,ev,jobs}=fixture(t);
 const plain=['我蹲下来整理鞋子，别接着念了','等我拧好这个螺丝，别往下念','我先扎个头发，不要再读了','我得调整坐姿，先别出声'];
 for(const [i,part] of plain.entries()){
    const text='贾维斯先停一下，'+part;
    assert.equal(decideTurn({...speaking,text}).action,'stop',text);
    await ev('commit',text,'silent'+i,{named:true,during:'speaking'});
 }
 await s.chain;assert.equal(jobs.length,0);
 assert.notEqual(decideTurn({...speaking,text:'贾维斯先停一下，我想问“别接着念了”这句话怎么翻译？'}).action,'stop');
});

test('分类器只可放弃，不会因分数给一句原本没有通过的话授权',async t=>{
  const {rt,s}=fixture(t);
  const calls=[];
  const judge=async(text,final=true)=>rt._judge(s,{text,final,during:'speaking',utt:10});
  rt.forMe.model.threshold=()=>0.8;
  rt.forMe.model.mention=async text=>{calls.push(text);return 1};
  for(const text of ['贾维斯，暂停一下。','贾维斯，先停一下，我去接个水，别接着念了。'])
    assert.equal((await judge(text)).action,'stop');
  assert.equal((await judge('贾维斯，你帮我再看看那段话。')).action,'accept');
  assert.equal((await judge('贾维斯规划路线特别稳妥',false)).action,'wait');
  assert.equal(calls.length,0);
  const r=await judge('贾维斯规划路线特别稳妥');
  assert.equal(r.action,'away');assert.equal(r.mine,false);
  assert.deepEqual(calls,['规划路线特别稳妥']);
  rt.forMe.model.mention=async()=>0;
  assert.notEqual((await judge('同学，你把雨伞递给我。')).action,'accept');
  rt.forMe.model.mention=async()=>{throw Error('no language asset')};
  assert.equal((await judge('贾维斯，周二的日历有什么安排？')).action,'accept');
});
test('只有先通过点名的句子才能参与更谨慎的判断',async t=>{
  const {rt,s}=fixture(t);
  const judge=text=>rt._judge(s,{text,final:true,during:'speaking',utt:11});
  rt.forMe.model.threshold=mode=>mode==='called' ? .6 : .8;
  rt.forMe.model.mention=async()=>.66;
  const text='贾维斯规划路线特别稳妥';
  assert.equal((await judge(text)).action,'accept');
  rt.persist.addressMode='called';
  assert.equal((await judge(text)).action,'away');
  assert.notEqual((await judge('帮我查一下。')).action,'accept');
  assert.equal((await judge('贾维斯，停。')).action,'stop');
});

test('叫停后说明手上的事，再听是以后的意愿，不要马上答话',async()=>{
 const {speakerPausing}=await import('../voice/speech-exchange.mjs');
 for(const s of ['先暂停我量一下架子的宽度再接着听','停下我叠完衣服再听','等一下让我腾出手来之后再继续听','你先停一下我拧好瓶盖再往下听']) {
   for(const prefix of ['','贾维斯']){
      const result=decideTurn({text:prefix+s,final:true,during:'speaking'});
      assert.equal(result.action,'stop',s+' '+result.by);
   }
 }
 for(const s of ['先暂停我想再听一遍','等一下我准备好了你再讲一遍','先等我一下我想听重点','等下我想再听听你的建议','暂停一下我想知道后面讲了什么','我回头再听','别停我想再听一次'])assert.equal(speakerPausing(s),false,s);
});
test('暂停后马上要求重听，不能当作停下等自己处理',async()=>{
  const {askToRepeat}=await import('../voice/speech-exchange.mjs');
  for(const s of ['等下我想再听一遍','暂停一下我还想重新听一遍','先等我一下我想听重点','等一下我想再听一次上一条','暂停我现在想听最后一段']){
    for(const prefix of ['','贾维斯']){
      const r=decideTurn({text:prefix+s,final:true,during:'speaking'});
      assert.equal(r.action,'accept',s+' '+r.by);
      assert.equal(r.tail,undefined);
      assert.equal(decideTurn({text:prefix+s,final:false,during:'speaking'}).mine,null);
      assert.equal(decideTurn({text:prefix+s,final:true,during:'speaking',apps:['fixture']}).action,'away');
    }
  }
  for(const s of ['等下我回头再听','你先停我接完电话再听','你先暂停我处理完再听','我没说暂停我想再听一遍','同学说等一下我想再听一次','暂停我想再听一遍然后发给他','等等我想听你们俩说话','暂停我想听我朋友说完','停一下我不想再听了'])assert.equal(askToRepeat(s),false,s);
});

test('点名和请求分成两段，面板与追问仍属于同一段对话', async t=>{
  const {rt,s,ev,jobs,ui}=fixture(t);
  const {detectCards}=await import('../voice/card-commands.mjs');
  rt.mind.detectCards=detectCards;
  rt.mind.card=async type=>({type,title:'数据板'});
  const show=rt._localCommand(s,'贾维斯，你把我的数据板打开。');
  assert.equal(show?.intent,'open_panel');
  await show.run();
  assert.equal(ui.filter(m=>m.t==='card'&&m.card.type==='board').length,1);
  for (const [i,text] of ['你把我的数据板打开','是谁给你做的向量切分？','然后每天如果有新的数据进来，你是怎么样判断的？','我明明是在和你讲话','你听得到我说话吗'].entries()){
    if (!i)await ev('wake','','name',{source:'wake_phrase',named:true,nameAgeMs:130});
    s.finishedAt=Date.now()-36000;
    s.addressed=Date.now()-36000;
    await ev('speech_start','',String(i));
    await ev('commit',text,String(i),{during:'listening'});
    await s.chain;
    assert.equal(jobs.at(-1)?.text,text,text);
    assert.ok(!rt._away(s),text);
  }
  assert.equal(jobs.length,5);
  await ev('commit','你先进来，把门关上','person');
  await s.chain;
  assert.ok(rt._away(s));
  await ev('commit','你把我的数据板打开','aside');
  await s.chain;
  assert.equal(jobs.length,5);
});

test('仅看一句话的概率不得结束正在聆听的会话，也不得推翻明确的面板指令',async()=>{
  const {LocalAttention}=await import('../voice/turn-policy.mjs');
  const model={predict:async()=>({away:1,accept:0,stop:0,ignore:0}),mention:async()=>1};
  const judge=new LocalAttention(model);
  const q={during:'listening',dialogueOpen:true,final:true,ago:4,first:true};
  for(const text of ['贾维斯你把我的数据板打开','把我的学习板调出来','请你打开数据版','能听得到我吗','新的文件传进来你怎么判断']){
    assert.equal((await judge.judge({...q,text})).action,'accept',text);
    assert.equal((await judge.judge({...q,text,apps:['通话']})).action,'away',text);
  }
  const uncertain=await judge.judge({...q,text:'明天还有什么安排'});
  assert.equal(uncertain.action,'ignore');
  for(const text of ['我不是在和你讲话','喂，能听到吗','老王，你把我的数据板打开','数据进来了，你也进来','妈，文件进来你告诉我']){
    assert.equal((await judge.judge({...q,text})).action,'away',text);
  }
});

test('面板快捷操作要完整匹配，保护引语、否定、复合意图和其他听众', async()=>{
  const {parsePanelCommand}=await import('../voice/card-commands.mjs');
  for(const text of ['把数据板打开','小李把数据板打开','别打开我的数据板','他说你把我的数据板打开','把我的数据板打开再发给同学','你把门打开','你帮忙打开我的数据库','打开我的数据盘']) {
    if(text==='把数据板打开') assert.equal(parsePanelCommand(text),'board');
    else assert.equal(parsePanelCommand(text),null,text);
  }
});

test('点名后听到了面板、没听清动作，在本机复问，保留下一句',async t=>{
  const {ev,s,jobs,ui,rt}=fixture(t);
  s.first=true;s.addressed=Date.now();
  await ev('commit','你把我的数据板脚开','bad',{uncertain:true});
  await s.chain;
  assert.equal(jobs.length,0);
  assert.ok(ui.some(m=>m.text?.includes('你要打开什么')));
  assert.ok(!rt._away(s));
  await ev('commit','你把我的数据板打开','better');
  await s.chain;
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].text,'你把我的数据板打开');
});
test('复问仍尊重通话、静默、他人称呼和未唤醒状态',async()=>{
  const {decideTurn}=await import('../voice/turn-policy.mjs');
  const q={text:'你把我的数据板脚开',ago:4,first:true,uncertain:true,during:'listening',apps:[]};
  assert.ok(decideTurn(q).clarify);
  for(const extra of [{apps:['通话']},{away:true},{text:'老王你把数据板脚开'},
      {text:'你别把数据板打开'},{during:'speaking'},{final:false},{first:false,ago:90},{uncertain:false}])
    assert.ok(!decideTurn({...q,...extra}).clarify);
});

test('本机从主窗口换到悬浮窗并点名，旧窗口迟到的否决不得让新窗口静默',async t=>{
  const {ev,rt,s,panel,voice,jobs}=fixture(t);
  let finish;
  rt.forMe={judge:()=>new Promise(resolve=>{finish=resolve})};
  await ev('soft_end','较早的片段','prior');
  const pending=ev('commit','较早的片段','prior');
  s.hidden=true;
  panel.hidden=false;
  await rt._onVoiceEvent({session:panel.id,t:'wake',source:'summon',apps:[]});
  finish({mine:false,action:'away'});
  await pending;
  await s.chain;
  assert.ok(!rt._away(panel));
  assert.ok(!voice.some(v=>v.t==='standby'&&v.session===panel.id));
  assert.equal(jobs.length,0);
});
test('主窗口已让出收音时，晚到肯定和重复的旧提交都不执行，切回后能继续',async t=>{
  const {ev,rt,s,panel,jobs}=fixture(t);
  let finish;
  const ordinary=rt.forMe;
  rt.forMe={judge:()=>new Promise(resolve=>{finish=resolve})};
  await ev('soft_end','你把我的数据板打开','prior');
  const pending=ev('commit','你把我的数据板打开','prior');
  s.hidden=true;
  await rt._onVoiceEvent({session:panel.id,t:'speech_start',utt:'now'});
  finish({mine:true,action:'accept'});
  await pending;
  rt.forMe=ordinary;
  await ev('commit','你把我的数据板打开','prior');
  await s.chain;
  assert.equal(jobs.length,0);
  s.hidden=false;
  await ev('wake','','new-wake',{source:'summon'});
  await ev('commit','你把我的数据板打开','new');
  await s.chain;
  assert.equal(jobs.length,1);
});
test('远程设备唤醒不能作废本机正在识别的内容',async t=>{
  const {ev,rt,s,remote,jobs}=fixture(t);
  let finish;
  rt.forMe={judge:()=>new Promise(resolve=>{finish=resolve})};
  await ev('soft_end','你把我的数据板打开','here');
  const pending=ev('commit','你把我的数据板打开','here');
  await rt._onVoiceEvent({session:remote.id,t:'wake',source:'summon',apps:[]});
  finish({mine:true,action:'accept'});
  await pending;await s.chain;
  assert.equal(jobs.length,1);
});
test('截断的停止指令可以结束本轮，不能改持续设置或拼接上一句',async t=>{
  const {s,rt,jobs,ev,voice}=fixture(t);
  s.continuation={at:Date.now(),text:'打开'};
  rt.forMe={judge:async()=>({action:'stop',mine:true})};
  await ev('commit','闭嘴','cut',{uncertain:true});
  await s.chain;
  assert.equal(jobs.length,0);
  assert.equal(s.continuation,null);
  assert.ok(voice.some(x=>x.t==='idle'));
});
test('暂时不可见和已经交出麦克风不同，录音权切换只约束语音',async t=>{
  const {rt,s,jobs,ev,panel}=fixture(t);
  s.noticeHidden=true;s.hidden=false;
  await ev('commit','你把我的数据板打开','voice-ok');
  await s.chain;
  assert.equal(jobs.length,1);
  s.hidden=true;
  await ev('wake','','ghost',{source:'wake_phrase',apps:['通话']});
  await ev('commit','贾维斯你把我的数据板打开','ghost');
  await ev('state','','lost',{state:'standby',reason:'asr_error'});
  await s.chain;
  assert.ok(!rt._away(panel));
  assert.equal(jobs.length,1);
  rt.submitText(s.id,'只用键盘输入');
  await s.chain;
  assert.equal(jobs.length,2);
  assert.equal(jobs[1].source,'text');
});

test('对话内明确要求播放简报，首句和紧随的下一句处理一致',async t=>{
  const {rt,s}=fixture(t);
  s.addressed=Date.now()-1800;
  const ask=(text,extra={})=>rt._judge(s,{text,final:true,during:'listening',apps:[],...extra});
  for(const text of ['听今天的简报','播报今天的简报。','念一下今日简报']){
    s.first=true;
    assert.equal((await ask(text)).action,'accept',text);
    s.first=false;
    assert.equal((await ask(text)).action,'accept',text);
  }
  for(const text of ['妈，听今天的简报','我朋友说听今天的简报','听今天的剪报','在家里听今天的简报','接个简报','简报'])
    assert.notEqual((await ask(text)).action,'accept',text);
  assert.notEqual((await ask('听今天的简报',{apps:['FaceTime']})).action,'accept');
  assert.notEqual((await ask('听今天的简报',{uncertain:true})).action,'accept');
  assert.notEqual((await ask('听今天的简报',{final:false})).action,'accept');
  s.addressed=s.finishedAt=Date.now()-60_000;
  assert.notEqual((await ask('听今天的简报')).action,'accept');
  s.voiceState='standby';
  assert.notEqual((await ask('听今天的简报')).action,'accept');
});

test('转写前和播放中因设备占用退出，仅留下阶段和原因，不记录应用名或语音',async t=>{
  const {rt,s,ev}=fixture(t);
  await ev('wake','不可记录的原话','blocked',{source:'wake_phrase',named:true,apps:['其他应用甲']});
  assert.ok(rt._away(s));
  assert.equal(rt.heardLines?.length,1);
  await ev('wake','','manual',{source:'summon',apps:['其他应用甲']});
  assert.ok(!rt._away(s));
  s.announcement={turn:'notice',text:'私有通知'};
  await ev('other_input','','old',{turn:'expired'});
  await ev('other_input','','current',{turn:'notice'});
  assert.ok(rt._away(s));
  const log=rt.heardLines.join('\n');
  assert.doesNotMatch(log,/其他应用甲|私有通知|不可记录的原话|notice|expired/);
  const rows=log.trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(rows.map(x=>[x.during,x.by,x.action]),[
    ['wake','唤醒时设备被占用','away'],['playback','播放时设备被占用','away']]);
});
