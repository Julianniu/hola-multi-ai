// A read-only projection. The persisted chat, board and files remain authoritative.
// No vector index, provider cache, model output classification or cross-chat lookup.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const VERSION = 1;
const aux = new Set(['memory', 'describe', 'skill', 'routine', 'inbox', 'report']);
const decisions = new Set(['decision', 'planchange']);
const localUser = m => m.from === 'boss' && !m.forwardedTo && !m.reviewOf;
const useful = m => m && !m.forwardedTo && !aux.has(m.reason) && !m.mirror && !m.taskRef && !m.meetingRef;
function verifiedQuote(c, message, previous, hidden) {
  const q = message.quote;
  if (!q?.id || !q.text || q.task || q.meeting || message.copiedFrom || (q.conv && q.conv !== c.id) || hidden.has(q.id)) return null;
  const src = previous.get(q.id);
  if (!useful(src) || src.status === 'running' || q.from !== src.from) return null;
  let current = String(src.text || '').trim(), limit = 1500;
  if (q.n != null) current = String((src.inbox || []).find(x => x.n === q.n)?.text || '');
  else if (q.card != null) {
    const item = (src.cards || [])[q.card];
    if (!item) return null;
    if (item.type === 'draft') current = String(item.text || '');
    else { current = String(item.title || item.text || '').trim(); limit = 600; }
  }
  // The persisted quote is a snapshot, not the authority. Never copy it into
  // a new context without rechecking its exact target and current visible text.
  if (!current || (current.length <= limit ? current : require('../convs').clip(current, limit)) !== q.text) return null;
  return { source: src.id, text: excerpt(String(q.text), 220) };
}
const textOf = m => String(m.text || '').trim() || (m.attachments || []).map(f => f.name || f.path).filter(Boolean).join('、');
function excerpt(str, max) {
  if (str.length <= max) return str;
  const half = Math.floor((max - 3) / 2);
  return str.slice(0, half) + ' … ' + str.slice(-half);
}
// Only unequivocal, short continuations in a dedicated task get linked on older records.
const continues = text => /^(?:请)?(?:继续|接着做|继续上一步|继续刚才的工作|按(?:照)?(?:刚才的方案|上一步|上面的方案)继续|continue|carry on|keep going)[。.!！\s]*$/i.test(String(text || '').replace(/^@[\w.-]+\s+/, '').trim());
function scope(c, until, hidden) {
  const rows = c.messages || [], roots = new Map(), byId = new Map(), quotes = new Map();
  let current = null, found = !until;
  for (const m of rows) {
    const q = verifiedQuote(c, m, byId, hidden);
    if (q) quotes.set(m.id, q);
    if (localUser(m) && useful(m)) {
      const ref = m.supplementOf || q?.source;
      const follow = decisions.has(m.reason) || ((!c.kind || ['task','code','canvas'].includes(c.kind)) && continues(m.text));
      current = (ref ? roots.get(ref) : follow && current) || m.id;
    }
    if (useful(m) && (localUser(m) || m.from !== 'boss' && m.from !== 'system')) {
      const owner = m.codeInputs?.length ? roots.get(m.codeInputs[0]) : m.reviewOf && typeof m.reviewOf === 'string' ? roots.get(m.reviewOf) : current;
      if (owner) roots.set(m.id, owner);
    }
    byId.set(m.id, m);
    if (m.id === until) { found = true; break; }
  }
  return { roots, byId, quotes, current: found ? current : null, found };
}

function fileStatus(dir, ref) {
  const rel = String(ref.path || '').replace(/\\/g, '/');
  if (!rel || rel.length > 512 || rel.includes('\0') || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel) ||
      rel.split('/').some(s => !s || s === '..' || s === '.' || s === '.hola' || s === '.git')) return null;
  const f = { path: rel, status: 'unverified' };
  if (!dir) return f;
  try {
    const base = fs.realpathSync(dir);
    const resolved = fs.realpathSync(path.resolve(base, rel));
    const inside = path.relative(base, resolved);
    if (!inside || inside.startsWith('..' + path.sep) || inside === '..' || path.isAbsolute(inside)) return null;
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return null;
    return { ...f, size: stat.size, status: (Number.isFinite(ref.size) && ref.size !== stat.size) || (Number.isFinite(ref.mtimeMs) && ref.mtimeMs !== stat.mtimeMs) || ref.deleted ? 'changed' : 'available' };
  } catch (e) { return { ...f, status: e.code === 'ENOENT' || e.code === 'ENOTDIR' ? 'missing' : 'unverified' }; }
}

