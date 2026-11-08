// 5.2 设置 → 接入 AI：粘 Key → 读模型（去掉向量、画图这类）和余额 → 推荐不同家的队友 → 每位先试通才加进团队；
// 名字撞了自动加后缀；没试通的不留；Key 不出现在页面数据里；浏览器登录（PKCE）只认这一次的 state。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const { startHola, freePort } = require('./helpers');

const GOOD = 'sk-good-1234567890', OR_KEY = 'sk-or-good-0987654321';
const MODELS = [
  { id: 'deepseek-ai/DeepSeek-V9', type: 'chat' }, { id: 'Qwen/Qwen9-Max', type: 'chat' }, { id: 'THUDM/GLM-9-Flash', type: 'chat' },
  { id: 'BAAI/bge-m3', type: 'embedding' }, { id: 'black-forest-labs/FLUX.1-dev', type: 'image' }, { id: 'broken/Kimi-K9', type: 'chat' },
];
let challenge = '';
function fakePlatform(port) {
  return http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const auth = req.headers.authorization || '';
      const okKey = auth === 'Bearer ' + GOOD || auth === 'Bearer ' + OR_KEY;
      const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (url.pathname === '/api/v1/auth/keys') {
        const j = JSON.parse(b || '{}');
        const ch = crypto.createHash('sha256').update(j.code_verifier || '').digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        return j.code === 'abc' && ch === challenge ? send(200, { key: OR_KEY }) : send(400, { error: 'bad code' });
      }
      if (!okKey) return send(401, { error: { message: 'invalid key' } });
      if (url.pathname.endsWith('/models')) return send(200, { data: MODELS });
      if (url.pathname === '/v1/user/info') return send(200, { data: { balance: '12.50' } });
      if (url.pathname.endsWith('/chat/completions')) {
        const j = JSON.parse(b || '{}');
        if (/broken/.test(j.model)) return send(500, { error: { message: 'upstream down' } });
        if (j.tools && /GLM/.test(j.model)) return send(400, { error: { message: 'tools is not supported for this model' } });
        const img = (j.messages || []).some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'image_url'));
        if (img && !/Qwen/.test(j.model)) return send(400, { error: { message: 'image input not supported' } });
        if (j.stream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' } }] }) + '\n\n');
          return res.end('data: [DONE]\n\n');
        }
        return send(200, { choices: [{ message: { role: 'assistant', content: 'OK', ...(j.tools ? { tool_calls: [{ id: 't1', type: 'function', function: { name: 'ping', arguments: '{}' } }] } : {}) } }] });
      }
      send(404, { error: 'not found' });
    });
  }).listen(port, '127.0.0.1');
}

