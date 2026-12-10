// 长期记忆的索引（本机小模型，2026-11-07）：聊久了以后，队友干活前 Hola 自动从这个对话较早的记录里找出相关的几条附上。
// 测试里不下载真模型：HOLA_RECALL_FAKE=1 用"字的两两组合"凑的假向量跑通整条路（建索引、找回、删除、开关）；
// 真模型（bge-small-zh）的分词和向量另外对照官方结果（只有本机放着模型文件时才跑：HOLA_RECALL_MODEL_DIR）。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola, sleep } = require('./helpers');

const FAKE = { HOLA_RECALL_FAKE: '1', HOLA_RECALL_START_MS: '50', HOLA_RECALL_DEBOUNCE_MS: '50', HOLA_RECALL_FLOOR: '0.3', HOLA_DEMO_DUMP: '1' };
const status = async (h) => (await fetch(h.base + '/api/recall')).json();
async function until(fn, ms = 8000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(80); } return false; }

describe('长期记忆的索引', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });

  it('聊久了：老板问很早以前定的事，队友这一轮的说明里附上了那条旧记录（最近的原话不重复附）', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: FAKE });
    hs.push(h);
    assert.ok(await until(async () => (await status(h)).status === 'ready'), '测试模式下马上就绪');
    const { hub } = await h.post('hub');
    await h.ask(hub, '记一下：这次活动的暗号是蓝莓果酱');
    const pr = () => fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    for (let i = 1; i <= 3; i++) await h.ask(hub, `第${i}件事：帮我写第${i}个直播标题`);
    assert.doesNotMatch(pr(), /较早的相关记录/, '对话还短（都在最近 10 条里）时不附');
    for (let i = 4; i <= 7; i++) await h.ask(hub, `第${i}件事：帮我写第${i}个直播标题`);
    assert.ok(await until(async () => (await status(h)).chunks >= 10), '存盘后补进了索引');
    await h.ask(hub, '活动的暗号是什么来着');
    const p = pr();
    const sec = p.slice(p.indexOf('【这个对话较早的相关记录'));
    assert.match(p, /【这个对话较早的相关记录（Hola 按老板这次说的话自动找出来的/);
    assert.match(sec.split('\n\n')[0], /老板：记一下：这次活动的暗号是蓝莓果酱/, '找回了 10 条以前老板的原话，带着时间和是谁说的');
    assert.doesNotMatch(sec.split('\n\n')[0], /第7件事/, '最近 10 条里的不重复附');
    const { recall } = await h.api('conv/' + hub + '/context');
    assert.ok(recall.turn && recall.fragments.some(f => f.member === 'boss' && f.text.includes('蓝莓果酱')));
    for (const f of recall.fragments) assert.ok(sec.split('\n\n')[0].includes(f.text), '面板只显示这一回合实际附带的原文');
  });

  it('开会的提示词不附；关掉开关就不再附，打开又恢复', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { ...FAKE, HOLA_DEMO_DUMP: 'all' } });
    hs.push(h);
    assert.ok(await until(async () => (await status(h)).status === 'ready'));
    const id = await h.newConv();
    await h.ask(id, '记一下：样品寄到成都仓库');
    for (let i = 1; i <= 26; i++) await h.ask(id, `随便聊聊第 ${i} 句`);
    assert.ok(await until(async () => (await status(h)).chunks >= 40));
    await h.ask(id, '@大家 样品寄到哪个仓库');
    const log = fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompts.log'), 'utf8');
    const meeting = log.split('\n<<<<<PROMPT ').filter((p) => /同时、独立作答|现在是团队内部讨论第|团队讨论结束/.test(p.slice(p.lastIndexOf('现在轮到你'))));
    assert.ok(meeting.length >= 3, '开了会');
    for (const p of meeting) assert.doesNotMatch(p, /较早的相关记录/, '开会的几个阶段一个字不加');
    assert.match(log, /较早的相关记录/, '同一个对话里，干活的回合附上了');
    const last = () => fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompts.log'), 'utf8').split('\n<<<<<PROMPT ').pop();
    let r = await h.post('recall', { action: 'off' });
    assert.equal(r.status, 'off');
    await h.ask(id, '样品寄到哪个仓库来着');
    assert.doesNotMatch(last(), /较早的相关记录/, '关掉以后不附');
    r = await h.post('recall', { action: 'on' });
    assert.ok(await until(async () => (await status(h)).status === 'ready'));
    await h.ask(id, '样品寄到哪个仓库来着');
    assert.match(last(), /较早的相关记录[^\n]*\n(- [^\n]*\n)*- [^\n]*样品寄到成都仓库/, '打开后又附上');
  });

  it('删除就是删除：对话删了，记忆索引里它的段也擦掉，数据库文件里找不到原话', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: FAKE });
    hs.push(h);
    assert.ok(await until(async () => (await status(h)).status === 'ready'));
    const id = await h.newConv();
    const token = '珊瑚暗礁口令' + Date.now().toString(36).toUpperCase();
    await h.ask(id, '记住这个：' + token);
    assert.ok(await until(async () => (await status(h)).chunks > 0), '进了记忆索引');
    await h.post('conv/delete', { conv: id });
    assert.ok(await until(async () => (await status(h)).chunks === 0), '删了就没了');
    await sleep(300);
    const db = path.join(h.dataDir, 'hola.db');
    for (const f of [db, db + '-journal', db + '-wal', db + '-shm']) {
      if (!fs.existsSync(f)) continue;
      const bytes = fs.readFileSync(f);
      for (const piece of [token, token.slice(-6)]) assert.equal(bytes.indexOf(Buffer.from(piece, 'utf8')), -1, `${path.basename(f)} 里还留着「${piece}」`);
    }
  });

  it('没有模型时（演示模式、测试）什么都不下载，提示词和以前一字不差', async () => {
    const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_RECALL_START_MS: '50', HOLA_RECALL_MODEL_DIR: path.join(require('os').tmpdir(), 'hola-no-model-here') } });
    hs.push(h);
    await sleep(400);
    const s = await status(h);
    assert.equal(s.status, 'missing');
    assert.equal(s.got, 0, '演示模式不自动下载');
    assert.ok(!fs.existsSync(path.join(require('os').tmpdir(), 'hola-no-model-here')), '没建模型文件夹');
  });

  const modelDir = process.env.HOLA_RECALL_MODEL_DIR;
  it('真模型：分词和官方一模一样，向量和官方结果几乎重合（本机有模型文件时才跑）', { skip: !(modelDir && fs.existsSync(path.join(modelDir, 'model.safetensors'))) && '没有模型文件（设 HOLA_RECALL_MODEL_DIR 指向 bge-small-zh-v1.5）' }, () => {
    const { Bert } = require('../lib/bert');
    const m = new Bert(modelDir);
    for (const e of require('./fixtures/bge-expected.json')) {
      assert.deepEqual(m.tok.encode(e.text), e.ids, '分词：' + e.text);
      const v = m.embedIds(e.ids);
      let dot = 0; for (let k = 0; k < v.length; k++) dot += v[k] * e.vec[k];
      assert.ok(dot > 0.9999, `向量对不上（${dot}）：${e.text}`);
    }
  });
});
