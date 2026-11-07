// 按需读上下文（wick leanContext，老板 2026-11-07："并不是每次用户对话都要阅读上下文一次，有必要的时候再阅读"、
// "没什么营养的内容也不要写进上下文"）：聊天模式的普通回合只带最近 10 条有内容的消息，寒暄和对它的简短回复不放，
// 更早的告诉队友去哪里查；老板这一轮说的话一定在；经典对话照旧带 50 条。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

describe('按需读上下文（5.1.2）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });

  it('主脑私聊：只带最近 10 条有内容的，寒暄不带，老板这句一定在；更早的说去聊天记录里查', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '你好');
    for (let i = 1; i <= 7; i++) await h.ask(hub, `第${i}件事：帮我想想第${i}个标题`);
    await h.ask(hub, '好的');
    await h.ask(hub, '谢谢');
    const pr = () => fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    let p = pr();
    const rec = p.slice(p.indexOf('===== 群聊记录 ====='), p.indexOf('===== 记录结束 ====='));
    assert.match(rec, /\[老板\] 谢谢/, '这一轮老板说的话一定在');
    assert.doesNotMatch(rec, /\[老板\] 好的/, '之前的寒暄不带');
    assert.doesNotMatch(rec, /\[老板\] 你好/);
    assert.doesNotMatch(rec, /第1件事/, '只带最近 10 条');
    assert.match(rec, /第7件事/);
    assert.ok((rec.match(/^\[/gm) || []).length <= 10, '最多 10 条');
    assert.match(p, /只放了最近 10 条有内容的消息/, '告诉队友更早的去哪里查');
    assert.match(p, /聊天记录\.md/);
    assert.match(p, /用不着就别去翻/);
    // 老板较早的原话（不是寒暄）还在规矩墙里，不会因为只带 10 条就丢了要求
    assert.match(p, /【老板较早说过的话[^\n]*\n[\s\S]*第1件事/);
    assert.doesNotMatch(p.slice(p.indexOf('【老板较早说过的话'), p.indexOf('===== 群聊记录')), /你好|好的/);
  });

  it('经典对话（没有 kind）照旧：带 50 条，寒暄也在', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } });
    hs.push(h);
    const id = await h.newConv();
    await h.ask(id, '你好');
    for (let i = 1; i <= 11; i++) await h.ask(id, `第${i}件事`);
    const p = fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(p, /\[老板\] 你好/);
    assert.match(p, /第1件事/);
    assert.doesNotMatch(p, /只放了最近 10 条/);
  });

  it('开关关掉（wick.leanContext = false）就和以前一样', async () => {
    const h = await startHola({ settings: { autoMemory: false, wick: { leanContext: false } }, env: { HOLA_DEMO_DUMP: '1' } });
    hs.push(h);
    const { hub } = await h.post('hub');
    await h.ask(hub, '你好');
    for (let i = 1; i <= 11; i++) await h.ask(hub, `第${i}件事`);
    const p = fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(p, /\[老板\] 你好/);
    assert.match(p, /第1件事/);
  });
});
