// Wick · 长会话：每个"对话 × 队友"一个会话（wick sessions，默认关，A/B 通过后再开）。
// 第一轮照旧送完整提示词；之后续接同一个会话，只送"上次之后的新消息"和变了的部分（记忆、文件清单、团队说明）。
// 队友读过的文件、跑过的命令、自己的思路都留在会话里，不用每轮从零开始；也不用每轮把整段群聊重送一遍。
// 对话私有目录保存每位队友的送达记录及共用的消息修订编号。
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { wick } = require('./core');
const { homeDir, rt } = require('./convs');

const MAX_TURNS = 40;           // 续接太多轮后重开一个（会话太长，命令行自己会压缩，但压缩会丢东西）
const MAX_AGE = 24 * 3600e3;    // 隔太久重开
// 会话的上下文太大就重开（wick sessionCap，老板 2026-11-07："每次聊天都要输入 1M 的上下文，这不得爆炸了"）：
// 续接会话里每次请求都把整段历史再读一遍（读过的 PDF 图、命令输出都在里面），一轮调几次工具就是好几倍。
// 超过这个数，下一轮开一个新会话：Hola 重新送记忆 + 最近的聊天记录，小得多
const MAX_CTX = Number(process.env.HOLA_SESSION_MAX_CTX) || 200000;
const LEAN_IDLE = Number(process.env.HOLA_SESSION_IDLE_MS) || 30 * 60e3;

// A workspace folder can be shared by several conversations. Provider transcripts belong to one conversation.
const privateDir = (c) => path.join(homeDir(c), '.hola');
const file = (c) => path.join(privateDir(c), 'wick-sessions.json');
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);
function atomicWrite(target, data) {
  const tmp = target + '.' + crypto.randomUUID() + '.tmp';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try { fs.writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' }); fs.renameSync(tmp, target); }
  finally { try { fs.unlinkSync(tmp); } catch (_) {} }
}

const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
function state(c) {
  const r = rt(c);
  if (!r.wickIndex) {
    let data;
    try { data = JSON.parse(fs.readFileSync(file(c), 'utf8')); } catch (_) {}
    // Old snapshots only recorded sent IDs. They cannot distinguish missed messages from omitted history.
    r.wickIndex = data?.version === 2 && data.conversation === c.id && record(data.members) && record(data.entries) && Number.isSafeInteger(data.clock) && data.clock >= 0
      ? data : { version: 2, conversation: c.id, members: {}, entries: {}, clock: 0 };
  }
  return r.wickIndex;
}
function all(c) { return state(c).members; }
function save(c) { try { atomicWrite(file(c), JSON.stringify(state(c))); return true; } catch (_) { return false; } }

// One revision index per conversation. Receipts for different teammates share it, without storing transcript text.
function observeLine(c, id, line) {
  const st = state(c), digest = hash(line), prev = st.entries[id];
  if (Array.isArray(prev) && prev[0] === digest && Number.isSafeInteger(prev[1]) && prev[1] <= st.clock) return prev[1];
  const rev = ++st.clock;
  st.entries[id] = [digest, rev];
  return rev;
}
function observe(c, rows, render) {
  const st = state(c), revisions = new Map();
  for (const row of rows) if (row.id) revisions.set(row.id, observeLine(c, row.id, render(row)));
  for (const id of Object.keys(st.entries)) if (!revisions.has(id)) delete st.entries[id];
  return { revisions, clock: st.clock };
}

// Fingerprint only source data that can influence task context. Background UI/process updates are irrelevant.
function sourceBody(m) {
  return JSON.stringify([m.from, m.text, m.status, m.reason, m.confirmedPlan, m.handoffOmitted, m.forwardedTo, m.quote, m.attachments, m.files, m.changes,
    m.supplementOf, m.plan, m.options, m.decided, m.awaitDecision, m.review, m.reviewOf, m.verdict,
    m.outcomeUnknown, m.copiedFrom, m.handoffEvidence, m.taskRef, m.meetingRef]);
}
function contextReceipt(c, ids, fingerprint = sourceBody) {
  const wanted = new Set(ids);
  return Object.fromEntries(c.messages.filter(m => wanted.has(m.id)).map(m => [m.id, hash(fingerprint(m))]));
}
function contextValid(c, evidence, fingerprint = sourceBody) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return false;
  const ids = Object.keys(evidence);
  if (!ids.length) return true;
  const now = contextReceipt(c, ids, fingerprint);
  return ids.every(id => now[id] === evidence[id]);
}

