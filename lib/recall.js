// 长期记忆的索引（2026-11-07，老板："储存和索引两层"，选了内置小模型）：
// 储存 = 聊天记录本身（chat.json，一条不删）；索引 = 本机小模型（bert.js，bge-small-zh）给每条消息算的向量，存在 hola.db。
// 每次干活前，Hola 拿老板这次的话去索引里找"意思相近"的旧记录（再加上字面上的重合），把最相关的几条连出处一起附给队友——
// 不用读完整个记忆，也不用指望队友想起来去翻。全程在这台电脑上：不联网（模型只下载一次）、不花钱、不用填 Key。
// 模型约 96 MB，不放进程序更新包：第一次用时从魔搭社区下载到数据文件夹（核对 sha256），下载不了就只用关键词。
// 算向量放在后台线程（recall-worker.js），几个线程共用一份权重；闲 10 分钟就关掉省内存。
// 开会的几个阶段（独立作答 / 讨论 / 结论 / 拍板后执行）不加，那几段提示词锁死了；模型没准备好时提示词和以前一字不差
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR, DEMO, T, broadcast, settings, saveSettings, wick } = require('./core');
const db = require('./db');

const MODEL = {
  name: 'bge-small-zh-v1.5',
  dir: process.env.HOLA_RECALL_MODEL_DIR || path.join(DATA_DIR, 'models', 'bge-small-zh-v1.5'),
  files: [
    { name: 'config.json', size: 776, sha: '3853a7979202c348751b753e36f579c41d8da7d36af617d3d907e1fc9b441f2a' },
    { name: 'vocab.txt', size: 109540, sha: '45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c' },
    { name: 'model.safetensors', size: 95827648, sha: '354763b9b1357bc9c44f62c6be2276321081ed2567773608c0d0785b61d5a026' },
  ],
};
// 国内优先魔搭；hf-mirror / Hugging Face 兜底（国内一般打不开）
const BASES = process.env.HOLA_RECALL_BASE ? [process.env.HOLA_RECALL_BASE]
  : ['https://www.modelscope.cn/models/BAAI/bge-small-zh-v1.5/resolve/master', 'https://hf-mirror.com/BAAI/bge-small-zh-v1.5/resolve/main', 'https://huggingface.co/BAAI/bge-small-zh-v1.5/resolve/main'];
// 测试用：不下载、不跑模型，用"字的两两组合"凑一个假向量（意思不懂，但同样的字能对上）
const FAKE = !!process.env.HOLA_RECALL_FAKE;
const DIM = 512;
// bge 官方建议：短问题找长段落时，问题前面加这句（实测见 WICK_PLAN §20）
const QPREFIX = '为这个句子生成表示以用于检索相关文章：';
const FLOOR = Number(process.env.HOLA_RECALL_FLOOR) || 0.5; // 低于这个分就不算相关（用老板的真实聊天定的，见 WICK_PLAN §20）
const TOP = 5, MAX_CHARS = 1400;
// 哪些回合附上找回来的旧记录：干活的回合（不含开会的几个阶段和后台整理）
const RECALL_TURNS = new Set(['main', 'mention', 'handoff', 'replan', 'route', 'fix', 'routine', 'canvas', 'all']);

// ---------------------------------------------------------------- 状态（设置页显示）
const st = { status: 'off', error: '', got: 0, size: MODEL.files.reduce((s, f) => s + f.size, 0), done: 0, total: 0 };
let lastSent = 0;
function pub() { return { on: enabled(), status: st.status, error: st.error, got: st.got, size: st.size, done: st.done, total: st.total, chunks: chunkCount(), model: MODEL.name, fake: FAKE, auto: AUTO }; }
// 模型还没准备好时不碰数据库（不为了显示一个 0 去建 hola.db）
function chunkCount() { if (st.status !== 'ready' && st.status !== 'indexing') return 0; try { return db.vecConvs().reduce((s, r) => s + r.n, 0); } catch (_) { return 0; } }
function tell(force) {
  const now = Date.now();
  if (!force && now - lastSent < 800) return;
  lastSent = now;
  broadcast({ type: 'recall', recall: pub() });
}
function set(status, extra) { Object.assign(st, { status, ...(extra || {}) }); tell(true); }

