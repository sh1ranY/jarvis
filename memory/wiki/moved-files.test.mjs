import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {join,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {beforeMoves,afterMoves} from './moved-files.mjs';
import {digest} from '../wiki.mjs';

function fixture(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(),'wiki-move-')));
  const put=(name,value)=>{
    const file=join(dir,name);
    fs.mkdirSync(dirname(file),{recursive:true});fs.writeFileSync(file,value);
    return file;
  };
  const db=new DatabaseSync(':memory:');
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true})});
  db.exec('CREATE TABLE library_files(path TEXT,status TEXT,source_type TEXT,size INTEGER,mtime_ms INTEGER,chars INTEGER,content_sha TEXT,corpus_file TEXT)');
  const add=(p,corpus)=>db.prepare('INSERT INTO library_files VALUES(?,?,?,?,?,?,?,?)').run(
    p,'ok','project_doc',3,Math.round(fs.statSync(p).mtimeMs),3,'same',corpus);
  const old=put('previous/report.md','abc');
  put('corpus/old.md','---\npath: first\n---\n\nabc');
  add(old,'old.md');
  put('wiki/topics.json',JSON.stringify([{name:'Demo',id:'Demo'}]));
  const body=put('wiki/pages/Demo.md','test [1]');
  const page=put('wiki/pages/Demo.json',JSON.stringify({id:'Demo',aliases:[],check:{digest:digest('test [1]')},
    refs:{1:{kind:'project_doc',path:old,sourceHash:'same'}}}));
  fs.unlinkSync(old);
  const pending=beforeMoves(db,dir);
  assert.equal(pending.length,1);
  db.exec('DELETE FROM library_files');
  const next=put('current/report.md','abc');
  const payload=put('corpus/new.md','---\npath: second\n---\n\nabc');
  add(next,'new.md');
  return {put,old,next,payload,body,page,add,apply:()=>afterMoves(db,dir,pending),
    ref:()=>JSON.parse(fs.readFileSync(page,'utf8')).refs[1].path};
}
test('moved references require a unique, byte-equivalent source and leave prose alone',t=>{
  const f=fixture(t);
  assert.deepEqual(f.apply(),{pages:1,refs:1});
  assert.equal(f.ref(),f.next);
  assert.equal(fs.readFileSync(f.body,'utf8'),'test [1]');
  assert.equal(f.apply().refs,0);
});
for (const [name,change] of Object.entries({
  ambiguous:f=>f.add(f.put('another/report.md','abc'),'new.md'),
  'different extracted content':f=>fs.writeFileSync(f.payload,'---\npath: second\n---\n\nxyz'),
  'source restored':f=>fs.writeFileSync(f.old,'abc'),
  'edited prose':f=>fs.appendFileSync(f.body,' user edit'),
  'concurrent wiki build':f=>f.put('wiki/build.lock','busy'),
  'edited metadata':f=>fs.appendFileSync(f.page,'\n')
}))test('skip relinking on '+name,t=>{
  const f=fixture(t);change(f);
  assert.deepEqual(f.apply(),{pages:0,refs:0});
  assert.equal(f.ref(),f.old);
});