// 换了模型、思考深度、权限、启动参数，会话就不能接着用了
const sigOf = (m) => hash(JSON.stringify([m.type, m.parser, m.model || '', m.effort || '', m.access || '', m.args || [], (m.api || {}).baseUrl || '', (m.api || {}).model || '']));
// 哪些队友能续接：三家订阅命令行 + API 队友（自己加的普通命令行队友不行）
const resumable = (m) => m.type === 'api' || ['claude-stream', 'codex-json', 'agy-json', 'codebuddy-stream'].includes(m.parser);

// 这一轮能接着用的会话；不能用就返回 null（调用方送完整提示词，开一个新的）
function current(c, m) {
  if (!wick('sessions') || !resumable(m)) return null;
  const s = all(c)[m.id];
  if (!s || s.dirty || !s.sid || s.sig !== sigOf(m) || s.turns >= MAX_TURNS || Date.now() - s.at > MAX_AGE) return null;
  if (s.receipt && (!record(s.receipt.delivered) || !Number.isSafeInteger(s.receipt.through) || s.receipt.through > state(c).clock)) return null;
  if (wick('sessionCap') && s.ctx > MAX_CTX) return null;
  // 按需读上下文：聊天模式里隔了半小时以上，多半是新的一件事，开个新会话，不再拖着上一件事读过的东西
  if (wick('leanContext') && c.kind && Date.now() - s.at > LEAN_IDLE) return null;
  return s;
}
// 开一个新会话（sid 先空着：Codex / Antigravity 的编号要等它启动后报出来；Claude / CodeBuddy 由我们指定）
function fresh(c, m) {
  if (!wick('sessions') || !resumable(m)) return null;
  const s = { sid: ['claude-stream', 'codebuddy-stream'].includes(m.parser) ? crypto.randomUUID() : '', sig: sigOf(m), hashes: {}, turns: 0, at: Date.now(), fresh: true };
  return s;
}
// Before mutating a provider session, retire its old receipt on disk. A crash now forces a fresh prompt.
function begin(c, m, s) {
  if (!s || s.fresh) return true;
  if (all(c)[m.id] !== s) return false;
  delete all(c)[m.id];
  return save(c);
}

// Called after the provider completed and, for an API teammate, its exact transcript was saved.
function commit(c, m, s, { sid, receipt = null, hashes, ctx }) {
  if (!s || !sid) return false;
  const next = { ...s, sid, ctx: ctx || s.ctx, turns: (s.turns || 0) + 1, at: Date.now(),
    hashes: hashes || {}, receipt: receipt ? { through: receipt.through, taskEvidence: { ...s.receipt?.taskEvidence, ...receipt.taskEvidence }, evidence: { ...s.receipt?.evidence, ...receipt.evidence }, delivered: { ...s.receipt?.delivered, ...receipt.delivered } } : null };
  delete next.fresh;
  all(c)[m.id] = next;
  if (save(c)) return true;
  delete all(c)[m.id];
  return false;
}
function drop(c, m) {
  if (all(c)[m.id]) { delete all(c)[m.id]; save(c); }
}

module.exports = { current, fresh, begin, commit, drop, observe, observeLine, contextReceipt, contextValid, hash, privateDir, atomicWrite, sigOf, resumable };
