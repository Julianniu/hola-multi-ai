// 无感记忆（wick memQuiet）：整理记忆放到后台，不挡老板的下一句话；只在用得着的时候整理
// （没整理过的消息快要挤出提示词里的最近 50 条，或者对话停下来一会儿），群里不显示"正在整理"。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHola, sleep } = require('./helpers');

describe('无感记忆', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });

  it('记忆在后台整理：不挡老板的下一句话，群里也不显示"正在整理"', async () => {
    const h = await startHola({ settings: { autoMemory: true }, env: { HOLA_DEMO_SLOW_MEMORY: '3000' } });
    hs.push(h);
    const id = await h.newConv();
    await h.post('send', { conv: id, text: '新品耳机首发该怎么推广' });
    let c;
    for (let i = 0; i < 100; i++) { c = await h.conv(id); if (c.memBusy) break; await sleep(50); }
    assert.equal(c.memBusy, true, '主脑答完以后在后台整理记忆');
    assert.equal(c.running, false, '对话不算在忙');
    const mem = c.messages.find((m) => m.reason === 'memory');
    assert.ok(mem && mem.quiet, '后台整理的记忆带着 quiet 标记，页面不显示整理中');
    await h.post('send', { conv: id, text: '预算再加一点' });
    let second;
    for (let i = 0; i < 100 && !second; i++) {
      c = await h.conv(id);
      second = c.messages.filter((m) => m.reason === 'main' && m.status === 'done')[1];
      if (!second) await sleep(50);
    }
    assert.ok(second, '第二句话照常有人回答');
    assert.equal(c.memBusy, true, '回答完的时候记忆还没整理完：老板没有等它');
    c = await h.waitIdle(id);
    assert.ok(c.messages.some((m) => m.reason === 'memory' && m.memoryChanged), '记忆照样整理好了');
    assert.match(c.memory, /目标与背景/);
    assert.ok(!['memory'].includes(c.phase));
    const list = await (await fetch(h.base + '/api/convs')).json().catch(() => null);
    const row = Array.isArray(list) ? list.find((x) => x.id === id) : null;
    if (row && row.last) assert.notEqual(row.last.reason, 'memory', '对话列表的最后一句不是整理记忆的说明');
  });

  it('只在用得着的时候整理：聊得不多不整理；没整理过的消息快挤出最近 50 条时马上整理', async () => {
    const h = await startHola({ settings: { autoMemory: true }, env: { HOLA_MEMORY_IDLE_MS: '600000' } });
    hs.push(h);
    const id = await h.newConv();
    let asks = 0, c;
    for (; asks < 3; asks++) c = (await h.ask(id, `随便聊聊第 ${asks + 1} 句`)).conv;
    assert.ok(!c.messages.some((m) => m.reason === 'memory'), '最近 50 条原话都在提示词里，用不着整理');
    while (asks < 30 && !c.messages.some((m) => m.reason === 'memory')) { asks++; c = (await h.ask(id, `随便聊聊第 ${asks} 句`)).conv; }
    const mem = c.messages.find((m) => m.reason === 'memory');
    assert.ok(mem, '聊多了以后整理了一次');
    assert.ok(asks >= 20, `不是每句都整理（第 ${asks} 句才整理）`);
    assert.equal(mem.memoryChanged, true);
    assert.equal(c.messages.filter((m) => m.reason === 'memory').length, 1, '只整理了一次');
  });
});
