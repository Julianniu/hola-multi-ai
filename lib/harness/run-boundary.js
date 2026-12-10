// A failure belongs to one run of one conversation. Explicit user cancellation has different reach.
'use strict';
const { T } = require('../core');
const { rt, sys, update, clearDraft, saveConv, broadcastState, broadcastConvList } = require('../convs');
const { boardSet } = require('../wick-board');
const { members, killTree } = require('../members');
const sessions = require('../wick-session');
const { revokeConv } = require('../browser');
const { revokeMcpConv } = require('../mcp');
const { revokeCliConv } = require('../office-cli');
const { revokeTeamConv } = require('../wick-team');

function bestEffort(fn) { try { fn(); } catch (_) {} }
function failed(c, r, gen, error) {
  // Fence outstanding parallel responses before aborting their requests. Never walk into child conversations.
  if (r.gen !== gen) return;
  r.gen++;
  r.running = false; r.phase = ''; r.jobs = []; r.toReview = [];
  const code = typeof error?.code === 'string' && /^E[A-Z0-9_]{1,28}$/.test(error.code) ? ' (' + error.code + ')' : '';
  const uncertain = T('执行结果待核对，未自动重试。', 'Check the outcome before retrying. No automatic retry was made.');
  const waiting = T('因前一步异常暂停，未开始。', 'Paused after the previous step failed. Not started.');
  const message = T('处理当前工作时发生异常', 'The current work encountered an error') + code + T('。', '. ') + uncertain;
  for (const id of r.working) if (members[id]) bestEffort(() => sessions.drop(c, members[id]));
  for (const ch of r.children) bestEffort(() => ch.abort ? ch.abort() : killTree(ch));
  r.children.clear();
  for (const revoke of [revokeConv, revokeMcpConv, revokeCliConv, revokeTeamConv]) bestEffort(() => revoke(c.id));
  r.working.clear();
  for (const msg of Array.isArray(c.messages) ? c.messages : []) {
    if (msg.status !== 'running') continue;
    // Preserve useful partial output, visibly distinguished from a completed delivery.
    msg.status = 'error'; msg.endedAt = Date.now();
    msg.text = msg.text || msg.draft || message;
    msg.outcomeUnknown = true;
    bestEffort(() => clearDraft(msg));
    bestEffort(() => update(c, msg));
  }
  for (const step of Array.isArray(c.board?.items) ? c.board.items : []) {
    if (step.status !== 'queued' && step.status !== 'running') continue;
    const started = step.status === 'running';
    // A delivery may already be durably visible even if closing its board item failed.
    const delivered = started && step.msg && c.messages.find(m => m.id === step.msg && m.status === 'done');
    const patch = { status: delivered ? 'done' : started ? 'error' : 'stopped', end: Date.now(),
      note: delivered ? T('已有交付，后续处理发生异常。', 'Delivery preserved. Follow-up processing failed.') : started ? uncertain : waiting };
    Object.assign(step, patch);
    bestEffort(() => boardSet(c, step.id, patch));
  }
  // A broken status observer or storage device must not prevent releasing the run.
  bestEffort(() => sys(c, message, { reason: 'harnessError', ...(code ? { errorCode: error.code } : {}) }));
  bestEffort(() => saveConv(c, true));
}
async function runExclusive(c, work, completed) {
  const r = rt(c);
  if (r.running) return;
  const gen = r.gen, owner = Symbol('pump');
  const ownsRun = () => r.gen === gen && r.pumpOwner === owner;
  r.pumpOwner = owner; r.running = true;
  try {
    broadcastState(c); broadcastConvList();
    await work(c, r, gen);
    if (!ownsRun()) return;
    r.running = false; r.phase = '';
    completed(c);
  } catch (error) {
    if (ownsRun()) bestEffort(() => failed(c, r, gen, error));
  } finally {
    if (r.pumpOwner === owner) {
      delete r.pumpOwner;
      if (r.gen === gen) { r.running = false; r.phase = ''; }
      bestEffort(() => broadcastState(c)); bestEffort(broadcastConvList);
    }
  }
}
module.exports = { runExclusive };
