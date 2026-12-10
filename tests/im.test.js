// 聊天模式（4.0）：主脑私聊、队友私聊、群（每场会单独一个对话）、派活进事项、结果回主脑私聊、插话改计划、停止、删除
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELPER = { autoMemory: false, memberPrefs: { codex: { role: 'helper' } } };
// 4.x 的做法（开工卡 + 主脑验收 + 群里直接发就开会）：5.1 起要在设置里选"先确认"（workMode: 'confirm'）。新的默认做法在 work.test.js
const CONFIRM = { ...HELPER, workMode: 'confirm' };
const said = (c) => c.messages.filter((m) => m.from !== 'boss' && m.from !== 'system').map((m) => `${m.from}:${m.reason}`);
async function until(h, id, fn, ms = 20000) {
  const t0 = Date.now();
  for (;;) { const c = await h.conv(id); if (fn(c)) return c; if (Date.now() - t0 > ms) throw new Error('等不到：' + JSON.stringify(said(c))); await sleep(60); }
}
const kids = (c, kind) => (c.children || []).filter((x) => x.kind === kind);

describe('聊天模式', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  const start = async (settings = HELPER, env = {}) => { const h = await startHola({ settings, env }); hs.push(h); return h; };

  it('主脑私聊和全员讨论组：第一次打开才建；直接发由主脑回答；侧栏能看到最后一句', async () => {
    const h = await start();
    assert.equal((await h.init()).convs.length, 0, '启动时不多建对话');
    const { hub, group } = await h.post('hub');
    assert.ok(hub && group);
    assert.deepEqual(await h.post('hub'), { status: 200, hub, group, assist: { dingtalk: '', feishu: '' } }, '再打开还是同一个；没连钉钉飞书就没有两个助手');
    const { conv } = await h.ask(hub, '你好');
    assert.deepEqual(said(conv), ['claude:main']);
    const list = (await h.init()).convs;
    const hs1 = list.find((x) => x.id === hub);
    assert.equal(hs1.kind, 'hub');
    assert.match(hs1.last.text, /在线/);
    assert.equal(list.find((x) => x.id === group).standing, true);
    assert.equal((await h.post('conv/delete', { conv: hub })).status, 400, '主脑私聊不能删');
  });

  it('（先确认模式）主脑派活：开工卡在主脑私聊；开工后在事项里交接、验收；结果和文件回到主脑私聊；事项不出现在侧栏', async () => {
    const h = await start(CONFIRM);
    const { hub } = await h.post('hub');
    let { conv } = await h.ask(hub, '帮我把推广要点做成表格');
    const card = conv.messages.find((m) => m.plan);
    assert.equal(card.plan.status, 'proposed');
    assert.equal(conv.waiting, 1, '侧栏显示 1 件等你处理');
    assert.equal((await h.post('plan', { conv: hub, msg: card.id, action: 'go' })).status, 200);
    conv = await until(h, hub, (c) => c.messages.some((m) => m.reason === 'report'));
    const task = kids(conv, 'task')[0];
    assert.ok(task, '开了一个事项');
    const t = await h.waitIdle(task.id);
    assert.deepEqual(said(t), ['claude:main', 'codex:handoff', 'claude:review'], '事项里：派活那条（复制过来的）、交接、验收');
    assert.equal(t.messages[0].from, 'boss', '老板的原话也复制过去了');
    const report = conv.messages.find((m) => m.reason === 'report');
    assert.equal(report.from, 'claude');
    assert.equal(report.review, 'pass');
    assert.ok(report.files.length && report.files.every((f) => f.conv === task.id), '文件卡片指向事项里的原件');
    assert.ok(fs.existsSync(path.join(h.workspace, task.id, report.files[0].path)));
    assert.ok(conv.messages.some((m) => m.taskRef && m.taskRef.conv === task.id), '主脑私聊里有"已开工"进度卡');
    assert.equal(conv.messages.find((m) => m.plan).plan.status, 'approved');
    const list = (await h.init()).convs;
    assert.ok(!list.some((x) => x.id === task.id), '事项不出现在侧栏');
    // 队友私聊里折叠的工作往来
    const work = await (await fetch(h.base + '/api/dm/work?member=codex')).json();
    assert.equal(work.tasks.length, 1);
    assert.equal(work.tasks[0].state, 'done');
    assert.deepEqual(work.tasks[0].messages.map((m) => `${m.from}:${m.reason}`), ['claude:main', 'codex:handoff', 'claude:review']);
  });

  it('跟主脑说"给我新建一个 bot"：照底座建一位新队友，回复里一张卡片；它有自己的私聊和角色，但不进任何群', async () => {
    const h = await start(HELPER, { HOLA_DEMO_DUMP: '1' });
    const { hub } = await h.post('hub');
    const { conv } = await h.ask(hub, '给我新建一个以 Claude 为底座、角色是营销专家的 bot');
    const reply = conv.messages.find((m) => m.from === 'claude' && m.reason === 'main');
    assert.ok(reply.newMates && reply.newMates.length === 1, '回复带新建卡片');
    assert.doesNotMatch(reply.text, /【新队友】/, '那一行不显示给老板');
    const nm = reply.newMates[0];
    assert.equal(nm.name, '营销专家');
    assert.equal(nm.base, 'Claude');
    assert.match(fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8'), /【新建队友】/, '主脑知道怎么新建');
    const init = await h.init();
    const m = init.members.find((x) => x.id === nm.id);
    assert.ok(m && m.enabled, '队友列表里有它');
    const all = init.convs.find((x) => x.kind === 'group' && x.standing);
    assert.ok(all.members.length && !all.members.includes(nm.id), '不会自己进全员讨论组');
    // 私聊：它用自己的角色回答
    const { id } = await h.post('dm/open', { member: nm.id });
    const dm = (await h.ask(id, '帮我想想直播开场')).conv;
    assert.deepEqual(said(dm), [`${nm.id}:mention`]);
    // 演示里的假队友按命令行参数起名，照抄底座就还叫 Claude
    assert.match(fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompt-Claude.txt'), 'utf8'), /你是 Hola 团队里的 营销专家。老板给你定的角色：营销专家/);
    // 底座没接过：不建，告诉老板先接上
    const before = (await h.init()).members.length;
    const c2 = (await h.ask(hub, '给我新建一个以 Mistral 为底座的 bot')).conv;
    assert.equal((await h.init()).members.length, before);
    assert.ok(c2.messages.some((x) => x.from === 'system' && /没找到底座「Mistral」/.test(x.text)));
    // 全员讨论组的成员老板能改
    assert.equal((await h.post('group/members', { conv: all.id, members: [...all.members, nm.id] })).status, 200);
    assert.ok((await h.conv(all.id)).members.includes(nm.id));
  });

  it('队友私聊：直接发由这位队友回答，不验收、不接力', async () => {
    const h = await start();
    const { id } = await h.post('dm/open', { member: 'codex' });
    assert.equal((await h.post('dm/open', { member: 'codex' })).id, id, '每位队友一个私聊');
    const { conv } = await h.ask(id, '帮我看看这个');
    assert.deepEqual(said(conv), ['codex:mention']);
    assert.equal(conv.kind, 'dm');
    assert.equal(conv.peer, 'codex');
  });

  it('（先确认模式）自己拉的群：直接发就开一场会，每场会单独一个对话；拉进来的帮手也参加讨论，提示词里不写"帮手不参与讨论"', async () => {
    const h = await start(CONFIRM, { HOLA_DEMO_DUMP: '1' });
    const { id: g } = await h.post('group/new', { members: ['claude', 'codex'] });
    assert.equal((await h.conv(g)).title, 'Claude、Codex');
    await h.post('send', { conv: g, text: '推广方案怎么定' });
    let gc = await until(h, g, (c) => kids(c, 'meeting').length === 1);
    const m1 = await h.waitIdle(kids(gc, 'meeting')[0].id);
    assert.ok(said(m1).includes('codex:initial'), '帮手也独立作答');
    assert.ok(said(m1).includes('codex:discuss'));
    assert.ok(said(m1).some((x) => x.endsWith(':conclusion')));
    const pr = fs.readFileSync(path.join(h.workspace, m1.id, '.hola', 'prompt-Codex.txt'), 'utf8');
    assert.doesNotMatch(pr, /帮手：不参与讨论/);
    // 再开一场：新的对话，看不到上一场
    await h.post('send', { conv: g, text: '活动预算怎么分' });
    gc = await until(h, g, (c) => kids(c, 'meeting').length === 2);
    const m2 = await h.waitIdle(kids(gc, 'meeting')[1].id);
    assert.ok(!m2.messages.some((m) => /推广方案怎么定/.test(m.text || '')), '上一场会的内容不会串进来');
    gc = await h.conv(g);
    assert.equal(gc.children.length, 2);
    assert.ok(gc.children.every((x) => x.messages && x.messages.length));
    // 删群连带删它的会
    assert.equal((await h.post('conv/delete', { conv: g })).status, 200);
    assert.equal((await h.conv(m1.id)).status, 404);
  });

  it('主脑私聊里点"让大家讨论一下"：拿到全员讨论组开会；有分歧时拍板卡出现在主脑私聊，拍板后在事项里干活，结果回来', async () => {
    const h = await start({ autoMemory: false });
    const { hub, group } = await h.post('hub');
    let { conv } = await h.ask(hub, '下个月的分歧怎么拍板');
    const main = conv.messages.find((m) => m.reason === 'main');
    assert.equal((await h.post('discuss', { conv: hub, msg: main.id })).status, 200);
    conv = await until(h, hub, (c) => c.messages.some((m) => m.mirror && m.awaitDecision));
    assert.ok(conv.messages.some((m) => m.meetingRef && !m.mirror), '主脑私聊里有"已拉群讨论"');
    const gc = await h.conv(group);
    const meet = kids(gc, 'meeting')[0];
    const mc = await h.conv(meet.id);
    assert.equal(mc.messages[0].from, 'boss');
    assert.ok(mc.messages.some((m) => m.reason === 'main' && m.escalated), '主脑那一版带过去了');
    const card = conv.messages.find((m) => m.mirror && m.awaitDecision);
    assert.ok(card.options.length >= 2);
    assert.equal((await h.post('decide', { conv: hub, msg: card.id, option: 'B' })).status, 200);
    conv = await until(h, hub, (c) => c.messages.some((m) => m.reason === 'report'), 30000);
    assert.equal(conv.messages.find((m) => m.id === card.id).decided, 'B');
    const after = await h.waitIdle(meet.id);
    assert.ok(said(after).includes('claude:decided'), '在会议里按拍板执行');
    assert.ok(after.messages.find((m) => m.reason === 'conclusion').decided === 'B');
  });

  it('（先确认模式）主脑将进行中的补充转给当前事项，正在执行的接力保留', async () => {
    const h = await start(CONFIRM, { HOLA_DEMO_SLOW_WORK: '2500' });
    const { hub } = await h.post('hub');
    const { conv: c0 } = await h.ask(hub, '帮我把推广要点做成表格');
    await h.post('plan', { conv: hub, msg: c0.messages.find((m) => m.plan).id, action: 'go' });
    let conv = await until(h, hub, (c) => kids(c, 'task').length === 1);
    const task = kids(conv, 'task')[0];
    await until(h, task.id, (c) => c.running);
    await h.post('send', { conv: hub, text: '表格改成两列就行' });
    conv = await until(h, hub, (c) => c.messages.some((m) => m.replanned));
    const ans = conv.messages.find((m) => m.replanned);
    assert.equal(ans.replanned.conv, task.id);
    assert.doesNotMatch(ans.text, /改计划/, '标签不给老板看');
    const t = await h.waitIdle(task.id);
    assert.ok(t.messages.some((m) => m.from === 'boss' && m.reason === 'insert' && /两列/.test(m.text)));
    assert.ok(t.messages.some((m) => m.reason === 'handoff' && m.status === 'done'), '转给子任务的补充不会中断已开始的接力');
    assert.ok(!t.messages.some((m) => m.interrupted));
  });

  it('（先确认模式）在主脑私聊点停止：在办的事项一起停下', async () => {
    const h = await start(CONFIRM, { HOLA_DEMO_SLOW_WORK: '4000' });
    const { hub } = await h.post('hub');
    const { conv: c0 } = await h.ask(hub, '帮我把推广要点做成表格');
    await h.post('plan', { conv: hub, msg: c0.messages.find((m) => m.plan).id, action: 'go' });
    const conv = await until(h, hub, (c) => kids(c, 'task').length === 1);
    const task = kids(conv, 'task')[0];
    await until(h, task.id, (c) => c.running);
    await h.post('stop', { conv: hub });
    const t = await h.waitIdle(task.id);
    assert.ok(t.board.items.some((x) => x.status === 'stopped'));
    assert.ok(!t.messages.some((m) => m.reason === 'review'));
  });
});
