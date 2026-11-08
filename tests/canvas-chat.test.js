// 5.1 创作画布旁边的 Hola 对话框（老板 2026-11-07："和主脑说了之后，在 create 界面开一个对话框"）：
// 在对话框里说要什么画面 → 主脑写【出图】→ Hola 建生成节点、填提示词、连参考、生成（演示模型不花钱）→ 图贴回对话框；
// 同名节点再说一次 = 在那个节点上再生成；主脑私聊里说"做张图"→【去画布】开画布、带上附件，出好的图也贴回主脑私聊；页面保存不会冲掉 Hola 刚加的节点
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
// 1x1 的 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

describe('创作画布的 Hola 对话框（5.1）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  const start = async () => { const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } }); hs.push(h); return h; };

  it('对话框里说要什么 → Hola 建节点、写提示词、连上素材当参考、生成，图贴回对话框；再说一次在同一个节点上再生成', async () => {
    const h = await start();
    const cv = await h.api('create/new', { title: '耳机' });
    // 放一张素材（像页面上传那样）
    const up = await fetch(`${h.base}/api/create/upload?canvas=${cv.id}&name=${encodeURIComponent('耳机.png')}`, { method: 'POST', headers: { 'X-Hola': '1', 'X-Hola-Token': h.token }, body: PNG }).then((r) => r.json());
    await h.api('create/save', { id: cv.id, nodes: [{ id: 'a1', type: 'asset', position: { x: 0, y: 0 }, data: { file: up.file, name: '耳机.png' } }], edges: [] });
    const { conv } = await h.api('create/chat?canvas=' + cv.id);
    assert.ok(conv);
    assert.equal((await h.api('create/chat?canvas=' + cv.id)).conv, conv, '每块画布一个对话');
    assert.ok(!(await h.init()).convs.some((x) => x.id === conv), '不出现在聊天侧栏');
    assert.equal((await h.api('create/chat/send', { canvas: cv.id, text: '给这款耳机做一张小红书封面' })).status, 200);
    let c = await until(async () => { const c = await h.conv(conv); return c.messages.some((m) => m.reason === 'canvasRun') && c; }, 20000, '出图');
    const reply = c.messages.find((m) => m.reason === 'canvas');
    assert.equal(reply.from, 'claude', '由主脑来做');
    assert.ok(!/【出图】/.test(reply.text), '那一行收起来了');
    assert.deepEqual(reply.canvasOps.map((o) => o.name), ['主图']);
    // 这个对话的工作文件夹就是画布文件夹（素材 / 结果主脑都能打开看）；演示队友把收到的提示词写在那里
    const pr = fs.readFileSync(path.join(h.workspace, '创作', cv.id, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(pr, /【这块画布「耳机」现在有什么】\n- 素材「耳机.png」/, '主脑看得到画布上有什么');
    assert.match(pr, /【能用的模型】[^\n]*\n- 演示模型/);
    const done = c.messages.find((m) => m.reason === 'canvasRun');
    assert.equal(done.createRef.status, 'done');
    assert.equal(done.createRef.files.length, 1);
    let canvas = await h.api('create/canvas?id=' + cv.id);
    const g = canvas.nodes.find((n) => n.type === 'gen');
    assert.equal(g.data.name, '主图');
    assert.equal(g.data.model, 'demo:demo-image', '没指定模型就用填了 Key 的第一个');
    assert.match(g.data.prompt, /小红书封面/);
    assert.ok(canvas.edges.some((e) => e.source === 'a1' && e.target === g.id), '素材连进来当参考');
    assert.ok(fs.existsSync(path.join(h.workspace, '创作', cv.id, done.createRef.files[0])), '图存在画布的结果文件夹里');
    // 再说一次：同一个节点再生成一次，历史保留
    await h.api('create/chat/send', { canvas: cv.id, text: '背景换成蓝色' });
    c = await until(async () => { const c = await h.conv(conv); return c.messages.filter((m) => m.reason === 'canvasRun').length === 2 && c; }, 20000, '第二版');
    canvas = await h.api('create/canvas?id=' + cv.id);
    assert.equal(canvas.nodes.filter((n) => n.type === 'gen').length, 1, '没有多建节点');
    assert.equal(canvas.nodes.find((n) => n.type === 'gen').data.runs.length, 2);
    // 删画布连对话一起删
    await h.api('create/delete', { id: cv.id });
    assert.equal((await h.conv(conv)).status, 404);
  });

  it('页面在 Hola 刚加完节点时存了一份旧的：Hola 加的节点和换过的提示词不会被冲掉', async () => {
    const h = await start();
    const cv = await h.api('create/new', { title: '测试' });
    const { conv } = await h.api('create/chat?canvas=' + cv.id);
    await h.api('create/save', { id: cv.id, nodes: [{ id: 'n1', type: 'note', position: { x: 0, y: 0 }, data: { text: '旧的' } }], edges: [] });
    await h.api('create/chat/send', { canvas: cv.id, text: '出一张海边日落' });
    await until(async () => (await h.conv(conv)).messages.some((m) => m.reason === 'canvasRun'), 20000, '出图');
    // 页面还拿着只有便签的旧画布，存了一次
    await h.api('create/save', { id: cv.id, nodes: [{ id: 'n1', type: 'note', position: { x: 5, y: 5 }, data: { text: '旧的' } }], edges: [] });
    const canvas = await h.api('create/canvas?id=' + cv.id);
    assert.ok(canvas.nodes.some((n) => n.type === 'gen' && n.data.name === '主图'), 'Hola 加的节点还在');
    assert.equal(canvas.nodes.find((n) => n.id === 'n1').position.x, 5, '页面的改动照样存上');
  });

  it('对话框里说删掉 / 清空：Hola 自己删，如实说删了什么、没找到什么；页面再存一份旧的也不会把删掉的存回去', async () => {
    const h = await start();
    const cv = await h.api('create/new', { title: '删' });
    const { conv } = await h.api('create/chat?canvas=' + cv.id);
    const old = [{ id: 'a1', type: 'asset', position: { x: 0, y: 0 }, data: { file: '素材/x.png', name: '树叶.png' } }, { id: 'n1', type: 'note', position: { x: 0, y: 300 }, data: { text: '留着' } },
      { id: 'g1', type: 'gen', position: { x: 300, y: 0 }, data: { kind: 'image', name: '秋天版', prompt: '秋天' } }];
    await h.api('create/save', { id: cv.id, nodes: old, edges: [{ id: 'e1', source: 'a1', target: 'g1' }] });
    await h.api('create/chat/send', { canvas: cv.id, text: '删掉秋天版、不存在的' });
    let c = await until(async () => { const c = await h.conv(conv); return c.messages.some((m) => m.from === 'system' && /已从画布上删掉/.test(m.text)) && c; }, 20000, '删除');
    const note = c.messages.filter((m) => m.from === 'system').pop().text;
    assert.match(note, /删掉 1 个：秋天版/);
    assert.match(note, /连着的 1 条线/);
    assert.match(note, /没找到：不存在的/);
    assert.ok(!c.messages.some((m) => /【删除】/.test(m.text || '')), '那一行收起来了');
    let canvas = await h.api('create/canvas?id=' + cv.id);
    assert.deepEqual(canvas.nodes.map((n) => n.id).sort(), ['a1', 'n1']);
    assert.equal(canvas.edges.length, 0);
    // 页面还拿着删之前的那份，自动存了一次：删掉的不复活
    await h.api('create/save', { id: cv.id, nodes: old, edges: [{ id: 'e1', source: 'a1', target: 'g1' }] });
    canvas = await h.api('create/canvas?id=' + cv.id);
    assert.ok(!canvas.nodes.some((n) => n.id === 'g1'), '删掉的节点没被页面存回去');
    assert.equal(canvas.edges.length, 0);
    // 清空
    await h.api('create/chat/send', { canvas: cv.id, text: '把画布清空' });
    await until(async () => (await h.api('create/canvas?id=' + cv.id)).nodes.length === 0, 20000, '清空');
  });

  it('主脑私聊里说"做张海报"：开一块画布、附件放进去当素材，在那边出图；出好的图也贴回主脑私聊，点"去画布"过去', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    const up = await h.upload(hub, '产品.png', PNG);
    await h.post('send', { conv: hub, text: '帮我做一张新品海报', attachments: [up] });
    const c = await until(async () => { const c = await h.conv(hub); return c.messages.some((m) => m.reason === 'canvasRun') && c; }, 25000, '主脑私聊里出现结果');
    const go = c.messages.find((m) => m.canvasRef && m.reason === 'main');
    assert.ok(go, '主脑的回答上挂着"已开画布"');
    assert.ok(!/【去画布】/.test(go.text));
    const cvId = go.canvasRef.canvas;
    const canvas = await h.api('create/canvas?id=' + cvId);
    assert.ok(canvas.nodes.some((n) => n.type === 'asset' && n.data.name === '产品.png'), '附件放进画布当素材');
    assert.ok(canvas.nodes.some((n) => n.type === 'note' && /新品海报/.test(n.data.text)), '需求写在便签上');
    const g = canvas.nodes.find((n) => n.type === 'gen');
    assert.ok(canvas.edges.some((e) => e.target === g.id), '素材连到生成节点');
    const res = c.messages.find((m) => m.reason === 'canvasRun');
    assert.equal(res.createRef.canvas, cvId);
    assert.equal(res.createRef.files.length, 1);
    const chat = await h.conv((await h.api('create/chat?canvas=' + cvId)).conv);
    assert.equal(chat.messages[0].from, 'boss', '老板的原话带过去了');
    assert.match(chat.messages[0].text, /新品海报/);
  });
  it('5.2.6 主脑私聊里要出视频，可一家能出视频的都没接：回复下面挂一张「去填 Key」的卡片，点了就算办完；能出图的（演示模型）要海报时不挂', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    await h.ask(hub, '帮我做一段新品宣传视频');
    let c = await h.conv(hub);
    const m = [...c.messages].reverse().find((x) => x.from !== 'boss' && x.reason === 'main');
    const card = (m.cards || []).find((x) => x.action === 'open-create-keys');
    assert.ok(card, '挂了去填 Key 的卡片');
    assert.match(card.title, /视频/);
    const i = m.cards.indexOf(card);
    assert.equal((await h.post('card/act', { conv: hub, msg: m.id, card: i, act: 'go' })).status, 200);
    c = await h.conv(hub);
    assert.equal(c.messages.find((x) => x.id === m.id).cards[i].status, 'done', '点了就算办完');
    await h.ask(hub, '帮我聊聊下周的直播安排');
    c = await h.conv(hub);
    const plain = [...c.messages].reverse().find((x) => x.from !== 'boss' && x.reason === 'main');
    assert.ok(!(plain.cards || []).some((x) => x.action === 'open-create-keys'), '不是要出图出视频：不挂');
  });
});
