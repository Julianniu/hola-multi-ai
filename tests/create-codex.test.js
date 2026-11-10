// 创作模式用已经登录的 Codex 出图（2026-11-10）：不用填 Key；每张后台跑一次 codex exec，图从 Codex 自己的文件夹取回来；
// 参考图作为附件带上；Codex 那边的那份不留；做不出图时把它说的原因告诉用户。假 Codex 照实测的输出写的（fixtures/fake-cli.js）。
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola, sleep } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-cli.js');
const CONFIG = {
  workspace: 'workspace', timeoutMinutes: 2,
  members: {
    claude: { name: 'Claude', strengths: '写作', cmd: 'node', parser: 'claude-stream', args: [FAKE, 'claude-stream', '-p', '--output-format', 'stream-json', '--verbose'] },
    codex: { name: 'Codex', strengths: '代码', cmd: 'node', parser: 'codex-json', args: [FAKE, 'codex-json', 'exec', '--json', '--sandbox', 'workspace-write', '--skip-git-repo-check', '-o', '{OUTFILE}', '-'] },
  },
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function waitRun(h, canvas, node, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const c = await h.api('create/canvas?id=' + canvas);
    const n = c.nodes.find((x) => x.id === node);
    const r = n && (n.data.runs || []).slice(-1)[0];
    if (r && !['running', 'queued'].includes(r.status)) return r;
    await sleep(80);
  }
  throw new Error('一直没生成完\n' + h.log().slice(-1500));
}
async function until(fn, what, timeout = 20000) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) throw new Error('等不到：' + what); await sleep(100); } }

test('创作：用已登录的 Codex 出图，不用填 Key', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-codex-home-'));
  const h = await startHola({ config: CONFIG, settings: { autoMemory: false }, env: { CODEX_HOME: home, HOLA_CREATE_CODEX: '1' } });
  try {
    // Codex 队友在线以后，这一家就是"已接好"，没有要填的东西
    const p = await until(async () => { const x = (await h.api('create/providers')).providers.find((y) => y.id === 'codex'); return x && x.ready ? x : null; }, 'Codex 这一家接好');
    assert.strictEqual(p.noKey, true);
    assert.deepStrictEqual(p.fields, []);
    assert.ok(p.models.some((m) => m.kind === 'image') && !p.models.some((m) => m.kind === 'video'), '只能出图');
    assert.match(p.status, /不用填 Key/);

    const c = await h.api('create/new', { title: '杯子' });
    const up = await (await fetch(`${h.base}/api/create/upload?canvas=${c.id}&name=${encodeURIComponent('参考.png')}`, { method: 'POST', headers: { 'X-Hola': '1', 'X-Hola-Token': h.token }, body: PNG })).json();
    const nodes = [
      { id: 'a1', type: 'asset', position: { x: 0, y: 0 }, data: { file: up.file } },
      { id: 'g1', type: 'gen', position: { x: 300, y: 0 }, data: { kind: 'image', model: 'codex:image', prompt: '木桌上的一只陶杯', n: 2, ratio: '16:9' } },
    ];
    await h.api('create/save', { id: c.id, nodes, edges: [{ id: 'e1', source: 'a1', target: 'g1' }] });
    assert.strictEqual((await h.api('create/run', { canvas: c.id, node: 'g1' })).status, 200);
    const r = await waitRun(h, c.id, 'g1');
    assert.strictEqual(r.status, 'done', JSON.stringify(r));
    assert.strictEqual(r.files.length, 2, '要两张就跑两次');
    for (const f of r.files) assert.deepStrictEqual(fs.readFileSync(path.join(h.workspace, '创作', c.id, f)), PNG, '图取回到画布的结果文件夹');
    // 它是怎么被叫起来的：只读、不留会话、参考图作为附件、提示词从标准输入给
    const call = JSON.parse(fs.readFileSync(path.join(home, 'last-image-call.json'), 'utf8'));
    assert.deepStrictEqual(call.args.slice(0, 6), ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only']);
    assert.deepStrictEqual(call.refs, [true], '参考图带上了');
    assert.match(call.prompt, /木桌上的一只陶杯/);
    assert.match(call.prompt, /16:9/);
    assert.strictEqual(call.args[call.args.length - 1], '-');
    // Codex 自己那份不留
    const left = fs.existsSync(path.join(home, 'generated_images')) ? fs.readdirSync(path.join(home, 'generated_images')) : [];
    assert.deepStrictEqual(left, [], 'Codex 文件夹里的那份删掉了');

    // 做不出图：把它说的话告诉用户
    await h.api('create/save', { id: c.id, nodes: [{ id: 'g2', type: 'gen', position: { x: 0, y: 0 }, data: { kind: 'image', model: 'codex:image', prompt: '额度用完', n: 1, ratio: '1:1' } }], edges: [] });
    await h.api('create/run', { canvas: c.id, node: 'g2' });
    const bad = await waitRun(h, c.id, 'g2');
    assert.strictEqual(bad.status, 'error');
    assert.match(bad.error, /usage limit/);
  } finally { await h.stop(); try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) {} }
});

