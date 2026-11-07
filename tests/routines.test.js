// 5.1.4 定时任务 / 监控 + "动态"面板（老板 2026-11-07："我安排的任务，是不是有一个地方能看见才对"）：
// 队友写【定时】【监控】→ 回复下面一张卡片，老板点"开启"才开始；监控由 Hola 自己跑命令，有新情况才说；全在 /api/routines 里，能停能删。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000, what = '') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(80); }
}

describe('定时任务和监控（5.1.4）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });

  it('监控：卡片 → 开启 → Hola 自己跑命令，有新情况才告诉老板、弹通知，一样的不重复说；停用、删除', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '群里出现 Brief 就告诉我，帮我盯着');
    const pr = fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(pr, /不要自己在电脑上建计划任务/, '提示词里说了别自己建系统任务');
    let c = await h.conv(hub);
    const m = c.messages.filter((x) => x.from === 'claude').pop();
    assert.ok(!/【监控】/.test(m.text));
    const card = m.routineCards[0];
    assert.deepEqual([card.kind, card.name, card.when, card.status], ['watch', '群里的 Brief', '每 10 分钟', 'proposed']);
    let list = await (await fetch(h.base + '/api/routines')).json();
    assert.equal(list.routines.length, 1);
    assert.deepEqual(list.system, [], '演示模式不碰电脑真的任务计划');
    // 没开启时不能跑
    assert.equal((await h.post('routines/act', { id: card.id, act: 'run' })).status, 400);
    assert.equal((await h.post('routines/act', { id: card.id, act: 'on' })).status, 200);
    list = await (await fetch(h.base + '/api/routines')).json();
    const r = list.routines[0];
    assert.equal(r.status, 'on');
    assert.ok(r.next > Date.now() + 9 * 60000 && r.next < Date.now() + 11 * 60000, '下次是 10 分钟后');
    assert.equal((await h.conv(hub)).messages.find((x) => x.id === m.id).routineCards[0].status, 'on', '卡片跟着变');
    // 现在跑一次：没有新情况
    await h.post('routines/act', { id: card.id, act: 'run' });
    await until(async () => (await h.conv(hub)).messages.some((x) => /没有新情况/.test(x.text || '')), 20000, '没有新情况');
    // 有新情况：在主脑私聊里说，带内容
    fs.writeFileSync(path.join(h.workspace, hub, 'brief.txt'), '1');
    await h.post('routines/act', { id: card.id, act: 'run' });
    c = await until(async () => { const c = await h.conv(hub); return c.messages.some((x) => x.reason === 'routine' && /有新的 Brief/.test(x.text)) && c; }, 20000, '新情况');
    const n1 = c.messages.filter((x) => x.reason === 'routine').length;
    // 一样的输出：不再说一遍
    await h.post('routines/act', { id: card.id, act: 'run' });
    await sleep(1500);
    assert.equal((await h.conv(hub)).messages.filter((x) => x.reason === 'routine').length, n1);
    // 停用、删除
    await h.post('routines/act', { id: card.id, act: 'off' });
    assert.equal((await (await fetch(h.base + '/api/routines')).json()).routines[0].status, 'off');
    await h.post('routines/act', { id: card.id, act: 'delete' });
    assert.equal((await (await fetch(h.base + '/api/routines')).json()).routines.length, 0);
  });

  it('定时：到点由主脑做一轮；"不要"= 不建；经典对话不带这段说明', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '每天早上给我一份简报');
    const m = (await h.conv(hub)).messages.filter((x) => x.from === 'claude').pop();
    const card = m.routineCards[0];
    assert.deepEqual([card.kind, card.when], ['task', '每天 09:00']);
    await h.post('routines/act', { id: card.id, act: 'on' });
    const r = (await (await fetch(h.base + '/api/routines')).json()).routines[0];
    assert.equal(new Date(r.next).getHours(), 9);
    await h.post('routines/act', { id: card.id, act: 'run' });
    await until(async () => { const c = await h.conv(hub); return !c.running && c.messages.some((x) => x.reason === 'routine' && x.from === 'claude') && c; }, 20000, '定时那一轮');
    const p = fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(p, /到点了，老板设的定时任务「早间简报」/);
    // 再要一个，点"不要"
    await h.ask(hub, '每个工作日也给我简报');
    const m2 = (await h.conv(hub)).messages.filter((x) => x.from === 'claude').pop();
    await h.post('routines/act', { id: m2.routineCards[0].id, act: 'off' });
    assert.equal((await (await fetch(h.base + '/api/routines')).json()).routines.length, 1, '点"不要"的不留着');
    // 经典对话
    const id = await h.newConv();
    await h.ask(id, '每天早上给我一份简报');
    assert.doesNotMatch(fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompt-Claude.txt'), 'utf8'), /【定时 \/ 监控】/);
  });
});