// 老板在设置里能关掉（settings.recall = 'off'）；wick.recall 是给评测 A/B 用的总开关
const enabled = () => wick('recall') && settings.recall !== 'off';
const haveModel = () => FAKE || MODEL.files.every((f) => { try { return fs.statSync(path.join(MODEL.dir, f.name)).size === f.size; } catch (_) { return false; } });
const ready = () => enabled() && (st.status === 'ready' || st.status === 'indexing');
// 自动下载模型只在桌面版里（无感）；压缩包版、测试、演示要在设置里点"下载模型"（HOLA_RECALL_BASE = 测试用的本地下载地址）
const AUTO = !!(process.versions.electron && !DEMO) || !!process.env.HOLA_RECALL_BASE;

// ---------------------------------------------------------------- 下载模型（.part → 核对 sha256 → 改名）
let dl = null;
async function download() {
  if (dl || FAKE || haveModel()) return;
  const ctrl = new AbortController();
  dl = ctrl;
  fs.mkdirSync(MODEL.dir, { recursive: true });
  let base = 0;
  set('downloading', { got: 0, error: '' });
  try {
    for (const f of MODEL.files) {
      const dest = path.join(MODEL.dir, f.name);
      if (fs.existsSync(dest) && fs.statSync(dest).size === f.size) { base += f.size; st.got = base; continue; }
      let ok = false, why = '';
      for (const b of BASES) {
        if (ctrl.signal.aborted) throw new Error('cancelled');
        try { await fetchFile(`${b}/${f.name}`, dest, f, ctrl.signal, (n) => { st.got = base + n; tell(); }); ok = true; break; }
        catch (e) { if (ctrl.signal.aborted) throw new Error('cancelled'); why = e.message; }
      }
      if (!ok) throw new Error(why || 'download failed');
      base += f.size;
    }
    dl = null;
    st.got = st.size;
    start();
  } catch (e) {
    dl = null;
    set(e.message === 'cancelled' ? 'missing' : 'error', { error: e.message === 'cancelled' ? '' : T('模型下载没成功：', 'Model download failed: ') + e.message });
  }
}
async function fetchFile(url, dest, f, signal, onBytes) {
  const r = await fetch(url, { signal, redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
  const part = dest + '.part', out = fs.openSync(part, 'w'), h = crypto.createHash('sha256');
  let n = 0;
  try {
    for await (const chunk of r.body) {
      const b = Buffer.from(chunk);
      fs.writeSync(out, b); h.update(b); n += b.length; onBytes(n);
      if (n > f.size) throw new Error('file too big');
    }
  } finally { fs.closeSync(out); }
  if (n !== f.size || h.digest('hex') !== f.sha) { try { fs.rmSync(part, { force: true }); } catch (_) {} throw new Error(T('文件核对不上', 'checksum mismatch') + ' (' + f.name + ')'); }
  fs.renameSync(part, dest);
}
function cancel() { if (dl) dl.abort(); }

// ---------------------------------------------------------------- 后台线程（几个线程共用一份权重）
let shared = null, pool = [], queue = [], idleT = null, seq = 0;
const WORKERS = Math.max(1, Math.min(3, (os.cpus() || []).length - 2));
function loadShared() {
  if (shared) return shared;
  const file = path.join(MODEL.dir, 'model.safetensors');
  const size = fs.statSync(file).size;
  const sab = new SharedArrayBuffer(size), u8 = new Uint8Array(sab);
  const fd = fs.openSync(file, 'r');
  try { for (let at = 0; at < size;) { const n = fs.readSync(fd, u8, at, Math.min(16 << 20, size - at), at); if (!n) break; at += n; } } finally { fs.closeSync(fd); }
  shared = { weights: sab, vocab: fs.readFileSync(path.join(MODEL.dir, 'vocab.txt'), 'utf8'), config: JSON.parse(fs.readFileSync(path.join(MODEL.dir, 'config.json'), 'utf8')) };
  return shared;
}
function spawnWorker() {
  const { Worker } = require('worker_threads');
  const w = new Worker(path.join(__dirname, 'recall-worker.js'), { workerData: loadShared() });
  const slot = { w, job: null };
  w.on('message', (msg) => {
    const j = slot.job; slot.job = null;
    if (j) { if (msg.error) j.reject(new Error(msg.error)); else j.resolve(msg.vecs.map((v) => (v instanceof Float32Array ? v : new Float32Array(v)))); }
    pumpQ();
  });
  w.on('error', (e) => { const j = slot.job; slot.job = null; if (j) j.reject(e); pool = pool.filter((x) => x !== slot); pumpQ(); });
  w.unref();
  pool.push(slot);
  return slot;
}
function pumpQ() {
  clearTimeout(idleT);
  while (queue.length) {
    let slot = pool.find((s) => !s.job);
    if (!slot && pool.length < (queue.some((q) => q.urgent) ? WORKERS + 1 : WORKERS)) { try { slot = spawnWorker(); } catch (e) { const j = queue.shift(); j.reject(e); continue; } }
    if (!slot) break;
    const j = queue.shift();
    slot.job = j;
    slot.w.postMessage({ id: j.id, texts: j.texts, max: j.max });
  }
  if (!queue.length && pool.every((s) => !s.job)) { idleT = setTimeout(unload, 10 * 60 * 1000); if (idleT.unref) idleT.unref(); }
}
function unload() { for (const s of pool) { try { s.w.terminate(); } catch (_) {} } pool = []; shared = null; }
// texts → 单位向量；urgent = 老板正等着（找回旧记录），插到队伍最前面
function embed(texts, opts = {}) {
  if (FAKE) return Promise.resolve(texts.map(fakeVec));
  return new Promise((resolve, reject) => {
    const j = { id: ++seq, texts, max: opts.max || 256, urgent: !!opts.urgent, resolve, reject };
    if (j.urgent) queue.unshift(j); else queue.push(j);
    pumpQ();
  });
}
function fakeVec(t) {
  const v = new Float32Array(DIM);
  for (const g of grams(t)) { const h = crypto.createHash('md5').update(g).digest(); v[h.readUInt16LE(0) % DIM] += 1; }
  let n = 0; for (let k = 0; k < DIM; k++) n += v[k] * v[k]; n = Math.sqrt(n) || 1;
  for (let k = 0; k < DIM; k++) v[k] /= n;
  return v;
}
// 字面上的重合：两两相邻的字（中文按字、英文按词）
function grams(t) {
  const s = String(t || '').toLowerCase().replace(QPREFIX, '');
  const toks = s.match(/[\p{Script=Han}]|[a-z0-9]+/gu) || [];
  const out = new Set();
  for (let i = 0; i < toks.length; i++) { if (/^[a-z0-9]{2,}$/.test(toks[i])) out.add(toks[i]); if (i + 1 < toks.length) out.add(toks[i] + toks[i + 1]); }
  return out;
}

// ---------------------------------------------------------------- 切段：一条消息切成几段（每段不超过约 240 字）
const ACK = /^(hi|hello|ok|okay|好|好的|好滴|好嘞|行|可以|收到|知道了|明白|了解|谢谢|感谢|辛苦了|嗯|嗯嗯|哦|对|是的|没事|没问题|👍|🙏|👌)$/i;
function chunksOf(m) {
  if (!db.visible(m)) return [];
  let t = String(m.text || '').replace(/\s+/g, ' ').trim();
  const att = (m.attachments || []).map((a) => a.name || a.path || '').filter(Boolean);
  if (att.length) t += (t ? ' ' : '') + '（附件：' + att.join('，') + '）';
  const bare = t.replace(/[\s!！。.?？~～,，、…]+/g, '');
  if (!bare || (bare.length <= 12 && ACK.test(bare))) return [];
  t = t.slice(0, m.from === 'boss' ? 1600 : 900);
  const out = [];
  let cur = '';
  for (const s of t.split(/(?<=[。！？!?；;\n])/)) {
    if (cur && (cur + s).length > 240) { out.push(cur); cur = ''; }
    cur += s;
    while (cur.length > 240) { out.push(cur.slice(0, 240)); cur = cur.slice(240); }
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean).slice(0, 8);
}
const hashOf = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
function quant(v) {
  let mx = 0; for (let k = 0; k < v.length; k++) mx = Math.max(mx, Math.abs(v[k]));
  const scale = (mx || 1) / 127, q = new Int8Array(v.length);
  for (let k = 0; k < v.length; k++) q[k] = Math.round(v[k] / scale);
  return { scale, v: q };
}

// ---------------------------------------------------------------- 建索引：新的、改过的段算一遍，没了的删掉
const busy = new Set(), dirty = new Map(), timers = new Map();
async function indexConv(c) {
  if (!ready() || !c || !c.id || c.kind === 'code') return 0;
  if (busy.has(c.id)) { dirty.set(c.id, c); return 0; }
  busy.add(c.id);
  let did = 0;
  try {
    const have = db.vecHashes(c.id); if (!have) return 0;
    const want = new Map();
    for (const m of c.messages || []) chunksOf(m).forEach((text, part) => want.set(`${m.id}:${part}`, { msg: String(m.id), part, text, hash: hashOf(text), ts: m.ts, who: m.from }));
    const del = [...have.keys()].filter((k) => !want.has(k));
    const todo = [...want.entries()].filter(([k, x]) => have.get(k) !== x.hash).map(([, x]) => x);
    for (let i = 0; i < todo.length; i += 8) {
      if (!ready()) break;
      const batch = todo.slice(i, i + 8);
      const vecs = await embed(batch.map((x) => x.text));
      db.vecWrite(c.id, batch.map((x, k) => ({ ...x, ...quant(vecs[k]) })), []);
      did += batch.length; st.done += batch.length; tell();
    }
    if (del.length) db.vecWrite(c.id, [], del);
  } catch (e) { console.error('记忆索引出错', e.message); }
  finally {
    busy.delete(c.id);
    const again = dirty.get(c.id);
    if (again) { dirty.delete(c.id); noteConv(again); }
  }
  return did;
}
// 对话一存盘就记下来，停 8 秒没新动静再补索引（队友边干活边存，不用每次都算）
function noteConv(c) {
  if (!c || !c.id || !enabled()) return;
  clearTimeout(timers.get(c.id));
  const t = setTimeout(() => { timers.delete(c.id); if (ready()) indexConv(c).then(() => tell(true)); }, Number(process.env.HOLA_RECALL_DEBOUNCE_MS) || 8000);
  if (t.unref) t.unref();
  timers.set(c.id, t);
}
function forget(id) { clearTimeout(timers.get(id)); timers.delete(id); dirty.delete(id); }

// 启动后：模型在就加载、补索引；不在就（桌面版、非演示）在后台下载
let list = () => [];
function start(getList) {
  if (getList) list = getList;
  if (!enabled()) { set('off'); return; }
  if (!haveModel()) { set('missing'); if (AUTO) download(); return; }
  if (!db.available()) { set('error', { error: T('这份 HolaBot 用不了本机数据库，长期记忆先关着', "This copy of HolaBot can't use the local database, so long-term memory is off") }); return; }
  if (db.vecMeta('model') !== MODEL.name + (FAKE ? '-fake' : '')) { db.vecWipe(); db.vecMeta('model', MODEL.name + (FAKE ? '-fake' : '')); }
  syncAll();
}
let syncing = false;
async function syncAll() {
  if (syncing) return;
  syncing = true;
  const convs = list().filter((c) => c && c.kind !== 'code');
  // 先数一数要算多少段（设置页显示进度）
  let total = 0;
  for (const c of convs) {
    const have = db.vecHashes(c.id) || new Map();
    for (const m of c.messages || []) chunksOf(m).forEach((text, part) => { if (have.get(`${m.id}:${part}`) !== hashOf(text)) total++; });
  }
  set(total ? 'indexing' : 'ready', { done: 0, total, error: '' });
  for (const c of convs.sort((a, b) => (b.updated || 0) - (a.updated || 0))) { if (!enabled()) break; await indexConv(c); }
  syncing = false;
  if (enabled()) set('ready', { done: st.total });
}
function setOn(on) {
  settings.recall = on ? 'on' : 'off';
  saveSettings();
  if (!on) { cancel(); unload(); set('off'); } else start();
}

// ---------------------------------------------------------------- 找回：老板这次的话 → 这个对话里最相关的几条旧记录
// 已经在提示词里的（最近的原话）不再附；分数 = 意思相近（向量）+ 字面重合（两两相邻的字）
async function search(c, query, opts = {}) {
  if (!ready() || !c) return [];
  const rows = db.vecRows(c.id);
  if (!rows.length) return [];
  const skip = opts.skip || new Set();
  let qv;
  try { [qv] = await withTimeout(embed([QPREFIX + query], { urgent: true, max: 128 }), opts.timeout || 4000); }
  catch (_) { return []; }
  const qg = grams(query);
  const best = new Map();
  for (const r of rows) {
    if (skip.has(r.msg)) continue;
    const v = new Int8Array(r.v.buffer, r.v.byteOffset, r.v.byteLength);
    let dot = 0; for (let k = 0; k < v.length; k++) dot += qv[k] * v[k];
    dot *= r.scale;
    let lex = 0;
    if (qg.size) { const tg = grams(r.text); let hit = 0; for (const g of qg) if (tg.has(g)) hit++; lex = hit / qg.size; }
    const score = dot + 0.15 * lex;
    const was = best.get(r.msg);
    if (!was || score > was.score) best.set(r.msg, { msg: r.msg, ts: r.ts, who: r.who, text: r.text, score, cos: dot, lex });
  }
  const floor = opts.floor == null ? FLOOR : opts.floor;
  return [...best.values()].filter((x) => x.score >= floor).sort((a, b) => b.score - a.score).slice(0, opts.top || TOP);
}
function withTimeout(p, ms) { return Promise.race([p, new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); if (t.unref) t.unref(); })]); }

