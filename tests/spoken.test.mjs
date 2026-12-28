import test from 'node:test';
import assert from 'node:assert/strict';
import {SentenceStreamer} from '../voice/sentence-streamer.mjs';
import {speakable} from '../voice/session.mjs';
import {spokenCopy, sayNumbers} from '../voice/spoken-text.mjs';
function spoken(text,span=1){
  const heard=[],visible=[];
  const stream=new SentenceStreamer((s,i)=>{assert.equal(i,heard.length);heard.push(speakable(s))});
  for(let i=0;i<text.length;i+=span){const delta=text.slice(i,i+span);visible.push(delta);stream.push(delta)}
  stream.flush();stream.flush();assert.equal(visible.join(''),text);
  return heard.join('');
}
const sample='先不用上传附件，**周五**再交。详情看[实验说明](https://unit.example/a/b(2)?key=xyz)。\n'+'\x60\x60\x60js\nconsole.log("一句话。不要读出来，第二句。");\n\x60\x60\x60\n'+'结果保留三位小数，约 3.125 V。[1]';
test('每一种 token 边界都不念网址、文件或代码块，保留正文、否定词和小数',()=>{
  for (let i=1;i<=sample.length;i++) {
    const t=spoken(sample,i);
    assert.doesNotMatch(t,/console|不要读|https|key=|xyz|example|\[1\]|\x60/);
    assert.match(t,/先不用上传附件，周五再交。详情看实验说明。/);assert.match(t,/3\.125 V/);
    assert.equal(t.match(/代码见屏幕/g)?.length,1)
  }
});
test('有意义的术语和链接名会朗读，原始网址、脚注、绝对路径不会',()=>{
  const t=spoken('你好。术语是 \x60LEFT JOIN\x60。请看[课程网站](https://example.edu)。路径 /Users/user/Desktop/模拟 报告.pdf，记得复核。【来源 1、2】');
  assert.match(t,/LEFT JOIN/);assert.match(t,/课程网站/);assert.match(t,/记得复核/);
  assert.doesNotMatch(t,/example|user|Desktop|报告|来源/);
  assert.equal(spokenCopy('https://example.com/test?a=88'),'');
  assert.equal(spokenCopy('[材料](https://unit.example/d?token=unclosed'),'材料');
  assert.doesNotMatch(spoken('先看结果。~~~py\nnever_speak=9。\n结尾缺失也不能泄露。'),/never|不能/);
});
test('中文时间和课号不混淆比分、比例、日期、视频进度和负百分数',()=>{
  assert.equal(sayNumbers('ENGR203 在 2027-01-07 09:05。',2026),'ENGR 二零三 在 2027年1月7日 9点5分。');
  assert.equal(speakable('比例是 1:20，明天 8:00。'),'比例是 1比20，明天 8点。');
  assert.equal(speakable('比分 2:10，视频 02:10，变化 −3.25%。'),'比分 2比10，视频 2分10秒，变化 负百分之3.25。');
  assert.equal(speakable('数值 28:75，日期 2027-02-31。'),'数值 28:75，日期 2027-02-31。');
  assert.equal(speakable('CSCI207，采样 2~4 kHz。'),'CSCI 二零七，采样 2到4 kHz。');
  assert.equal(spoken('测量时刻定在明天凌晨的 02：30。'),'测量时刻定在明天凌晨的 2点30分。');
});
test('简短的附和保持完整，正常首句继续流式输出',()=>{
  const out=[],s=new SentenceStreamer(t=>out.push(t));s.push('好，');assert.equal(out.length,0);
  s.push('我已经找到原件，链接在');assert.deepEqual(out,['好，我已经找到原件，']);
  s.push('屏幕上。');s.flush();assert.equal(out.length,2);
});
