// 忙时发送是对当前工作的补充。用演示队友记录实际收到的提示词，显式「叫停」另测。
'use strict';
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startHola, sleep } = require('./helpers');

async function until(fn, label) {
  const deadline = Date.now() + 20000;
  do { const v = await fn(); if (v) return v; await sleep(40); } while (Date.now() < deadline);
  throw new Error('等不到：' + label);
}
const workers = c => (c.messages || []).filter(m => m.from !== 'boss' && m.from !== 'system' && m.reason !== 'memory');
const bossText = c => c.messages.filter(m => m.from === 'boss').map(m => m.text);
const promptFile = folder => path.join(folder, '.hola', 'prompts.log');
function prompts(folder, member) {
  const parts = fs.readFileSync(promptFile(folder), 'utf8').split(/\n<<<<<PROMPT ([^\n]+)>>>>>\n/);
  const received = [];
  for (let i = 1; i < parts.length; i += 2) if (!member || parts[i] === member) received.push(parts[i + 1]);
  return received;
}
const sent = async (h, conv, text, extra) => assert.equal((await h.post('send', { conv, text, ...extra })).status, 200);
// 等到队友确实收到第一份提示再补充，避免把任务仍在排队误判为工作中补充。
async function working(h, cid) {
  return until(async () => {
    const c = await h.conv(cid), dir = c.folder || path.join(h.workspace, cid);
    const ai = workers(c).find(m => m.status === 'running');
    return ai && fs.existsSync(promptFile(dir)) && { ai, dir };
  }, '第一轮已收到原指令');
}
function finished(c, first) {
  assert.equal(c.messages.find(m => m.id === first.id)?.status, 'done', '补充不终止手里的工作');
  assert.ok(!workers(c).some(m => m.interrupted || m.status === 'stopped'));
}
function nextPrompt(dir, original, ...notes) {
  const ps = prompts(dir);
  assert.ok(ps.some(p => p.includes(original) && notes.every(n => p.includes(n))), '后续提示应同时包含原任务及补充');
}

