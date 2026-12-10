// The current transcript wins over a cached candidate even when the index has not flushed.
'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-evidence-'));
process.env.HOLA_DATA_DIR = path.join(tmp, 'data');
process.env.HOLA_WORKSPACE = path.join(tmp, 'workspace');
process.env.HOLA_RECALL_FAKE = '1';
const db = require('../lib/db');
const { rankEvidence } = require('../lib/memory/recall-evidence');
require('node:test').after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

it('旧向量命中时核对每条原文，已删、改写、改作者及被排除的消息不能返回', () => {
  const rows = ['gone','edited','author','recent','actual'].map(msg => ({ msg, part: 0, who: 'boss', ts: 10, text: '三月预算为35万', v: Int8Array.of(1), scale: 1 }));
  const current = rows.slice(1).map(({msg,who,text}) => ({id: msg, from: who, text, ts: 20}));
  current[0].text = '预算已撤销'; current[1].from = 'claude';
  const got = rankEvidence(current, rows, [1], '三月预算', {skip: new Set(['recent']),floor: .5,top: 5});
  assert.deepEqual(got.map(h => [h.msg,h.part,h.ts]), [['actual',0,20]]);
});

it('原位等长修订后重建全文索引，旧标记不再可搜', () => {
  const c = {id:'chat-1',messages:[{id:'a',ts:1,from:'boss',text:'amberquartz'}, {id:'b',ts:2,from:'boss',text:'unrelated'}]};
  db.indexConv(c);
  assert.equal(db.search('amberquartz').length, 1);
  c.messages[0].text = 'greenquartz';
  db.indexConv(c);
  assert.equal(db.search('amberquartz').length, 0);
  assert.equal(db.search('greenquartz').length, 1);
});

it('面向当前回合的检索始终尊重隐藏范围，修正作者后可以重新检回', async () => {
  const recall = require('../lib/recall');
  const { settings } = require('../lib/core');
  settings.recall = 'on';
  settings.wick = { ...settings.wick, recall: true, leanContext: true };
  const phrase = '蓝莓合同年度上限价格';
  const c = { id: 'current-scope', kind: 'dm', messages: [{ id:'old', from:'boss', text:phrase, ts:1 }] };
  for (let i=1; i<=13; i++) c.messages.push({ id:'u'+i, from:i===13?'boss':'codex', text:i===13?phrase:'讨论旅行线路 '+i, ts:i+1 });
  recall.start(() => []);
  await recall.indexConv(c);
  const visible = { reason:'mention' };
  assert.match(await recall.forTurn(c, visible, a=>a), /蓝莓合同年度上限价格/);
  assert.ok(visible.recallSources.some(s=>s.msg==='old'));
  const hidden = { reason:'mention', hide:['old'] };
  await recall.forTurn(c, hidden, a=>a);
  assert.ok(!(hidden.recallSources || []).some(s=>s.msg==='old'));
  c.messages[0].from = 'claude';
  assert.ok(!(await recall.search(c,phrase)).some(row=>row.msg==='old'));
  await recall.indexConv(c);
  assert.ok((await recall.search(c,phrase)).some(row=>row.msg==='old' && row.who==='claude'));
  recall.unload();
});

it('记忆缺失且无法读取或迁移归属不明时，提示词明确告知未知', () => {
  const { promptParts } = require('../lib/prompts');
  const c = { id:'unreadable-note', messages:[], rt:{ memoryImport:'unavailable' } };
  const member = { id:'codex', name:'Codex' };
  const here = () => promptParts(c, member, { reason:'main' }).memory;
  assert.match(here(), /暂时无法读取/);
  c.rt.memoryImport = 'ambiguous';
  assert.match(here(), /未能确认旧记忆的归属/);
});

it('后台逐对话补全索引，单个索引故障不致后台退出，修复后可重新开启', async () => {
  const recall = require('../lib/recall');
  const a = { id:'a-sync-test', messages:[{id:'m-1',from:'boss',ts:1,text:'需要归档的季度设计项目'}] };
  const real = db.vecHashes;
  let called = false;
  db.vecHashes = () => { called = true; throw Object.assign(Error('synthetic failure'), { code:'TEST_READ' }); };
  try {
    recall.start(()=>[a]);
    assert.equal(called, false, '首次扫描不会同步阻塞服务器');
    await new Promise(r=>setImmediate(r));
    await new Promise(r=>setImmediate(r));
    assert.equal(recall.pub().status,'error');
  } finally { db.vecHashes = real; }
  await recall.syncAll();
  assert.equal(recall.pub().status,'ready');
  assert.equal(recall.pub().total,1);
  assert.equal(recall.pub().done,1);
  assert.ok((await recall.search(a,'季度设计项目')).some(row=>row.msg==='m-1'));
});
