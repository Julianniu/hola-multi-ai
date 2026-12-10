// Per-conversation memory storage, independent of provider and working directory.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { MEMORY_NAME } = require('../core');
const memoryDocument = require('./document');
const markerOf = (home) => path.join(home, '.hola', 'memory-layout-v1.json');

function snapshot(home) { return memoryDocument.publicView(memoryDocument.read(path.join(home, MEMORY_NAME))); }
function write(home, text, options) {
  return memoryDocument.write(path.join(home, MEMORY_NAME), text, { ...options, historyDir: path.join(home, '.hola', 'memory-history') });
}
function folderKey(dir) {
  let abs;
  try { abs = fs.realpathSync(dir); } catch (_) { abs = path.resolve(dir); }
  return process.platform === 'win32' || process.platform === 'darwin' ? abs.toLowerCase() : abs;
}
// Old custom-folder chats stored memory next to deliverables. Import only unique, registered owners.
// Originals stay on disk and the private marker prevents a second import after restart or an ambiguous owner disappearing.
function migrateFolderMemories(convs, homeDir, rt, inventoryComplete = true) {
  const folders = new Map();
  for (const c of convs.values()) if (c.folder) {
    const key = folderKey(c.folder);
    folders.set(key, (folders.get(key) || 0) + 1);
  }
  for (const c of convs.values()) {
    if (c.memoryStorage === 1 || !c.folder || c.kind === 'code' || c.kind === 'canvas') continue;
    const marker = markerOf(homeDir(c));
    try {
      const prior = memoryDocument.read(marker);
      let markerRevision = prior.memoryRevision;
      const saved = prior.exists ? JSON.parse(prior.memory) : null;
      if (saved && saved.status !== 'importing') {
        if (saved.status === 'ambiguous') rt(c).memoryImport = 'ambiguous';
        continue;
      }
      // An unreadable record may own the same folder. Defer this import until a complete startup inventory.
      if (!inventoryComplete || !fs.existsSync(c.folder)) { rt(c).memoryImport = 'unavailable'; continue; }
      const legacy = path.join(c.folder, MEMORY_NAME);
      let status = 'absent', revision = null;
      let stat;
      try { stat = fs.lstatSync(legacy); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (stat) {
        if (folders.get(folderKey(c.folder)) !== 1 || !stat.isFile()) status = 'ambiguous';
        else {
          const old = memoryDocument.read(legacy);
          const local = snapshot(homeDir(c));
          // A durable intent makes an interrupted import idempotent even if an editor changes the
          // private copy before our next startup. Never replay over that newer document.
          if (saved && (saved.folder !== c.folder || saved.revision !== old.memoryRevision ||
              (local.memoryRevision !== saved.base && local.memory !== old.memory))) {
            status = 'ambiguous';
          } else {
            if (!saved) {
              const preparing = memoryDocument.write(marker, JSON.stringify({status:'importing', folder:c.folder, revision:old.memoryRevision, base:local.memoryRevision}), { expectedRevision: markerRevision });
              if (preparing.conflict) continue;
              markerRevision = preparing.memoryRevision;
            }
            const imported = write(homeDir(c), old.memory, { actor:'migration', expectedRevision:local.memoryRevision });
            status = imported.conflict ? 'ambiguous' : 'imported';
            revision = old.memoryRevision;
          }
        }
      }
      memoryDocument.write(marker, JSON.stringify({ status, revision, folder: c.folder }), { expectedRevision: markerRevision });
      if (status === 'ambiguous') rt(c).memoryImport = 'ambiguous';
    } catch (e) {
      rt(c).memoryImport = 'unavailable';
      console.error('[memory] legacy memory import failed:', c.id, e.code || e.message);
    }
  }
}

// When deleting a conversation, delete a legacy original only if its recorded identity and
// contents are unchanged. Unknown or edited files and data in shared workspaces belong to the user.
function cleanupLegacy(c, convs, homeDir) {
  if (!c.folder || c.kind === 'code' || c.kind === 'canvas') return;
  function shared(dir) { return [...convs.values()].some(x => x !== c && x.folder && folderKey(x.folder) === folderKey(dir)); }
  let legacy;
  try {
    const marker = memoryDocument.read(markerOf(homeDir(c)));
    legacy = marker.exists ? JSON.parse(marker.memory) : null;
  } catch (_) { return false; } // Unknown ownership. Still let the caller remove the private conversation directory.
  if (legacy?.status === 'ambiguous') return;
  if (legacy?.status === 'imported' && legacy.folder === c.folder && !shared(c.folder)) {
    const original = path.join(c.folder, MEMORY_NAME);
    if (memoryDocument.read(original).memoryRevision === legacy.revision) fs.unlinkSync(original);
  }
  return !shared(c.folder);
}

module.exports = { snapshot, write, migrateFolderMemories, cleanupLegacy };
