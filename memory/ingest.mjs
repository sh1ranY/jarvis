import fs from 'node:fs';
import path from 'node:path';
import {openMemoryDb} from './db.mjs';
import {ensureLibrarySchema, syncFiles} from './library.mjs';
import {refreshCatalog} from './catalog.mjs';
import {beforeMoves, afterMoves} from './wiki/moved-files.mjs';
import {checkPathBlacklist} from './security.mjs';

// The host supplies a health snapshot. No localhost probes or device connections.
async function talking(health) {
  try {
    const {sessions} = await health();
    return sessions?.some(s => s.state !== 'standby' &&
      !(s.state === 'listening' && s.busy === false)) || false;
  } catch {
    return false;
  }
}

/** 返回 idle()：没人说话就立刻放行，有人说话就等到说完。每 3 秒最多查一次。 */
export function idleGate(health = () => ({sessions: []}), cacheMs = 3000, retryMs = 3000) {
  let checkedAt = 0;
  return async function idle() {
    while (Date.now() - checkedAt >= cacheMs) {
      if (!(await talking(health))) {
        checkedAt = Date.now();
        return;
      }
      await new Promise((r) => setTimeout(r, retryMs));
    }
  };
}


// Only index explicitly selected local documents. Keep the working copy separate.
export async function runIngestion({dataDir, roots, idle = idleGate(), coursesOnly = false, log, textReady} = {}) {
  if (!dataDir || !roots?.length) throw new TypeError('Explicit input and scratch folders required');
  const allowed = ['course_doc', 'project_doc', 'documents', 'obsidian'];
  for (const {root, type} of roots) {
    if (!allowed.includes(type) || !path.isAbsolute(root) || root !== path.resolve(root) ||
        root === path.parse(root).root || checkPathBlacklist(root + '/').blocked ||
        !fs.lstatSync(root).isDirectory() || checkPathBlacklist(fs.realpathSync(root) + '/').blocked)
      throw new TypeError('Expected a local document directory');
  }
  fs.mkdirSync(dataDir,{recursive:true,mode:0o700});
  const scratch=fs.realpathSync(dataDir);
  for (const {root} of roots) {
    const input=fs.realpathSync(root);
    if (input===scratch || input.startsWith(scratch+path.sep) || scratch.startsWith(input+path.sep))
      throw new TypeError('Keep the index separate from source files');
  }
  const selected=coursesOnly ? roots.filter(r=>['course_doc','obsidian'].includes(r.type)) : roots;
  const {db}=openMemoryDb(scratch);
  try {
    ensureLibrarySchema(db);
    const pending=beforeMoves(db,scratch);
    const files=await syncFiles({db,corpusDir:path.join(scratch,'corpus'),log,idle,roots:selected.map(r=>({...r,col:r.type})),partial:coursesOnly});
    if (pending?.length) {
      const moves=afterMoves(db,scratch,pending);
      if (moves.refs) files.relinked=moves;
    }
    refreshCatalog(db);
    if (coursesOnly && files.changed+files.removed>0) await textReady?.({changed:files.changed,removed:files.removed});
    return {files};
  } finally {
    db.close();
  }
}
