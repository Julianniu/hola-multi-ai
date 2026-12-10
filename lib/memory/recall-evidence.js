// Local retrieval uses the current conversation as its source of truth. Index rows are candidates.
'use strict';
const db = require('../db');

// 字面上的重合：两两相邻的字（中文按字、英文按词）
function grams(t, prefix = '') {
  const s = String(t || '').toLowerCase().replace(prefix, '');
  const toks = s.match(/[\p{Script=Han}]|[a-z0-9]+/gu) || [];
  const out = new Set();
  for (let i = 0; i < toks.length; i++) { if (/^[a-z0-9]{2,}$/.test(toks[i])) out.add(toks[i]); if (i + 1 < toks.length) out.add(toks[i] + toks[i + 1]); }
  return out;
}

// ---------------------------------------------------------------- 切段：一条消息切成几段（每段不超过约 240 字）
const ACK = /^(hi|hello|ok|okay|好|好的|好滴|好嘞|行|可以|收到|知道了|明白|了解|谢谢|感谢|辛苦了|嗯|嗯嗯|哦|对|是的|没事|没问题|👍|🙏|👌)$/i;
function chunksOf(m) {
  if (!db.visible(m) || m.forwardedTo) return [];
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
// Keep only identifiers and a fingerprint on a completed turn. A future inspector
// reconstructs the exact excerpt from the live chat, never from an old trace.
function recallSnippet(text) {
  return text.length > 220 ? text.slice(0, 220) + '…' : text;
}
function recallReceipt(conv, hit) {
  const { msg, part, who, text } = hit;
  const hash = require('node:crypto').createHash('sha256').update(JSON.stringify([conv, msg, part, who, text])).digest('hex').slice(0, 32);
  return { msg, part, who, hash };
}

function quant(v) {
  let mx = 0; for (let k = 0; k < v.length; k++) mx = Math.max(mx, Math.abs(v[k]));
  const scale = (mx || 1) / 127, q = new Int8Array(v.length);
  for (let k = 0; k < v.length; k++) q[k] = Math.round(v[k] / scale);
  return { scale, v: q };
}


function rankEvidence(messages, rows, queryVector, query, { skip = new Set(), floor, top }) {
  const byId = new Map(messages.map(m => [String(m.id), m]));
  const terms = grams(query);
  const best = new Map(), parts = new Map();
  for (const r of rows) {
    if (skip.has(r.msg)) continue;
    const m = byId.get(r.msg);
    if (!m || m.from !== r.who || !db.visible(m)) continue;
    const v = new Int8Array(r.v.buffer, r.v.byteOffset, r.v.byteLength);
    if (v.length !== queryVector.length) continue;
    let dot = 0;
    for (let k = 0; k < v.length; k++) dot += queryVector[k] * v[k];
    dot *= r.scale;
    // A lexical match can add at most 0.15.
    if (!Number.isFinite(dot) || dot + 0.15 < floor) continue;
    if (!parts.has(m.id)) parts.set(m.id, chunksOf(m));
    if (parts.get(m.id)[r.part] !== r.text) continue;
    const indexedTerms = grams(r.text);
    let overlap = 0;
    for (const term of terms) if (indexedTerms.has(term)) overlap++;
    const lex = terms.size ? overlap / terms.size : 0;
    const score = dot + 0.15 * lex;
    if (score < floor || (best.has(r.msg) && best.get(r.msg).score >= score)) continue;
    best.set(r.msg, { msg: r.msg, part: r.part, ts: m.ts, who: m.from, text: r.text, score, cos: dot, lex });
  }
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, top);
}

module.exports = { grams, chunksOf, quant, rankEvidence, recallSnippet, recallReceipt };
