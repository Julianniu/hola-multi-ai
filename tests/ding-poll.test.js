'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createDingPoll, DING_POLL_MS} = require('../lib/im/ding-poll.ts');
const flush = () => new Promise(resolve => setImmediate(resolve));

test('DING 启用立即读，健康时每十秒再查；失败退避，恢复后回到十秒', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const results = [true,false,false,true,true];
  let calls = 0;
  const poll = createDingPoll(async () => results[calls++]);
  t.after(() => poll.setEnabled(false));
  const step = async ms => { t.mock.timers.tick(ms); await flush(); };
  assert.equal(DING_POLL_MS,10000);
  poll.setEnabled(true); poll.setEnabled(true);
  await step(0); assert.equal(calls,1);
  await step(9999); assert.equal(calls,1);
  await step(1); assert.equal(calls,2);
  await step(19999); assert.equal(calls,2);
  await step(1); assert.equal(calls,3);
  await step(39999); assert.equal(calls,3);
  await step(1); assert.equal(calls,4);
  await step(10000); assert.equal(calls,5);
  poll.setEnabled(false);
  await step(600000); assert.equal(calls,5);
});

test('慢查询期间没有重入；关了再开，旧结果失效，完成后立即刷新',async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let finish;
  const generations = [];
  const poll = createDingPoll(current => { generations.push(current); return new Promise(done => {finish=done;}); });
  t.after(() => {poll.setEnabled(false); finish(true);});
  poll.setEnabled(true); t.mock.timers.tick(0);
  assert.ok(generations[0]());
  t.mock.timers.tick(600000);
  poll.setEnabled(false); poll.setEnabled(true); t.mock.timers.tick(600000);
  assert.equal(generations.length,1); assert.equal(generations[0](),false);
  finish(true); await flush(); t.mock.timers.tick(0);
  assert.equal(generations.length,2); assert.ok(generations[1]());
});
