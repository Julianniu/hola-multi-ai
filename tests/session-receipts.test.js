// Persisted provider sessions are caches. Conversation messages remain the source of truth.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-session-receipts-'));
process.env.HOLA_DATA_DIR = path.join(dir, 'data');
process.env.HOLA_WORKSPACE = path.join(dir, 'workspace');
const { settings } = require('../lib/core');
const { rt } = require('../lib/convs');
const wk = require('../lib/wick-session');
const { fullPromptMeta, sessionPrompt, agentPrompt } = require('../lib/prompts');
const { runApi } = require('../lib/run');
settings.wick = { ...settings.wick, sessions: true, leanContext: true, envCard: false };
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const worker = { id: 'codex', name: 'Codex', type: 'cli', parser: 'codex-json', online: true };
const turn = { reason: 'mention' };
const work = path.join(dir, 'same-project');
fs.mkdirSync(work);
const chat = id => ({ id, folder: work, kind: 'dm', peer: worker.id, messages: [], seq: 0 });
function append(c, from, text, status = 'done') {
  const m = { id: 'm-' + (++c.seq), from, text, status, ts: c.seq, process: [] };
  c.messages.push(m);
  return m;
}
function establish(c, m = worker) {
  const start = wk.fresh(c, m);
  const pr = fullPromptMeta(c, m, turn);
  assert.ok(wk.commit(c, m, start, { ...pr, sid: 'initial-session', ctx: 123 }));
  return wk.current(c, m);
}

