// A timed-out or failed session can already have run tools. Retry only a rejected resume.
'use strict';
function observedWork(msg) {
  return !!(msg && (msg.toolAttempted || msg.draft || (msg.process || []).some(p => ['tool', 'result', 'think'].includes(p.k))));
}
function missingCliSession(err, msg) {
  return !observedWork(msg) && /(?:no (?:conversation|session|thread) found|(?:conversation|session|thread)[^\n]{0,90}(?:not found|does not exist|has expired)|(?:cannot|could not|failed to) find (?:the |a )?(?:conversation|session|thread))/i.test(err || '');
}
module.exports = { observedWork, missingCliSession };
