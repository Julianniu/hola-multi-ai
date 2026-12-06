// 任务都归在项目下面（5.8，老板 2026-11-16："任务对话开启的时候必须选项目，没有取名的就叫新建，总之就是要放在项目中做管理"；
// "我的主脑要知道这个新的排列方式"）。任务 = 老板自己开的对话（以前叫经典对话）+ 主脑派出去的事项。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELPER = { autoMemory: false, memberPrefs: { codex: { role: 'helper' } } };
async function until(fn, ms = 30000, what = '') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(80); }
}
const prompt = (h, id, name) => fs.readFileSync(path.join(h.workspace, id, '.hola', `prompt-${name}.txt`), 'utf8');

describe('任务按项目归', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  const start = async (settings = HELPER) => { const h = await startHola({ settings, env: { HOLA_DEMO_DUMP: '1' } }); hs.push(h); return h; };
  const sum = async (h, id) => (await h.init()).convs.find((c) => c.id === id);

  it('新开任务一定在某个项目里：不选就进「新建」、名字先叫"新建"；写一个新项目的名字就新建那个项目；「新建」删不掉也改不了名', async () => {
    const h = await start();
    const init = await h.init();
    assert.deepEqual(init.projects.map((p) => [p.id, p.name, !!p.fixed]), [['pnew', '新建', true]], '一开始就有固定的「新建」项目');
    assert.deepEqual(init.tasks, []);
    // 什么都不选
    const a = await h.post('conv/new', {});
    assert.equal(a.project, 'pnew');
    let s = await sum(h, a.id);
    assert.deepEqual([s.title, s.project], ['新建', 'pnew']);
    // 说了第一句话，用那句话当名字
    await h.ask(a.id, '@Claude 帮我想想周年庆的主题');
    assert.equal((await sum(h, a.id)).title, '帮我想想周年庆的主题');
    // 起了名字 + 写一个还没有的项目名
    const b = await h.post('conv/new', { title: '籁特BP', projectName: '籁特' });
    const lt = (await h.init()).projects.find((p) => p.name === '籁特');
    assert.ok(lt && !lt.fixed);
    assert.equal(b.project, lt.id);
    s = await sum(h, b.id);
    assert.deepEqual([s.title, s.project], ['籁特BP', lt.id]);
    await h.ask(b.id, '@Claude 你好');
    assert.equal((await sum(h, b.id)).title, '籁特BP', '起过名字的不会被第一句话改掉');
    // 同名的项目不会再建一个；按编号选也行
    const c = await h.post('conv/new', { projectName: ' 籁特 ' });
    const d = await h.post('conv/new', { project: lt.id, title: '产品规划' });
    assert.deepEqual([c.project, d.project], [lt.id, lt.id]);
    assert.equal((await h.init()).projects.filter((p) => p.name === '籁特').length, 1);
    // 挪到别的项目 / 挪回「新建」
    await h.post('conv/project', { conv: a.id, projectName: '公司管理' });
    const gl = (await h.init()).projects.find((p) => p.name === '公司管理');
    assert.equal((await sum(h, a.id)).project, gl.id);
    await h.post('conv/project', { conv: a.id, project: 'pnew' });
    assert.equal((await sum(h, a.id)).project, 'pnew');
    // 「新建」是固定的：删不掉、改不了名，也不写进 projects.json
    await h.post('projects/delete', { id: 'pnew' });
    assert.equal((await h.post('projects/save', { project: { id: 'pnew', name: '杂项' } })).status, 400);
    assert.ok((await h.init()).projects.some((p) => p.id === 'pnew' && p.name === '新建'));
    assert.ok(!fs.readFileSync(path.join(h.dataDir, 'projects.json'), 'utf8').includes('pnew'));
    // 删掉一个项目：里面的任务回到「新建」，任务还在
    await h.post('projects/delete', { id: lt.id });
    assert.equal((await sum(h, b.id)).project, 'pnew');
    // 不是任务的对话（主脑私聊、群）没有项目
    const { hub, group } = await h.post('hub');
    assert.equal((await sum(h, hub)).project, null);
    assert.equal((await sum(h, group)).project, null);
  });

  it('主脑知道侧栏怎么排、有哪些项目和任务；派活时写了项目，这件事就归到那个项目，也出现在"任务"里；老板让挪，它写一行就挪了', async () => {
    const h = await start();
    const { hub } = await h.post('hub');
    const t1 = await h.post('conv/new', { title: '籁特BP', projectName: '籁特' });
    await h.ask(hub, '你好');
    const p1 = prompt(h, hub, 'Claude');
    assert.match(p1, /【老板的 HolaBot 怎么排】左边的列表分四段：消息（钉钉助手、飞书助手，对接外面的人）、队友（一对一私聊）、群聊、任务。/);
    assert.match(p1, /- 籁特：「籁特BP」/);
    assert.match(p1, /【项目】项目名/);
    assert.match(p1, /【归项目】任务名｜项目名/);
    // 任务里、点名的回合里不写这一段
    await h.ask(t1.id, '@Claude 你好');
    assert.ok(!prompt(h, t1.id, 'Claude').includes('老板的 HolaBot 怎么排'));
    // 派活时说了项目：事项归进去（没有这个项目就新建），正文里看不到【项目】那一行
    await h.post('send', { conv: hub, text: '帮我把推广要点做成表格，放进双十一项目' });
    const conv = await until(async () => { const c = await h.conv(hub); return c.messages.some((m) => m.reason === 'report') && c; }, 40000, '事项结果');
    const lead = conv.messages.find((m) => m.projectPick);
    assert.equal(lead.projectPick, '双十一');
    assert.doesNotMatch(lead.text, /【项目】/);
    const init = await h.init();
    const s11 = init.projects.find((p) => p.name === '双十一');
    assert.ok(s11, '项目新建好了');
    assert.equal(init.tasks.length, 1, '派出去的事项在"任务"的清单里');
    assert.deepEqual([init.tasks[0].parent, init.tasks[0].project], [hub, s11.id]);
    const task = init.tasks[0];
    // 没说项目的：进「新建」
    await h.waitIdle(hub);
    await h.post('send', { conv: hub, text: '再把竞品要点做表' });
    await until(async () => (await h.init()).tasks.length === 2, 40000, '第二件事');
    const t2 = (await h.init()).tasks.find((t) => t.id !== task.id);
    assert.equal(t2.project, 'pnew');
    // 老板让挪：主脑写【归项目】，Hola 照着挪，并说一声；找不到的任务也说一声
    await until(async () => !(await h.conv(hub)).running, 30000, '空下来');
    await h.waitIdle(hub);
    await h.ask(hub, '把「籁特BP」挪到双十一项目');
    assert.equal((await sum(h, t1.id)).project, s11.id);
    let c2 = await h.conv(hub);
    assert.ok(c2.messages.some((m) => m.from === 'system' && /已把任务「籁特BP」放进项目「双十一」/.test(m.text)));
    assert.ok(!c2.messages.some((m) => /【归项目】/.test(m.text || '')), '标签不给老板看');
    await h.ask(hub, '把「不存在的事」挪到双十一项目');
    c2 = await h.conv(hub);
    assert.ok(c2.messages.some((m) => m.from === 'system' && /没找到叫「不存在的事」的任务/.test(m.text)));
    // 派出去的事项干活时，带着所在项目的说明；项目也可绑定本地文件夹
    const projDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-proj-dir-'));
    try {
      const sv = await h.post('projects/save', { project: { id: s11.id, name: '双十一', brief: '预算 10 万，11 月 1 日开售', folder: projDir } });
      assert.equal(sv.folder, path.resolve(projDir));
      assert.equal((await h.init()).projects.find((p) => p.id === s11.id).folder, path.resolve(projDir));
      assert.equal((await h.conv(task.id)).project, s11.id);
    } finally { fs.rmSync(projDir, { recursive: true, force: true }); }
  });
});
