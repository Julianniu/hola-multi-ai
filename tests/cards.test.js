// 5.1.3 卡片式交互（老板 2026-11-07："人家的卡片式工作方式真的很直观啊，你看我们的交互好落后"）：
// 主脑回复里的【卡片】收起来变成 msg.cards；按钮 = 替老板说一句 / 不用回 / 发送草稿（以老板身份发到原来的群）/ 重新登录。
// 开会的提示词不带卡片说明；经典对话也不带。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000, what = '') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(80); }
}

describe('卡片式交互（5.1.3）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });

  it('待处理卡 → 起草回复 → 草稿卡 → 改一下再发送：以老板身份发到原来的群；不用回 / 撤销；拿不准的那条', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-cards-dws-'));
    fs.writeFileSync(path.join(dd, 'login'), '1');
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1', HOLA_DWS_CLI: path.join(__dirname, 'fixtures', 'fake-dws.js'), HOLA_FAKE_DWS_DIR: dd } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '帮我看看钉钉里还有哪些没回的');
    let c = await h.conv(hub);
    const m = c.messages.filter((x) => x.from === 'claude').pop();
    assert.ok(!/【卡片】|【\/卡片】/.test(m.text), '标记收起来了');
    assert.equal(m.cards.length, 1);
    const todo = m.cards[0];
    assert.equal(todo.type, 'todo');
    assert.deepEqual(todo.items.map((x) => [x.who, x.kind, x.hot]), [['张辉', 'reply', true], ['王雨', 'reply', false], ['杨成', 'image', false]]);
    assert.match(todo.unsure.text, /赵媛/);
    const pr = fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(pr, /【卡片】要老板处理、确认、点一下的东西/, '干活回合告诉主脑怎么出卡片');
    // 不用回 → 撤销
    assert.equal((await h.post('card/act', { conv: hub, msg: m.id, card: 0, item: 1, act: 'skip' })).status, 200);
    assert.equal((await h.conv(hub)).messages.find((x) => x.id === m.id).cards[0].items[1].status, 'skip');
    await h.post('card/act', { conv: hub, msg: m.id, card: 0, item: 1, act: 'undo' });
    assert.equal((await h.conv(hub)).messages.find((x) => x.id === m.id).cards[0].items[1].status, '');
    // 拿不准：算回过了（只记一下，不叫主脑）
    const n0 = (await h.conv(hub)).messages.length;
    await h.post('card/act', { conv: hub, msg: m.id, card: 0, act: 'unsure-yes' });
    c = await h.conv(hub);
    assert.equal(c.messages.find((x) => x.id === m.id).cards[0].unsure.status, 'yes');
    assert.equal(c.messages.length, n0);
    // 起草回复：替老板说一句，主脑回一张草稿卡
    await h.post('card/act', { conv: hub, msg: m.id, card: 0, item: 0, act: 'reply' });
    c = await until(async () => { const c = await h.conv(hub); return c.messages.some((x) => (x.cards || []).some((k) => k.type === 'draft')) && !c.running && c; }, 20000, '草稿卡');
    assert.equal(c.messages.find((x) => x.id === m.id).cards[0].items[0].status, 'drafting');
    assert.match(c.messages.filter((x) => x.from === 'boss').pop().text, /起草第 1 条（张辉 · 新品上市流程群 · 10-31/);
    const dm = c.messages.find((x) => (x.cards || []).some((k) => k.type === 'draft'));
    const d = dm.cards[0];
    assert.deepEqual([d.channel, d.to, d.target, d.status], ['dingtalk', '新品上市流程群 · 回复 张辉', { group: 'cid_demo_group' }, 'open']);
    // 老板在卡上改了几个字再发送
    assert.equal((await h.post('card/send', { conv: hub, msg: dm.id, card: 0, text: '收到张总，我来牵头，周三给初稿。' })).status, 200);
    const sent = fs.readFileSync(path.join(dd, 'sent.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(sent, [{ as: 'user', group: 'cid_demo_group', text: '收到张总，我来牵头，周三给初稿。' }]);
    const d2 = (await h.conv(hub)).messages.find((x) => x.id === dm.id).cards[0];
    assert.equal(d2.status, 'sent');
    assert.equal(d2.text, '收到张总，我来牵头，周三给初稿。');
    // 发过的不能再发
    assert.equal((await h.post('card/send', { conv: hub, msg: dm.id, card: 0 })).status, 400);
    assert.equal(fs.readFileSync(path.join(dd, 'sent.ndjson'), 'utf8').trim().split('\n').length, 1);
  });

  // 老板 2026-11-16：四行的草稿点发送，钉钉报"需要用户确认"。npm 装的 dws 是一个 .cmd 转接，多行文字经过 cmd.exe 时在第一个换行处把命令切断，--yes 丢了。
  const MULTI = '珊瑚的 brief 在这，V1.0 基础内容版：\n《弱水时砂珊瑚_基础内容Brief_V1.0.docx》\nhttps://example.com/i/nodes/abc?x=1&y=2\n链接要是打不开，我直接把文件发你（100% "原件"）。';
  const draftThenSend = async (cli) => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-cards-dws-'));
    fs.writeFileSync(path.join(dd, 'login'), '1');
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DWS_CLI: cli(dd), HOLA_FAKE_DWS_DIR: dd } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '起草一下');
    const dm = (await h.conv(hub)).messages.filter((x) => x.from === 'claude').pop();
    assert.equal(dm.cards[0].type, 'draft');
    assert.equal((await h.post('card/send', { conv: hub, msg: dm.id, card: 0, text: MULTI })).status, 200);
    const card = (await h.conv(hub)).messages.find((x) => x.id === dm.id).cards[0];
    assert.deepEqual([card.status, card.error || ''], ['sent', ''], '发出去了');
    const sent = fs.readFileSync(path.join(dd, 'sent.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, MULTI, '四行一个字不少');
  };
  it('多行的草稿也发得出去，内容完整', () => draftThenSend(() => path.join(__dirname, 'fixtures', 'fake-dws.js')));
  it('只能经 .cmd 转接运行钉钉命令行时（Windows）：多行的草稿照样完整发出', { skip: process.platform !== 'win32' }, () => draftThenSend((dd) => {
    const shim = path.join(dd, 'dws.cmd');
    fs.writeFileSync(shim, '@ECHO off\r\n"' + process.execPath + '" "' + path.join(__dirname, 'fixtures', 'fake-dws.js') + '" %*\r\n');
    return shim;
  }));

  it('事情卡：要点和下一步，点下一步 = 替老板说一句；办事卡：点"登录钉钉"开始登录；丢弃草稿不发', async () => {
    const h = await startHola({ settings: { autoMemory: false } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '展开第 1 条');
    let c = await h.conv(hub);
    const m = c.messages.filter((x) => x.from === 'claude').pop();
    const t = m.cards[0];
    assert.equal(t.type, 'task');
    assert.equal(t.title, '牵头建新品物料审核流程');
    assert.equal(t.facts.length, 4);
    assert.deepEqual(t.steps.map((s) => s.label), ['起草回复', '交给 Codex 写']);
    await h.post('card/act', { conv: hub, msg: m.id, card: 0, item: 1, act: 'step' });
    c = await until(async () => { const c = await h.conv(hub); return !c.running && c.messages.filter((x) => x.from === 'boss').pop().text.includes('拟一版流程文件（交给 Codex 写）') && c; }, 20000, '下一步');
    assert.equal(c.messages.find((x) => x.id === m.id).cards[0].steps[1].status, 'asked');
    // 办事卡
    await h.ask(hub, '钉钉要重新授权吗');
    c = await h.conv(hub);
    const am = c.messages.filter((x) => x.from === 'claude').pop();
    assert.deepEqual([am.cards[0].type, am.cards[0].action], ['action', 'login-dws']);
    // 草稿：丢弃
    await h.ask(hub, '起草一下');
    c = await h.conv(hub);
    const dm = c.messages.filter((x) => x.from === 'claude').pop();
    await h.post('card/act', { conv: hub, msg: dm.id, card: 0, act: 'discard' });
    assert.equal((await h.conv(hub)).messages.find((x) => x.id === dm.id).cards[0].status, 'discarded');
    assert.equal((await h.post('card/send', { conv: hub, msg: dm.id, card: 0 })).status, 400, '丢掉的不能再发');
  });

  it('经典对话不带卡片说明，【卡片】也不收', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } });
    hs.push(h);
    const id = await h.newConv();
    await h.ask(id, '帮我看看钉钉里还有哪些没回的');
    const p = fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.doesNotMatch(p, /【卡片】要老板处理/);
    const m = (await h.conv(id)).messages.filter((x) => x.from === 'claude').pop();
    assert.ok(!m.cards);
  });
});
