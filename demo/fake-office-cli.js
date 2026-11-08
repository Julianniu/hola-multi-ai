#!/usr/bin/env node
// Hola 演示模式和自动测试里的"假飞书 CLI / 假钉钉 dws"：输出格式照真程序（lark-cli 1.0.99、dws 1.0.67）写，
// 不联网、不碰任何账号。状态记在 $HOLA_FAKE_CLI 文件夹里，真正"动手"的命令记到 fake-calls.log。
'use strict';
const fs = require('fs');
const path = require('path');
const [id, ...args] = process.argv.slice(2);
const dir = process.env.HOLA_FAKE_CLI || '.';
const FILE = path.join(dir, `fake-${id}.json`);
let s = {};
try { s = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) {}
const save = () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(s)); };
const out = (o) => process.stdout.write((typeof o === 'string' ? o : JSON.stringify(o, null, 2)) + '\n');
const err = (o) => process.stderr.write((typeof o === 'string' ? o : JSON.stringify(o, null, 2)) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = process.env.HOLA_DEMO_FAST ? 150 : 1500;
const has = (f) => args.includes(f);
const SKILLS = id === 'lark'
  ? [['lark-shared', '飞书 CLI 通用规则：身份、认证、输出。'], ['lark-im', '飞书即时通讯：收发消息和管理群聊。']]
  : [['dingtalk-shared', '钉钉 dws 通用规则。'], ['dingtalk-chat', '钉钉群聊与消息。']];
const logCall = () => fs.appendFileSync(path.join(dir, 'fake-calls.log'), `${id} ${args.join(' ')}\n`);

async function lark() {
  const [a, b] = args;
  if (a === '--version') return out('lark-cli version 1.0.99');
  if (a === 'auth' && b === 'status') {
    if (!s.app) { err({ ok: false, error: { type: 'config', subtype: 'not_configured', message: 'not configured' } }); process.exit(3); }
    // 真 lark-cli 2026-11-07 老板那里的样子：config.json 还在，钥匙串里的 App Secret 和用户令牌没了
    if (s.secretLost) return out({ appId: 'cli_demo', brand: 'feishu', identities: { bot: { status: 'not_configured', available: false, message: 'Bot identity: not configured (missing app secret or bot token)' }, user: { status: 'missing', available: false, openId: 'ou_demo', userName: '演示老板' } } });
    return out({ appId: 'cli_demo', brand: 'feishu', identity: s.signed ? 'user' : 'bot', identities: { user: { status: s.signed ? 'ready' : 'missing', available: !!s.signed, userName: s.signed ? '演示老板' : undefined }, bot: { status: 'ready', available: true } } });
  }
  if (a === 'config' && b === 'init') { err('打开以下链接配置应用:\n\n  https://open.feishu.cn/page/cli?user_code=DEMO-APP\n\n等待配置应用...'); await sleep(wait); s.app = true; s.secretLost = false; save(); return; }
  if (a === 'auth' && b === 'login') {
    if (has('--no-wait') && s.secretLost) { out({ ok: false, error: { type: 'authentication', subtype: 'unknown', message: 'device authorization failed: Device authorization failed: The request is missing a required parameter: client_secret.' } }); process.exit(3); }
    if (has('--no-wait')) return out({ verification_url: 'https://accounts.feishu.cn/oauth/device?code=DEMO', device_code: 'demo-device', expires_in: 600 });
    await sleep(wait); s.signed = true; save();
    if (process.env.HOLA_FAKE_SCOPE_MISSING) { out(JSON.stringify({ event: 'authorization_complete', user_name: '演示老板', missing: ['a:b', 'c:d'], refresh_token_issued: true })); err('[lark-cli] device-flow: token response received'); process.exit(4); } // 真程序：登录成功但有权限没给时退出码不是 0
    return out({ event: 'authorization_complete' });
  }
  if (a === 'auth' && b === 'logout') { s.signed = false; save(); return; }
  if (a === 'skills') return skills();
  const risk = /\+delete/.test(args.join(' ')) ? 'high-risk-write' : /\+messages-send|\+create/.test(args.join(' ')) ? 'write' : 'read';
  if (has('--help')) return out(`Usage of ${a}\n\nRisk: ${risk}`);
  if (risk === 'high-risk-write' && !has('--yes')) { err({ ok: false, error: { type: 'confirmation', subtype: 'confirmation_required', hint: 'add --yes to confirm', risk } }); process.exit(10); }
  logCall();
  out({ ok: true, identity: 'user', data: {} });
}
async function dws() {
  const [a, b] = args;
  if (a === 'version') return out('dws version 1.0.67');
  // 真 dws 2026-11-07 老板那里的原样：本地 profile 还在，但登录过期了（只读快照仍说已登录）
  if (a === 'auth' && b === 'status' && s.signed && process.env.HOLA_FAKE_DWS_EXPIRED && !args.includes('--readonly')) return out({ success: true, authenticated: false, message: 'Token 刷新失败: 旧版登录态已无法由当前认证服务刷新；本地 profile 已保留，请重新运行 dws auth login 完成一次重新授权', reason: 'token_refresh_failed', hint: '请重新运行 dws auth login 完成授权。' });
  if (a === 'auth' && b === 'status') return out(s.signed ? { success: true, authenticated: true, token_valid: true, corp_name: '演示公司', user_name: '演示老板' } : { success: true, authenticated: false });
  if (a === 'auth' && b === 'login') {
    out('请在浏览器打开 https://login.dingtalk.com/device?demo=1\n验证码: DEMO-1234\n等待授权...');
    await sleep(wait);
    s.signed = true; save();
    return out('登录成功');
  }
  if (a === 'auth' && b === 'logout') { s.signed = false; save(); return; }
  if (a === 'skills') return skills();
  if (a === 'event' && b === 'stop') { logCall(); return; }
  if (a === 'event') return events();
  if (a === 'schema') { const p = args[1] || ''; return out({ path: p, effect: /delete/.test(p) ? 'destructive' : /send|create/.test(p) ? 'write' : 'read', risk: /delete/.test(p) ? 'high' : 'low' }); }
  logCall();
  out({ success: true, result: [] });
}
// 假的事件长连接：测试往 fake-events.txt 里加一行 JSON（for = at / approval / todo），这里读到就输出，和真 dws 的 ndjson 一样
async function events() {
  const key = args.includes('+listen-im') || args.includes('user_im_message_receive_at') ? 'at' : /approval/.test(args.join(' ')) ? 'approval' : 'todo';
  fs.appendFileSync(path.join(dir, 'fake-watch.log'), key + '\n');
  if (process.env.HOLA_FAKE_EVENT_FAIL === key) { err(JSON.stringify({ error: { cause: '400: the subscription feature is not available', reason: 'personal_subscription_unknown', retry_after_seconds: 1 } }, null, 2)); process.exit(1); } // 真 dws 待办订阅的原样输出
  err(`[event] ready event_key=${key} bus_pid=1 subscribe_id=sub-${key}`);
  const f = path.join(dir, 'fake-events.txt');
  let seen = 0;
  for (;;) {
    let lines = [];
    try { lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch (_) {}
    for (const l of lines.slice(seen)) { const e = JSON.parse(l); if (e.for === key) out(JSON.stringify(e)); }
    seen = lines.length;
    await sleep(50);
  }
}
function skills() {
  if (args[1] === 'list') return out({ ok: true, skills: SKILLS.map(([name, description]) => ({ name, description })), count: SKILLS.length });
  const k = SKILLS.find((x) => x[0] === args[2]);
  if (!k) process.exit(1);
  out(`---\nname: ${k[0]}\ndescription: ${k[1]}\n---\n\n# ${k[0]}\n`);
}

(async () => {
  if (args[0] === '__install') { s.installed = true; save(); return; }
  if (!s.installed) { err('not installed'); process.exit(127); }
  await (id === 'lark' ? lark() : dws());
})();
