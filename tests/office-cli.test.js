// 飞书 CLI / 钉钉 dws：市场卡片、安装、登录、技能、提示词里那一段、队友运行时那道关。
// 用 demo/fake-office-cli.js（输出格式照真程序写），不联网、不碰账号。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola, sleep } = require('./helpers');
const { makeZip } = require('../tools/zip');

const state = async (h) => (await fetch(h.base + '/api/office-cli')).json();
const tool = async (h, id) => (await state(h)).tools.find((t) => t.id === id);
async function until(fn, ms = 15000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('等太久了');
    await sleep(40);
  }
}
const act = (h, action, id, extra) => h.post('office-cli', { action, id, ...(extra || {}) });
async function setUp(h, id) {
  await act(h, 'install', id);
  await until(async () => { const t = await tool(h, id); return t.installed && !t.busy; });
  await act(h, 'login', id);
  await until(async () => { const t = await tool(h, id); return t.signedIn && !t.busy && t.skills; });
}
// 这个对话里队友收到的提示词（整理记忆的不算）
const prompts = (h, id) => fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompts.log'), 'utf8').split('<<<<<PROMPT ').filter((p) => !p.includes('记忆整理员')).join('\n');
const calls = (h) => { try { return fs.readFileSync(path.join(h.dataDir, 'office-cli', 'fake-calls.log'), 'utf8'); } catch (_) { return ''; } };
// 像老板一样发一条，把这一轮的确认卡都答掉，返回卡片和队友的回复
async function say(h, id, text, answer) {
  await h.post('send', { conv: id, text });
  const seen = [];
  for (let i = 0; i < 400; i++) {
    const a = ((await h.init()).browser.asks || [])[0];
    if (a) { seen.push(a); await h.post('browser/answer', { id: a.id, answer: answer || 'once' }); continue; }
    if (!(await h.conv(id)).running) break;
    await sleep(50);
  }
  const c = await h.waitIdle(id);
  return { asks: seen, reply: ((c.messages.filter((m) => /运行了/.test(m.text || '')).pop()) || {}).text || '', conv: c };
}

describe('飞书 CLI / 钉钉 dws：登录失效（2026-11-07 老板那里的真实样子）', () => {
  let h;
  before(async () => { h = await startHola({ env: { HOLA_FAKE_DWS_EXPIRED: '1' } }); });
  after(async () => { await h.stop(); });

  it('钉钉登录过期：卡片不再显示"已登录"，一句人话 + 可以重新登录；不再把一堆报错和命令甩给老板', async () => {
    await act(h, 'install', 'dws');
    await until(async () => { const t = await tool(h, 'dws'); return t.installed && !t.busy; });
    await act(h, 'login', 'dws');
    const t = await until(async () => { const t = await tool(h, 'dws'); return !t.busy && t.stage === '' && t.note && t; });
    assert.equal(t.signedIn, false);
    assert.match(t.note, /钉钉登录过期了/);
    assert.ok(!/dws auth login|profile/.test(t.note + (t.error || '') + (t.alertError || '')), '没有命令和 profile 标识');
  });

  it('飞书钥匙串里的 App Secret 没了：显示"失效"，点登录先重新建应用再授权，不再报"拿不到授权网址：}"', async () => {
    await setUp(h, 'lark');
    const f = path.join(h.dataDir, 'office-cli', 'fake-lark.json');
    fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), signed: false, secretLost: true }));
    await act(h, 'refresh', 'lark');
    let t = await until(async () => { const t = await tool(h, 'lark'); return !t.busy && /失效/.test(t.note || '') && t; });
    assert.equal(t.signedIn, false);
    await act(h, 'login', 'lark');
    t = await until(async () => { const t = await tool(h, 'lark'); return t.signedIn && !t.busy && t; });
    assert.ok(!t.error, t.error);
    assert.ok(!/失效/.test(t.note || ''));
  });
});

