// Old Markdown remains readable; a late model response must never win a race against a user edit.
'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startHola, sleep } = require('./helpers');
const doc = require('../lib/memory/document');

it('旧 Markdown 原地读取，外部修改使已打开的编辑失效，失败不会留下半文件', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-markdown-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '对话记忆.md'), historyDir = path.join(dir, '.hola', 'memory-history');
  const legacy = '# 旧版记忆\r\n\r\n保留已有文件\r\n';
  fs.writeFileSync(file, legacy);
  const old = doc.read(file);
  assert.equal(old.memory, legacy);
  assert.deepEqual(fs.readdirSync(dir), ['对话记忆.md']);
  assert.equal(doc.write(file, legacy, { expectedRevision: old.memoryRevision, historyDir }).changed, false);
  fs.writeFileSync(file, '# 外部编辑\n');
  assert.equal(doc.write(file, '已过期的编辑', { expectedRevision: old.memoryRevision, historyDir }).conflict, true);
  assert.equal(fs.readFileSync(file, 'utf8'), '# 外部编辑\n');
  const current = doc.read(file);
  const badDir = path.join(dir, 'not-a-directory');
  fs.writeFileSync(badDir, 'occupied');
  assert.throws(() => doc.write(file, 'will fail', { expectedRevision: current.memoryRevision, historyDir: badDir }));
  assert.equal(doc.read(file).memoryRevision, current.memoryRevision);
  assert.ok(!fs.readdirSync(dir).some(p => p.endsWith('.tmp')));
  const saved = doc.write(file, '', { actor: 'user', expectedRevision: current.memoryRevision, historyDir });
  assert.equal(saved.memory, '');
  assert.notEqual(saved.memoryRevision, old.memoryRevision);
  assert.equal(fs.readFileSync(path.join(historyDir, fs.readdirSync(historyDir)[0]), 'utf8'), '# 外部编辑\n');
});

