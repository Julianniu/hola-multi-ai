// 本机数据库（SQLite，用 Node / Electron 自带的 node:sqlite，不用另装东西），文件在数据文件夹的 hola.db。
// 现在只放"搜索所有对话"的索引：对话本身照旧存在各自的 chat.json 里，索引随时能从它们重建——
// 数据库坏了、丢了，删掉重建就行，不会丢任何聊天。
// 删除就是删除：对话删了，索引里它的内容也立刻擦掉（secure_delete + FTS5 secure-delete，不留在文件里）。
// 没有 node:sqlite（压缩包版用的老 Node、很老的桌面外壳）或 HOLA_NO_SQLITE=1 时整块关掉，其他功能照常
'use strict';
const fs = require('fs');
const crypto = require('node:crypto');
const path = require('path');
const { DATA_DIR } = require('./core');

let sqlite = null;
if (!process.env.HOLA_NO_SQLITE) { try { sqlite = require('node:sqlite'); } catch (_) {} }
const FILE = path.join(DATA_DIR, 'hola.db');
const VERSION = 2; // 改了收录规则就加一：旧索引整个删掉重建
let db = null, failed = false;

// ---------------------------------------------------------------- 打开 / 建表（坏了就删掉重建一次）
function schema(d) {
  d.exec(`PRAGMA secure_delete = ON; PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = OFF;
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY, conv TEXT NOT NULL, msg TEXT NOT NULL, ts INTEGER, who TEXT, text TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS msgs_conv ON msgs(conv);
    CREATE TABLE IF NOT EXISTS indexed (conv TEXT PRIMARY KEY, sig TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS msg_fts USING fts5(text, content='msgs', content_rowid='id', tokenize='trigram');
    CREATE TRIGGER IF NOT EXISTS msgs_ai AFTER INSERT ON msgs BEGIN INSERT INTO msg_fts(rowid, text) VALUES (new.id, new.text); END;
    CREATE TRIGGER IF NOT EXISTS msgs_ad AFTER DELETE ON msgs BEGIN INSERT INTO msg_fts(msg_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
    INSERT INTO msg_fts(msg_fts, rank) VALUES ('secure-delete', 1);`);
  const v = d.prepare('SELECT v FROM meta WHERE k = ?').get('version');
  if (!v) d.prepare('INSERT INTO meta (k, v) VALUES (?, ?)').run('version', String(VERSION));
  else if (+v.v !== VERSION) throw new Error('version ' + v.v);
}
function wipeFiles() { for (const x of ['', '-journal', '-wal', '-shm']) { try { fs.rmSync(FILE + x, { force: true }); } catch (_) {} } }
function open() {
  if (db || failed || !sqlite) return db;
  for (let i = 0; i < 2 && !db; i++) {
    let d = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      d = new sqlite.DatabaseSync(FILE);
      schema(d);
      d.prepare('SELECT count(*) n FROM msg_fts').get();
      db = d;
    } catch (e) {
      try { if (d) d.close(); } catch (_) {}
      if (i === 0) { console.error('本机数据库打不开，删掉重建：', e.message); wipeFiles(); }
      else { console.error('本机数据库不可用，搜索先关掉：', e.message); failed = true; }
    }
  }
  return db;
}
const available = () => !!open();
function close() { try { if (db) db.close(); } catch (_) {} db = null; }

