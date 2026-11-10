// 5.6 把主脑的记忆和成果通过聊天交给队友 / 群 / 新的经典对话（老板 2026-11-10："就是记忆共享就行了，
// 然后文件交付要人提供关键词后匹配合适的内容自动选择放进去就行了"）。主脑回复里的【交接】对象｜关键词：
// 对方的提示词里带上主脑私聊最新的记忆（共享，不是抄一份）；按关键词挑的文件复制进对方的附件；没共享的对话提示词不变。
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

const dump = (h, conv, name) => { try { return fs.readFileSync(path.join(h.workspace, conv, '.hola', `prompt-${name}.txt`), 'utf8'); } catch (_) { return ''; } };
const dumps = (h, conv) => { try { return fs.readdirSync(path.join(h.workspace, conv, '.hola')).filter((f) => /^prompt-/.test(f)).map((f) => fs.readFileSync(path.join(h.workspace, conv, '.hola', f), 'utf8')).join('\n'); } catch (_) { return ''; } };

test('交接：记忆共享给队友、群、新对话；文件按关键词挑着放过去', async () => {
  const h = await startHola({ settings: { autoMemory: false }, env: { HOLA_DEMO_DUMP: '1' } });
  try {
    const { hub, group } = await h.post('hub');
    await h.post('memory', { conv: hub, text: '# 对话记忆\n\n## 已经定下的结论\n- 籁特 BP 的报价统一含税，交期按 45 天算\n' });
    const a = await h.upload(hub, '籁特BP-报价单.md', '# 报价\n含税 199');
    const b = await h.upload(hub, '周报.md', '# 周报\n这周别的事');
    const c = await h.upload(hub, '会议纪要.md', '# 纪要\n和籁特确认了交期');
    await h.ask(hub, '这几份资料先收着', { attachments: [a, b, c].map((x) => ({ path: x.path })) });

    // 交给队友：记忆共享 + 两个对得上的文件（名字里有的、内容里有的），对不上的不带
    const r1 = (await h.ask(hub, '把籁特的资料交接给Codex')).added.find((m) => m.handovers);
    assert.ok(r1, '主脑的回复上有交接卡片');
    assert.ok(!/【交接】/.test(r1.text), '那一行收起来了：' + r1.text);
    const ho = r1.handovers[0];
    assert.strictEqual(ho.status, 'done', JSON.stringify(ho));
    assert.deepStrictEqual([ho.target, ho.kind], ['Codex', 'dm']);
    assert.deepStrictEqual([...ho.files].sort(), ['会议纪要.md', '籁特BP-报价单.md'].sort());
    const dm = (await h.post('dm/open', { member: 'codex' })).id;
    assert.strictEqual(ho.conv, dm);
    const note = (await h.conv(dm)).messages.find((m) => m.reason === 'handover');
    assert.ok(note && note.files.length === 2 && /共享/.test(note.text), JSON.stringify(note));
    for (const f of note.files) assert.ok(fs.existsSync(path.join(h.workspace, dm, f.path)), '文件复制进了对方的附件：' + f.path);
    assert.ok(fs.existsSync(path.join(h.workspace, hub, a.path)), '主脑这边的原件还在');

    // 队友在自己的私聊里干活：提示词里带着主脑的记忆
    await h.ask(dm, '报价怎么算');
    let p = dump(h, dm, 'Codex');
    assert.match(p, /【主脑共享过来的记忆】/);
    assert.match(p, /交期按 45 天算/);
    // 主脑那边的记忆更新了，这边下一次就是新的（共享，不是抄一份）
    await h.post('memory', { conv: hub, text: '# 对话记忆\n\n## 已经定下的结论\n- 籁特 BP 的交期改成 30 天\n' });
    await h.ask(dm, '交期呢');
    p = dump(h, dm, 'Codex');
    assert.match(p, /交期改成 30 天/);
    assert.doesNotMatch(p, /交期按 45 天算/);

    // 交给群：群里干活的人也带着
    const r2 = (await h.ask(hub, '把籁特的资料交给全员讨论组')).added.find((m) => m.handovers);
    assert.deepStrictEqual([r2.handovers[0].status, r2.handovers[0].kind, r2.handovers[0].conv], ['done', 'group', group]);
    await h.ask(group, '按之前定的出一版报价说明');
    const kids = ((await h.conv(group)).children || []).map((x) => x.id);
    assert.match([group, ...kids].map((id) => dumps(h, id)).join('\n'), /【主脑共享过来的记忆】[\s\S]*交期改成 30 天/);

    // 带到一个新的经典对话里
    const r3 = (await h.ask(hub, '把籁特的资料交接给新对话：籁特复盘')).added.find((m) => m.handovers);
    assert.deepStrictEqual([r3.handovers[0].status, r3.handovers[0].kind, r3.handovers[0].target], ['done', 'classic', '籁特复盘']);
    const neo = r3.handovers[0].conv;
    assert.strictEqual((await h.conv(neo)).title, '籁特复盘');
    await h.ask(neo, '复盘一下');
    assert.match(dumps(h, neo), /【主脑共享过来的记忆】/);

    // 没找到对象：说清楚，不乱建
    const r4 = (await h.ask(hub, '把籁特的资料交接给张三丰')).added.find((m) => m.handovers);
    assert.strictEqual(r4.handovers[0].status, 'failed');
    assert.match(r4.handovers[0].error, /没找到/);

    // 没共享过的对话：提示词里没有这一段
    const plain = await h.newConv();
    await h.ask(plain, '你好');
    assert.doesNotMatch(dumps(h, plain), /主脑共享过来的记忆/);
  } finally { await h.stop(); }
});
