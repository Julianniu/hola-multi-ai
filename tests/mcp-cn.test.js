// 国内应用接入（MCP 第一批）：网址、参数、请求头、环境变量里的钥匙都不发给页面（出错信息里也不带），
// 原样发回的遮住的值 = 保持不变；老式 SSE 连接；应用市场的模板；授权到期提醒。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const FAKE_MCP = path.join(__dirname, 'fixtures', 'fake-mcp.js');
const getJson = async (h, p) => (await fetch(h.base + p)).json();
const TOOLS = [{ name: 'list_docs', description: '列出文档', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }];
const answer = (m) => (m.method === 'initialize' ? { jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } }
  : m.method === 'tools/list' ? { jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } });
const body = (req) => new Promise((ok) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => ok(b)); });

// 一个本机的假服务：/mcp = 新式 Streamable HTTP，/sse + /messages = 老式 SSE，/boom = 出错时把网址原样说出来
function fakeServer() {
  const seen = [];
  let stream = null;
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    seen.push({ method: req.method, path: u.pathname, auth: req.headers.authorization || '' });
    if (u.pathname === '/mcp' && req.method === 'POST') {
      const m = JSON.parse(await body(req));
      if (m.id === undefined) { res.writeHead(202); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(answer(m)));
    }
    if (u.pathname === '/sse' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write('event: endpoint\ndata: /messages?sessionId=abc\n\n');
      stream = res;
      return;
    }
    if (u.pathname === '/sse' && req.method === 'POST') { res.writeHead(405); return res.end('method not allowed'); }
    if (u.pathname === '/messages' && req.method === 'POST') {
      const m = JSON.parse(await body(req));
      res.writeHead(202); res.end('Accepted');
      if (m.id !== undefined && stream) stream.write(`event: message\ndata: ${JSON.stringify(answer(m))}\n\n`);
      return;
    }
    if (u.pathname === '/boom') { await body(req); res.writeHead(500); return res.end('bad request to ' + req.url); }
    res.writeHead(404); res.end('no');
  });
  return { srv, seen, listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port))) };
}