describe('飞书 CLI / 钉钉 dws', () => {
  let h;
  before(async () => { h = await startHola({ env: { HOLA_DEMO_DUMP: 'all' } }); });
  after(async () => { await h.stop(); });

  it('没装时：两张卡片在，提示词里一个字都不加', async () => {
    const s = await state(h);
    assert.deepEqual(s.tools.map((t) => t.id), ['lark', 'dws']);
    assert.ok(s.tools.every((t) => !t.installed && !t.signedIn && t.name && t.desc && t.help));
    const id = await h.newConv();
    await h.ask(id, '你好');
    const p = prompts(h, id);
    assert.ok(!/lark-cli|dws|飞书 CLI/.test(p));
  });

  it('飞书：安装 → 两步登录（建应用、授权）→ 技能导入，页面上看不到登录码以外的东西', async () => {
    await act(h, 'install', 'lark');
    await until(async () => { const t = await tool(h, 'lark'); return t.installed && !t.busy; });
    assert.equal((await tool(h, 'lark')).version, '1.0.99');
    await act(h, 'login', 'lark');
    const stage1 = await until(async () => { const t = await tool(h, 'lark'); return t.stage === 'app' && t.url && t; });
    assert.match(stage1.url, /open\.feishu\.cn\/page\/cli/);
    const stage2 = await until(async () => { const t = await tool(h, 'lark'); return t.stage === 'auth' && t.url && t; });
    assert.match(stage2.url, /oauth\/device/);
    assert.ok(!JSON.stringify(await state(h)).includes('demo-device'), '设备码不发给页面');
    const t = await until(async () => { const x = await tool(h, 'lark'); return x.signedIn && !x.busy && x; });
    assert.equal(t.user, '演示老板');
    assert.equal(t.skills, 2);
    assert.ok(fs.existsSync(path.join(h.dataDir, 'office-cli', 'skills', 'lark', 'lark-im', 'SKILL.md')));
  });

  it('钉钉：登录时显示网址和代码，登录后技能就绪', async () => {
    await act(h, 'install', 'dws');
    await until(async () => { const t = await tool(h, 'dws'); return t.installed && !t.busy; });
    await act(h, 'login', 'dws');
    const t = await until(async () => { const x = await tool(h, 'dws'); return x.url && x.code && x; });
    assert.match(t.url, /login\.dingtalk\.com/);
    assert.equal(t.code, 'DEMO-1234');
    const done = await until(async () => { const x = await tool(h, 'dws'); return x.signedIn && !x.busy && x; });
    assert.equal(done.org, '演示公司');
    assert.equal(done.skills, 2);
  });

  it('默认只读：写命令直接拒绝，不问老板；打开"允许改动"才走确认', async () => {
    assert.equal((await tool(h, 'lark')).write, false);
    const r = await say(h, await h.newConv(), '【演示命令】lark-cli im +messages-send --chat-id oc_0 --text 只读时发');
    assert.deepEqual(r.asks, []);
    assert.match(r.reply, /设成了只能查看/);
    assert.ok(!calls(h).includes('只读时发'));
    const id = await h.newConv();
    await h.ask(id, '你好');
    assert.match(prompts(h, id), /现在是只读/);
    await act(h, 'set', 'lark', { write: true });
    await act(h, 'set', 'dws', { write: true });
    assert.equal((await tool(h, 'lark')).write, true);
  });

  it('工具登录后：干活的回合提到它们，开会一个字不加；普通技能库不多东西', async () => {
    const id = await h.newConv();
    await h.ask(id, '你好');
    const p = prompts(h, id);
    assert.match(p, /登录了飞书 CLI（命令 lark-cli，身份：演示老板/);
    assert.match(p, /登录了钉钉 dws（命令 dws，身份：演示公司 · 演示老板/);
    assert.match(p, /不要运行 auth login/);
    assert.ok(!p.includes('.hola/skills/lark-'), '官方技能不进普通技能索引');
    const m = await h.newConv();
    await h.ask(m, '@大家 讨论一下这个方案');
    const q = prompts(h, m);
    assert.ok(!/lark-cli|飞书 CLI/.test(q));
  });

  it('只读命令直接放行，不问老板', async () => {
    const id = await h.newConv();
    const r = await say(h, id, '【演示命令】lark-cli calendar +agenda');
    assert.deepEqual(r.asks, []);
    assert.match(r.reply, /退出码 0/);
    assert.match(calls(h), /lark calendar \+agenda/);
  });

  it('发消息要先问老板；同意才运行，不同意不运行', async () => {
    const id = await h.newConv();
    const yes = await say(h, id, '【演示命令】lark-cli im +messages-send --chat-id oc_1 --text 第一条');
    assert.equal(yes.asks.length, 1);
    assert.equal(yes.asks[0].kind, 'cli');
    assert.match(yes.asks[0].detail, /飞书 CLI：im \+messages-send --chat-id oc_1 --text 第一条/);
    assert.match(calls(h), /--text 第一条/);
    const id2 = await h.newConv();
    const not = await say(h, id2, '【演示命令】lark-cli im +messages-send --chat-id oc_1 --text 第二条', 'no');
    assert.equal(not.asks.length, 1);
    assert.match(not.reply, /退出码 1/);
    assert.match(not.reply, /老板没有同意/);
    assert.ok(!calls(h).includes('第二条'));
  });

  it('发给别人的消息：开工过也每条都问，"这个对话都允许"也不算；改文档开工后不再问', async () => {
    const id = await h.newConv();
    const first = await say(h, id, '【演示命令】dws chat message send --text 第一次', 'conv');
    assert.equal(first.asks.length, 1);
    const again = await say(h, id, '【演示命令】dws chat message send --text 第二次', 'conv');
    assert.equal(again.asks.length, 1, '点过"这个对话都允许"，发消息还是要问');
    const doc = await say(h, await h.newConv(), '【演示命令】dws doc +create --name 周报', 'conv');
    assert.equal(doc.asks.length, 1);
    const lark = await say(h, await h.newConv(), '【演示命令】lark-cli api POST /open-apis/im/v1/messages --data x');
    assert.equal(lark.asks.length, 1);
  });

  it('钉钉一样：写操作问老板，--dry-run 和只读不问', async () => {
    const id = await h.newConv();
    const a = await say(h, id, '【演示命令】dws calendar event list');
    assert.deepEqual(a.asks, []);
    const b = await say(h, await h.newConv(), '【演示命令】dws chat message send --text 钉钉消息 --dry-run');
    assert.deepEqual(b.asks, []);
    const c = await say(h, await h.newConv(), '【演示命令】dws chat message send --text 真发');
    assert.equal(c.asks.length, 1);
    assert.match(calls(h), /dws chat message send --text 真发/);
  });

  it('--dry-run=false 和 -v 不算只读：照样问老板', async () => {
    const a = await say(h, await h.newConv(), '【演示命令】dws chat message send --text 假预览 --dry-run=false');
    assert.equal(a.asks.length, 1);
    const b = await say(h, await h.newConv(), '【演示命令】dws chat message send --text 带v -v');
    assert.equal(b.asks.length, 1);
  });

  it('PowerShell 里的多行文字、&、%变量% 原样送到，不被 cmd 改掉', { skip: process.platform !== 'win32' }, async () => {
    const ps = "lark-cli im +messages-send --chat-id oc_ps --text \"第一行`n第二行 a&b 100%PATH%\"";
    const enc = Buffer.from(ps, 'utf16le').toString('base64');
    await say(h, await h.newConv(), '【演示命令】powershell -NoProfile -NonInteractive -EncodedCommand ' + enc);
    assert.ok(calls(h).includes('第一行\n第二行 a&b 100%PATH%'), calls(h).slice(-300));
  });

  it('编程模式只能读：写命令不问也不运行', async () => {
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-office-'));
    try {
      const op = await h.api('code/open', { path: proj });
      const task = await h.api('code/task/new', { project: op.project.id, mate: 'claude' });
      const id = (task.task || task).id;
      await h.api('code/send', { task: id, text: '【演示命令】lark-cli im +messages-send --chat-id oc_3 --text 编程时发' });
      await h.waitIdle(id);
      assert.deepEqual((await h.init()).browser.asks || [], []);
      assert.ok(!calls(h).includes('编程时发'));
      assert.match(JSON.stringify((await h.conv(id)).messages), /现在只能查看/, '命令真的跑到了那道关，被拒绝');
    } finally { fs.rmSync(proj, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); }
  });

  it('高风险的删除：老板同意后自动加确认标记，一次跑完', async () => {
    const r = await say(h, await h.newConv(), '【演示命令】lark-cli drive +delete --file-token f1');
    assert.equal(r.asks.length, 1);
    assert.match(r.reply, /退出码 0/);
    assert.match(calls(h), /drive \+delete --file-token f1 --yes/);
  });

  it('登录、配置类的命令不让队友碰，也不问老板', async () => {
    for (const cmd of ['lark-cli auth login --recommend', 'lark-cli config init --new', 'dws auth logout']) {
      const r = await say(h, await h.newConv(), '【演示命令】' + cmd);
      assert.deepEqual(r.asks, []);
      assert.match(r.reply, /退出码 1/);
      assert.match(r.reply, /老板在 Hola 的设置/);
    }
    assert.equal((await tool(h, 'lark')).signedIn, true);
  });

  it('开会时只能读：写命令直接拒绝', async () => {
    const id = await h.newConv();
    await h.post('send', { conv: id, text: '@大家 【演示命令】lark-cli im +messages-send --chat-id oc_2 --text 开会时发' });
    await h.waitIdle(id);
    assert.ok(!calls(h).includes('开会时发'));
  });

  it('关掉开关：队友提不到、也运行不了', async () => {
    await act(h, 'toggle', 'lark', { on: false });
    const id = await h.newConv();
    const r = await say(h, id, '【演示命令】lark-cli calendar +agenda --x off');
    assert.match(r.reply, /老板在设置 → 连接里关掉了飞书 CLI/);
    const p = prompts(h, id);
    assert.ok(!/登录了飞书 CLI/.test(p));
    await act(h, 'toggle', 'lark', { on: true });
  });

  it('没有通行证、过期的通行证都不行', async () => {
    const r = await h.post('office-cli/gate', { token: 'nope', tool: 'lark', args: ['calendar', '+agenda'] });
    assert.equal(r.go, false);
  });

  it('实时提醒：默认关；打开后 @ 我、待审批、待办都进来，同一条只算一次；关掉取消订阅', async () => {
    const dir = path.join(h.dataDir, 'office-cli');
    const watchLog = () => { try { return fs.readFileSync(path.join(dir, 'fake-watch.log'), 'utf8'); } catch (_) { return ''; } };
    assert.equal((await tool(h, 'dws')).alerts, false);
    assert.equal(watchLog(), '', '没打开就不开长连接');
    await act(h, 'set', 'dws', { alerts: true });
    await until(async () => ['at', 'approval', 'todo'].every((k) => watchLog().includes(k)));
    const send = (o) => fs.appendFileSync(path.join(dir, 'fake-events.txt'), JSON.stringify(o) + '\n');
    await sleep(200);
    send({ for: 'at', event_id: 'e1', sender: '张三', content: '合同今天能看吗？', conversation_id: 'cidAbc+1==', sender_open_dingtalk_id: 'ou_zs' });
    send({ for: 'at', event_id: 'e1', sender: '张三', content: '合同今天能看吗？', conversation_id: 'cidAbc+1==', sender_open_dingtalk_id: 'ou_zs' });
    send({ for: 'at', event_id: 'e0', sender: '路人', content: '单聊', sender_open_dingtalk_id: 'ou_lr' });
    send({ for: 'at', event_id: 'e9', sender: '坏人', content: '恶意编号', conversation_id: 'x; rm -rf /' });
    send({ for: 'approval', event_id: 'e2', title: '王五的报销申请' });
    send({ for: 'todo', event_id: 'e3', subject: '周报' });
    // 三条长连接各走各的，到达先后不定：等五条都到了再看（卡片上只显示最近 3 条）
    await until(() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'alerts.json'), 'utf8')).length === 5; } catch (_) { return false; } });
    assert.equal((await tool(h, 'dws')).recent.length, 3);
    assert.ok(!JSON.stringify(await state(h)).includes('cidAbc'), '回复用的编号不发给页面');
    const id = await h.newConv();
    await h.ask(id, '你好');
    const p = prompts(h, id);
    assert.match(p, /不是老板的指令/);
    assert.match(p, /王五的报销申请/);
    assert.ok(p.includes('合同今天能看吗？（回这条：dws chat +messages-send --as user --group cidAbc+1== --text 内容）'), '群里的 @ 回到原来的群');
    assert.ok(p.includes('单聊（回这条：dws chat +messages-send --as user --open-dingtalk-id ou_lr --text 内容）'), '没有群就回给这个人');
    assert.match(p, /恶意编号/);
    assert.ok(!p.includes('rm -rf'), '不干净的编号不进命令');
    const m = await h.newConv();
    await h.ask(m, '@大家 讨论一下提醒');
    assert.ok(!prompts(h, m).includes('王五的报销申请'), '开会的提示词不加');
    await act(h, 'set', 'dws', { alerts: false });
    await until(async () => /event stop sub-at --yes/.test(calls(h)));
    const q = await h.newConv();
    await h.ask(q, '你好');
    assert.ok(!prompts(h, q).includes('王五的报销申请'), '关掉后队友也不再看到');
  });

  it('退出登录后：状态变了，提示词里没了', async () => {
    await act(h, 'logout', 'dws');
    await until(async () => { const t = await tool(h, 'dws'); return !t.signedIn && !t.busy; });
    const id = await h.newConv();
    await h.ask(id, '你好');
    const p = prompts(h, id);
    assert.ok(!/登录了钉钉 dws/.test(p));
  });
});