const stamp = (ts) => { const d = new Date(ts || 0); return `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// 给这一轮准备好要附的那一段（turn.recallText）；nameOf 由调用方传进来（recall 在 convs 下面一层）
async function forTurn(c, turn, nameOf) {
  if (!ready() || !turn || !RECALL_TURNS.has(turn.reason) || !c || c.kind === 'code' || c.kind === 'meeting') return '';
  const vis = (c.messages || []).filter(db.visible);
  const win = c.kind && wick('leanContext') ? 10 : 50;
  if (vis.length <= win) return '';
  const boss = [...vis].reverse().find((m) => m.from === 'boss' && String(m.text || '').trim());
  // 定时任务那一轮没有老板新说的话：按任务本身要做的事去找（2026-11-08 邮箱早间检查附上的是不相关的问卷旧事）
  const q = turn.reason === 'routine' && turn.guide ? String(turn.guide).trim() : boss ? String(boss.text).trim() : String(turn.text || '').trim();
  if ([...q.replace(/\s/g, '')].length < 4) return '';
  const skip = new Set(vis.slice(-win).map((m) => String(m.id)));
  const hits = await search(c, q.slice(0, 300), { skip });
  if (!hits.length) return '';
  const lines = [];
  let len = 0;
  for (const h of hits.sort((a, b) => (a.ts || 0) - (b.ts || 0))) {
    const line = `- ${stamp(h.ts)} ${nameOf ? nameOf(h.who) : h.who}：${h.text.length > 220 ? h.text.slice(0, 220) + '…' : h.text}`;
    if (len + line.length > MAX_CHARS) break;
    lines.push(line); len += line.length;
  }
  return lines.length ? `\n\n【这个对话较早的相关记录（Hola 按老板这次说的话自动找出来的，只供参考，可能不全；要细节就翻完整记录）】\n${lines.join('\n')}` : '';
}

module.exports = { MODEL, QPREFIX, enabled, ready, haveModel, pub, start, setOn, download, cancel, noteConv, forget, indexConv, syncAll, search, forTurn, embed, chunksOf, unload };
