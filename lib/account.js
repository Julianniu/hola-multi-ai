// @ts-nocheck  老代码，类型检查还没覆盖（只是写法检查器看不懂，不是错误）
// HolaBot 账号（4.0，老板定的：不登录不能用；登录一次就一直保持，除非自己退出）。
// 登录走 HolaBot 云端（hola-ai.app，私有仓库 holabot-cloud）：邮箱收验证码 → 换一个只属于这台电脑的令牌，存在 data/account.json。
// 每小时跟云端打一次招呼（带上版本号）：后台据此算每天活跃；云端说令牌失效了（退出、被踢、被停用）就退回登录页；断网不影响使用。
// 演示模式和 HOLA_CLOUD=off 不需要登录（测试用 HOLA_REQUIRE_LOGIN=1 强制打开）。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR, DEMO, T, broadcast } = require('./core');

const FILE = path.join(DATA_DIR, 'account.json');
const CLOUD = process.env.HOLA_CLOUD || 'https://hola-ai.app';
let acct = null;
try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (j && j.token) acct = j; } catch (_) {}
let version = '';
function setVersion(v) { version = String(v || ''); }

const required = () => CLOUD !== 'off' && process.env.HOLA_REQUIRE_LOGIN !== '0' && (!DEMO || process.env.HOLA_REQUIRE_LOGIN === '1');
const loggedIn = () => !required() || !!acct;
const publicAccount = () => ({ required: required(), user: acct ? acct.user : null, site: CLOUD === 'off' ? '' : CLOUD });
function save(a) {
  acct = a;
  if (a) fs.writeFileSync(FILE, JSON.stringify(a, null, 2));
  else { try { fs.unlinkSync(FILE); } catch (_) {} }
  broadcast({ type: 'account', account: publicAccount() });
}
const deviceName = () => `${os.hostname()} · ${process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'Mac' : 'Linux'}`;

async function cloud(p, { method = 'GET', body, auth = false } = {}) {
  const h = { 'x-holabot-version': version };
  if (body) h['content-type'] = 'application/json';
  if (auth && acct) h.authorization = 'Bearer ' + acct.token;
  try {
    const r = await fetch(CLOUD + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
    let j = {};
    try { j = await r.json(); } catch (_) {}
    return { status: r.status, json: j };
  } catch (e) {
    return { status: 0, json: { error: 'offline', detail: e.message } };
  }
}

// 发验证码 / 用验证码登录
async function start(email) { const r = await cloud('/api/auth/start', { method: 'POST', body: { email } }); return r.json; }
// agree：勾选了《用户协议》《隐私政策》（云端记下同意的版本）；第一次登录就是注册（isNew），页面接着问称呼
async function verify(email, code, agree) {
  const r = await cloud('/api/auth/verify', { method: 'POST', body: { email, code, client: 'app', device: deviceName(), agree: agree === true } });
  if (r.status !== 200 || !r.json.token) return r.json.error ? r.json : { error: 'login_failed' };
  save({ token: r.json.token, user: r.json.user, at: Date.now() });
  return { ok: true, user: r.json.user, isNew: !!r.json.isNew };
}
async function setName(name) {
  const r = await cloud('/api/me/profile', { method: 'POST', body: { name }, auth: true });
  if (r.status === 200 && r.json.user && acct) save({ ...acct, user: { ...acct.user, name: r.json.user.name } });
  return r.json;
}
// 注销账号：云端删掉账号和所有登录，本机退回登录页（聊天记录和文件还在这台电脑上）
async function remove() {
  const r = await cloud('/api/me/delete', { method: 'POST', body: { confirm: true }, auth: true });
  if (r.status === 200 || r.status === 401) save(null);
  return r.json;
}
async function logout() {
  if (acct) await cloud('/api/auth/logout', { method: 'POST', body: {}, auth: true });
  save(null);
  return { ok: true };
}
async function devices() { const r = await cloud('/api/me/devices', { auth: true }); if (r.status === 401) save(null); return r.json; }
async function revoke(id) { const r = await cloud('/api/me/devices/revoke', { method: 'POST', body: { id }, auth: true }); return r.json; }

// 打招呼：算活跃、顺便续期；云端说令牌失效 → 退回登录页；连不上就算了
async function heartbeat() {
  if (!acct || CLOUD === 'off') return;
  const r = await cloud('/api/me', { auth: true });
  if (r.status === 401) { save(null); return; }
  if (r.status === 200 && r.json.user && JSON.stringify(r.json.user) !== JSON.stringify(acct.user)) save({ ...acct, user: r.json.user });
}
let timer = null;
function startHeartbeat() {
  if (timer || CLOUD === 'off' || (DEMO && !process.env.HOLA_CLOUD)) return;
  setTimeout(() => heartbeat().catch(() => {}), 5000).unref();
  timer = setInterval(() => heartbeat().catch(() => {}), Number(process.env.HOLA_HEARTBEAT_MS) || 3600 * 1000);
  timer.unref();
}

// 没登录时只放行这些（登录、退出 Hola）；别的写操作一律拒绝，页面看到 login: true 就弹登录页
const OPEN = new Set(['/api/account/start', '/api/account/verify', '/api/account/logout', '/api/quit']);
const gate = (pathname) => (loggedIn() || OPEN.has(pathname) ? null : { error: T('请先登录 HolaBot', 'Please sign in to HolaBot first'), login: true });

module.exports = { publicAccount, loggedIn, gate, start, verify, setName, remove, logout, devices, revoke, heartbeat, startHeartbeat, setVersion };
