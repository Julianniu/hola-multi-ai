// chat.json is the only authoritative conversation record. Temporary files are never read back.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const tempName = /^\.hola-chat-(\d{1,10})-[0-9a-f]{32}\.tmp$/;
const generatedId = /^\d{8}-\d{6}-[0-9a-f]{4}$/;
const errorCode = (err) => ['EACCES','EPERM','EIO','ENOSPC','EDQUOT','EMFILE','ENFILE','ENOTDIR','ENOENT','EISDIR','EROFS','EBUSY','EXDEV','EEXIST','ENOSYS','ENOTSUP','EINVAL','INVALID_JSON','INVALID_RECORD'].includes(err?.code) ? err.code : 'IO_ERROR';
function report(action, id, err) {
  const tag = generatedId.test(id) ? id : crypto.createHash('sha256').update(id).digest('hex').slice(0, 12);
  console.error(action, 'chat#' + tag, errorCode(err));
}
function read(file) {
  const raw = fs.readFileSync(file, 'utf8');
  let data;
  try { data = JSON.parse(raw); } catch { throw Object.assign(new Error('Invalid conversation JSON'), { code: 'INVALID_JSON' }); }
  if (!Array.isArray(data?.messages) || (data.folder != null && typeof data.folder !== 'string') || data.messages.some(m => !m || typeof m !== 'object' || Array.isArray(m))) {
    throw Object.assign(new Error('Invalid conversation record'), { code: 'INVALID_RECORD' });
  }
  return data;
}
function write(file, data, id) {
  const raw = JSON.stringify(data);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.hola-chat-${process.pid}-${crypto.randomBytes(16).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, 'wx', 0o600);
  let renamed = false;
  try {
    try { fs.writeFileSync(fd, raw, 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) {
      try { fs.unlinkSync(tmp); } catch (err) { if (err.code !== 'ENOENT') report('清理对话临时文件失败', id, err); }
    }
  }
  // A rename that succeeded is already visible. On platforms supporting directory fsync, also persist its entry.
  if (process.platform !== 'win32') {
    try {
      const d = fs.openSync(dir, 'r');
      try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
    } catch (err) { if (!['EINVAL', 'ENOTSUP', 'ENOSYS'].includes(err.code)) report('对话目录同步失败', id, err); }
  }
}
// A forced exit can leave a private temp file. Never touch a live writer (even one sharing this workspace).
function discardOrphans(dir, id) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (err) { if (!['ENOENT','ENOTDIR'].includes(err.code)) report('检查对话临时文件失败', id, err); return false; }
  let known = false;
  for (const entry of entries) {
    if (['chat.json', 'chat.json.bak', '聊天记录.md', 'memory-layout-v1.json'].includes(entry.name)) known = true;
    const match = entry.isFile() && tempName.exec(entry.name);
    if (!match) continue;
    known = true;
    try { process.kill(Number(match[1]), 0); continue; } catch (err) { if (err.code !== 'ESRCH') continue; }
    try { fs.unlinkSync(path.join(dir, entry.name)); } catch (err) { if (err.code !== 'ENOENT') report('清理对话临时文件失败', id, err); }
  }
  return known;
}
module.exports = { read, write, discardOrphans, report, errorCode, generatedId };
