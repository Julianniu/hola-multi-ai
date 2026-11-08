// 5.2.2 首次使用指引：什么时候弹（settings.guide = 'pending'），看完 / 跳过后不再弹（'done'）。
// 只在"这台电脑上第一次登录，而且是新注册的账号或者还没有能干活的队友"时由登录打开；演示版、早就登录着的老用户都不弹。
// 指引页面本身在 app.test.js 里点一遍。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { startHola } = require('./helpers');

// 假的 HolaBot 云端：第一次登录是新注册（isNew），之后都是老账号
function fakeCloud(firstIsNew = true) {
  let logins = 0;
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      if (req.url === '/api/auth/start') return send(200, { ok: true, devCode: '123456' });
      if (req.url === '/api/auth/verify') return send(200, { ok: true, token: 'tok-1', user: { id: 'u1', email: 'boss@example.com', role: 'user', name: '' }, isNew: firstIsNew && logins++ === 0 });
      if (req.url === '/api/me') return send(200, { user: { id: 'u1', email: 'boss@example.com', role: 'user' } });
      if (req.url === '/api/auth/logout') return send(200, { ok: true });
      send(404, { error: 'not_found' });
    });
  });
  return { srv, listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`))) };
}
const signIn = async (h) => { await h.post('account/start', { email: 'boss@example.com' }); return h.post('account/verify', { email: 'boss@example.com', code: '123456', agree: true }); };
const guideOf = async (h) => (await h.init()).settings.guide;
const savedGuide = (h) => JSON.parse(fs.readFileSync(path.join(h.dataDir, 'settings.json'), 'utf8')).guide;
// 一个队友都连不上的电脑（命令不存在）
const NOBODY = { members: { claude: { name: 'Claude', cmd: 'hola-no-such-cli-xyz', args: [], parser: 'plain' } } };

describe('首次使用指引', () => {
  const hs = [], clouds = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } for (const c of clouds) c.srv.close(); });

  it('新注册的账号登录后打开指引；看完记成 done，退出再登录也不再弹；只认 done / pending', async () => {
    const c = fakeCloud(); clouds.push(c);
    const h = await startHola({ env: { HOLA_CLOUD: await c.listen(), HOLA_REQUIRE_LOGIN: '1' } });
    hs.push(h);
    assert.equal(await guideOf(h), undefined, '还没登录：不弹');
    const v = await signIn(h);
    assert.equal(v.isNew, true);
    assert.equal(await guideOf(h), 'pending', '新注册 → 登录后先走指引');
    assert.equal(savedGuide(h), 'pending', '存进了设置文件，关掉重开还在');
    assert.equal((await h.post('settings', { guide: 'whatever' })).status, 200);
    assert.equal(await guideOf(h), 'pending', '别的值不认');
    await h.post('settings', { guide: 'done' });
    assert.equal(await guideOf(h), 'done');
    assert.equal(savedGuide(h), 'done');
    await h.post('account/logout', {});
    const v2 = await signIn(h);
    assert.equal(v2.isNew, false);
    assert.equal(await guideOf(h), 'done', '看过了：再登录不弹');
    // 设置 → 通用 → 再看一遍
    await h.post('settings', { guide: 'pending' });
    assert.equal(await guideOf(h), 'pending');
  });

  it('老账号在已经有队友的电脑上登录：不弹', async () => {
    const c = fakeCloud(false); clouds.push(c);
    const h = await startHola({ env: { HOLA_CLOUD: await c.listen(), HOLA_REQUIRE_LOGIN: '1' } });
    hs.push(h);
    assert.ok((await h.init()).members.some((m) => m.online), '演示队友在线');
    assert.equal((await signIn(h)).isNew, false);
    assert.equal(await guideOf(h), undefined);
  });

  it('老账号在一台还没有能干活的队友的新电脑上登录：弹', async () => {
    const c = fakeCloud(false); clouds.push(c);
    const h = await startHola({ config: NOBODY, env: { HOLA_CLOUD: await c.listen(), HOLA_REQUIRE_LOGIN: '1' } });
    hs.push(h);
    assert.ok(!(await h.init()).members.some((m) => m.online), '没有在线的队友');
    assert.equal((await signIn(h)).isNew, false);
    assert.equal(await guideOf(h), 'pending');
  });

  it('不用登录的时候（演示版）从来不弹', async () => {
    const h = await startHola();
    hs.push(h);
    assert.equal((await h.post('hub')).status, 200);
    assert.equal(await guideOf(h), undefined);
  });
});