it('迟到的摘要不会覆盖人工修订，两个编辑窗口可检测冲突，重启后仍以最新版本为准', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-memory-restart-'));
  const env = { HOLA_WORKSPACE: path.join(root, 'workspace'), HOLA_DATA_DIR: path.join(root, 'data'), HOLA_DEMO_DUMP: '1', HOLA_DEMO_SLOW_MEMORY: '1300' };
  let h;
  t.after(async () => { if (h) await h.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  h = await startHola({ settings: { autoMemory: true }, env });
  const id = await h.newConv();
  const first = await h.conv(id);
  assert.match(first.memoryRevision, /^[a-f0-9]{64}$/);
  await h.post('send', { conv: id, text: '起草茶叶清单' });
  const end = Date.now() + 6000;
  let mid;
  do { mid = await h.conv(id); if (mid.memBusy && mid.messages.some(m => m.reason === 'memory' && m.status === 'running')) break; await sleep(20); } while (Date.now() < end);
  assert.equal(mid.memBusy, true);
  const corrected = '# 对话记忆\n\n## 已经定下的结论\n预算上限为 35 万元。\n';
  const saved = await h.post('memory', { conv: id, text: corrected, expectedRevision: first.memoryRevision });
  assert.equal(saved.status, 200);
  const stale = await h.post('memory', { conv: id, text: '# 第二窗口的旧草稿', expectedRevision: first.memoryRevision });
  assert.deepEqual([stale.status, stale.code, stale.memory, stale.memoryRevision], [409, 'memory_conflict', corrected, saved.memoryRevision]);
  const finished = await h.waitIdle(id);
  assert.equal(finished.memory, corrected);
  assert.equal(finished.memoryRevision, saved.memoryRevision);
  assert.ok(finished.messages.some(m => m.reason === 'memory' && m.memoryConflict && !m.memoryChanged));
  assert.equal(finished.messages.filter(m => m.reason === 'memory').length, 1);
  await h.stop(); h = null;
  h = await startHola({ settings: { autoMemory: false }, env });
  const reopened = await h.conv(id);
  assert.equal(reopened.memory, corrected); assert.equal(reopened.memoryRevision, saved.memoryRevision);
  const asked = await h.ask(id, '请按已定预算复核');
  assert.ok(asked.added.some(m => m.from !== 'boss' && m.status === 'done'));
  const prompt = fs.readFileSync(path.join(env.HOLA_WORKSPACE, id, '.hola', 'prompt-Claude.txt'), 'utf8');
  assert.match(prompt, /预算上限为 35 万元/);
  const backwards = await h.post('memory', { conv: id, text: '老客户端不带版本也能保存' });
  assert.equal(backwards.status, 200); assert.equal((await h.conv(id)).memoryRevision, backwards.memoryRevision);
});

it('大批旧消息先整理最早的，正在生成的回复不会被检查点跳过', () => {
  // Exercise the selector directly without starting the memory model or writing into the repository.
  const env = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-mem-batch-'));
  try {
    const fixture = `
      const { newSinceMemory } = require('./lib/engine');
      const c = { messages: Array.from({length: 175}, (_,i) => ({id:'m-'+(i+1),from:'boss',text:'内容'+i})) };
      const batches = [];
      for (let i=0;i<3;i++) { const rows=newSinceMemory(c); batches.push(rows.map(m=>m.id)); c.memMark=Number(rows.at(-1).id.slice(2)); }
      c.memMark=59; c.messages[64]={id:'m-65',from:'claude',status:'running',text:''};
      const blocked = newSinceMemory(c).map(m=>m.id);
      console.log(JSON.stringify({batches,blocked}));
    `;
    const out = require('node:child_process').execFileSync(process.execPath, ['-e', fixture], {
      cwd: path.resolve(__dirname, '..'), env: {...process.env, HOLA_WORKSPACE: path.join(env, 'workspace'), HOLA_DATA_DIR: path.join(env, 'data')}, encoding: 'utf8',
    });
    const { batches, blocked } = JSON.parse(out.trim().split('\n').at(-1));
    assert.deepEqual(batches.map(xs => xs.length), [60, 60, 55]);
    assert.deepEqual(batches.flat(), Array.from({length:175},(_,i) => 'm-'+(i+1)));
    assert.deepEqual(blocked, ['m-60','m-61','m-62','m-63','m-64']);
  } finally { fs.rmSync(env, {recursive: true, force: true}); }
});

it('旧自选目录只迁入唯一对话，共用目录不导入、不串记忆、不误删原件', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-folder-memory-'));
  const workspace = path.join(root, 'workspace'), data = path.join(root, 'data');
  const single = path.join(root, 'single'), shared = path.join(root, 'shared');
  const oldName = '对话记忆.md', unique = '只属于甲方的旧结论', secret = '这个原件的归属不明确';
  let h;
  t.after(async () => { if (h) await h.stop(); fs.rmSync(root, {recursive:true, force:true}); });
  for (const [dir, text] of [[single,unique],[shared,secret]]) {
    fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, oldName), text);
  }
  function legacy(id, folder, kind) {
    const home = path.join(workspace, id, '.hola'); fs.mkdirSync(home, {recursive:true});
    fs.writeFileSync(path.join(home, 'chat.json'), JSON.stringify({ id, folder, kind, created:1, updated:1, title:id, messages:[] }));
  }
  legacy('legacy-a', single); legacy('legacy-b', shared, 'task'); legacy('legacy-c', shared, 'task');
  legacy('legacy-code', shared, 'code');
  const opts = { settings:{ autoMemory:false }, env:{ HOLA_WORKSPACE:workspace, HOLA_DATA_DIR:data } };
  h = await startHola(opts);
  assert.equal((await h.conv('legacy-a')).memory, unique);
  for (const id of ['legacy-b','legacy-c','legacy-code']) assert.equal((await h.conv(id)).memory,'');
  assert.equal((await h.conv('legacy-c')).memoryImport, 'ambiguous');
  assert.equal((await h.post('memory', {conv:'legacy-c',text:'乙方自己的新决定'})).status,200);
  assert.equal((await h.conv('legacy-b')).memory,'');
  await h.post('conv/delete', {conv:'legacy-b'});
  await h.post('conv/delete', {conv:'legacy-code'});
  await h.stop(); h = null; h = await startHola(opts);
  assert.equal((await h.conv('legacy-c')).memory,'乙方自己的新决定');
  assert.equal(fs.readFileSync(path.join(shared,oldName),'utf8'),secret);
  await h.post('conv/delete',{conv:'legacy-c'});
  assert.equal(fs.readFileSync(path.join(shared,oldName),'utf8'),secret);
  await h.post('conv/delete',{conv:'legacy-a'});
  assert.equal(fs.existsSync(path.join(single,oldName)),false,'only the unchanged, uniquely owned original is removed');
});
