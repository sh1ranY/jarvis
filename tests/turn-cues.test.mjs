import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePanelCommand} from '../voice/card-commands.mjs';
import {decideTurn} from '../voice/turn-policy.mjs';

const listen=(text,changes={})=>decideTurn({
  assistantName:'贾维斯', during:'listening', dialogueOpen:true,
  engaged:true, final:true, ago:2, text, ...changes,
});

test('a panel request can follow the previous turn without repeating the name',()=>{
  for (const text of ['贾维斯，你把我的数据板打开。','你把我的数据板打开。']){
    assert.equal(parsePanelCommand(text),'board');
    assert.equal(listen(text).action,'accept');
    assert.notEqual(listen(text,{final:false}).action,'accept');
    assert.notEqual(listen(text,{apps:['other-call'],appsNew:true}).action,'accept');
  }
});

test('quoted, redirected or withdrawn requests cannot open a panel',()=>{
  for(const text of ['我刚跟同学说打开数据板','我跟朋友说你帮我打开数据板','他说打开数据板']){
    assert.equal(listen(text).action,'ignore');
    assert.equal(parsePanelCommand(text),null);
  }
  for(const text of ['打开数据板，算了，别开。','你先别打开数据板。','我说的是打开数据板这句话。']){
    assert.equal(parsePanelCommand(text),null);
  }
});

test('a follow-up about indexing is a question, never a panel request',()=>{
  for(const text of ['如果每天有新的数据进来，你是怎么样判断的？','下学期有新的课件你怎么判断更新']){
    assert.equal(listen(text).action,'accept');
    assert.equal(parsePanelCommand(text),null);
    assert.notEqual(listen(text,{apps:['other-call'],appsNew:true}).action,'accept');
  }
});
