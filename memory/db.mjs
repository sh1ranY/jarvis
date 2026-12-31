import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildFtsText } from './chunker.mjs';

export function resolveDataDir(customDir) {
  if (!customDir) throw new TypeError('Provide an explicit scratch directory');
  return path.resolve(customDir);
}

export function openMemoryDb(customDir) {
  const dataDir = resolveDataDir(customDir);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'corpus'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'qmd'), { recursive: true });

  const dbPath = path.join(dataDir, 'memory.db');
  const db = new DatabaseSync(dbPath);
  initialiseSchema(db);

  return { db, dataDir, dbPath };
}

export function initialiseSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 15000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS chunks (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_path TEXT NOT NULL,
      corpus_file TEXT NOT NULL DEFAULT '',
      project TEXT NOT NULL DEFAULT 'General',
      title TEXT NOT NULL DEFAULT '',
      heading_path TEXT NOT NULL DEFAULT '',
      speaker TEXT NOT NULL CHECK (speaker IN ('owner', 'ai', 'other')),
      speaker_label TEXT NOT NULL DEFAULT '',
      timestamp TEXT NOT NULL DEFAULT '',
      timestamp_ms INTEGER NOT NULL DEFAULT 0,
      chunk_index INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL,
      fts_text TEXT NOT NULL,
      char_count INTEGER NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      ingested_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_speaker ON chunks(speaker);
    CREATE INDEX IF NOT EXISTS idx_chunks_source_type ON chunks(source_type);
    CREATE INDEX IF NOT EXISTS idx_chunks_project ON chunks(project);
    CREATE INDEX IF NOT EXISTS idx_activity ON chunks(timestamp,source_type,speaker,chunk_index);
    CREATE TABLE IF NOT EXISTS mail_accounts(account TEXT PRIMARY KEY,address TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_mail_account ON chunks(json_extract(meta_json,'$.account'),timestamp_ms)
      WHERE source_type='mail' AND chunk_index=0;
    CREATE INDEX IF NOT EXISTS idx_mail_time ON chunks(timestamp_ms) WHERE source_type='mail' AND chunk_index=0;
    CREATE INDEX IF NOT EXISTS idx_chunks_timestamp_ms ON chunks(timestamp_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_chunks_timestamp ON chunks(timestamp);
    CREATE INDEX IF NOT EXISTS idx_chunks_corpus_file ON chunks(corpus_file);
    CREATE INDEX IF NOT EXISTS idx_chunks_source_path ON chunks(source_path);

    CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
      chunk_id UNINDEXED,
      title,
      heading_path,
      project,
      speaker UNINDEXED,
      fts_text,
      tokenize='unicode61'
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      tier TEXT NOT NULL CHECK (tier IN ('fact', 'confirmed_preference', 'ai_hypothesis', 'idea', 'decision')),
      project TEXT NOT NULL DEFAULT 'General',
      scope TEXT NOT NULL DEFAULT 'global',
      text TEXT NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      speaker TEXT NOT NULL DEFAULT 'owner' CHECK (speaker IN ('owner', 'ai', 'other')),
      source_path TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_memories_tier ON memories(tier);
    CREATE INDEX IF NOT EXISTS idx_memories_project ON memories(project);
    CREATE INDEX IF NOT EXISTS idx_memories_updated ON memories(updated_at DESC);

    CREATE TABLE IF NOT EXISTS workbench_overlay_tasks (
      id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS connector_cache (
      key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ingestion_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      total_files INTEGER NOT NULL DEFAULT 0,
      total_chunks INTEGER NOT NULL DEFAULT 0,
      qmd_docs INTEGER NOT NULL DEFAULT 0,
      qmd_embedded_chunks INTEGER NOT NULL DEFAULT 0,
      blacklist_skipped INTEGER NOT NULL DEFAULT 0,
      redactions_count INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
}

export function insertChunksBatch(db, chunks, opts = {}) {
  if (!chunks || !chunks.length) return 0;
  const skipFts = Boolean(opts.skipFts);
  // A chunk's rowid links both FTS tables. REPLACE allocates a different
  // rowid and can skip the DELETE trigger for the old catalog entry.
  const upsertChunk = db.prepare(`
    INSERT INTO chunks (
      id, doc_id, source_type, source_path, corpus_file, project, title, heading_path,
      speaker, speaker_label, timestamp, timestamp_ms, chunk_index, text, fts_text,
      char_count, meta_json, ingested_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      doc_id=excluded.doc_id, source_type=excluded.source_type, source_path=excluded.source_path,
      corpus_file=excluded.corpus_file, project=excluded.project, title=excluded.title,
      heading_path=excluded.heading_path, speaker=excluded.speaker, speaker_label=excluded.speaker_label,
      timestamp=excluded.timestamp, timestamp_ms=excluded.timestamp_ms, chunk_index=excluded.chunk_index,
      text=excluded.text, fts_text=excluded.fts_text, char_count=excluded.char_count,
      meta_json=excluded.meta_json, ingested_at=excluded.ingested_at
    RETURNING rowid AS rid
  `);
  const insFtsWithRowid = db.prepare(`
    INSERT OR REPLACE INTO chunks_fts (rowid, chunk_id, title, heading_path, project, speaker, fts_text)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('SAVEPOINT batch');
  try {
    for (const c of chunks) {
      const ftsPayload = c.fts_text || buildFtsText(`${c.title || ''} ${c.heading_path || ''} ${c.project || ''} ${c.text}`);
      const {rid} = upsertChunk.get(
        c.id,
        c.doc_id,
        c.source_type,
        c.source_path,
        c.corpus_file || '',
        c.project || 'General',
        c.title || '',
        c.heading_path || '',
        c.speaker,
        c.speaker_label || '',
        c.timestamp || '',
        c.timestamp_ms || 0,
        c.chunk_index || 0,
        c.text,
        '',
        c.char_count || c.text.length,
        c.meta_json || '{}',
        c.ingested_at || new Date().toISOString()
      );
      if (!skipFts) {
        insFtsWithRowid.run(
          rid,
          c.id,
          buildFtsText(c.title || ''),
          buildFtsText(c.heading_path || ''),
          buildFtsText(c.project || ''),
          c.speaker,
          ftsPayload
        );
      }
    }
    db.exec('RELEASE batch');
  } catch (err) {
    try { db.exec('ROLLBACK TO batch; RELEASE batch'); } catch {}
    throw err;
  }
  return chunks.length;
}

export function rebuildChunksFts(db) {
  const rows = db.prepare(`SELECT rowid, id, title, heading_path, project, speaker, text FROM chunks`).all();
  const insFts = db.prepare(`
    INSERT INTO chunks_fts (rowid, chunk_id, title, heading_path, project, speaker, fts_text)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  db.exec('SAVEPOINT batch');
  try {
    db.exec(`DELETE FROM chunks_fts;`);
    for (const r of rows) {
      insFts.run(
        r.rowid,
        r.id,
        buildFtsText(r.title || ''),
        buildFtsText(r.heading_path || ''),
        buildFtsText(r.project || ''),
        r.speaker,
        buildFtsText(`${r.title || ''} ${r.heading_path || ''} ${r.project || ''} ${r.text || ''}`)
      );
    }
    db.exec('RELEASE batch');
  } catch (err) {
    try { db.exec('ROLLBACK TO batch; RELEASE batch'); } catch {}
    throw err;
  }
  return rows.length;
}
