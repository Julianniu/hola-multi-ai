// 密码保存器什么时候去碰系统保险箱（5.7.4）。Mac 上问一句"保险箱能不能用"就要读钥匙串，换了安装包系统会弹密码框，
// 而且是同步的：框没处理完整个 HolaBot 都停着（5.7.3 装到老板的 Mac 上就卡在这）。
// 所以：启动时、列清单时、打开没存过密码的网站时都不碰；存密码、打开存过密码的网站时才碰。
// 这里用一个假的 electron（数着被问了几次）直接测 desktop/vault.js，哪台电脑上都能跑。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const VAULT = path.join(__dirname, '..', 'desktop', 'vault.js');
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
const dirs = [];
after(() => { Object.defineProperty(process, 'platform', realPlatform); for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} } });

// 假的系统保险箱：asked = 被问了几次（Mac 上每一次都可能弹框）；ok = 这次答不答应
function load(platform, dir, box) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  const fake = {
    app: { getPath: () => dir },
    safeStorage: {
      isEncryptionAvailable() { box.asked++; return box.ok; },
      encryptString(s) { box.touched++; return Buffer.from('enc:' + s); },
      decryptString(b) { box.touched++; const s = b.toString(); if (!s.startsWith('enc:')) throw new Error('bad'); return s.slice(4); },
    },
  };
  const orig = Module._load;
  Module._load = function (request, ...rest) { return request === 'electron' ? fake : orig.call(this, request, ...rest); };
  try { delete require.cache[require.resolve(VAULT)]; return require(VAULT).createVault(''); } finally { Module._load = orig; }
}
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-vault-')); dirs.push(d); return d; };

describe('密码保存器：什么时候碰系统保险箱', () => {
  it('Mac：启动、列清单、打开没存过密码的网站都不碰钥匙串；存密码时才碰', () => {
    const dir = tmp(), box = { asked: 0, touched: 0, ok: true };
    const v = load('darwin', dir, box);
    const l = v.list();
    assert.equal(l.available, true, '设置里照常显示能用');
    assert.deepEqual(l.logins, []);
    assert.deepEqual(v.find('https://a.example.com'), [], '没存过这个网站');
    assert.equal(v.state('https://a.example.com', 'u', 'p'), 'new');
    assert.equal(v.likely(), true);
    assert.deepEqual([box.asked, box.touched], [0, 0], '到这里一次都没碰钥匙串');
    assert.deepEqual(v.save({ origin: 'https://a.example.com', user: 'u', password: 'p1' }), { ok: true });
    assert.equal(box.asked, 1, '存的时候才问');
    assert.ok(!fs.readFileSync(path.join(dir, 'logins.json'), 'utf8').includes('"p1"'), '不落明文');
    v.list(); v.save({ origin: 'https://a.example.com', user: 'u', password: 'p2' });
    assert.equal(box.asked, 1, '问到"能用"就记住，不反复问');
  });

  it('Mac：换了安装包重新启动——列清单不碰；打开存过密码的那个网站才碰，别的网站不碰', () => {
    const dir = tmp(), first = { asked: 0, touched: 0, ok: true };
    load('darwin', dir, first).save({ origin: 'https://a.example.com', user: 'u', password: 'p1' });
    const box = { asked: 0, touched: 0, ok: true };
    const v = load('darwin', dir, box);   // 重新启动
    assert.equal(v.list().logins.length, 1);
    assert.deepEqual(v.find('https://other.example.com'), []);
    assert.deepEqual([box.asked, box.touched], [0, 0], '启动和别的网站都不碰');
    const got = v.find('https://a.example.com');
    assert.deepEqual(got.map((x) => [x.user, x.password]), [['u', 'p1']]);
    assert.equal(box.asked, 1);
    assert.equal(v.state('https://a.example.com', 'u', 'p1'), 'same');
    assert.equal(v.state('https://a.example.com', 'u', 'p9'), 'changed');
  });

  it('Mac：老板在系统弹框里点了拒绝——不存、不写明文；下次再存时重新问', () => {
    const dir = tmp(), box = { asked: 0, touched: 0, ok: false };
    const v = load('darwin', dir, box);
    assert.deepEqual(v.save({ origin: 'https://a.example.com', user: 'u', password: 'p1' }), { error: 'unavailable' });
    assert.equal(fs.existsSync(path.join(dir, 'logins.json')), false);
    box.ok = true;
    assert.deepEqual(v.save({ origin: 'https://a.example.com', user: 'u', password: 'p1' }), { ok: true });
    assert.equal(box.asked, 2);
  });

  it('Windows：照旧，列清单时就问（DPAPI 不弹框），保险箱用不了就如实显示', () => {
    const box = { asked: 0, touched: 0, ok: false };
    const v = load('win32', tmp(), box);
    assert.equal(v.list().available, false);
    assert.ok(box.asked >= 1);
    assert.equal(v.likely(), false, '用不了就不提示保存');
  });
});
