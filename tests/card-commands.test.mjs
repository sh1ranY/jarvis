import assert from 'node:assert/strict';
import {test} from 'node:test';
import { parseAnalyticsCommand, parseCloseCommand, detectCards } from '../voice/card-commands.mjs';

test('课程简称、显式星图和全量筛选',()=>{
  for (const [name,aliases] of Object.entries({CSCI201:['201','软工','软件工程'],CSCI207:['207','数据库'],ENGR270:['270','信号','信号与系统'],ENGR281:['281','电子实践']}))
    for (const alias of aliases) assert.deepEqual(parseAnalyticsCommand(alias+'有多少资料'),{view:'course',name});
  for (const q of ['在星图里找一下死锁的资料','把死锁的资料都圈出来','标出所有死锁的资料'])
    assert.deepEqual(parseAnalyticsCommand(q),{view:'filter',kind:'资料',term:'死锁'});
  assert.equal(parseAnalyticsCommand('把死锁的资料都调出来'),null);
});

test('面板否定、引语和近音对象不能绕过本地命令判定弹出面板', async()=>{
  const {parsePanelCommand,blockCardDisplay}=await import('../voice/card-commands.mjs');
  for(const t of ['不要打开数据板','贾维斯，你别把我的数据版打开','先别给我看学习板','不要把数据分析打开',
    '别把我的 Wiki 打开','我没让你打开数据板','他说你把我的数据板打开','老王，你把我的数据板打开',
    '“打开数据板”','你把我的数据盘打开','请打开数据库','你把我的数据表打开','把数据包打开',
    '打开我的数据本','帮我把数据板打开再发给别人','为什么没打开数据板','我说的是数据板，别打开']){
    assert.deepEqual(detectCards(t),[],t);
    assert.equal(parsePanelCommand(t),null,t);
    assert.equal(parseAnalyticsCommand(t),null,t);
    assert.ok(blockCardDisplay(t),t);
  }
  for(const t of ['别把数据板关掉','不要关闭数据分析','没让你收起学习板','别关掉']) assert.equal(parseCloseCommand(t),null,t);
  for(const t of ['你把我的数据板打开','能不能打开我的数据板','贾维斯你把数据版打开','贾维斯尼把我的数据板打开','你把我这数据板打开','麻烦你把我这个数据板打开','打开数据板给我看看','可不可以打开数据板']){
    assert.equal(parsePanelCommand(t),'board',t);
    assert.deepEqual(detectCards(t),['board'],t);
  }
  assert.deepEqual(detectCards('看看我全部的数据'),['board']);
  assert.equal(parseCloseCommand('把数据板关上'),'board');
});

test('版号、版本说明和软件发行版不触发卡片或关板', async()=>{
  const {parsePanelCommand,blockCardDisplay}=await import('../voice/card-commands.mjs');
  for(const text of ['打开数据版本','打开数据 版 本说明','你把我的数据版本打开','打开应用的数据版','请打开软件学习版',
      '学习版的安装包在哪儿','关闭学习版软件','关闭我的数据版本','请给我看学习版本说明','显示数据版权信息']){
    assert.deepEqual(detectCards(text),[],text);
    assert.equal(parsePanelCommand(text),null,text);
    assert.equal(parseCloseCommand(text),null,text);
    assert.equal(parseAnalyticsCommand(text),null,text);
    assert.ok(blockCardDisplay(text),text);
  }
  assert.equal(parsePanelCommand('请打开我的数据版'),'board');
  assert.equal(parsePanelCommand('把学习版打开'),'study');
  assert.equal(parseCloseCommand('收起数据版'),'board');
  assert.equal(parsePanelCommand('打开数据版面'),'board');
});

test('带自然句尾的开板指令仍须是完整的单一请求',async()=>{
  const {parsePanelCommand}=await import('../voice/card-commands.mjs');
  for (const text of ['把数据板打开我看看','贾维斯，打开我的数据板，我看看','把我的数据版调出来，我看一下'])
    assert.equal(parsePanelCommand(text),'board',text);
  for (const text of ['嗯，把今天的学习板调出来我看看','把今天的学习版调出来，我看看','打开今日的学习板'])
    assert.equal(parsePanelCommand(text),'study',text);
  for (const text of ['把昨天的学习板调出来我看看','你说把数据板打开我看看','别把数据板打开我看看',
    '同学，把今天的学习板调出来我看看','把数据板打开我看看再发到群里','把今天的学习班调出来',
    '把今天的学习版软件调出来我看看','我看看你能不能把我的数据板打开'])
    assert.equal(parsePanelCommand(text),null,text);
});