/**
 * options.goalId selects a local source. options.through limits evidence to that
 * point in history (e.g. a particular code review). An unknown ID fails closed.
 * options.dir is the current workspace; only referenced file metadata is read.
 * @param {any} c
 * @param {{ goalId?: string, through?: string, hide?: string[], dir?: string }} [options]
 */
function inspectTask(c, options = {}) {
  const view = { version: VERSION, taskId: null, revision: null, goal: null, instructions: [], decisions: [], progress: [], steps: [], files: [], omitted: { instructions: 0, decisions: 0, progress: 0, steps: 0, files: 0, excerpts: 0 } };
  if (!c?.id) return view;
  const hidden = new Set(options.hide || []);
  const { roots, byId, quotes, current, found } = scope(c, options.through, hidden);
  const goalId = options.goalId ? roots.get(options.goalId) : current;
  const root = byId.get(goalId);
  if (!found || !root || !localUser(root) || hidden.has(goalId)) return view;
  if (require('./chatter').isChatter(root) && root.id === current && ![...byId.values()].some(m => m.id !== root.id && localUser(m) && roots.get(m.id) === root.id)) return view;
  const rows = [...byId.values()].filter(m => roots.get(m.id) === goalId && !hidden.has(m.id));
  const order = new Map(rows.map((m, i) => [m.id, i]));
  const entry = (m, n) => {
    const full = textOf(m), text = excerpt(full, n);
    if (text !== full) view.omitted.excerpts++;
    return { source: m.id, order: order.get(m.id), text, ...(quotes.has(m.id) ? { quote: quotes.get(m.id) } : {}), ...(text !== full ? { excerpt: true } : {}), ...(m.copiedFrom ? { origin: { conv: m.copiedFrom.conv, msg: m.copiedFrom.msg } } : {}) };
  };
  const take = (key, list, n) => { view.omitted[key] = Math.max(0, list.length - n); return list.slice(-n); };
  view.taskId = c.id + '/' + goalId;
  view.goal = entry(root, 1500);
  const users = rows.filter(m => m !== root && localUser(m));
  view.instructions = take('instructions', users.filter(m => m.reason !== 'decision'), 8).map(m => entry(m, 420));
  const choices = [];
  for (const m of rows) {
    if (localUser(m) && m.reason === 'decision') choices.push(m);
    // board.plan may be approved by automatic dispatch. Only answerPlan writes this dated user choice.
    const plan = m.plan || m.confirmedPlan;
    if (!plan?.at || !['approved','cancelled'].includes(plan.status) || (options.through && plan.at > byId.get(options.through).ts)) continue;
    const assignments = (plan.steps || []).slice(0, 8).map(s => s.member + ' ' + s.task).join('，');
    choices.push({ ...m, text: (plan.status === 'approved' ? '已确认开工' : '已取消分工') + (assignments ? ' · ' + assignments : '') });
  }
  view.decisions = take('decisions', choices, 3).map(m => entry(m, 320));
  const results = rows.filter(m => m.from !== 'boss' && m.from !== 'system' && m.status === 'done' && textOf(m) && !['initial','discuss'].includes(m.reason));
  const reports = results.flatMap(m => [...(m.copiedFrom && Array.isArray(m.handoffEvidence) ? m.handoffEvidence.slice(-3).map(p => ({
    id: m.id, text: p.text, from: p.member, copiedFrom: p.origin
  })) : []), m]);
  view.progress = take('progress', reports, 3).map(m => ({ ...entry(m, 360), member: m.from }));
  const items = (c.board?.items || []).filter(it => !options.through && !aux.has(it.reason) && ['queued', 'running'].includes(it.status) &&
      ((it.source && roots.get(it.source) === goalId) || (!it.source && it.msg && roots.get(it.msg) === goalId) ||
       (!it.source && !it.msg && c.board.task && c.board.task === String(root.text || '').replace(/\s+/g, ' ').trim().slice(0, 80) && c.board.at >= root.ts && current === goalId)));
  view.steps = take('steps', items, 6).map(it => ({ source: it.source || it.msg || root.id, id: it.id, member: it.member, status: it.status, text: excerpt(String(it.title || ''), 180) }));
  const candidates = new Map();
  for (const m of rows) {
    const refs = m.from === 'boss' ? m.attachments || [] : m.status === 'done' ?
      [...(m.files || []), ...(m.copiedFrom && Array.isArray(m.handoffEvidence) ? m.handoffEvidence.slice(-3).flatMap(p => p.files || []) : []), ...(m.changes || []).map(f => ({ path: f.path, deleted: f.status === 'deleted' }))] : [];
    for (const f of refs) if (f.path && (!f.conv || f.conv === c.id)) {
      candidates.delete(f.path); candidates.set(f.path, { m, f });
    }
  }
  const files = take('files', [...candidates.values()], 8);
  for (const m of rows) if (m.copiedFrom && m.handoffOmitted) {
    for (const k of ['progress', 'files']) view.omitted[k] += Math.max(0, Number(m.handoffOmitted[k]) || 0);
  }
  const dir = files.length ? (options.dir || c.folder || require('../convs').convDir(c)) : '';
  for (const { m, f } of files) {
    const info = fileStatus(dir, f);
    if (info) view.files.push({ source: m.id, ...info, role: m.from === 'boss' ? 'input' : 'output' });
    else view.omitted.files++;
  }
  view.revision = createHash('sha256').update(JSON.stringify(view)).digest('hex').slice(0, 16);
  return view;
}

