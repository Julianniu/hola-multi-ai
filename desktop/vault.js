// 密码保存器（外壳 7，老板 2026-11-10："我们要有一个密码保存器"）：内置浏览器登录过的网站，账号密码存在这台电脑上，
// 下次打开自动填好；队友用内置浏览器帮你办事时也能直接登录，但它看不到密码。
// 密码用系统自带的保险箱加密（Windows 的 DPAPI、Mac 的钥匙串，Electron safeStorage），只有这台电脑上你这个账户解得开；
// 系统保险箱用不了时干脆不存，绝不写明文。解密只在外壳这个进程里做：HolaBot 的页面、后台、队友都拿不到密码本身。
'use strict';
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX = 500;

// extraOrigin：开发版测试用的本机网站（正式版只认 https）
function createVault(extraOrigin) {
  const file = path.join(app.getPath('userData'), 'logins.json');
  let data = { logins: [], never: [] };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && Array.isArray(j.logins)) data = { logins: j.logins.filter((x) => x && x.id && x.origin && typeof x.enc === 'string'), never: Array.isArray(j.never) ? j.never.map(String) : [] };
  } catch (_) {}
  const available = () => { try { return safeStorage.isEncryptionAvailable(); } catch (_) { return false; } };
  const write = () => {
    try { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, file); } catch (_) {}
  };
  // 网站的"门牌号"：协议 + 域名（+ 端口）。只认 https（和开发时放行的那个测试网站）
  function originOf(u) {
    let x;
    try { x = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(String(u)) ? String(u) : 'https://' + String(u).trim()); } catch (_) { return ''; }
    if (extraOrigin && x.origin === extraOrigin) return x.origin;
    return x.protocol === 'https:' && x.hostname.includes('.') ? x.origin : '';
  }
  const pub = (x) => ({ id: x.id, origin: x.origin, user: x.user || '', at: x.at || 0, used: x.used || 0 });
  const dec = (x) => { try { return safeStorage.decryptString(Buffer.from(x.enc, 'base64')); } catch (_) { return null; } };
  const clean = (s, n) => String(s == null ? '' : s).slice(0, n);

  return {
    available,
    originOf,
    list() { return { available: available(), logins: data.logins.map(pub).sort((a, b) => (b.used || b.at) - (a.used || a.at)), never: data.never.slice() }; },
    // 存一条（同一个网站同一个用户名 = 更新密码）
    save(d) {
      const origin = originOf(d && d.origin), user = clean(d && d.user, 200).trim(), password = clean(d && d.password, 500);
      if (!available()) return { error: 'unavailable' };
      if (!origin) return { error: 'origin' };
      if (!password) return { error: 'password' };
      const enc = safeStorage.encryptString(password).toString('base64');
      const old = data.logins.find((x) => x.origin === origin && (x.user || '') === user);
      if (old) { old.enc = enc; old.at = Date.now(); }
      else {
        if (data.logins.length >= MAX) return { error: 'full' };
        data.logins.push({ id: crypto.randomBytes(8).toString('hex'), origin, user, enc, at: Date.now(), used: 0 });
      }
      data.never = data.never.filter((o) => o !== origin);
      write();
      return { ok: true };
    },
    remove(id) { const n = data.logins.length; data.logins = data.logins.filter((x) => x.id !== String(id)); if (data.logins.length !== n) write(); return { ok: true }; },
    // "这个网站不要再问"
    never(origin) { const o = originOf(origin); if (o && !data.never.includes(o)) { data.never.push(o); write(); } return { ok: true }; },
    allow(origin) { const n = data.never.length; data.never = data.never.filter((o) => o !== String(origin)); if (data.never.length !== n) write(); return { ok: true }; },
    isNever(origin) { return data.never.includes(origin); },
    // 这个网站存过的账号（带密码，只给外壳自己往网页里填用），最近用过的在前
    find(origin) {
      if (!available() || !origin) return [];
      return data.logins.filter((x) => x.origin === origin).sort((a, b) => (b.used || b.at) - (a.used || a.at))
        .map((x) => ({ id: x.id, user: x.user || '', password: dec(x) })).filter((x) => x.password != null);
    },
    touch(id) { const x = data.logins.find((y) => y.id === id); if (x) { x.used = Date.now(); write(); } },
    // 刚登录用的这一组，存过没有：same（一样）/ changed（用户名一样、密码变了）/ new
    state(origin, user, password) {
      const x = data.logins.find((y) => y.origin === origin && (y.user || '') === (user || ''));
      if (!x) return 'new';
      return dec(x) === password ? 'same' : 'changed';
    },
  };
}

module.exports = { createVault };
