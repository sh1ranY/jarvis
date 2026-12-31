import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initialiseSchema,insertChunksBatch} from './db.mjs';
import {ensureLibrarySchema} from './library.mjs';
import {refreshCatalog} from './catalog.mjs';
import {courseRequest,coursePages} from './course-lookup.mjs';
import {locate} from './course-match.mjs';

const row={
  id:'row',doc_id:'lab',project:'CSCI207',source_type:'course_doc',
  source_path:'/library/CSCI207/Lecture03_Keys.pdf',title:'Lecture03_Keys.pdf',
  heading_path:'第 12 页',speaker:'other',
  text:'A primary key is a minimal set of columns chosen to uniquely identify each record in a relation.'
};
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  initialiseSchema(db);
  ensureLibrarySchema(db);
  insertChunksBatch(db,[row]);
  refreshCatalog(db);
  return db;
}

test('a spoken topic resolves to one cited page without a model, writes or cross-course matches',async t=>{
  const db=fixture(t);
  insertChunksBatch(db,[
    {...row,id:'other',project:'CSCI201',title:'Lecture02.pdf',source_path:'/library/CSCI201/Lecture02.pdf'},
    {...row,id:'exam',title:'Final Exam.pdf',source_path:'/library/CSCI207/ExamPapers/Final Exam.pdf'},
    {...row,id:'chat',source_type:'mail',title:'Forwarded',source_path:'/mail/Forwarded.eml'}
  ]);
  db.exec('PRAGMA query_only=ON');
  const spec=courseRequest('帮我找 CSCI207 主键的课件');
  const pages=coursePages(db,spec);
  assert.deepEqual(pages.map(p=>[p.id,p.page,p.course,p.text]),[['row',12,'CSCI207',row.text]]);
  assert.deepEqual(await locate(db,spec,null),pages);
  assert.deepEqual(await locate(db,spec,{query:assert.fail}),pages);
  assert.deepEqual(await locate(db,spec,null,()=>false),[]);
  assert.deepEqual(coursePages(db,courseRequest('帮我找 CSCI207 第 11 页主键的课件')),[]);
  assert.ok(!courseRequest('别找 CSCI207 主键的课件'));
});

test('edits preserve row identity and update both FTS tables, including within a batch',t=>{
  const db=fixture(t);
  const id=()=>db.prepare('SELECT rowid FROM chunks WHERE id=?').get('row').rowid;
  const before=id();
  insertChunksBatch(db,[{...row,title:'Draft.pdf'}, {...row,title:'Revised.pdf',text:'Revised lecture on normalization and dependencies.'}]);
  assert.equal(id(),before);
  for(let pass=0;pass<2;pass++) {
    refreshCatalog(db);
    assert.equal(db.prepare('SELECT count(*) n FROM catalog_dirty').get().n,0);
    for(const table of ['chunks_fts','catalog_fts']) {
      assert.deepEqual(db.prepare('SELECT rowid FROM '+table).all().map(r=>r.rowid),[before]);
      const hits=q=>db.prepare('SELECT count(*) n FROM '+table+' WHERE '+table+' MATCH ?').get(q).n;
      assert.equal(hits('revised'),1);
      assert.equal(hits('draft OR primary'),0);
    }
  }
  insertChunksBatch(db,[{...row,chunk_index:1}]);
  refreshCatalog(db);
  assert.equal(db.prepare('SELECT count(*) n FROM catalog_fts').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM chunks_fts').get().n,1);
});

test('legacy directory migration drops orphan postings and restores missing ones without touching source data',t=>{
  const db=fixture(t);
  const source=()=>db.prepare('SELECT rowid,* FROM chunks').all();
  const before=source();
  db.exec(`DROP TRIGGER catalog_change_v2;
    DELETE FROM catalog_fts;
    INSERT INTO catalog_fts(rowid,title) VALUES(99999,'orphan');`);
  refreshCatalog(db);
  refreshCatalog(db);
  assert.deepEqual(source(),before);
  assert.deepEqual(db.prepare('SELECT rowid FROM catalog_fts').all().map(r=>r.rowid),[before[0].rowid]);
  assert.equal(db.prepare('SELECT count(*) n FROM catalog_dirty').get().n,0);
  assert.equal(coursePages(db,courseRequest('帮我找 CSCI207 主键的课件'))[0].page,12);
});