function renderTask(v, collect = undefined) {
  if (!v.goal) return '';
  const shown = e => '[' + e.source + '] ' + e.text + (e.quote ? '（引用 ' + e.quote.source + '：' + e.quote.text + '）' : '');
  const head = '【当前任务记录】编号 ' + v.taskId + '。用户原话按发送顺序记录，冲突处以最新明确更正为准。队友自述需核实，缺少依据时说明未知。';
  const root = '原要求 ' + shown(v.goal);
  const caveat = '部分来源已省略或节选。核对完整原话和文件后再作判断。';
  let left = 8000 - head.length - root.length - caveat.length - 4;
  let partial = Object.values(v.omitted).some(Number);
  const sources = new Set([v.goal.source]);
  if (v.goal.quote) sources.add(v.goal.quote.source);
  const fit = ({ line, source, quote = undefined }) => {
    if (line.length + 1 > left) { partial = true; return false; }
    left -= line.length + 1;
    if (source) sources.add(source);
    if (quote) sources.add(quote);
    return true;
  };
  // Reserve space for recent user corrections before queue and model reports.
  const words = [...v.instructions.map(e => ({ e, kind: '用户补充 ' })), ...v.decisions.map(e => ({ e, kind: '用户决定 ' }))]
    .sort((a,b) => b.e.order - a.e.order).map(({ e, kind }) => ({ source: e.source, quote: e.quote?.source, line: kind + shown(e) })).filter(fit).reverse().map(r => r.line);
  const rest = [...v.steps.map(e => ({ source: e.source, line: '任务板 [' + e.id + '] ' + e.member + ' (' + e.status + ') ' + e.text })),
    ...v.files.map(e => ({ source: e.source, line: '文件 [' + e.source + '] ' + e.path + ' (' + e.status + ')' })),
    ...v.progress.slice().reverse().map(e => ({ source: e.source, quote: e.quote?.source, line: '队友自述 ' + e.member + ' ' + shown(e) }))].filter(fit).map(r => r.line);
  if (collect) collect({ taskId: v.taskId, revision: v.revision, sources: [...sources] });
  return [head, root, ...words, ...rest, ...(partial ? [caveat] : [])].join('\n');
}

// A simple fresh message is already delivered verbatim. Only inject the view
// where it adds continuity. Locked meeting phases have their own visibility rules.
/** @param {any} c @param {{ goalId?: string, through?: string, hide?: string[], dir?: string, reason?: string, collect?: (receipt: {taskId: string|null, revision: string|null, sources: string[]}) => void }} [options] */
function buildTask(c, options = {}) {
  const v = inspectTask(c, options);
  if (!v.goal || !(v.progress.length || v.instructions.length || v.decisions.length ||
      ['handoff','review','fix','replan','code-review'].includes(options.reason))) {
    options.collect?.({ taskId: v.taskId, revision: v.revision, sources: [] });
    return '';
  }
  return renderTask(v, options.collect);
}
module.exports = { inspectTask, renderTask, buildTask };