describe('国内应用接入（MCP 第一批）', () => {
  const hs = [];
  const fakes = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } for (const f of fakes) f.srv.close(); });

  it('钥匙不外露：网址里的 key、参数里的 -s、请求头、环境变量都遮住，出错信息里也换掉；原样发回 = 保持不变', async () => {
    const f = fakeServer(); fakes.push(f);
    const port = await f.listen();
    const h = await startHola({ settings: { autoMemory: false } });
    hs.push(h);
    const SECRETS = ['URLKEY-7f3a9c1e', 'ARGSECRET-55aa', 'HDRTOKEN-9911', 'ENVSECRET-4242', 'BOOMKEY-8080'];
    const a = await h.post('mcp/save', { server: { name: '地图', preset: 'amap', kind: 'http', url: `http://127.0.0.1:${port}/mcp?key=${SECRETS[0]}`, headers: { Authorization: 'Bearer ' + SECRETS[2] } } });
    assert.equal(a.server.error, '', JSON.stringify(a));
    assert.deepEqual(a.server.tools.map((t) => t.name), ['list_docs']);
    const b = await h.post('mcp/save', { server: { name: '本机', kind: 'stdio', command: 'node', args: [FAKE_MCP, '-s', SECRETS[1]], env: { APP_SECRET: SECRETS[3] } } });
    assert.equal(b.server.error, '', JSON.stringify(b));
    const c = await h.post('mcp/save', { server: { name: '会出错', kind: 'http', url: `http://127.0.0.1:${port}/boom?access_token=${SECRETS[4]}`, headers: {} } });
    assert.match(c.server.error, /HTTP 500/, '出错了');
    const pub = await getJson(h, '/api/mcp');
    const raw = JSON.stringify(pub) + JSON.stringify(a) + JSON.stringify(b) + JSON.stringify(c);
    for (const s of SECRETS) assert.ok(!raw.includes(s), '页面拿不到 ' + s);
    const amap = pub.servers.find((s) => s.name === '地图'), local = pub.servers.find((s) => s.name === '本机');
    assert.equal(amap.url, `http://127.0.0.1:${port}/mcp?key=••••9c1e`);
    assert.equal(amap.urlMasked, true);
    assert.deepEqual(local.args.slice(1), ['-s', '••••55aa']);
    assert.equal(local.argsMasked, true);
    assert.equal(amap.logo, 'amap', '模板带着 logo');
    // 把页面拿到的样子原样发回（遮住的网址、参数 = {keep:true}）：原来的值保留，工具不用重测
    const r = await h.post('mcp/save', { server: { ...amap, name: '高德', url: { keep: true } } });
    assert.equal(r.server.error, '');
    const r2 = await h.post('mcp/save', { server: { ...local, args: { keep: true } } });
    assert.equal(r2.server.error, '', '参数里的钥匙还在，服务照样连得上');
    const saved = JSON.parse(fs.readFileSync(path.join(h.dir, 'data', 'mcp.json'), 'utf8')).servers;
    assert.equal(saved.find((s) => s.name === '高德').url, `http://127.0.0.1:${port}/mcp?key=${SECRETS[0]}`);
    assert.deepEqual(saved.find((s) => s.name === '本机').args.slice(1), ['-s', SECRETS[1]]);
    // 开关、谁能用只改那一项，不碰网址
    await h.post('mcp/toggle', { id: amap.id, patch: { on: false } });
    const after1 = JSON.parse(fs.readFileSync(path.join(h.dir, 'data', 'mcp.json'), 'utf8')).servers.find((s) => s.id === amap.id);
    assert.equal(after1.on, false);
    assert.equal(after1.url, `http://127.0.0.1:${port}/mcp?key=${SECRETS[0]}`);
    // 模板 key= 后面空着：直接说
    const e = await h.post('mcp/save', { server: { name: '空钥匙', preset: 'amap', kind: 'http', url: 'https://mcp.amap.com/mcp?key=' } });
    assert.match(JSON.stringify(e), /还没填/);
  });

  it('老式 SSE：网址以 /sse 结尾自动认出来，从事件流里拿消息地址和回答；请求头两边都带', async () => {
    const f = fakeServer(); fakes.push(f);
    const port = await f.listen();
    const h = await startHola({ settings: { autoMemory: false } });
    hs.push(h);
    const r = await h.post('mcp/save', { server: { name: '老服务', kind: 'http', url: `http://127.0.0.1:${port}/sse`, headers: { Authorization: 'Bearer sse-key-1' } } });
    assert.equal(r.server.error, '', JSON.stringify(r));
    assert.equal(r.server.kind, 'sse');
    assert.deepEqual(r.server.tools.map((t) => t.name), ['list_docs']);
    assert.ok(f.seen.some((x) => x.method === 'GET' && x.path === '/sse' && x.auth === 'Bearer sse-key-1'), '事件流带请求头');
    assert.ok(f.seen.some((x) => x.method === 'POST' && x.path === '/messages' && x.auth === 'Bearer sse-key-1'), '发消息也带请求头');
  });

  it('应用市场：分类、logo、去拿密钥的链接都在；授权到期提醒（飞书个人网址 7 天）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-mcpcn-'));
    const data = path.join(dir, 'data');
    fs.mkdirSync(data, { recursive: true });
    const old = Date.now() - 8 * 24 * 3600 * 1000;
    fs.writeFileSync(path.join(data, 'mcp.json'), JSON.stringify({ servers: [
      { id: 'feishu_url_ab12', name: '飞书', preset: 'feishu_url', kind: 'http', url: 'https://mcp.feishu.cn/mcp/abcdefghijklmnop', wholeUrl: true, expires: 7, authAt: old, env: {}, headers: {}, on: true, who: 'all', ask: 'write', tools: [] },
      { id: 'wecom_cd34', name: '企微', preset: 'wecom', kind: 'http', url: 'https://qyapi.weixin.qq.com/mcp/bot?apikey=zzzzyyyyxxxx', wholeUrl: true, expires: 7, authAt: Date.now() - 2 * 24 * 3600 * 1000, env: {}, headers: {}, on: true, who: 'all', ask: 'write', tools: [] },
    ] }));
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DATA_DIR: data } });
    hs.push(h);
    const pub = await getJson(h, '/api/mcp');
    const raw = JSON.stringify(pub);
    assert.ok(!raw.includes('abcdefghijklmnop') && !raw.includes('zzzzyyyyxxxx'), '整段网址就是钥匙的，整段遮住');
    const fs1 = pub.servers.find((s) => s.id === 'feishu_url_ab12'), wc = pub.servers.find((s) => s.id === 'wecom_cd34');
    assert.equal(fs1.reauth, true, '过了 7 天：需要重新授权');
    assert.equal(fs1.get, 'https://open.feishu.cn/page/mcp');
    assert.equal(wc.reauth, false);
    assert.ok(wc.expiresAt > Date.now() + 4 * 24 * 3600 * 1000, '还剩 5 天左右');
    for (const k of ['dingtalk', 'dingtalk_url', 'feishu', 'feishu_url', 'wecom', 'tencent_docs', 'amap', 'baidu_map', 'baidu_pan', 'remote', 'local']) assert.ok(pub.presets.some((p) => p.key === k), '有模板 ' + k);
    const feishu = pub.presets.find((p) => p.key === 'feishu');
    assert.deepEqual(feishu.args, ['-y', '@larksuiteoapi/lark-mcp', 'mcp']);
    assert.deepEqual(Object.keys(feishu.env), ['APP_ID', 'APP_SECRET'], '飞书的钥匙放环境变量里（页面上遮住）');
    assert.ok(pub.cats.length >= 4);
    for (const p of pub.presets.filter((x) => x.logo)) assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'apps', p.logo + '.png')), 'logo 文件在 ' + p.logo);
    const img = await fetch(h.base + '/apps/feishu.png');
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    // 重新贴了网址（钥匙变了）= 重新授权，提醒消失
    const r = await h.post('mcp/save', { server: { ...fs1, url: 'http://127.0.0.1:9/mcp/newnewnewnew' } });
    assert.equal(r.status, 200);
    const again = (await getJson(h, '/api/mcp')).servers.find((s) => s.id === 'feishu_url_ab12');
    assert.ok(again.expiresAt > Date.now() + 6 * 24 * 3600 * 1000, '重新算 7 天');
    assert.equal(again.reauth, again.error ? /40[13]/.test(again.error) : false);
  });
});