describe('接入 AI（5.2）', () => {
  let h, srv;
  before(async () => {
    const port = await freePort();
    srv = fakePlatform(port);
    h = await startHola({ settings: { autoMemory: false }, env: { HOLA_AI_TEST_BASE: `http://127.0.0.1:${port}` } });
  });
  after(async () => { await h.stop(); srv.close(); });
  const state = async () => (await fetch(h.base + '/api/ai')).json();

  it('读模型：Key 不对说清楚；对了只留聊天模型、带余额，推荐三位不同家的队友', async () => {
    const st = await state();
    const p = st.platforms.find((x) => x.id === 'test');
    assert.ok(p && p.kind === 'agg' && p.links[0].url.endsWith('/signup'));
    assert.deepEqual(st.clis.ready.map((c) => c.id), ['claude', 'codex', 'gemini', 'codebuddy']);
    const bad = await h.post('ai/models', { platform: 'test', key: 'sk-wrong-000000' });
    assert.equal(bad.status, 400);
    assert.match(bad.error, /Key 不对/);
    const r = await h.post('ai/models', { platform: 'test', key: GOOD });
    assert.equal(r.status, 200);
    assert.deepEqual(r.models.map((m) => m.id), ['broken/Kimi-K9', 'deepseek-ai/DeepSeek-V9', 'Qwen/Qwen9-Max', 'THUDM/GLM-9-Flash'], '向量、画图模型不算');
    assert.deepEqual(r.balance, { amount: 12.5, currency: 'CNY' });
    assert.deepEqual(r.picks.map((x) => x.role), ['main', 'brain', 'helper']);
    const fams = r.picks.map((x) => x.name);
    assert.equal(new Set(fams).size, 3, '三位来自不同家：' + fams.join(','));
    assert.equal(r.picks.find((x) => x.role === 'helper').model, 'THUDM/GLM-9-Flash', '帮手挑便宜快的');
  });

  it('加进团队：名字撞了加后缀；没试通的不留；不能用工具的标出来；有在线主脑时不换主脑；Key 不进页面数据', async () => {
    const r = await h.post('ai/join', { platform: 'test', key: GOOD, makeMain: false, picks: [
      { model: 'deepseek-ai/DeepSeek-V9', name: 'Claude', role: 'main' },
      { model: 'broken/Kimi-K9', name: 'Kimi', role: 'brain' },
      { model: 'THUDM/GLM-9-Flash', name: 'GLM', role: 'helper' },
    ] });
    assert.equal(r.status, 200);
    const [a, b, c] = r.results;
    assert.equal(a.ok, true); assert.equal(a.name, 'Claude-测试', '和内置的 Claude 重名，加上平台名');
    assert.equal(b.ok, false); assert.match(b.error, /upstream down|500/);
    assert.equal(c.ok, true); assert.equal(c.tools, false, 'GLM 不能用工具');
    assert.equal(a.vision, false, 'DeepSeek 看不了图，试过后取消');
    assert.equal(r.mainChanged, false);
    const init = await (await fetch(h.base + '/api/ai')).text();
    assert.ok(!init.includes(GOOD), '/api/ai 里没有 Key');
    const st = JSON.parse(init);
    const p = st.platforms.find((x) => x.id === 'test');
    assert.deepEqual(p.teammates.sort(), ['Claude-测试', 'GLM']);
    assert.match(p.key, /…7890$/);
    const names = (await h.init()).members.map((m) => m.name);
    assert.ok(!names.includes('Kimi'), '没试通的没留下');
    assert.ok(!JSON.stringify(await h.init()).includes(GOOD), '页面数据里没有 Key');
    // 存过 Key：不粘也能再读
    const again = await h.post('ai/models', { platform: 'test', key: '' });
    assert.equal(again.count, 4);
    const helper = (await h.init()).members.find((m) => m.name === 'GLM');
    assert.equal(helper.role, 'helper');
    // 平台列表里说了不能看图：就算发图不报错（假平台的千问收图），也照平台说的来（真机：deepseek-v4-pro）
    const q = await h.post('ai/join', { platform: 'test', key: '', picks: [{ model: 'Qwen/Qwen9-Max', name: '千问', role: 'brain', vision: false }] });
    assert.equal(q.results[0].ok, true);
    assert.equal(q.results[0].vision, false);
  });

  it('浏览器登录（PKCE）：回来的 state 对了才收 Key，只能用一次', async () => {
    const s = await h.post('ai/oauth/start', { platform: 'testor' });
    const u = new URL(s.url);
    challenge = u.searchParams.get('code_challenge');
    const cb = new URL(u.searchParams.get('callback_url'));
    assert.equal(cb.hostname, 'localhost');
    const wrong = await fetch(`${h.base}/api/ai/oauth/callback?code=abc&state=nope`);
    assert.equal(wrong.status, 400);
    const ok = await fetch(`${h.base}/api/ai/oauth/callback?code=abc&state=${cb.searchParams.get('state')}`);
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /登录好了/);
    const again = await fetch(`${h.base}/api/ai/oauth/callback?code=abc&state=${cb.searchParams.get('state')}`);
    assert.equal(again.status, 400, '同一次登录只能用一次');
    const st = await state();
    assert.match(st.platforms.find((x) => x.id === 'testor').key, /…4321$/);
    const r = await h.post('ai/models', { platform: 'testor', key: '' });
    assert.equal(r.count, 4);
    assert.ok(!JSON.stringify(st).includes(OR_KEY));
  });
});
