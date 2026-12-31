// A complete topic -> cited page round trip. No local documents or account required.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initialiseSchema, insertChunksBatch} from '../memory/db.mjs';
import {ensureLibrarySchema} from '../memory/library.mjs';
import {refreshCatalog} from '../memory/catalog.mjs';
import {courseRequest} from '../memory/course-lookup.mjs';
import {locate} from '../memory/course-match.mjs';

const db = new DatabaseSync(':memory:');
try {
  initialiseSchema(db);
  ensureLibrarySchema(db);
  const slide = {
    id:'lecture-3-page-12', doc_id:'lecture-3', source_type:'course_doc',
    source_path:'/library/CSCI207/Lecture03_Keys.pdf', speaker:'other',
    title:'Lecture03_Keys.pdf', project:'CSCI207', heading_path:'第 12 页',
    text:'A primary key is the candidate key chosen to identify each row.'
  };
  insertChunksBatch(db,[slide]);
  refreshCatalog(db);
  const question = '帮我找 CSCI207 主键的课件';
  const spec = courseRequest(question);
  const [first] = await locate(db,spec,null);
  assert.equal(first.page,12);
  console.log(question, '→',first.title,'p.',first.page,'\n',first.text);

  // The same source identifier acquires a revised body and a new page number.
  const update = {...slide,heading_path:'第 14 页',
    text:'A primary key can span multiple columns. Each tuple of key values must be unique.'};
  insertChunksBatch(db,[update]);
  refreshCatalog(db);
  db.exec('PRAGMA query_only=ON');
  const results = await locate(db,spec,null);
  assert.deepEqual(results.map(r=>[r.id,r.page,r.text]),[[slide.id,14,update.text]]);
  assert.deepEqual(await locate(db,courseRequest('帮我找 CSCI207 第 12 页主键的课件'),null),[]);
  console.log('After revision →',results[0].title,'p.',results[0].page,'\n',results[0].text);
  console.log('No stale copy on page 12.');
} finally {
  db.close();
}