// ---------------------------------------------------------------- 搜索索引：每个对话里看得见的消息
const SKIP_REASON = new Set(['memory', 'skill', 'describe']);
// 系统的小字（已开工、分隔线、事项卡片）不进索引：搜出来都是噪音
const visible = (m) => m && m.from !== 'system' && m.status !== 'running' && !SKIP_REASON.has(m.reason) && (m.text || (m.attachments || []).length);
const rowText = (m) => (String(m.text || '') + ((m.attachments || []).length ? '\n' + m.attachments.map((a) => a.name || '').join(' ') : '')).slice(0, 20000);
function sigOf(c) {
  // Length and the last ID do not change when an earlier message is corrected in place.
  const h = crypto.createHash('sha256');
  for (const m of c.messages || []) if (visible(m)) h.update(JSON.stringify([m.id, m.ts, m.from, rowText(m)]) + '\n');
  return h.digest('hex');
}
// 删掉的对话：记住编号，之后谁再拿着它的内容来写索引都不收（对话编号不会重用，记着不放）。
// 5.9.2 以前，启动后那一遍"对账"（syncAll）和后台算记忆向量（recall.js）手里拿的是开始时的对话名单：
// 还没轮到、对话先被删了，它的内容就又被写回数据库——搜索时看不到（搜索只给还在的对话），原话却留在 hola.db 里，要到下次启动才清掉
const gone = new Set();
function indexConv(c) {
  const d = open(); if (!d || !c || !c.id || gone.has(c.id)) return;
  const sig = sigOf(c);
  const was = d.prepare('SELECT sig FROM indexed WHERE conv = ?').get(c.id);
  if (was && was.sig === sig) return;
  const ins = d.prepare('INSERT INTO msgs (conv, msg, ts, who, text) VALUES (?, ?, ?, ?, ?)');
  d.exec('BEGIN');
  try {
    d.prepare('DELETE FROM msgs WHERE conv = ?').run(c.id);
    for (const m of c.messages || []) if (visible(m)) ins.run(c.id, String(m.id), Number(m.ts) || 0, String(m.from || ''), rowText(m));
    d.prepare('INSERT INTO indexed (conv, sig) VALUES (?, ?) ON CONFLICT(conv) DO UPDATE SET sig = excluded.sig').run(c.id, sig);
    d.exec('COMMIT');
  } catch (e) { try { d.exec('ROLLBACK'); } catch (_) {} console.error('搜索索引更新失败', e.message); }
}
// 对话一存盘就记下来，停 2 秒没新改动再更新索引（队友边干活边存，不用每次都重建）
const pend = new Map();
function noteConv(c) {
  if (!sqlite || failed || !c || !c.id || gone.has(c.id)) return;
  const was = pend.get(c.id); if (was) clearTimeout(was.t);
  const t = setTimeout(() => { pend.delete(c.id); indexConv(c); }, 2000);
  if (t.unref) t.unref();
  pend.set(c.id, { t, c });
}
function dropConv(id, tries = 0) {
  const was = pend.get(id); if (was) clearTimeout(was.t); pend.delete(id);
  if (id) gone.add(id);
  const d = open(); if (!d || !id) return;
  try {
    d.exec('BEGIN');
    d.prepare('DELETE FROM msgs WHERE conv = ?').run(id);
    d.prepare('DELETE FROM indexed WHERE conv = ?').run(id);
    if (vecReady(d)) d.prepare('DELETE FROM vecs WHERE conv = ?').run(id);
    d.exec('COMMIT');
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (_) {}
    console.error('搜索索引删除失败', e.message);
    // 没删掉（数据库文件正好被别的程序占着，Windows 上杀毒软件扫到时会这样）：过一会儿再删，不能就这么留着。
    // 几次都不行的，下次启动对账时照样会清掉
    if (tries < 5) { const t = setTimeout(() => dropConv(id, tries + 1), 400 * (tries + 1)); if (t.unref) t.unref(); }
  }
}