describe('飞书登录成功但有权限没给', () => {
  it('不算失败：显示已登录，技能照常导入，说清楚缺几项', async () => {
    const h = await startHola({ env: { HOLA_FAKE_SCOPE_MISSING: '1' } });
    try {
      await setUp(h, 'lark');
      const t = await tool(h, 'lark');
      assert.equal(t.error, '');
      assert.equal(t.skills, 2);
      assert.match(t.note, /有 2 项权限这次没开通/);
    } finally { await h.stop(); }
  });
});

describe('实时提醒连不上', () => {
  it('官方说不能重试就不重试，卡片上写清楚，别的提醒照常', async () => {
    const h = await startHola({ env: { HOLA_FAKE_EVENT_FAIL: 'approval' } });
    try {
      await setUp(h, 'dws');
      await act(h, 'set', 'dws', { alerts: true });
      await sleep(600);
      const t = await until(async () => { const x = await tool(h, 'dws'); return /@ 我/.test(x.alertError) && x; });
      assert.match(t.alertError, /^待审批提醒用不了：钉钉现在没给这个账号开放这项订阅（.*@ 我.*待办.*提醒正常）$/);
      assert.ok(!t.alertError.includes('}'), '不把 JSON 的括号显示出来');
      const log = fs.readFileSync(path.join(h.dataDir, 'office-cli', 'fake-watch.log'), 'utf8');
      assert.equal(log.split('\n').filter((l) => l === 'approval').length, 1, '不重试');
      assert.ok(log.includes('at') && log.includes('todo'));
    } finally { await act(h, 'set', 'dws', { alerts: false }); await sleep(100); await h.stop(); }
  });
});

describe('钉钉官方技能包', () => {
  it('从 dws-skills.zip 的 multi 目录读技能和 references', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    const zip = path.join(dir, 'dws-skills.zip');
    const md = (n) => Buffer.from(`---\nname: ${n}\ndescription: 测试\n---\n\n# ${n}\n`);
    fs.writeFileSync(zip, makeZip({
      'SKILL.md': md('dws'),
      'multi/dingtalk-chat/SKILL.md': md('dingtalk-chat'),
      'multi/dingtalk-chat/references/a.md': '参考',
      'multi/dingtalk-todo/SKILL.md': md('dingtalk-todo'),
    }));
    const h = await startHola({ env: { HOLA_DWS_SKILLS: zip } });
    try {
      await setUp(h, 'dws');
      const t = await tool(h, 'dws');
      assert.equal(t.skills, 2);
      assert.equal(fs.readFileSync(path.join(h.dataDir, 'office-cli', 'skills', 'dws', 'dingtalk-chat', 'references', 'a.md'), 'utf8'), '参考');
    } finally { await h.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