for (const n of [250, 1000]) test(n + ' 条旧消息按需读取，升级重新建一次后可以跨进程状态正常续接', () => {
  const c = chat('history-' + n);
  for (let i = 0; i < n; i++) append(c, 'claude', '早期分析行 ' + i);
  append(c, 'boss', '把当前预算改成 35 万');
  const file = path.join(wk.privateDir(c), 'wick-sessions.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ codex: { sig: wk.sigOf(worker), sid: 'old', sent: ['m-1'], at: Date.now(), turns: 1 } }));
  assert.equal(wk.current(c, worker), null);
  const full = agentPrompt(c, worker, turn);
  assert.ok(!full.includes('早期分析行 33\n'));
  const original = establish(c);
  assert.ok(Object.keys(original.receipt.delivered).length <= 10, '有意省略的历史不标为已送达');
  delete c.rt;
  append(c, 'boss', '今天继续复核');
  const first = sessionPrompt(c, worker, turn, wk.current(c, worker));
  assert.ok(first && first.text.includes('今天继续复核'));
  assert.ok(!first.text.includes('早期分析行 33\n'));
  assert.equal(Object.keys(first.receipt.delivered).length, 1);
  assert.ok(wk.begin(c, worker, original) === false, '重启前的执行句柄不能使用');
  const active = wk.current(c, worker);
  assert.ok(wk.begin(c, worker, active));
  assert.ok(wk.commit(c, worker, active, { ...first, sid: active.sid, ctx: 123 }));
  append(c, 'boss', '再补充一个列名');
  assert.match(sessionPrompt(c, worker, turn, wk.current(c, worker)).text, /再补充一个列名/);
});

test('在途消息结尾和提示生成以后到达的消息进入下一轮，历史更正或撤回使含旧值的缓存失效', () => {
  const c = chat('revisions');
  const pending = append(c, 'claude', '', 'running');
  const known = append(c, 'boss', '原来的文件约束');
  const pr = fullPromptMeta(c, worker, turn);
  pending.text = '等待期间完成的结果'; pending.status = 'done';
  append(c, 'boss', '等待期间补充的格式');
  wk.commit(c, worker, wk.fresh(c, worker), { ...pr, sid: 'a', ctx: 25 });
  const active = wk.current(c, worker);
  const next = sessionPrompt(c, worker, turn, active);
  assert.match(next.text, /等待期间完成的结果/);
  assert.match(next.text, /等待期间补充的格式/);
  known.text = '经过核实的新约束';
  assert.equal(sessionPrompt(c, worker, turn, active), null);
  assert.match(agentPrompt(c, worker, turn), /经过核实的新约束/);
  assert.doesNotMatch(agentPrompt(c, worker, turn), /原来的文件约束/);
  const fresh = establish(c);
  c.messages = c.messages.filter(m => m !== known);
  assert.equal(sessionPrompt(c, worker, turn, fresh), null);
});

test('修改曾有意省略的旧消息仍送达，人工更新记忆或撤销规矩后不续接旧上下文', () => {
  const c = chat('omitted');
  const old = append(c, 'claude', 'V1');
  for (let i = 0; i < 100; i++) append(c, 'claude', '其他记录 ' + i);
  append(c, 'boss', '继续工作');
  const s = establish(c);
  old.text = '旧消息中刚纠正的值';
  assert.match(sessionPrompt(c, worker, turn, s).text, /旧消息中刚纠正的值/);
  c.rules = [{ text: '不得透露私有编号' }];
  assert.equal(sessionPrompt(c, worker, turn, s), null);
  const withRule = establish(c); c.rules = [];
  assert.equal(sessionPrompt(c, worker, turn, withRule), null);
  const { writeMemory } = require('../lib/convs');
  writeMemory(c, '旧值 A', { actor: 'user' });
  const withMemory = establish(c);
  writeMemory(c, '更正值 B', { actor: 'user' });
  assert.equal(sessionPrompt(c, worker, turn, withMemory), null);
  assert.doesNotMatch(agentPrompt(c, worker, turn), /旧值 A/);
});

test('只有对话私有目录持有缓存，正在使用的旧收据不会在重启后恢复', () => {
  const a = chat('private-a'), b = chat('private-b');
  append(a, 'boss', '甲方专用'); establish(a);
  assert.notEqual(wk.privateDir(a), wk.privateDir(b));
  assert.equal(wk.current(b, worker), null);
  assert.ok(wk.begin(a, worker, wk.current(a, worker)));
  delete a.rt;
  assert.equal(wk.current(a, worker), null);
});

test('API 历史故障不覆盖本轮回答，不推进送达记录；崩溃留下不匹配的历史会在发请求前拒绝续接', async () => {
  const c = chat('api-fault');
  const m = { id: 'test-api', type: 'api', api: { baseUrl: 'http://localhost/mock', model: 'fake', tools: false } };
  const baselineFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, opts) => {
    requests.push(JSON.parse(opts.body));
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '本轮已经回答' } }] }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const s = wk.fresh(c, m);
    const call = (prompt, sess) => runApi(c, m, prompt, null, [], null, sess, '');
    const a = await call('第一条请求', s);
    assert.ok(a.sessionId, a.err); assert.ok(wk.commit(c, m, s, { sid: a.sessionId, hashes: {}, ctx: 0 }));
    const active = wk.current(c, m);
    assert.ok(wk.begin(c, m, active));
    const write = wk.atomicWrite;
    wk.atomicWrite = () => { throw new Error('read-only test disk'); };
    let b;
    try { b = await call('第二条补充', active); } finally { wk.atomicWrite = write; }
    assert.equal(b.code, 0); assert.equal(b.text, '本轮已经回答'); assert.equal(b.sessionId, '');
    assert.equal(wk.commit(c, m, active, { sid: b.sessionId, hashes: {}, ctx: 0 }), false);
    delete c.rt;
    assert.equal(wk.current(c, m), null);
    assert.ok(!JSON.stringify(requests.at(-1)).includes('holaCheckpoint'));
    const mismatch = await call('不应发送的请求', { ...active, sid: 'mismatch' });
    assert.equal(mismatch.restartSafe, true);
    assert.equal(requests.length, 2);
  } finally { global.fetch = baselineFetch; }
});