describe('正在工作时补充要求', () => {
  const hs = [];
  afterEach(async () => { for (const h of hs.splice(0)) await h.stop(); });
  async function start(settings = {}) {
    const h = await startHola({ settings: { autoMemory: false, ...settings }, env: {
      HOLA_DEMO_SLOW_MATCH: '原始工作', HOLA_DEMO_SLOW_MS: '1800', HOLA_DEMO_DUMP: 'all',
    } });
    hs.push(h);
    return h;
  }

  for (const kind of ['hub', 'dm', 'group']) {
    it(kind + '：保留工作中的回合，后续收到原任务和两条顺序补充', async () => {
      const h = await start();
      const id = kind === 'hub' ? (await h.post('hub')).hub : kind === 'dm'
        ? (await h.post('dm/open', { member: 'codex' })).id
        : (await h.post('group/new', { members: ['claude', 'codex'] })).id;
      const original = '原始工作：整理渠道预算', a = '预算单位写万元', b = '最后附负责人的姓名';
      await sent(h, id, original);
      const { ai, dir } = await working(h, id);
      await sent(h, id, a); await sent(h, id, b);
      const c = await h.waitIdle(id);
      finished(c, ai);
      assert.deepEqual(bossText(c), [original, a, b]);
      nextPrompt(dir, original, a, b);
      assert.deepEqual(c.working || [], []);
    });
  }

  it('主脑在准备派活时收到的补充和附件会交给执行的队友', async () => {
    const h = await start({ memberPrefs: { codex: { role: 'helper' } } });
    const id = (await h.post('hub')).hub;
    const original = '原始工作：帮我把推广要点做成表格', note = '地区按附件里的顺序排列';
    const att = await h.upload(id, '地区排序.csv', Buffer.from('地区,排序\n南区,1\n'));
    await sent(h, id, original);
    const { ai } = await working(h, id);
    await sent(h, id, note, { attachments: [att] });
    const child = await until(async () => {
      const c = await h.conv(id); return c.children.find(x => x.kind === 'task');
    }, '接手的子任务');
    const c = await h.waitIdle(child.id);
    assert.ok(workers(c).some(x => x.reason === 'handoff' && x.from === 'codex' && x.status === 'done'));
    finished(await h.waitIdle(id), ai);
    const folder = c.folder || path.join(h.workspace, child.id);
    nextPrompt(folder, original, note);
    const included = c.messages.flatMap(m => m.attachments || []).find(a => a.name === att.name);
    assert.ok(included, '附件随补充一起交接');
    assert.match(fs.readFileSync(path.join(folder, included.path), 'utf8'), /南区,1/);
  });

  it('已排好的 @ 接力不会因为中途补充被撤下', async () => {
    const h = await start(), id = await h.newConv();
    const original = '@Codex 先整理原始工作 @Gemini 再复核', note = '金额单位统一用万元';
    await sent(h, id, original);
    const { ai, dir } = await working(h, id);
    assert.equal(ai.from, 'codex');
    const next = (await h.conv(id)).board.items.find(x => x.member === 'gemini' && x.status === 'queued');
    assert.ok(next, 'Gemini 原本已排队');
    await sent(h, id, note);
    const c = await h.waitIdle(id);
    finished(c, ai);
    assert.equal(c.board.items.find(x => x.id === next.id)?.status, 'done', '同一项接力完成');
    assert.ok(prompts(dir, 'Gemini').some(p => p.includes(note)), '复核人的提示包含补充');
  });

  it('开会时补充留在同一场讨论，参会队友完成当前轮，结论可以使用新增要求', async () => {
    const h = await start({ maxDiscussRounds: 1 });
    const g = (await h.post('group/new', { members: ['claude', 'codex', 'gemini'] })).id;
    const topic = '原始工作：讨论推广渠道', note = '补充条件：只有两万元测试费用';
    await sent(h, g, topic, { mode: 'discuss' });
    const id = await until(async () => (await h.conv(g)).children?.find(c => c.kind === 'meeting')?.id, '会议');
    const { ai, dir } = await working(h, id);
    await sent(h, g, note);
    const c = await h.waitIdle(id);
    finished(c, ai);
    assert.deepEqual((await h.conv(g)).children.filter(x => x.kind === 'meeting').map(x => x.id), [id]);
    assert.equal(workers(c).filter(x => x.reason === 'initial').length, 3, '初始讨论没有被重开');
    assert.ok(workers(c).some(x => x.reason === 'conclusion' && x.status === 'done'));
    nextPrompt(dir, topic, note);
  });

  it('在主脑页面拉群后原地发送补充，实际参会者收到，主脑不另起回答', async () => {
    const h = await start({ maxDiscussRounds: 1 });
    const { hub } = await h.post('hub');
    const topic = '原始工作：讨论假日的门店营业时间', note = '周日必须在六点前打烊';
    await sent(h, hub, topic, { mode: 'discuss' });
    const meeting = (await h.conv(hub)).messages.find(m => m.meetingRef)?.meetingRef.conv;
    assert.ok(meeting);
    const { ai, dir } = await working(h, meeting);
    await sent(h, hub, note);
    const done = await h.waitIdle(meeting);
    finished(done, ai);
    assert.deepEqual(bossText(done), [topic, note]);
    nextPrompt(dir, topic, note);
    const page = await h.waitIdle(hub);
    assert.ok(!workers(page).some(m => m.reason === 'main'), '没有为补充在主脑单开一个回答');
    assert.deepEqual([...new Set(page.messages.filter(m => m.meetingRef).map(m => m.meetingRef.conv))], [meeting], '没有另开一场会');
  });

  it('在主脑页面叫停拉起的会议，同群自己发起的另一场会仍照常结束', async () => {
    const h = await start({ maxDiscussRounds: 1 });
    const { hub, group } = await h.post('hub');
    await sent(h, group, '原始工作：讨论其他团队的售后交接', { mode: 'discuss' });
    const independent = (await h.conv(group)).children.find(x => x.kind === 'meeting').id;
    const independentTurn = await working(h, independent);
    await sent(h, hub, '原始工作：讨论新门店的准备事项', { mode: 'discuss' });
    const own = (await h.conv(hub)).messages.find(m => m.meetingRef && !m.mirror)?.meetingRef.conv;
    assert.ok(own && own !== independent);
    const ownTurn = await working(h, own);
    assert.equal((await h.conv(hub)).activeMeetings, 1, '主脑的忙碌状态只统计自己发起的会议');
    const note = '先统计还缺哪些物料';
    await sent(h, hub, note);
    assert.equal((await h.post('stop', { conv: hub })).status, 200);
    const stopped = await h.waitIdle(own);
    assert.equal(stopped.messages.find(m => m.id === ownTurn.ai.id)?.status, 'stopped', '主脑叫停自己拉起的会议');
    assert.ok(bossText(stopped).includes(note), '已发送的补充随会议保存');
    assert.ok(!workers(stopped).some(m => m.reason === 'conclusion'));
    assert.equal((await h.conv(hub)).activeMeetings, 0);
    const done = await h.waitIdle(independent);
    finished(done, independentTurn.ai);
    assert.ok(workers(done).some(m => m.reason === 'conclusion' && m.status === 'done'));
    assert.ok(!bossText(done).includes(note), '主脑的补充不会送进群内独立发起的会议');
  });

  it('主脑同时开两场会时不猜测补充归属，引用会议卡后才定向交给参会者', async () => {
    const h = await start({ maxDiscussRounds: 1 });
    const { hub } = await h.post('hub');
    const first = '原始工作：讨论门店午餐轮班', second = '原始工作：讨论周末存货盘点';
    await sent(h, hub, first, { mode: 'discuss' });
    await sent(h, hub, second, { mode: 'discuss' });
    const cards = (await h.conv(hub)).messages.filter(m => m.meetingRef && !m.mirror);
    assert.equal(cards.length, 2);
    const [a, b] = cards.map(m => m.meetingRef.conv);
    const [, { dir }] = await Promise.all([working(h, a), working(h, b)]);
    assert.equal((await h.conv(hub)).activeMeetings, 2);
    const ambiguous = '数量按区域拆分', note = '货架分成四个区';
    await sent(h, hub, ambiguous);
    const page = await h.conv(hub);
    assert.ok(page.messages.slice(page.messages.findIndex(m => m.text === ambiguous) + 1).some(m => /引用/.test(m.text)), '主脑提示如何选定工作');
    await sent(h, hub, note, { quote: { msg: cards[1].id } });
    const [one, two] = await Promise.all([h.waitIdle(a), h.waitIdle(b)]);
    assert.deepEqual(bossText(one), [first]);
    assert.deepEqual(bossText(two), [second, note]);
    nextPrompt(dir, second, note);
    assert.ok(!workers(await h.conv(hub)).some(m => m.reason === 'main'));
  });

  it('写结论时才收到补充也不会漏掉，仍在同一场会议出结论', async () => {
    const h = await start({ maxDiscussRounds: 1 });
    const g = (await h.post('group/new', { members: ['claude', 'codex'] })).id;
    const topic = '原始工作：讨论仓库排班方案', note = '夜班必须由两个人值守';
    await sent(h, g, topic, { mode: 'discuss' });
    const id = await until(async () => (await h.conv(g)).children?.find(c => c.kind === 'meeting')?.id, '会议就绪');
    const dir = path.join(h.workspace, id);
    const writer = await until(async () => {
      const c = await h.conv(id), m = workers(c).find(x => x.reason === 'conclusion' && x.status === 'running');
      return m && fs.existsSync(promptFile(dir)) && prompts(dir).some(p => p.includes('团队讨论结束')) && m;
    }, '结论撰写已开始');
    await sent(h, g, note);
    const c = await h.waitIdle(id);
    finished(c, writer);
    assert.equal(workers(c).filter(x => x.reason === 'initial').length, 2);
    assert.equal((await h.conv(g)).children.filter(x => x.kind === 'meeting').length, 1);
    const conclusions = prompts(dir).filter(p => p.includes('团队讨论结束'));
    assert.ok(conclusions.at(-1).includes(note), '最后一次写结论实际收到晚到的要求');
    const current = workers(c).filter(m => m.reason === 'conclusion').at(-1);
    const hub = (await h.post('hub')).hub;
    const dashboard = await h.conv(hub);
    const cards = dashboard.messages.filter(m => m.awaitDecision && m.mirror?.conv === id);
    assert.deepEqual(cards.map(m => m.mirror.msg), [current.id], '只把修订过的结论送到主脑私聊拍板');
    assert.equal(dashboard.children.filter(c => c.kind === 'task').length, 0, '拍板前没有据旧结论提前派工');
    assert.equal((await h.post('decide', { conv: hub, msg: cards[0].id, option: 'B' })).status, 200);
    const child = await until(async () => (await h.conv(hub)).children.find(x => x.kind === 'task'), '按最新结论拍板后派工');
    const delivery = await h.waitIdle(child.id);
    const recipient = delivery.folder || path.join(h.workspace, child.id);
    assert.ok(prompts(recipient, 'Codex').some(p => p.includes(topic) && p.includes(note) && p.includes('方案B')), '接手者实际收到原议题、晚到的要求和最终拍板');
  });

  it('明确叫停会取消正在处理的回合和未使用的补充', async () => {
    const h = await start(), id = (await h.post('dm/open', { member: 'codex' })).id;
    await sent(h, id, '原始工作：编写销售总结');
    const { ai, dir } = await working(h, id);
    await sent(h, id, '附上各区域明细');
    assert.equal((await h.post('stop', { conv: id })).status, 200);
    const c = await h.waitIdle(id);
    assert.equal(c.messages.find(m => m.id === ai.id).status, 'stopped');
    assert.equal(workers(c).length, 1, '待处理的补充没有偷偷开工');
    assert.equal(prompts(dir).length, 1);
    assert.ok(bossText(c).includes('附上各区域明细'), '叫停保留用户已发送的消息');
    assert.ok(!c.board.items.some(x => ['queued', 'running'].includes(x.status)));
  });

  it('创作画布收到补充，原工作照常完成，后续沿用画布处理新要求', async () => {
    const h = await start(), cv = await h.api('create/new', { title: '补充测试画布' });
    const { conv: id } = await h.api('create/chat?canvas=' + encodeURIComponent(cv.id));
    const original = '原始工作：拟定海报文案', note = '主标题不要超过八个字';
    assert.equal((await h.api('create/chat/send', { canvas: cv.id, text: original })).status, 200);
    const { ai, dir } = await working(h, id);
    assert.equal((await h.api('create/chat/send', { canvas: cv.id, text: note })).status, 200);
    const c = await h.waitIdle(id);
    finished(c, ai);
    assert.deepEqual(bossText(c), [original, note]);
    nextPrompt(dir, original, note);
  });

  it('编程搭子在原任务结束后处理补充，修改文件也保留', async () => {
    const h = await start();
    const project = path.join(h.dir, 'sample-project');
    fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# Demo\n');
    const op = await h.api('code/open', { path: project });
    const task = (await h.api('code/task/new', { project: op.project.id })).id;
    const original = '原始工作：分析项目结构', note = '再加一个打招呼的函数 greet';
    assert.equal((await h.api('code/send', { task, text: original })).status, 200);
    const ai = await until(async () => {
      const v = await h.api('code/task?id=' + task);
      return fs.existsSync(promptFile(project)) && v.messages.find(m => m.reason === 'code' && m.status === 'running');
    }, '编程搭子收到原始工作');
    assert.equal((await h.api('code/send', { task, text: note })).status, 200);
    const out = path.join(project, 'src', 'hello.js');
    const c = await until(async () => {
      const v = await h.api('code/task?id=' + task); return !v.running && fs.existsSync(out) && v;
    }, '编程补充完成');
    finished(c, ai);
    assert.deepEqual(bossText(c), [original, note]);
    nextPrompt(project, original, note);
    assert.match(fs.readFileSync(out, 'utf8'), /function greet/);
  });
});
