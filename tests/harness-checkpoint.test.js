'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const { snapshotJob, restoreStep } = require('../lib/harness/checkpoint');
it('重启后返工仍指向原交付与验收，运行时权限不落盘', () => {
  const job = {type:'turn',reason:'fix',member:'writer',of:'delivery',orig:{type:'turn',reason:'handoff',by:'lead',task:'Budget',token:'secret'}, token:'secret'};
  const j = restoreStep({id:'j1',status:'running',job:JSON.parse(JSON.stringify(snapshotJob(job)))}).job;
  assert.equal(j.orig.task,'Budget'); assert.equal(j.orig.reason,'handoff'); assert.equal(j.of,'delivery');
  assert.equal(j.resumed,true); assert.ok(!JSON.stringify(j).includes('secret'));
});
it('未开工的定时及收件任务保留原输入，已开工且结果未知的不自动重发', () => {
  for (const reason of ['inbox','routine']) {
    const j = {type:'turn',member:'a',reason,guide:'Process batch A',inbox:['external-id']};
    assert.equal(restoreStep({id:'q',status:'queued',job:snapshotJob(j)}).job.guide,j.guide);
    assert.equal(restoreStep({id:'q',status:'running',job:snapshotJob(j)}).hold,'outcome-unknown');
    assert.equal(restoreStep({id:'q',status:'queued',job:{type:'turn',reason}}).hold,'missing-input');
  }
});
