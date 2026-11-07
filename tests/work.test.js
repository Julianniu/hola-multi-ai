// 5.1 帮你干活（老板 2026-11-07：向 Grok Bot 靠近，用户要的是分工干活，不是多人聊天器）——默认 workMode: 'do'：
// 主脑派活不出开工卡、交付不验收（谁做谁负责）；群里直接发 = Hola 挑一个负责人在群里干活，点"开会讨论" / @大家 才开会；
// 每个 Bot 自己的记忆（【记住】→ data/bots/<id>.md，跟着 Ta 走）。4.x 的做法在 im.test.js 里用 workMode: 'confirm' 测
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELPER = { autoMemory: false, memberPrefs: { codex: { role: 'helper' } } };
const said = (c) => c.messages.filter((m) => m.from !== 'boss' && m.from !== 'system').map((m) => `${m.from}:${m.reason}`);
const kids = (c, kind) => (c.children || []).filter((x) => x.kind === kind);
async function until(h, id, fn, ms = 20000) {
  const t0 = Date.now();
  for (;;) { const c = await h.conv(id); if (fn(c)) return c; if (Date.now() - t0 > ms) throw new Error('等不到：' + JSON.stringify(said(c))); await sleep(60); }
}

describe('帮你干活（5.1 默认）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  const start = async (settings = HELPER, env = {}) => { const h = await startHola({ settings, env }); hs.push(h); return h; };

  it('主脑派活直接开工：没有开工卡，事项里交接后不验收，交付的人把结果交回主脑私聊', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    await h.post('send', { conv: hub, text: '帮我把推广要点做成表格' });
    const conv = await until(h, hub, (c) => c.messages.some((m) => m.reason === 'report'), 30000);
    assert.ok(!conv.messages.some((m) => m.plan), '没有开工卡');
    assert.equal(conv.waiting || 0, 0, '没有"等你处理"');
    const task = kids(conv, 'task')[0];
    const t = await h.waitIdle(task.id);
    assert.deepEqual(said(t), ['claude:main', 'codex:handoff'], '交接之后没有主脑验收');
    const report = conv.messages.find((m) => m.reason === 'report');
    assert.equal(report.from, 'codex', '结果由干活的人交回来');
    assert.ok(report.files.length && report.files.every((f) => f.conv === task.id));
  });

  it('群里直接发：Hola（哪怕不在群里）挑一个负责人，在群里接手干，不开会；点"开会讨论"或 @大家 才开会', async () => {
    const h = await start(HELPER, { HOLA_DEMO_DUMP: '1' });
    const { id: g } = await h.post('group/new', { members: ['codex', 'gemini'] });
    const { conv } = await h.ask(g, '帮我查一下竞品的定价');
    assert.deepEqual(said(conv), ['claude:route', 'codex:handoff'], 'Hola 派给群里的 Codex，Codex 在群里接手');
    assert.match(conv.messages.find((m) => m.reason === 'route').text, /@Codex/);
    assert.equal(kids(conv, 'meeting').length, 0, '没有开会');
    const pr = fs.readFileSync(path.join(h.workspace, g, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(pr, /负责把这件事交给群里最合适的人/);
    assert.match(pr, /- Claude（就是你）：[^\n]*【这次没有参与】/, '名单上看得出 Hola 自己不在这个群');
    // 说话要短（老板 2026-11-07："Grok 群里聊得快、消息短，我们的又臭又长"）：接手干活的那位也是，而且不写四段交付单
    const prc = fs.readFileSync(path.join(h.workspace, g, '.hola', 'prompt-Codex.txt'), 'utf8');
    assert.match(prc, /【怎么说话】像在微信群里回同事/);
    assert.match(prc, /做完回一两句话：做了什么、文件叫什么/);
    assert.doesNotMatch(prc, /【交付单】/);
    // 打招呼：Hola 自己回，不派人
    const r2 = await h.ask(g, '你好');
    assert.deepEqual(said({ messages: r2.added }), ['claude:route']);
    // 点"开会讨论"：开一场会（每场会单独一个对话），开会的流程照旧
    await h.post('send', { conv: g, text: '推广方案怎么定', mode: 'discuss' });
    let gc = await until(h, g, (c) => kids(c, 'meeting').length === 1);
    const m1 = await h.waitIdle(kids(gc, 'meeting')[0].id);
    assert.ok(said(m1).some((x) => x.endsWith(':initial')));
    assert.ok(said(m1).some((x) => x.endsWith(':conclusion')));
    // @大家 也是开会
    await h.post('send', { conv: g, text: '@大家 活动预算怎么分' });
    gc = await until(h, g, (c) => kids(c, 'meeting').length === 2);
    await h.waitIdle(kids(gc, 'meeting')[1].id);
  });

  it('每个 Bot 自己的记忆：私聊里让 Ta 记住的规矩，换个地方干活也记得；老板能改；工作记录自动记', async () => {
    const h = await start(HELPER, { HOLA_DEMO_DUMP: '1' });
    const { id: dm } = await h.post('dm/open', { member: 'codex' });
    const { conv } = await h.ask(dm, '记住：报销单一律用公司模板');
    const reply = conv.messages.find((m) => m.from === 'codex');
    assert.ok(!/【记住】/.test(reply.text), '那一行从回复里收起来了');
    assert.deepEqual(reply.memos, ['报销单一律用公司模板']);
    let mem = await (await fetch(h.base + '/api/bot/memory?member=codex')).json();
    assert.deepEqual(mem.rules, ['报销单一律用公司模板']);
    assert.ok(mem.log.some((l) => /记住/.test(l)), '工作记录记了一笔');
    // 换个地方（群里接手干活）：提示词里带着 Ta 自己的记忆
    const { id: g } = await h.post('group/new', { members: ['codex'] });
    await h.ask(g, '帮我整理一下这周的报销');
    const pr = fs.readFileSync(path.join(h.workspace, g, '.hola', 'prompt-Codex.txt'), 'utf8');
    assert.match(pr, /【你自己的记忆[^\n]*\n规矩和偏好：\n- 报销单一律用公司模板/);
    // 别的队友看不到
    const prc = fs.readFileSync(path.join(h.workspace, g, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.doesNotMatch(prc, /报销单一律用公司模板[\s\S]*【你自己的记忆|【你自己的记忆[^\n]*\n规矩和偏好：\n- 报销单/);
    // 老板在队友设置里改（删掉一行 = 忘掉）
    const r = await h.post('bot/memory', { member: 'codex', rules: ['周报发给王总', ''] });
    assert.deepEqual(r.rules, ['周报发给王总']);
    mem = await (await fetch(h.base + '/api/bot/memory?member=codex')).json();
    assert.deepEqual(mem.rules, ['周报发给王总']);
    assert.ok(fs.existsSync(path.join(h.dataDir, 'bots', 'codex.md')));
  });

  it('开会的几个阶段和「经典」对话不受影响：提示词里没有个人记忆，也没有【记住】说明', async () => {
    const h = await start(HELPER, { HOLA_DEMO_DUMP: '1' });
    await h.post('bot/memory', { member: 'claude', rules: ['回答先给结论'] });
    const id = await h.newConv();
    await h.ask(id, '帮我把推广要点做成表格', { go: true });
    const pr = fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.doesNotMatch(pr, /你自己的记忆|【记住】老板让你记住|【怎么说话】/);
    const c = await h.conv(id);
    assert.ok(c.messages.some((m) => m.plan), '「经典」对话照旧先出开工卡');
  });
});
