import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {offlineTracks,lookupClips,readLocalClips} from './lecture-clips.mjs';
import {studyReply} from './study-reply.mjs';
const file='实验室分组.mp4';
const html=(cues=[[0,1.75,'开始','Start.'],[1.75,4,'只带中文'],[5.5,6,'结束']],name=file,attr='catalog')=>{
 const off={[name]:{poster:'ignored',cues}};
 return '<script>throw Error("Never execute")</script><script id="off-cues" type="application/json">'+JSON.stringify(off)+'</script>'+
  '<script id="'+attr+'" type="application/json">'+JSON.stringify([{title:'总线队列实验',file:encodeURIComponent(name),url:'https://invalid.invalid'}])+'</script>';
};
test('only the two inert, bounded JSON sections in either supported layout',()=>{
 assert.deepEqual(offlineTracks(html()),offlineTracks(html(undefined,file,'clips')));
 assert.equal(offlineTracks(html()).length,1);
 for(const s of [html()+html(),html().replace('application/json','text/javascript'),html().replace('id="catalog"','id="catalog" src="a"'),html().replace('id="catalog"','id="other"'),html(undefined,'../text.mp4'),html([[3,5,'一'],[4,8,'二']]),html([[5,4,'先']]),html([[0,5,'<iframe>']]),html([[0,6,' ']]),html([[0,5,'https://bad.com']])])assert.deepEqual(offlineTracks(s),[]);
});
test('exclusive end, real gaps, invalid and multiple times do not borrow an adjacent line',()=>{
 const tracks=offlineTracks(html());
 const ask=q=>lookupClips(tracks,'ENGR211','ENGR211 精听 实验室分组 '+q);
 const first=ask('00:01 英文原话？');
 assert.equal(first.status,'located');
 assert.equal(studyReply(first,'英文原话').spoken,'Start.');
 const second=ask('第2秒 英文原话');
 assert.equal(second.status,'located');
 assert.match(studyReply(second,'英文原话').spoken,/不能确认/);
 assert.doesNotMatch(studyReply(second,'英文原话').text,/Start\./);
 for(const q of ['0:04','0:05','0:06','1:00','第 60 秒'])assert.equal(ask(q).status,'outside',q);
 for(const q of ['0:60','0:01 到 0:03','第1分65秒','倒数3秒'])assert.notEqual(ask(q).status,'located',q);
 assert.ok(!JSON.stringify(first).includes('invalid.invalid'));
});
test('ambiguity, term locations and explicitly scoped lookup',()=>{
 const tracks=offlineTracks(html());
 const another=offlineTracks(html([[0,7,'注意下拉电阻']],'数字电路.mp4').replace('总线队列实验','电阻示范'));
 const ask=q=>lookupClips([...tracks,...another],'ENGR211','ENGR211 精听 '+q);
 assert.equal(ask('下拉电阻').status,'locations');
 assert.equal(ask('都有哪些').n,2);
 assert.equal(ask('第十秒').status,'unmatched');
 assert.equal(ask('数字电路 第3秒').line,'注意下拉电阻');
 assert.equal(lookupClips([...tracks,...tracks],'ENGR211','精听 总线队列实验 0:01').status,'ambiguous');
 for(const q of ['ENGR211 介绍下拉电阻','ENGR211 练习库的精听','ENGR211 精听的邮件','ENGR211 和 CSCI207 的精听','精听','下载 ENGR211 精听','提醒我精听 ENGR211'])assert.equal(readLocalClips(null,q),undefined);
});
test('only registered, in-scope paths, no symlink, source changed or vanished between reads',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE library_files(path,status,source_type)');
 const home=fs.realpathSync(fs.mkdtempSync(os.tmpdir()+'/lesson-clips-'));
 const root=home+'/classes',dir=root+'/ENGR211/精听';
 fs.mkdirSync(dir,{recursive:true});
 const f=dir+'/开始精听.html';
 const ask=()=>readLocalClips(db,'精听 总线队列实验 第1秒',{project:'ENGR211'},{roots:[{root,type:'course_doc'}]});
 fs.writeFileSync(f,html());
 assert.equal(ask().status,'unavailable');
 const register=p=>db.prepare("INSERT INTO library_files VALUES(?,'ok','course_doc')").run(p);
 register(f);
 assert.equal(ask().line,'开始');
 fs.writeFileSync(f,html([[0,3,'已经修正']]));
 assert.equal(ask().line,'已经修正');
 const away=home+'/ENGR211-精听.html';
 fs.renameSync(f,away);register(away);
 assert.equal(ask().status,'unavailable');
 fs.symlinkSync(away,f);
 assert.equal(ask().status,'unavailable');
 db.close();
});
