import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {LibraryKeeper} from './library-keeper.mjs';
import {runIngestion} from './ingest.mjs';
import {openMemoryDb} from './db.mjs';
import {retrieve} from './fusion.mjs';
import {scanLibrary} from './library.mjs';

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-library-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const dataDir=path.join(dir,'index'),root=path.join(dir,'papers');
  fs.mkdirSync(root);
  const roots=[{root,type:'project_doc'}];
  const file=path.join(root,'review.md');
  fs.writeFileSync(file,'# Field logs\nThe LUMEN fixture uses a temperature probe. Calibration starts on Friday.\n');
  return {dataDir,root,roots,file};
}

test('no default search paths, no linked sources, no nested index',async t=>{
  const {dataDir,root,roots,file}=fixture(t);
  assert.equal(scanLibrary().files.size,0);
  assert.throws(()=>openMemoryDb(),/explicit/i);
  await assert.rejects(runIngestion({dataDir}),/explicit/i);
  await assert.rejects(runIngestion({dataDir:root,roots}),/separate/i);
  fs.symlinkSync(file,path.join(root,'link.md'));
  fs.writeFileSync(path.join(root,'passport.md'),'A fictional file that should be left alone.');
  fs.writeFileSync(path.join(root,'.secret.md'),'A hidden file that should be left alone.');
  const blocked=path.join(root,'private-records');
  fs.mkdirSync(blocked);
  fs.writeFileSync(path.join(blocked,'report.md'),'This excluded folder should never be scanned.');
  assert.deepEqual([...scanLibrary(roots).files.keys()],[file]);
});

test('sync includes replacement and removal, and closes on a failed idle check',async t=>{
  const {dataDir,roots,file}=fixture(t);
  const sync=idle=>runIngestion({dataDir,roots,idle});
  await assert.rejects(sync(()=>{throw Error('cancelled')}),/cancelled/);
  assert.equal((await sync()).files.ok,1);
  assert.equal((await sync()).files.changed,0);
  fs.writeFileSync(file,'# Field logs\nThe LUMEN fixture uses a barometer. Calibration now starts on Sunday.\n');
  assert.equal((await sync()).files.changed,1);
  const {db}=openMemoryDb(dataDir);
  try {
    const result=await retrieve(db,dataDir,'barometer',null,3,null,{query:async()=>{throw Error('no vectors')}});
    assert.equal(result.engine,'fts5');
    assert.equal(result.rows[0].row.source_path,file);
    assert.match(result.rows[0].row.text,/Sunday/);
    assert.doesNotMatch(result.rows[0].row.text,/Friday/);
  } finally {db.close()}
  fs.unlinkSync(file);
  assert.equal((await sync()).files.removed,1);
});

test('worker publishes completion only after making the selected source searchable',async t=>{
  const {dataDir,roots,file}=fixture(t);
  let keeper;
  t.after(()=>keeper?.close());
  const done=await new Promise((resolve,reject)=>{
    keeper=new LibraryKeeper({dataDir,roots,onChange:resolve});
    keeper.run('test');
    keeper.running?.once('close',()=>reject(Error('worker exited before confirming sync')));
    keeper.running?.once('error',reject);
  });
  assert.deepEqual(done,{kind:'full',stage:'done'});
  const {db}=openMemoryDb(dataDir);
  try {
    assert.equal(db.prepare('SELECT source_path FROM chunks').get().source_path,file);
  } finally {db.close()}
});