// ---------------------------------------------------------------- 记忆的向量索引（recall.js 用本机小模型算好，这里只存取）
// 一条消息切成几段，每段一行：向量压成 int8（512 字节，scale 换回原来的大小），hash = 这段文字的指纹（文字没变就不重算）
let vecOk = false;
function vecReady(d) {
  if (vecOk) return true;
  try {
    d.exec(`CREATE TABLE IF NOT EXISTS vecs (conv TEXT NOT NULL, msg TEXT NOT NULL, part INTEGER NOT NULL, hash TEXT NOT NULL, ts INTEGER, who TEXT, text TEXT NOT NULL, scale REAL NOT NULL, v BLOB NOT NULL, PRIMARY KEY (conv, msg, part));
      CREATE TABLE IF NOT EXISTS vecmeta (k TEXT PRIMARY KEY, v TEXT);`);
    vecOk = true;
  } catch (e) { console.error('记忆索引建表失败', e.message); }
  return vecOk;
}
const vdb = () => { const d = open(); return d && vecReady(d) ? d : null; };
// Include the recorded author in the comparison so an attribution change can be reindexed.
function vecHashes(conv) {
  const d = vdb(); if (!d) return null;
  const out = new Map();
  for (const r of d.prepare('SELECT msg, part, hash, who FROM vecs WHERE conv = ?').all(conv)) out.set(r.msg + ':' + r.part, String(r.who) + '/' + r.hash);
  return out;
}
// rows = [{conv, msg, part, hash, ts, who, text, scale, v: Int8Array}]；del = 这个对话里不再需要的 "msg:part"
function vecWrite(conv, rows, del) {
  const d = vdb(); if (!d || gone.has(conv)) return;
  try {
    d.exec('BEGIN');
    const ins = d.prepare('INSERT INTO vecs (conv, msg, part, hash, ts, who, text, scale, v) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(conv, msg, part) DO UPDATE SET hash = excluded.hash, ts = excluded.ts, who = excluded.who, text = excluded.text, scale = excluded.scale, v = excluded.v');
    for (const r of rows) ins.run(conv, String(r.msg), r.part, r.hash, Number(r.ts) || 0, String(r.who || ''), String(r.text), r.scale, Buffer.from(r.v.buffer, r.v.byteOffset, r.v.byteLength));
    const rm = d.prepare('DELETE FROM vecs WHERE conv = ? AND msg = ? AND part = ?');
    for (const k of del || []) { const i = k.lastIndexOf(':'); rm.run(conv, k.slice(0, i), Number(k.slice(i + 1))); }
    d.exec('COMMIT');
  } catch (e) { try { d.exec('ROLLBACK'); } catch (_) {} console.error('记忆索引写入失败', e.message); }
}
function vecRows(conv) {
  const d = vdb(); if (!d) return [];
  return d.prepare('SELECT msg, part, ts, who, text, scale, v FROM vecs WHERE conv = ?').all(conv);
}
function vecConvs() { const d = vdb(); return d ? d.prepare('SELECT conv, count(*) n FROM vecs GROUP BY conv').all() : []; }
function vecDropConv(conv) { const d = vdb(); if (d) try { d.prepare('DELETE FROM vecs WHERE conv = ?').run(conv); } catch (_) {} }
function vecWipe() { const d = vdb(); if (d) try { d.exec('DELETE FROM vecs; DELETE FROM vecmeta;'); } catch (_) {} }
function vecMeta(k, v) {
  const d = vdb(); if (!d) return null;
  if (v === undefined) { const r = d.prepare('SELECT v FROM vecmeta WHERE k = ?').get(k); return r ? r.v : null; }
  d.prepare('INSERT INTO vecmeta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, String(v));
  return v;
}
// 这个对话里含这些词的消息 id（关键词那一路，和向量那一路合起来打分）
function convHits(conv, terms, limit = 200) {
  const d = open(); if (!d || !terms.length) return new Set();
  const like = (s) => '%' + s.replace(/[\\%_]/g, (x) => '\\' + x) + '%';
  const where = terms.map(() => "text LIKE ? ESCAPE '\\'").join(' OR ');
  try { return new Set(d.prepare(`SELECT msg FROM msgs WHERE conv = ? AND (${where}) ORDER BY ts DESC LIMIT ?`).all(conv, ...terms.map(like), limit).map((r) => r.msg)); }
  catch (_) { return new Set(); }
}
// 启动后在后台对一遍：新的、改过的补进索引，已经不在的对话从索引里删掉。分批做，不拖慢启动
function syncAll(list, done) {
  if (!open()) { if (done) done(); return; }
  const ids = new Set(list.map((c) => c.id));
  for (const r of db.prepare('SELECT conv FROM indexed').all()) if (!ids.has(r.conv)) dropConv(r.conv);
  for (const r of db.prepare('SELECT DISTINCT conv FROM msgs').all()) if (!ids.has(r.conv)) dropConv(r.conv);
  let i = 0;
  const step = () => {
    const end = Math.min(list.length, i + 20);
    for (; i < end; i++) indexConv(list[i]);
    if (i < list.length) setImmediate(step); else if (done) done();
  };
  setImmediate(step);
}
// 每个词都要出现（空格分开）；3 个字以上走索引，1–2 个字（中文常见）直接比对，最多看前 5 万条
function search(q, limit = 30) {
  const d = open(); if (!d) return null;
  // 还在等着进索引的（刚存盘不到 2 秒）先补进去：刚说的话也能马上搜到
  for (const [id, x] of [...pend]) { clearTimeout(x.t); pend.delete(id); indexConv(x.c); }
  const terms = String(q || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!terms.length) return [];
  const like = (s) => '%' + s.replace(/[\\%_]/g, (x) => '\\' + x) + '%';
  const where = terms.map(() => "text LIKE ? ESCAPE '\\'").join(' AND ');
  const long = terms.filter((t) => [...t].length >= 3);
  const sql = long.length
    ? `SELECT m.conv, m.msg, m.ts, m.who, m.text FROM msg_fts f JOIN msgs m ON m.id = f.rowid WHERE ${long.map(() => "f.text LIKE ? ESCAPE '\\'").join(' AND ')} AND ${where.replace(/text LIKE/g, 'm.text LIKE')} ORDER BY m.ts DESC LIMIT ?`
    : `SELECT conv, msg, ts, who, text FROM (SELECT * FROM msgs ORDER BY id DESC LIMIT 50000) WHERE ${where} ORDER BY ts DESC LIMIT ?`;
  const args = [...long.map(like), ...terms.map(like), Math.max(1, Math.min(100, limit | 0 || 30))];
  const rows = d.prepare(sql).all(...args);
  return rows.map((r) => {
    const low = r.text.toLowerCase(), at = Math.max(0, low.indexOf(terms[0].toLowerCase()));
    const a = Math.max(0, at - 30), b = Math.min(r.text.length, at + 70);
    return { conv: r.conv, msg: r.msg, ts: r.ts, from: r.who, snippet: (a ? '…' : '') + r.text.slice(a, b).replace(/\s+/g, ' ') + (b < r.text.length ? '…' : '') };
  });
}

module.exports = { FILE, available, close, indexConv, noteConv, dropConv, syncAll, search, visible, vecHashes, vecWrite, vecRows, vecConvs, vecDropConv, vecWipe, vecMeta, convHits };
