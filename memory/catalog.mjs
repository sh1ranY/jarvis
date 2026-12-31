import { buildFtsText } from './chunker.mjs';

// One entry per document, plus subsequent mail passages. Keep the dirty queue
// durable so interruption between ingestion and atlas publication is harmless.
export function refreshCatalog(db) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalog_fts'").get()) {
      db.exec(`CREATE VIRTUAL TABLE catalog_fts USING fts5(title,location,project,sender,body,kind);
        CREATE TABLE catalog_dirty(id INTEGER PRIMARY KEY);
        INSERT INTO catalog_dirty SELECT rowid FROM chunks WHERE chunk_index=0 OR source_type LIKE 'mail%';
        CREATE TRIGGER catalog_add AFTER INSERT ON chunks WHEN new.chunk_index=0 OR new.source_type LIKE 'mail%'
          BEGIN INSERT OR IGNORE INTO catalog_dirty VALUES(new.rowid); END;
        CREATE TRIGGER catalog_remove AFTER DELETE ON chunks WHEN old.chunk_index=0 OR old.source_type LIKE 'mail%'
          BEGIN INSERT OR IGNORE INTO catalog_dirty VALUES(old.rowid); END;`);
    }
    // One migration, in the refresh transaction. Reconcile only the derived
    // directory. Never delete chunks, change files or rebuild the body index.
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='catalog_change_v2'").get()) {
      db.exec(`DROP TRIGGER IF EXISTS catalog_change;
        CREATE TRIGGER catalog_change_v2 AFTER UPDATE ON chunks
          WHEN old.chunk_index=0 OR new.chunk_index=0 OR old.source_type LIKE 'mail%' OR new.source_type LIKE 'mail%'
          BEGIN INSERT INTO catalog_dirty(id) VALUES(old.rowid),(new.rowid) ON CONFLICT(id) DO NOTHING; END;
        INSERT OR IGNORE INTO catalog_dirty
          SELECT a.rowid FROM catalog_fts a LEFT JOIN chunks c ON c.rowid=a.rowid
          WHERE c.id IS NULL OR (c.chunk_index<>0 AND c.source_type NOT LIKE 'mail%');
        INSERT OR IGNORE INTO catalog_dirty
          SELECT c.rowid FROM chunks c WHERE (c.chunk_index=0 OR c.source_type LIKE 'mail%')
          AND NOT EXISTS (SELECT 1 FROM catalog_fts a WHERE a.rowid=c.rowid);`);
    }
    // A copy can have the only meaningful filename. Refresh the canonical
    // posting when a copy changes, even if no full-text chunk was inserted.
    db.exec(`CREATE TABLE IF NOT EXISTS catalog_alias(path TEXT PRIMARY KEY,sha TEXT);
      CREATE TEMP TABLE changed_alias AS
        SELECT path,content_sha AS sha FROM library_files WHERE status='dup'
        EXCEPT SELECT path,sha FROM catalog_alias;
      INSERT INTO changed_alias SELECT path,sha FROM catalog_alias
        EXCEPT SELECT path,content_sha FROM library_files WHERE status='dup';
      INSERT OR IGNORE INTO catalog_dirty
        SELECT c.rowid FROM changed_alias a JOIN library_files f ON f.content_sha=a.sha
        JOIN chunks c ON c.source_path=f.path WHERE f.status='ok' AND c.chunk_index=0;
      DELETE FROM catalog_alias WHERE path IN (SELECT path FROM changed_alias);
      INSERT INTO catalog_alias SELECT path,content_sha FROM library_files
        WHERE status='dup' AND path IN (SELECT path FROM changed_alias);
      DROP TABLE changed_alias;`);
    const aliases=db.prepare(`SELECT d.path,d.source_type FROM library_files f JOIN library_files d
      ON d.content_sha=f.content_sha WHERE f.path=? AND f.content_sha<>'' AND d.status='dup'`);
    const put=db.prepare('INSERT OR REPLACE INTO catalog_fts(rowid,title,location,project,sender,body,kind) VALUES(?,?,?,?,?,?,?)');
    const del=db.prepare('DELETE FROM catalog_fts WHERE rowid=?');
    for (const r of db.prepare(`SELECT d.id AS rid,c.chunk_index,c.title,c.source_path,c.project,c.source_type,c.meta_json,c.text
      FROM catalog_dirty d LEFT JOIN chunks c ON c.rowid=d.id`).iterate()) {
      if (!r.source_type || (r.chunk_index!==0 && !r.source_type.startsWith('mail'))) { del.run(r.rid); continue; }
      const mail=r.source_type.startsWith('mail');
      const meta=mail ? JSON.parse(r.meta_json||'{}') : {};
      const copies=aliases.all(r.source_path);
      const kind=r.source_type.replaceAll('_','')+(mail?' correspondence':'')+(meta.hasAttachment?' attached':'')+
        copies.map(c=>' '+c.source_type.replaceAll('_','')).join('');
      put.run(r.rid,buildFtsText(r.title),buildFtsText([r.source_path,...copies.map(c=>c.path)].join(' ')),r.project,
        buildFtsText([meta.sender,meta.address].join(' ')),mail?buildFtsText(r.text):'',kind);
    }
    db.exec('DELETE FROM catalog_dirty; COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}
