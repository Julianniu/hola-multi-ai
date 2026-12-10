// Only data needed to resume this specific intent is durable. Processes, permissions and provider sessions are not.
'use strict';
const fields = ['type','member','reason','by','of','after','problems','title','subFor','reassigned','replan','task','supplementFollowup','tried','fromMsg'];
function snapshotJob(job, includeOrigin = true) {
  const out = Object.fromEntries(fields.filter(k => job[k] !== undefined).map(k => [k, job[k]]));
  // The original handoff is needed for review after an interrupted repair; no execution handles are copied.
  if (includeOrigin && job.reason === 'fix' && job.orig) out.orig = snapshotJob(job.orig, false);
  if (job.reason === 'routine' || job.reason === 'inbox') {
    out.guide = job.guide;
    if (job.reason === 'inbox') out.inbox = job.inbox;
  }
  return out;
}
function restoreStep(item) {
  const saved = item.job;
  if (item.reason === 'discuss' || !saved || saved.type !== 'turn') return { hold: 'restart' };
  if (saved.reason === 'routine' || saved.reason === 'inbox') {
    // A started external operation may already have succeeded before the process died.
    if (item.status === 'running') return { hold: 'outcome-unknown' };
    if (!saved.guide || (saved.reason === 'inbox' && !saved.inbox?.length)) return { hold: 'missing-input' };
  }
  return { job: { ...snapshotJob(saved), id: item.id, ...(item.status === 'running' ? { resumed: true } : {}) } };
}
module.exports = { snapshotJob, restoreStep };
