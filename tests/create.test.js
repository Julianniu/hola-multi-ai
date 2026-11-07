// 5.0 创作模式（后台）：画布存取、上传素材、生成节点（参考图 + 文字接进提示词）、结果下载回本机、
// 各家 Key 只存在本机且页面上看不到、出错信息不带 Key、通用接口（OpenAI 兼容）
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { startHola, freePort, sleep } = require('./helpers');

async function waitRun(h, canvas, node, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const c = await h.api('create/canvas?id=' + canvas);
    const n = c.nodes.find((x) => x.id === node);
    const r = n && (n.data.runs || []).slice(-1)[0];
    if (r && !['running', 'queued'].includes(r.status)) return { c, n, r };
    await sleep(80);
  }
  throw new Error('一直没生成完\n' + h.log().slice(-1500));
}

test('创作模式：画布、素材、生成、Key 保密', async () => {
  const h = await startHola();
  const port = await freePort();
  const seen = [];
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108020000009077' + '53de0000000c4944415408d763f8cfc0f00000030101009c52e6a80000000049454e44ae426082', 'hex');
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      if (req.url === '/f.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(png); }
      seen.push({ url: req.url, auth: req.headers.authorization, body: b ? JSON.parse(b) : null });
      if (/bad-key/.test(req.headers.authorization || '')) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'invalid key sk-bad-key-123456' } })); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const body = b ? JSON.parse(b) : {};
      res.end(JSON.stringify({ data: [body.model === 'img-url' ? { url: `http://127.0.0.1:${port}/f.png` } : { b64_json: png.toString('base64') }] }));
    });
  }).listen(port, '127.0.0.1');
  try {
    assert.strictEqual((await fetch(h.base + '/api/create/list')).status, 403, '没口令不行');
    const c = await h.api('create/new', { title: '新品主图' });
    assert.ok(c.id && /^cv-/.test(c.id));
    assert.ok(fs.existsSync(path.join(h.workspace, '创作', c.id, 'canvas.json')), '画布存在工作区的“创作”文件夹里');
    assert.ok(!(await h.init()).convs.some((x) => x.id === c.id), '画布不是对话，不进聊天侧栏');

    // 上传素材（只收图片、视频、音频）
    const up = await (await fetch(`${h.base}/api/create/upload?canvas=${c.id}&name=${encodeURIComponent('白底图.png')}`, { method: 'POST', headers: { 'X-Hola': '1', 'X-Hola-Token': h.token }, body: png })).json();
    assert.strictEqual(up.file, '素材/白底图.png');
    const bad = await fetch(`${h.base}/api/create/upload?canvas=${c.id}&name=a.exe`, { method: 'POST', headers: { 'X-Hola': '1', 'X-Hola-Token': h.token }, body: Buffer.from('x') });
    assert.strictEqual(bad.status, 400);

    // 演示模型：素材 + 文字连到生成节点
    const nodes = [
      { id: 'a1', type: 'asset', position: { x: 0, y: 0 }, data: { file: up.file } },
      { id: 'n1', type: 'note', position: { x: 0, y: 300 }, data: { text: '卖点：防水' } },
      { id: 'g1', type: 'gen', position: { x: 300, y: 0 }, data: { kind: 'image', model: 'demo:demo-image', prompt: '浴室里的音箱', n: 2, ratio: '1:1' } },
    ];
    const edges = [{ id: 'e1', source: 'a1', target: 'g1' }, { id: 'e2', source: 'n1', target: 'g1' }];
    assert.strictEqual((await h.api('create/save', { id: c.id, nodes, edges })).status, 200);
    assert.strictEqual((await h.api('create/run', { canvas: c.id, node: 'g1' })).status, 200);
    const { r } = await waitRun(h, c.id, 'g1');
    assert.strictEqual(r.status, 'done', JSON.stringify(r));
    assert.strictEqual(r.files.length, 2);
    assert.match(r.prompt, /浴室里的音箱[\s\S]*卖点：防水/, '文字节点接在提示词后面');
    for (const f of r.files) assert.ok(fs.existsSync(path.join(h.workspace, '创作', c.id, f)), '结果下载回本机');
    const img = await fetch(`${h.base}/api/create/file?canvas=${c.id}&path=${encodeURIComponent(r.files[0])}&t=${h.token}`);
    assert.strictEqual(img.status, 200);
    assert.strictEqual((await fetch(`${h.base}/api/create/file?canvas=${c.id}&path=${encodeURIComponent('../canvas.json')}&t=${h.token}`)).status, 404, '只能拿素材和结果');
    // 页面再存一次（带着旧的 runs）不会把生成记录冲掉
    await h.api('create/save', { id: c.id, nodes: nodes.map((n) => (n.id === 'g1' ? { ...n, data: { ...n.data, runs: [] } } : n)), edges });
    assert.strictEqual((await h.api('create/canvas?id=' + c.id)).nodes.find((n) => n.id === 'g1').data.runs.length, 1);

    // 通用接口（OpenAI 兼容）：Key 不发给页面，出错信息不带 Key
    await h.api('create/key', { provider: 'custom', fields: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-good-key-abcdef', models: 'img-1' } });
    let pub = (await h.api('create/providers')).providers.find((p) => p.id === 'custom');
    assert.ok(pub.ready);
    assert.ok(!JSON.stringify(pub).includes('sk-good-key-abcdef'), 'Key 不出现在页面上');
    assert.strictEqual(pub.fields.find((f) => f.key === 'apiKey').value, '••••cdef');
    // 页面上没改（送回遮住的值）就保持原样
    await h.api('create/key', { provider: 'custom', fields: { apiKey: { keep: true }, models: 'img-1' } });
    const t = await h.api('create/test', { provider: 'custom' });
    assert.ok(t.ok, JSON.stringify(t));
    assert.strictEqual(seen.pop().auth, 'Bearer sk-good-key-abcdef');
    await h.api('create/save', { id: c.id, nodes: [...nodes, { id: 'g2', type: 'gen', position: { x: 600, y: 0 }, data: { kind: 'image', model: 'custom:img-1', prompt: '一只猫', n: 1 } }], edges: [...edges, { id: 'e3', source: 'g1', target: 'g2' }] });
    await h.api('create/run', { canvas: c.id, node: 'g2' });
    const r2 = (await waitRun(h, c.id, 'g2')).r;
    assert.strictEqual(r2.status, 'done', JSON.stringify(r2));
    assert.strictEqual(seen.pop().body.prompt, '一只猫');
    // 结果是链接：马上下载回本机（各家的链接几个小时就失效）
    await h.api('create/key', { provider: 'custom', fields: { apiKey: { keep: true }, models: 'img-1, img-url' } });
    await h.api('create/save', { id: c.id, nodes: [...nodes, { id: 'g2', type: 'gen', position: { x: 600, y: 0 }, data: { kind: 'image', model: 'custom:img-1', prompt: '一只猫', n: 1 } }, { id: 'g3', type: 'gen', position: { x: 900, y: 0 }, data: { kind: 'image', model: 'custom:img-url', prompt: '狗', n: 1 } }], edges });
    const rg3 = await h.api('create/run', { canvas: c.id, node: 'g3' });
    assert.strictEqual(rg3.status, 200, JSON.stringify(rg3));
    const r4 = (await waitRun(h, c.id, 'g3')).r;
    assert.strictEqual(r4.status, 'done', JSON.stringify(r4));
    assert.ok(fs.readFileSync(path.join(h.workspace, '创作', c.id, r4.files[0])).equals(png), '下载下来的就是那张图');
    await h.api('create/key', { provider: 'custom', fields: { apiKey: 'sk-bad-key-123456' } });
    await h.api('create/run', { canvas: c.id, node: 'g2' });
    const r3 = (await waitRun(h, c.id, 'g2')).r;
    assert.strictEqual(r3.status, 'error');
    assert.ok(!r3.error.includes('sk-bad-key-123456'), '出错信息里不带 Key：' + r3.error);
    assert.ok(!fs.readFileSync(path.join(h.workspace, '创作', c.id, 'canvas.json'), 'utf8').includes('sk-'), '画布文件里没有 Key');

    // 删除画布 = 真删
    await h.api('create/delete', { id: c.id });
    assert.ok(!fs.existsSync(path.join(h.workspace, '创作', c.id)));
  } finally { srv.close(); await h.stop(); }
});

