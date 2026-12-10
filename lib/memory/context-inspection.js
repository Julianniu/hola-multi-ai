// On-demand inspection. Validate references against current source text, bounded
// to the same conversation and the actual recorded turn. No searches or traces.
'use strict';
const { inspectTask } = require('./task-context');
const { chunksOf, recallReceipt, recallSnippet } = require('./recall-evidence');

function inspectContext(c) {
  const view = inspectTask(c);
  const allowed = new Set(view.progress.map(e => e.source));
  const turnIndex = (c.messages || []).findLastIndex(m => allowed.has(m.id) && m.status === 'done' &&
    m.from !== 'boss' && m.from !== 'system' && !m.copiedFrom);
  const turn = c.messages?.[turnIndex];
  const recall = { turn: turn?.id || null, fragments: [], unavailable: 0 };
  if (!Array.isArray(turn?.recallSources)) return { ...view, recall };
  const refs = turn.recallSources.slice(0, 5);
  const wanted = new Set(refs.map(r => r?.msg));
  const before = new Map();
  for (let i = 0; i < turnIndex; i++) {
    const m = c.messages[i];
    if (wanted.has(m.id)) before.set(m.id, m);
  }
  for (const r of refs) {
    const m = before.get(r?.msg);
    if (m && typeof r.hash === 'string' && r.who === m.from && Number.isInteger(r.part) && r.part >= 0 && r.part < 8) {
      const text = chunksOf(m)[r.part];
      if (text && recallReceipt(c.id, { msg: m.id, part: r.part, who: m.from, text }).hash === r.hash) {
        recall.fragments.push({ source: m.id, part: r.part, member: m.from, text: recallSnippet(text) });
        continue;
      }
    }
    recall.unavailable++;
  }
  return { ...view, recall };
}
module.exports = { inspectContext };
