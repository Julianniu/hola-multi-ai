// 6.0 老板插嘴打断：AI 正在思考 / 回答 / 讨论时发新消息，立刻停掉当前思考并马上跟随新指令
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000, label = '') {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('等不到：' + label);
    await sleep(40);
  }
}
const aiMsgs = (c) => (c.messages || []).filter((m) => m.from !== 'boss' && m.from !== 'system' && m.reason !== 'memory');
const kids = (c, kind) => (c.children || []).filter((x) => x.kind === kind);

describe('插嘴打断并立即跟随新指令（6.0）', () => {
  const hs = [];
  const dirs = [];
  after(async () => {
    for (const h of hs) { try { await h.stop(); } catch (_) {} }
    for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }); } catch (_) {} }
  });
  const start = async (settings = { autoMemory: false }, env = {}) => {
    const h = await startHola({
      settings,
      env: { HOLA_DEMO_FAST: '1', HOLA_DEMO_SLOW_MATCH: '旧问题', HOLA_DEMO_SLOW_MS: '8000', HOLA_DEMO_DUMP: 'all', ...env },
    });
    hs.push(h);
    return h;
  };

  it('主脑私聊（hub）：AI 思考旧问题时插嘴，立刻停下并马上回答新指令', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    const logFile = path.join(h.workspace, hub, '.hola', 'prompts.log');
    await h.post('send', { conv: hub, text: '请帮我深入分析旧问题A' });
    await until(async () => {
      const c = await h.conv(hub);
      return c.running && aiMsgs(c).some((m) => m.status === 'running') && fs.existsSync(logFile);
    }, 10000, 'hub running');

    const t0 = Date.now();
    await h.post('send', { conv: hub, text: '你好' });
    const c = await h.waitIdle(hub, 15000);
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 4000, `旧问题 8000ms 应该被立刻打断，实际用时 ${elapsed}ms`);
    const ais = aiMsgs(c);
    assert.equal(ais.length, 2, JSON.stringify(ais.map((m) => [m.from, m.status, m.reason])));
    assert.equal(ais[0].status, 'stopped');
    assert.equal(ais[0].interrupted, true);
    assert.match(ais[0].text, /已按你的新指令停下/);
    assert.equal(ais[1].status, 'done');
    assert.equal(ais[1].reason, 'main');
    assert.match(ais[1].text, /在线/);
    const prompt = fs.readFileSync(logFile, 'utf8');
    assert.match(prompt, /老板插嘴发了新指令/);
  });

  it('队友私聊（dm）：队友思考旧问题时插嘴，立刻停下并跟随新指令', async () => {
    const h = await start();
    const { id: dm } = await h.post('dm/open', { member: 'codex' });
    await h.post('send', { conv: dm, text: '请帮我查一下旧问题B' });
    await until(async () => {
      const c = await h.conv(dm);
      return c.running && aiMsgs(c).some((m) => m.from === 'codex' && m.status === 'running');
    }, 10000, 'dm running');

    const t0 = Date.now();
    await h.post('send', { conv: dm, text: '改成先回答：你好' });
    const c = await h.waitIdle(dm, 15000);
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 4000, `DM 应该立刻打断旧思考，实际用时 ${elapsed}ms`);
    const ais = aiMsgs(c);
    assert.equal(ais.length, 2);
    assert.equal(ais[0].status, 'stopped');
    assert.equal(ais[0].interrupted, true);
    assert.equal(ais[1].status, 'done');
    assert.equal(ais[1].from, 'codex');
  });

  it('群聊开会（meeting）：团队讨论旧问题时插嘴，立刻停下旧讨论并按新指令重开讨论', async () => {
    const h = await start({ autoMemory: false, maxDiscussRounds: 1 });
    const { id: g } = await h.post('group/new', { members: ['claude', 'codex', 'gemini'] });
    await h.post('send', { conv: g, text: '讨论一下旧问题C怎么推进', mode: 'discuss' });
    const meet = await until(async () => {
      const gc = await h.conv(g);
      const m = kids(gc, 'meeting')[0];
      if (!m) return null;
      const mc = await h.conv(m.id);
      return mc.running && aiMsgs(mc).some((x) => x.status === 'running') ? mc : null;
    }, 10000, 'meeting running');

    const t0 = Date.now();
    await h.post('send', { conv: g, text: '换题：新品耳机首发该怎么推广' });
    const done = await h.waitIdle(meet.id, 15000);
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 5000, `开会中插嘴应该立刻停掉 8000ms 旧讨论，实际用时 ${elapsed}ms`);
    const ais = aiMsgs(done);
    assert.ok(ais.some((m) => m.status === 'stopped' && m.interrupted === true), '旧讨论成员应立即停下');
    assert.ok(!done.messages.some((m) => m.from === 'system' && /下一轮讨论/.test(m.text || '')), '不再拖到下一轮讨论');
    assert.ok(ais.some((m) => m.reason === 'conclusion' && m.status === 'done'), '应直接完成新议题讨论并输出结论');
  });

  it('群聊直接干活（doMode）与连续两次插嘴：状态干净无竞态', async () => {
    const h = await start();
    const { id: g } = await h.post('group/new', { members: ['codex', 'gemini'] });
    await h.post('send', { conv: g, text: '先查一下旧问题D1' });
    await until(async () => {
      const c = await h.conv(g);
      return c.running && aiMsgs(c).some((m) => m.status === 'running');
    }, 10000, 'group route 1');

    // 第一次插嘴（仍然是慢思考）
    await h.post('send', { conv: g, text: '不对，改成查旧问题D2' });
    await until(async () => {
      const c = await h.conv(g);
      return c.running && aiMsgs(c).filter((m) => m.status === 'stopped').length >= 1 && aiMsgs(c).some((m) => m.status === 'running');
    }, 10000, 'group route 2');

    // 第二次连续插嘴（快回答）
    const t0 = Date.now();
    await h.post('send', { conv: g, text: '你好' });
    const c = await h.waitIdle(g, 15000);
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 4000, `连续插嘴应立刻切到最新指令，实际用时 ${elapsed}ms`);
    const ais = aiMsgs(c);
    assert.equal(ais.length, 3);
    assert.equal(ais[0].status, 'stopped');
    assert.equal(ais[1].status, 'stopped');
    assert.equal(ais[2].status, 'done');
    assert.equal(c.running, false);
    assert.deepEqual(c.working || [], []);
  });

  it('创作画布对话框（create）：Hola 思考旧问题时插嘴立刻转向', async () => {
    const h = await start();
    const cv = await h.api('create/new', { title: '插嘴测试画布' });
    const { conv: cid } = await h.api('create/chat?canvas=' + encodeURIComponent(cv.id));
    assert.equal((await h.api('create/chat/send', { canvas: cv.id, text: '帮我想一个旧问题F的海报画面' })).status, 200);
    await until(async () => {
      const c = await h.conv(cid);
      return c.running && aiMsgs(c).some((m) => m.status === 'running');
    }, 10000, 'canvas running');

    const t0 = Date.now();
    const res = await h.api('create/chat/send', { canvas: cv.id, text: '你好' });
    assert.equal(res.status, 200);
    const c = await h.waitIdle(cid, 15000);
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 4000, `创作对话应立刻打断旧思考，实际用时 ${elapsed}ms`);
    const turns = aiMsgs(c).filter((m) => m.reason === 'canvas');
    assert.equal(turns.length, 2);
    assert.equal(turns[0].status, 'stopped');
    assert.equal(turns[0].interrupted, true);
    assert.equal(turns[1].status, 'done');
  });

  it('编程模式（code）：搭子干活中途插嘴，立刻停下旧任务并执行新指令', async () => {
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-code-intr-'));
    dirs.push(proj);
    fs.writeFileSync(path.join(proj, 'README.md'), '# 测试项目\n');
    const h = await start();
    const op = await h.api('code/open', { path: proj });
    const tk = await h.api('code/task/new', { project: op.project.id });

    assert.equal((await h.api('code/send', { task: tk.id, text: '分析旧问题G的架构' })).status, 200);
    await until(async () => {
      const tv = await h.api('code/task?id=' + tk.id);
      return tv.running && tv.messages.some((m) => m.reason === 'code' && m.status === 'running');
    }, 10000, 'code running');

    const t0 = Date.now();
    assert.equal((await h.api('code/send', { task: tk.id, text: '加一个打招呼的函数 greet' })).status, 200);
    const tv = await until(async () => {
      const v = await h.api('code/task?id=' + tk.id);
      const codes = (v.messages || []).filter((m) => m.reason === 'code');
      return !v.running && codes.length >= 2 && codes[1].status === 'done' ? v : null;
    }, 15000, 'code second turn done');
    const elapsed = Date.now() - t0;

    assert.ok(elapsed < 4500, `编程模式插嘴应立刻打断 8000ms 旧任务，实际用时 ${elapsed}ms`);
    const codes = tv.messages.filter((m) => m.reason === 'code');
    assert.equal(codes.length, 2);
    assert.equal(codes[0].status, 'stopped');
    assert.equal(codes[0].interrupted, true);
    assert.match(codes[0].text, /已按你的新指令停下/);
    assert.equal(codes[1].status, 'done');
    assert.ok(fs.existsSync(path.join(proj, 'src', 'hello.js')), '新指令应正常执行并改文件');
  });
});
