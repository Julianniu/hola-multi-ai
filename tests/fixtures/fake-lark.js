// 假的飞书命令行（lark-cli），给 tests/feishu.test.js 用。照官方说明的输出约定回话：
// 成功 = 退出码 0 + stdout {"ok":true,...}；失败 = stderr {"ok":false,"error":{...}}；event consume 在 stderr 打 "[event] ready" 后一行一个事件。
// 状态放在 HOLA_FAKE_LARK_DIR：state.json（配好的应用）、inbox.ndjson（测试往里写 = 飞书里有人发消息）、
// outbox.ndjson（Hola 发出去的消息）、reactions.ndjson、args.log（每次被调用的参数，用来检查密钥没上命令行）、approve（扫码建应用时测试写它 = 老板扫码确认了）
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = process.env.HOLA_FAKE_LARK_DIR;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(DIR, 'args.log'), JSON.stringify(args) + '\n');
const file = (n) => path.join(DIR, n);
const ok = (data) => { process.stdout.write(JSON.stringify({ ok: true, identity: 'bot', data }) + '\n'); process.exit(0); };
const fail = (code, error) => { process.stderr.write(JSON.stringify({ ok: false, error }) + '\n'); process.exit(code); };
const state = () => { try { return JSON.parse(fs.readFileSync(file('state.json'), 'utf8')); } catch (_) { return null; } };
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const [a, b] = args;
  if (a === 'config' && b === 'show') {
    const s = state();
    if (!s) fail(2, { type: 'config', subtype: 'not_configured', message: 'not configured, run lark-cli config init' });
    ok({ appId: s.appId, brand: 'feishu' });
  }
  if (a === 'config' && b === 'init' && args.includes('--new')) {
    process.stderr.write('Open the link in a browser and confirm with Feishu:\n  https://open.feishu.cn/page/cli?user_code=FAKE-1234\n\nWaiting...\n');
    for (let i = 0; i < 300; i++) {
      if (fs.existsSync(file('approve'))) { fs.writeFileSync(file('state.json'), JSON.stringify({ appId: 'cli_fakenew01' })); process.stderr.write('App created: cli_fakenew01\n'); process.exit(0); }
      await sleep(100);
    }
    fail(1, { type: 'authentication', message: 'app registration expired' });
  }
  if (a === 'config' && b === 'init') {
    const appId = flag('--app-id');
    let secret = '';
    if (args.includes('--app-secret-stdin')) { for await (const ch of process.stdin) secret += ch; }
    if (!appId || !secret.trim()) fail(2, { type: 'validation', message: 'app-id and app secret required' });
    if (secret.trim() === 'wrong') fail(3, { type: 'authentication', subtype: 'invalid_client', message: 'invalid app_id or app_secret' });
    fs.writeFileSync(file('state.json'), JSON.stringify({ appId, secretLen: secret.trim().length }));
    ok({ appId });
  }
  if (a === 'event' && b === 'consume') {
    if (!state()) fail(3, { type: 'authentication', message: 'no app configured' });
    process.stderr.write(`[event] ready event_key=${args[2]}\n`);
    let pos = 0;
    let stop = false;
    process.stdin.on('end', () => { stop = true; });
    process.stdin.resume();
    // 5.1.9 卡片按钮的点击另走一个文件（cards.ndjson = 老板在飞书里点了卡片上的按钮）
    const src = args[2] === 'card.action.trigger' ? 'cards.ndjson' : 'inbox.ndjson';
    while (!stop) {
      try {
        const t = fs.readFileSync(file(src), 'utf8');
        if (t.length > pos) { process.stdout.write(t.slice(pos)); pos = t.length; }
      } catch (_) {}
      await sleep(50);
    }
    process.stderr.write('[event] exited — received 0 event(s) in 1s (reason: signal)\n');
    process.exit(0);
  }
  // 你本人的身份（5.1）：设备码授权、身份、搜 @我 / 私聊我、以你的身份回复。search.ndjson 里一行一条消息（kind: at / dm）；测试写 userok = 老板点了授权
  if (a === 'auth' && b === 'login' && args.includes('--no-wait')) ok({ verification_url: 'https://accounts.feishu.cn/oauth/device?code=USER-5678', device_code: 'dc1', expires_in: 600 });
  if (a === 'auth' && b === 'login' && args.includes('--device-code')) {
    for (let i = 0; i < 300; i++) { if (fs.existsSync(file('userok'))) ok({ loggedIn: true }); await sleep(100); }
    fail(3, { type: 'authentication', message: 'authorization expired' });
  }
  if (a === 'auth' && b === 'status') {
    if (!fs.existsSync(file('userok'))) ok({ identity: 'bot', identities: { bot: { status: 'valid' } } });
    // userstale：短票到点了、长票还在（真的 lark-cli 1.0.99 就是这么报的），下一次用本人身份调用会自己续上
    if (fs.existsSync(file('userstale'))) ok({ identity: 'user', identities: { user: { openId: 'ou_boss', userName: '老板', status: 'needs_refresh', available: true, tokenStatus: 'needs_refresh' } } });
    if (fs.existsSync(file('usergone'))) ok({ identity: 'bot', identities: { user: { openId: 'ou_boss', userName: '老板', status: 'expired', available: false } } });
    ok({ identity: 'user', identities: { user: { openId: 'ou_boss', userName: '老板', status: 'valid' } } });
  }
  if (a === 'im' && b === '+messages-search') {
    if (!fs.existsSync(file('userok'))) fail(3, { type: 'authorization', subtype: 'missing_scope', message: 'user not logged in' });
    const start = Date.parse(flag('--start') || '1970-01-01T00:00:00Z');
    const want = args.includes('--is-at-me') ? 'at' : 'dm';
    let list = [];
    try { list = fs.readFileSync(file('search.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) {}
    ok({ messages: list.filter((m) => m.kind === want && Number(m.create_time) >= start).map(({ kind, ...m }) => m), has_more: false });
  }
  if (a === 'im' && b === '+messages-reply') {
    const md = flag('--markdown') || '';
    const text = md.startsWith('@') ? fs.readFileSync(path.resolve(process.cwd(), md.slice(1)), 'utf8') : md;
    fs.appendFileSync(file('replies.ndjson'), JSON.stringify({ as: flag('--as'), to: flag('--message-id'), text }) + '\n');
    ok({ message_id: 'om_reply' + Date.now() });
  }
  // 5.1.9 交互卡片：发出去的记在 cardsout.ndjson，改卡片（PATCH）记在 patches.ndjson
  if (a === 'im' && b === '+messages-send' && flag('--msg-type') === 'interactive') {
    const c = flag('--content') || '';
    const card = JSON.parse(c.startsWith('@') ? fs.readFileSync(path.resolve(process.cwd(), c.slice(1)), 'utf8') : c);
    const n = (() => { try { return fs.readFileSync(file('cardsout.ndjson'), 'utf8').split('\n').filter(Boolean).length; } catch (_) { return 0; } })();
    fs.appendFileSync(file('cardsout.ndjson'), JSON.stringify({ to: flag('--user-id'), card }) + '\n');
    ok({ message_id: 'om_card' + (n + 1) });
  }
  // 5.7.3 群里 @机器人：机器人是谁、群叫什么、发消息的人叫什么
  if (a === 'api' && b === 'GET' && args[2] === 'bot/v3/info') ok({ activate_status: 2, app_name: 'Hola助手', open_id: 'ou_bot' });
  if (a === 'api' && b === 'GET' && /^im\/v1\/chats\//.test(args[2] || '')) ok({ name: args[2].endsWith('oc_prod') ? '产品群' : '闲聊群' });
  if (a === 'api' && b === 'GET' && /^contact\/v3\/users\//.test(args[2] || '')) ok({ user: { name: args[2].endsWith('ou_zhang') ? '张三' : '李四' } });
  if (a === 'api' && b === 'PATCH') {
    const d = flag('--data') || '';
    const body = JSON.parse(d.startsWith('@') ? fs.readFileSync(path.resolve(process.cwd(), d.slice(1)), 'utf8') : d);
    fs.appendFileSync(file('patches.ndjson'), JSON.stringify({ path: args[2], card: JSON.parse(body.content) }) + '\n');
    ok({});
  }
  if (a === 'im' && b === '+messages-send') {
    const md = flag('--markdown') || '';
    const text = md.startsWith('@') ? fs.readFileSync(path.resolve(process.cwd(), md.slice(1)), 'utf8') : md;
    const n = (() => { try { return fs.readFileSync(file('outbox.ndjson'), 'utf8').split('\n').filter(Boolean).length; } catch (_) { return 0; } })();
    fs.appendFileSync(file('outbox.ndjson'), JSON.stringify({ to: flag('--user-id'), text }) + '\n');
    ok({ message_id: 'om_out' + (n + 1) });
  }
  if (a === 'im' && b === 'reactions') {
    fs.appendFileSync(file('reactions.ndjson'), JSON.stringify({ params: JSON.parse(flag('--params')), data: JSON.parse(flag('--data')) }) + '\n');
    ok({ reaction_id: 'r1' });
  }
  fail(2, { type: 'validation', message: 'unknown command: ' + args.join(' ') });
})();