// 2026-11-10 老板的账号下午突然不能用原来的模型了（model_not_found）：出图和 Codex 队友都要自己换一个能用的
test('Codex：账号不让用的模型，换成它自己列出来的能用的', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-codex-home-'));
  for (const f of ['config.toml', 'models_cache.json']) fs.copyFileSync(path.join(__dirname, 'fixtures', 'codex-home', f), path.join(home, f));
  // 队友选的是 gpt-test-sol，账号不让用；列表里下一个 gpt-test-luna 能用
  const h = await startHola({ config: CONFIG, settings: { autoMemory: false, memberPrefs: { codex: { model: 'gpt-test-sol' } } }, env: { CODEX_HOME: home, HOLA_CREATE_CODEX: '1', FAKE_CODEX_GONE: 'gpt-test-sol' } });
  try {
    await until(async () => { const x = (await h.api('create/providers')).providers.find((y) => y.id === 'codex'); return x && x.ready; }, 'Codex 这一家接好');
    const c = await h.api('create/new', { title: '换模型' });
    await h.api('create/save', { id: c.id, nodes: [{ id: 'g1', type: 'gen', position: { x: 0, y: 0 }, data: { kind: 'image', model: 'codex:image', prompt: '一只猫', n: 2, ratio: '1:1' } }], edges: [] });
    await h.api('create/run', { canvas: c.id, node: 'g1' });
    const r = await waitRun(h, c.id, 'g1');
    assert.strictEqual(r.status, 'done', JSON.stringify(r));
    assert.strictEqual(r.files.length, 2);
    const call = JSON.parse(fs.readFileSync(path.join(home, 'last-image-call.json'), 'utf8'));
    assert.strictEqual(call.args[call.args.indexOf('-m') + 1], 'gpt-test-luna', '换成了能用的模型');
    assert.ok(call.args.includes('model_reasoning_effort=low'), '出图用最浅的思考深度');
    // Codex 队友干活也一样：这一轮直接用能用的那个，回复照常出来
    const conv = await h.newConv();
    await h.post('send', { conv, text: '@Codex 你好' });
    const m = await until(async () => ((await h.conv(conv)).messages || []).find((x) => x.from === 'codex' && x.status !== 'running'), 'Codex 回复');
    assert.strictEqual(m.status, 'done', JSON.stringify(m).slice(0, 400));
    assert.strictEqual(m.model, 'gpt-test-luna');
  } finally { await h.stop(); try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) {} }
});

test('Codex 队友：第一次被拒就换模型重做，老板看到的是正常的回复', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-codex-home-'));
  for (const f of ['config.toml', 'models_cache.json']) fs.copyFileSync(path.join(__dirname, 'fixtures', 'codex-home', f), path.join(home, f));
  // 没选模型 = 用 config.toml 里的 gpt-test-luna，被拒；换成列表里的 gpt-test-sol
  const h = await startHola({ config: CONFIG, settings: { autoMemory: false }, env: { CODEX_HOME: home, FAKE_CODEX_GONE: 'gpt-test-luna' } });
  try {
    const conv = await h.newConv();
    await h.post('send', { conv, text: '@Codex 你好' });
    const m = await until(async () => ((await h.conv(conv)).messages || []).find((x) => x.from === 'codex' && x.status !== 'running'), 'Codex 回复');
    assert.strictEqual(m.status, 'done', JSON.stringify(m).slice(0, 400));
    assert.strictEqual(m.model, 'gpt-test-sol');
    assert.match(m.text, /在线/);
  } finally { await h.stop(); try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) {} }
});

test('创作：演示模式里没有真的 Codex，这一家不算接好', async () => {
  const h = await startHola();
  try {
    const p = (await h.api('create/providers')).providers.find((y) => y.id === 'codex');
    assert.ok(p && !p.ready && p.noKey);
  } finally { await h.stop(); }
});