test('本机扩展：用户文件夹里的模型能登记、有自己的测试；坏文件不影响别的模型', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-plugins-'));
  fs.writeFileSync(path.join(dir, 'broken.mjs'), 'throw new Error("坏的");\n');
  fs.writeFileSync(path.join(dir, 'mine.mjs'), `export default function ({ register, helpers }) {
    register({ id: 'mine', name: '本机模型', mark: 'M', color: '#000', get: '', fields: [], tested: true, hint: '不用填 Key',
      models: [{ id: 'm1', name: 'M1', kind: 'image', refs: 2, maxN: 2 }],
      async test() { return '本机扩展能用'; },
      async image(_c, req) { return { files: [{ b64: 'iVBORw0KGgo=', mime: 'image/png' }] }; } }, true);
  }\n`);
  const h = await startHola({ env: { HOLA_CREATE_PLUGINS: dir } });
  try {
    let list = [];
    for (let i = 0; i < 50 && !list.some((p) => p.id === 'mine'); i++) { list = (await h.api('create/providers')).providers; await sleep(100); }
    assert.equal(list[0].id, 'mine', '排在最前面');
    assert.equal(list[0].hint, '不用填 Key');
    assert.ok(list.some((p) => p.id === 'ark'), '别的模型还在');
    assert.equal((await h.api('create/key', { provider: 'mine', fields: {} })).ok, true);
    const t = await h.api('create/test', { provider: 'mine' });
    assert.equal(t.note, '本机扩展能用', '用扩展自己的测试，不生成图片');
    const c = await h.api('create/new', { title: 'x' });
    await h.api('create/save', { id: c.id, nodes: [{ id: 'g', type: 'gen', position: { x: 0, y: 0 }, data: { kind: 'image', model: 'mine:m1', prompt: '猫', n: 1, ratio: '1:1' } }], edges: [] });
    await h.api('create/run', { canvas: c.id, node: 'g' });
    const { r } = await waitRun(h, c.id, 'g');
    assert.equal(r.status, 'done');
  } finally { await h.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
