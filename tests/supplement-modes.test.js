// Multiple sends during a single model call must preserve the original request and
// all notes. A stop clears pending work without silently running it later.
'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startHola, sleep } = require('./helpers');

async function until(f) {
  const end = Date.now() + 12000;
  while (Date.now() < end) { const result = await f(); if (result) return result; await sleep(30); }
  throw Error('Timed out waiting for supplement test');
}

async function setup(mode) {
  const h = await startHola({ settings: { autoMemory: false }, env: {
    HOLA_DEMO_DUMP: 'all', HOLA_DEMO_SLOW_MATCH: '慢任务|慢测试', HOLA_DEMO_SLOW_MS: '1000',
  } });
  try {
    if (mode === 'code') {
      const proj = fs.mkdtempSync(path.join(h.dir, 'proj-'));
      const op = await h.api('code/open', { path: proj });
      const tk = await h.api('code/task/new', { project: op.project.id });
      return { h, view: () => h.api('code/task?id=' + tk.id), send: (text) => h.api('code/send', { task: tk.id, text }),
        stop: () => h.api('code/stop', { task: tk.id }), log: path.join(proj, '.hola', 'prompts.log') };
    }
    const cv = await h.api('create/new', { title: '补充测试' });
    const { conv } = await h.api('create/chat?canvas=' + cv.id);
    const c = await h.conv(conv);
    return { h, view: () => h.conv(conv), send: (text) => h.api('create/chat/send', { canvas: cv.id, text }),
      stop: () => h.post('stop', { conv }), log: path.join(c.folder, '.hola', 'prompts.log') };
  } catch (e) { await h.stop(); throw e; }
}

for (const mode of ['code', 'canvas']) it(mode + '：多条补充有序合并；显式叫停撤下未执行的补充', async () => {
  const { h, view, send, stop, log } = await setup(mode);
  try {
    const ask = '慢任务，保持原范围';
    const notes = ['补充：使用青色', '补充：范围仅限封面'];
    const turns = (c) => c.messages.filter(m => m.reason === mode && m.from !== 'boss');
    assert.equal((await send(ask)).status, 200);
    await until(async () => (await view()).running && fs.existsSync(log));
    for (const n of notes) assert.equal((await send(n)).status, 200);
    let c = await until(async () => { const v = await view(); return !v.running && turns(v).length >= 2 && v; });
    assert.deepEqual(turns(c).map(x => x.status), ['done', 'done']);
    if (mode === 'canvas') {
      const [draft, final] = turns(c);
      assert.match(draft.text, /暂缓/);
      assert.equal(draft.canvasOps, undefined, '补充到达后旧方案不提前消耗出图额度');
      assert.equal(final.canvasOps.length, 1, '仅整合后的回合提交一次生成');
    }
    assert.deepEqual(c.messages.filter(m => m.from === 'boss').map(m => m.text), [ask, ...notes]);
    const dump = fs.readFileSync(log, 'utf8').split(/\n<<<<<PROMPT [^\n]*>>>>>\n/).filter(Boolean);
    assert.equal(dump.length, 2);
    assert.ok(dump[1].includes(ask) && dump[1].includes(notes[0]) && dump[1].includes(notes[1]));
    assert.ok(dump[1].indexOf(notes[0]) < dump[1].indexOf(notes[1]));
    await send('慢测试：检查能否暂停');
    await until(async () => turns(await view()).some(m => m.status === 'running'));
    await send('补充：不要额外启动一轮');
    await stop();
    c = await until(async () => { const v = await view(); return !v.running && v; });
    assert.deepEqual(turns(c).map(x => x.status), ['done', 'done', 'stopped']);
    await send('重新开始独立的工作');
    c = await until(async () => { const v = await view(); return !v.running && turns(v).length >= 4 && v; });
    assert.deepEqual(turns(c).map(x => x.status), ['done', 'done', 'stopped', 'done']);
  } finally { await h.stop(); }
});

it('编程复核使用目标回合的原要求与补充，复核期间的意见单独传给审核队友', async () => {
  const { h, view, send, log } = await setup('code');
  try {
    const ask = '慢任务，保留原文中的中文问候';
    const a = '给开发的补充甲，保持现有目录';
    const b = '给开发的补充乙，加一个打招呼的函数 greet';
    const unrelated = '后来的独立任务，整理蓝莓库存';
    const feedback = '给审核的意见丙，关注空字符串';
    const turns = (c) => c.messages.filter(m => m.from !== 'boss' && m.reason === 'code');
    const reviews = (c) => c.messages.filter(m => m.from !== 'boss' && m.reason === 'code-review');
    const waitFor = (fn) => until(async () => { const v = await view(); return !v.running && fn(v) && v; });
    await send(ask);
    await until(() => fs.existsSync(log));
    await send(a);
    await send(b);
    const c = await waitFor(v => turns(v).length === 2);
    const [first, target] = turns(c);
    const inputs = c.messages.filter(m => m.from === 'boss');
    assert.deepEqual(first.codeInputs, [inputs[0].id]);
    assert.deepEqual(target.codeInputs, inputs.map(m => m.id));
    assert.ok(target.changes.some(ch => ch.path === 'src/hello.js'));
    await send(unrelated);
    await waitFor(v => turns(v).length === 3);
    const review = () => h.api('code/review', { task: c.id, msg: target.id, reviewer: 'codex' });
    await review();
    await until(async () => reviews(await view()).some(m => m.status === 'running'));
    assert.equal((await send(feedback)).queued, true);
    const v = await waitFor(v => reviews(v).length === 2);
    const feedbackMsg = v.messages.find(m => m.from === 'boss' && m.text === feedback);
    assert.equal(feedbackMsg.supplementOf, inputs[0].id);
    assert.equal(feedbackMsg.reviewOf, target.id);
    assert.deepEqual(reviews(v).map(m => [m.status, m.reviewOf, m.reviewInputs]), [
      ['done', target.id, []], ['done', target.id, [feedbackMsg.id]],
    ]);
    // 再点一次“审一下”会独立审查同一版改动。
    await review();
    await waitFor(v => reviews(v).length === 3);
    const prompts = fs.readFileSync(log, 'utf8').split(/\n<<<<<PROMPT [^\n]*>>>>>\n/).filter(p => p.includes('这次只看不改'));
    assert.equal(prompts.length, 3);
    for (const prompt of prompts) {
      assert.ok(prompt.includes(ask) && prompt.indexOf(ask) < prompt.indexOf(a) && prompt.indexOf(a) < prompt.indexOf(b));
      assert.ok(!prompt.includes(unrelated));
    }
    assert.ok(!prompts[0].includes(feedback) && !prompts[2].includes(feedback));
    assert.ok(prompts[1].includes('【审核期间的补充】\n' + feedback));
    assert.ok(!prompts[1].slice(0, prompts[1].indexOf('【审核期间的补充】')).includes(feedback));
  } finally { await h.stop(); }
});
