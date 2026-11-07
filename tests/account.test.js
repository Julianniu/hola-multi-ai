// HolaBot 账号（老板定的：不登录不能用；登录一次一直保持，除非退出）：一个假的云端代替 hola-ai.app
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { startHola, sleep } = require('./helpers');

function fakeCloud() {
  const st = { revoked: false, seen: [], loggedOut: 0, agreed: [], name: '', deleted: 0, logins: 0 };
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const body = b ? JSON.parse(b) : {};
      const send = (code, j) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
      const authed = req.headers.authorization === 'Bearer tok-123' && !st.revoked;
      st.seen.push({ url: req.url, version: req.headers['x-holabot-version'], auth: req.headers.authorization || '' });
      if (req.url === '/api/auth/start') return body.email === 'boss@example.com' ? send(200, { ok: true, devCode: '123456' }) : send(400, { error: 'bad_email' });
      if (req.url === '/api/auth/verify') {
        if (body.code !== '123456') return send(400, { error: 'wrong_code' });
        assert.equal(body.client, 'app');
        st.agreed.push(body.agree);
        return send(200, { ok: true, token: 'tok-123', user: { id: 'u1', email: 'boss@example.com', role: 'user', name: st.name }, isNew: st.logins++ === 0 });
      }
      if (req.url === '/api/me') return authed ? send(200, { user: { id: 'u1', email: 'boss@example.com', role: 'user' } }) : send(401, { error: 'login_required' });
      if (req.url === '/api/me/devices') return authed ? send(200, { devices: [{ id: 'abcdef0123456789', kind: 'app', device: 'PC', last_seen: Date.now(), current: true }] }) : send(401, { error: 'login_required' });
      if (req.url === '/api/auth/logout') { st.loggedOut++; return send(200, { ok: true }); }
      if (req.url === '/api/me/profile') { if (!authed) return send(401, { error: 'login_required' }); st.name = body.name; return send(200, { ok: true, user: { id: 'u1', email: 'boss@example.com', role: 'user', name: body.name } }); }
      if (req.url === '/api/me/delete') { if (!authed || body.confirm !== true) return send(400, { error: 'confirm_required' }); st.deleted++; return send(200, { ok: true }); }
      send(404, { error: 'not_found' });
    });
  });
  return { st, srv, listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`))) };
}

describe('HolaBot 账号', () => {
  const hs = [];
  const clouds = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } for (const c of clouds) c.srv.close(); });

  it('不登录不能用；邮箱验证码登录后能用；重启后还是登录状态；在别处被踢 / 退出登录 → 回到登录页', async () => {
    const c = fakeCloud(); clouds.push(c);
    const url = await c.listen();
    // 数据文件夹自己建（测试助手停掉 Hola 时会删掉它自己的临时文件夹），重启时接着用
    const dataDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'hola-acct-'));
    const env = { HOLA_CLOUD: url, HOLA_REQUIRE_LOGIN: '1', HOLA_HEARTBEAT_MS: '300', HOLA_DATA_DIR: dataDir };
    let h = await startHola({ env });
    hs.push(h);
    assert.deepEqual((await (await fetch(h.base + '/api/account')).json()), { required: true, user: null, site: url });
    const no = await h.post('hub');
    assert.equal(no.status, 401); assert.equal(no.login, true, '没登录：什么都做不了，页面弹登录页');
    assert.equal((await h.post('account/start', { email: 'nope' })).error, 'bad_email');
    const s = await h.post('account/start', { email: 'boss@example.com' });
    assert.equal(s.devCode, '123456');
    assert.equal((await h.post('account/verify', { email: 'boss@example.com', code: '000000' })).error, 'wrong_code');
    const v = await h.post('account/verify', { email: 'boss@example.com', code: '123456', agree: true });
    assert.equal(v.user.email, 'boss@example.com');
    assert.equal(v.isNew, true, '第一次登录 = 注册，页面接着问称呼');
    assert.deepEqual(c.st.agreed.slice(-1), [true], '勾选了同意协议，告诉云端');
    assert.equal((await h.post('account/profile', { name: '老王' })).user.name, '老王');
    assert.equal((await (await fetch(h.base + '/api/account')).json()).user.name, '老王', '称呼记在本机账号里');
    assert.ok(fs.existsSync(path.join(dataDir, 'account.json')), '令牌存在本机');
    assert.equal((await h.post('hub')).status, 200, '登录后能用');
    // 每小时打招呼（测试里 0.3 秒）：带上令牌和版本号，后台据此算活跃
    for (let i = 0; i < 50 && !c.st.seen.some((x) => x.url === '/api/me' && x.auth === 'Bearer tok-123'); i++) await sleep(100);
    assert.ok(c.st.seen.some((x) => x.url === '/api/me' && x.auth === 'Bearer tok-123' && x.version !== undefined), '打招呼带令牌和版本号');
    assert.equal((await (await fetch(h.base + '/api/account/devices')).json()).devices[0].current, true);
    // 重启：还是登录状态
    await h.stop();
    h = await startHola({ env });
    hs.push(h);
    assert.equal((await (await fetch(h.base + '/api/account')).json()).user.email, 'boss@example.com', '重启后不用再登录');
    assert.equal((await h.post('hub')).status, 200);
    // 在别的设备上把这台踢下线：下次打招呼时退回登录页
    c.st.revoked = true;
    for (let i = 0; i < 50 && (await (await fetch(h.base + '/api/account')).json()).user; i++) await sleep(100);
    assert.equal((await (await fetch(h.base + '/api/account')).json()).user, null);
    assert.equal((await h.post('hub')).status, 401);
    // 再登录一次，然后自己退出登录
    c.st.revoked = false;
    await h.post('account/verify', { email: 'boss@example.com', code: '123456' });
    assert.equal((await h.post('hub')).status, 200);
    await h.post('account/logout', {});
    assert.equal(c.st.loggedOut, 1, '云端那边也退出了');
    assert.ok(!fs.existsSync(path.join(dataDir, 'account.json')));
    assert.equal((await h.post('hub')).status, 401);
    // 注销账号：云端删掉，本机退回登录页
    await h.post('account/verify', { email: 'boss@example.com', code: '123456', agree: true });
    assert.equal((await h.post('account/delete', {})).ok, true);
    assert.equal(c.st.deleted, 1);
    assert.equal((await (await fetch(h.base + '/api/account')).json()).user, null);
    assert.equal((await h.post('hub')).status, 401);
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });

  it('演示模式不需要登录（其他测试都在演示模式里跑）', async () => {
    const h = await startHola({});
    hs.push(h);
    assert.equal((await (await fetch(h.base + '/api/account')).json()).required, false);
    assert.equal((await h.post('hub')).status, 200);
  });
});
