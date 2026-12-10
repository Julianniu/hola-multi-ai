// The Markdown file is authoritative. Revisions work on existing files without a migration or a database.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function read(file) {
  let fd;
  let memory = '', stamp = 'missing', mode = 0o600;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd, { bigint: true });
    memory = fs.readFileSync(fd, 'utf8');
    stamp = stat.ino + '/' + stat.mtimeNs;
    mode = Number(stat.mode) & 0o777;
  } catch (err) {
    if (err.code !== 'ENOENT' || fd !== undefined) throw err;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
  const memoryRevision = crypto.createHash('sha256').update(JSON.stringify([file, stamp, memory])).digest('hex');
  return { memory, memoryRevision, mode, exists: stamp !== 'missing' };
}

function publicView(doc) { return { memory: doc.memory, memoryRevision: doc.memoryRevision }; }

// The backend is single-writer. Keep the compare and rename synchronous so another API request or
// a completed model call cannot slip between them. Re-read before rename to detect external editor changes.
function write(file, memory, options = {}) {
  const { expectedRevision, actor, historyDir } = options;
  const old = read(file);
  const conflict = (doc) => ({ ...publicView(doc), changed: false, conflict: true });
  if (expectedRevision !== undefined && expectedRevision !== old.memoryRevision) return conflict(old);
  if (old.exists && old.memory === memory) return { ...publicView(old), changed: false, conflict: false };
  const id = crypto.randomUUID();
  const tmp = path.join(path.dirname(file), '.hola-memory-' + id + '.tmp');
  let fd, created = false;
  try {
    fd = fs.openSync(tmp, 'wx', old.mode);
    created = true;
    fs.writeFileSync(fd, memory, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    if (old.memory && historyDir) {
      fs.mkdirSync(historyDir, { recursive: true });
      const suffix = actor === 'user' ? '-老板修改前' : '';
      const saved = new Date().toISOString().replace(/[:.]/g, '-') + '-' + id + suffix + '.md';
      fs.writeFileSync(path.join(historyDir, saved), old.memory, { flag: 'wx', mode: 0o600 });
    }
    const current = read(file);
    if (current.memoryRevision !== old.memoryRevision) return conflict(current);
    fs.renameSync(tmp, file);
    created = false;
    return { ...publicView(read(file)), changed: true, conflict: false };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (created) fs.unlinkSync(tmp);
  }
}

module.exports = { read, write, publicView };
