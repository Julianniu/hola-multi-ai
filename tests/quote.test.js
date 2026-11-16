// 引用（5.7.4，老板 2026-11-12 / 11-16："我要回复的内容可能需要指定一下我是对哪一句进行的回答，类似微信的引用"）。
// 老板点某条消息的"引用"再说话：这条老板消息上带着 quote，提示词里原样告诉队友是哪一条；
// 引用外部消息的某一行 = 不用说"第几条"；引用一件已经交付的事项再说要改 = 话转回那件事里。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELPER = { autoMemory: false, memberPrefs: { codex: { role: 'helper' } } };
async function until(h, id, fn, ms = 30000, what = '') {
  const t0 = Date.now();
  for (;;) { const c = await h.conv(id); if (fn(c)) return c; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(60); }
}
const lastBoss = (c) => [...c.messages].reverse().find((m) => m.from === 'boss');
const prompt = (h, id, name) => fs.readFileSync(path.join(h.workspace, id, '.hola', `prompt-${name}.txt`), 'utf8');

describe('引用', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  const start = async (settings = HELPER) => { const h = await startHola({ settings, env: { HOLA_DEMO_DUMP: '1' } }); hs.push(h); return h; };

  it('引用主脑的一条回答再说话：消息上带着引用，提示词里原样告诉主脑是哪一条；编号对不上就不带引用', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    const a1 = (await h.ask(hub, '新品耳机怎么推广')).added.find((m) => m.reason === 'main');
    await h.ask(hub, '另外帮我想想周年庆的主题');
    // 引用的是前面那条（不是最近一条）
    const { conv } = await h.ask(hub, '这个再展开说说', { quote: { msg: a1.id } });
    const b = lastBoss(conv);
    assert.equal(b.text, '这个再展开说说');
    assert.equal(b.quote.id, a1.id);
    assert.equal(b.quote.from, 'claude');
    assert.match(b.quote.label, /的回答$/);
    assert.equal(b.quote.text, a1.text.trim().slice(0, 1500));
    const p = prompt(h, hub, 'Claude');
    assert.match(p, /\[老板\] 这个再展开说说\n（老板这条是对着下面这条说的——/, '引用紧跟在老板这句话后面');
    assert.ok(p.includes(a1.text.trim().slice(0, 30)), '被引用那条的原文在提示词里');
    // 没引用的消息：提示词里没有这一行
    await h.ask(hub, '好的谢谢');
    assert.equal(prompt(h, hub, 'Claude').split('老板这条是对着下面这条说的').length, 2, '只有带引用的那一句有');
    // 编号对不上：照常发出去，只是不带引用，并告诉页面
    const r = await h.post('send', { conv: hub, text: '这条呢', quote: { msg: 'm-9999' } });
    assert.equal(r.quoteLost, true);
    const c2 = await h.waitIdle(hub);
    assert.equal(lastBoss(c2).text, '这条呢');
    assert.equal(lastBoss(c2).quote, undefined);
    // 别的对话里的消息不能引用到这里来
    const other = await h.newConv();
    const r2 = await h.post('send', { conv: other, text: '@Claude 看看', quote: { msg: a1.id, conv: hub } });
    assert.equal(r2.quoteLost, true);
    await h.waitIdle(other);
    // 完整聊天记录里也记着引用
    await sleep(700);
    assert.match(fs.readFileSync(path.join(h.workspace, hub, '.hola', '聊天记录.md'), 'utf8'), /> 引用 Claude 的回答：/);
  });

  it('经典对话里点名时也能引用：被点名的队友看到老板说的是哪一条；自己说过的话、系统提示也能引用', async () => {
    const h = await start({ autoMemory: false });
    const id = await h.newConv();
    const first = (await h.ask(id, '@Codex 把推广要点列一下')).added.find((m) => m.from === 'codex');
    const { conv } = await h.ask(id, '@Codex 第二条去掉', { quote: { msg: first.id } });
    assert.equal(lastBoss(conv).quote.id, first.id);
    assert.match(prompt(h, id, 'Codex'), /（老板这条是对着下面这条说的——Codex 的回答：「/);
    const mine = conv.messages.find((m) => m.from === 'boss');
    const c2 = (await h.ask(id, '@Codex 还是按这句来', { quote: { msg: mine.id } })).conv;
    assert.equal(lastBoss(c2).quote.label, '你自己说的');
  });

  it('引用一件已经交付的事项再说要改：这句话转回那件事里重新安排（不引用的话，做完的事不在"在办"里）', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    await h.post('send', { conv: hub, text: '帮我把推广要点做成表格' });
    let conv = await until(h, hub, (c) => c.messages.some((m) => m.reason === 'report'), 40000, '事项结果');
    await h.waitIdle(hub);
    const rep = conv.messages.find((m) => m.reason === 'report');
    const task = rep.taskRef.conv;
    await h.waitIdle(task);
    await h.post('send', { conv: hub, text: '表格改成两列就行', quote: { msg: rep.id } });
    conv = await until(h, hub, (c) => c.messages.some((m) => m.replanned), 30000, '转回那件事');
    const b = [...conv.messages].reverse().find((m) => m.from === 'boss');
    assert.equal(b.quote.task, task);
    assert.match(b.quote.label, /^事项「.*」的结果$/);
    assert.equal(conv.messages.find((m) => m.replanned).replanned.conv, task);
    assert.match(prompt(h, hub, 'Claude'), /【在办事项】[\s\S]*已经交付（老板这条消息引用的就是它的结果）/);
    const t = await until(h, task, (c) => c.messages.some((m) => m.from === 'boss' && m.reason === 'insert' && /两列/.test(m.text)), 20000, '话进了那件事');
    assert.ok(t);
  });
});
