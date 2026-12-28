import {strict as assert} from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runIngestion} from '../memory/ingest.mjs';
import {openMemoryDb} from '../memory/db.mjs';
import {retrieve} from '../memory/fusion.mjs';
import {purposeHint} from '../memory/document-purpose.mjs';

// A temporary, fictional archive. No recordings, account, network or models required.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jarvis-example-'));
try {
  const root=path.join(dir,'documents');
  const dataDir=path.join(dir,'index');
  for (const code of ['ATLAS2028','ATLAS2029']) {
    const folder=path.join(root,code);
    fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(folder,'validation_plan.md'),
      `# ${code}\n\nWe plan to measure the drift of three temperature sensors for the ${code} project. No results have been recorded.\n`);
  }
  const options={dataDir,roots:[{root,type:'project_doc'}]};
  const {files}=await runIngestion(options);
  assert.equal(files.ok,2);
  assert.equal((await runIngestion(options)).files.changed,0);
  const {db}=openMemoryDb(dataDir);
  try {
    const q='ATLAS2029 的验证计划在哪里？';
    const {rows,engine}=await retrieve(db,dataDir,q,null,5);
    const sources=rows.map(h=>path.relative(root,h.row.source_path));
    assert.deepEqual(sources,['ATLAS2029/validation_plan.md']);
    const hint=purposeHint({sourceType:'project_doc',sourcePath:rows[0].row.source_path,title:rows[0].row.title});
    assert.ok(hint);
    console.log(q);
    console.log(`[${engine}] ${sources[0]}\n${hint}`);
    const missing=await retrieve(db,dataDir,q.replace('2029','2030'),null,5);
    assert.equal(missing.rows.length,0);
    console.log('ATLAS2030 · No matching edition.');
  } finally {
    db.close();
  }
} finally {
  fs.rmSync(dir,{recursive:true,force:true});
}