test('更正或删除检索命中与规矩墙里的原话，也会废弃读过旧值的会话', () => {
  const c = chat('evidence');
  const hit = append(c, 'claude', '核对后的旧数值');
  const rule = append(c, 'boss', '预算上限 50 万');
  for (let i=0; i<30; i++) append(c, 'claude', '其他建议 ' + i);
  append(c, 'boss', '再检查一次');
  const recalled = { ...turn, recallSources: [{ msg: hit.id, part: 0 }], recallText: '核对后的旧数值' };
  const meta = fullPromptMeta(c, worker, recalled);
  assert.ok(!Object.hasOwn(meta.receipt.delivered, hit.id) && !Object.hasOwn(meta.receipt.delivered, rule.id));
  assert.ok(Object.hasOwn(meta.receipt.evidence, hit.id) && Object.hasOwn(meta.receipt.evidence, rule.id));
  wk.commit(c, worker, wk.fresh(c, worker), { ...meta, sid: 'with-evidence', ctx: 5 });
  hit.text = '更正过的新数值';
  assert.equal(sessionPrompt(c, worker, turn, wk.current(c, worker)), null);
  const withWall = establish(c);
  c.messages = c.messages.filter(m => m !== rule);
  assert.equal(sessionPrompt(c, worker, turn, withWall), null);
});

test('超出缓存上限、或叫停以后才送回的 API 响应不能覆盖可续接的历史', async () => {
  const c = chat('api-late'), m = { id: 'fake', type: 'api', api: { baseUrl: 'http://localhost/mock', model: 'fake', tools: false } };
  const f = path.join(wk.privateDir(c), 'wick-api-fake.json');
  const real = global.fetch;
  let late = false, answer = 'A';
  global.fetch = async () => {
    if (late) rt(c).gen++;
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: answer } }] }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const call = () => runApi(c, m, '请回答', null, [], null, wk.fresh(c, m), '');
    assert.ok((await call()).sessionId);
    const first = fs.readFileSync(f, 'utf8');
    answer = 'x'.repeat(2000001);
    const huge = await call();
    assert.equal(huge.code, 0); assert.equal(huge.text.length, answer.length); assert.equal(huge.sessionId, '');
    answer = '不能写进缓存'; late = true;
    assert.equal((await call()).sessionId, '');
    assert.equal(fs.readFileSync(f, 'utf8'), first);
  } finally { global.fetch = real; }
});

test('撤回任务记录中真正展示的窗口外来源，或关闭上下文和检索权限，不能继续旧会话', (testContext) => {
  const oldWall = settings.wick.rulesWall; settings.wick.rulesWall = false;
  testContext.after(() => { if (oldWall === undefined) delete settings.wick.rulesWall; else settings.wick.rulesWall = oldWall; });
  const c = chat('old-evidence'), t = { reason:'handoff' };
  c.kind='task';
  const goal = append(c, 'boss', '为原任务复核预算上限 50 万');
  goal.attachments=[{path:'预算表.xlsx',size:100,mtimeMs:10}];
  const output = append(c, 'claude', '明确引用的先前交付');
  for (let i=0;i<20;i++) append(c,'claude','其他过程 '+i);
  const note = append(c,'boss','继续复核并补单位'); note.supplementOf=goal.id;
  const attach = () => {
    const p = fullPromptMeta(c, worker, t);
    assert.ok(p.text.includes('【当前任务记录】'));
    assert.ok(p.receipt.taskEvidence[goal.id] && !p.receipt.delivered[goal.id] && !p.receipt.evidence[goal.id], '源消息通过任务记录而不是最近窗口进入实际请求');
    wk.commit(c,worker,wk.fresh(c,worker),{ ...p,sid:'task-view',ctx:5 });
    return wk.current(c,worker);
  };
  const saved = attach();
  const expected = wk.contextReceipt(c,[goal.id,output.id]);
  // Keep the rendered prefix unchanged so normal transcript clipping cannot count as detecting this correction.
  goal.attachments=[{path:'预算表.xlsx',size:123,mtimeMs:10}];
  assert.equal(wk.contextValid(c,expected),false);
  assert.equal(sessionPrompt(c,worker,t,saved),null);
  const active=attach();
  const previous = settings.recall;
  settings.recall = 'off';
  try { assert.equal(sessionPrompt(c,worker,t,active),null); } finally { settings.recall=previous; }
  settings.wick.taskContext=false;
  try { assert.equal(sessionPrompt(c,worker,t,active),null); } finally { settings.wick.taskContext=true; }
  c.messages=c.messages.filter(x=>x!==goal);
  assert.equal(sessionPrompt(c,worker,t,active),null);
});
