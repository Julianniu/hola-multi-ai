// 5.0 编程模式（后台）：打开项目、文件树、读写文件（冲突保护）、搭子干活后记下改动、看对比、撤销 / 恢复、审一下、终端、口令
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola, sleep } = require('./helpers');

async function waitTask(h, id, timeout = 30000) {
  const t0 = Date.now();
  let idle = 0;
  while (Date.now() - t0 < timeout) {
    const t = await h.api('code/task?id=' + id);
    if (!t.running) { if (++idle >= 3) return t; } else idle = 0;
    await sleep(80);
  }
  throw new Error('任务一直没做完\n' + h.log().slice(-1500));
}

test('编程模式：打开项目、改文件、看对比、撤销、审一下、终端', async () => {
  const h = await startHola();
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-proj-'));
  fs.writeFileSync(path.join(proj, 'README.md'), '# 小项目\n');
  fs.writeFileSync(path.join(proj, 'CLAUDE.md'), '项目规矩：改完跑测试。\n');
  fs.mkdirSync(path.join(proj, 'node_modules', 'x'), { recursive: true });
  try {
    // 没带口令不行
    const noTok = await fetch(h.base + '/api/code/state');
    assert.strictEqual(noTok.status, 403);
    assert.ok(h.token, '新页面里有口令');

    const st = await h.api('code/state');
    assert.ok(st.mates.length >= 1, '有搭子可选');
    assert.ok(st.mates.every((m) => m.login === 'yes'), '演示模式里都算已登录');

    // 不能把 Hola 自己的工作区、整个磁盘当项目
    assert.strictEqual((await h.api('code/open', { path: h.workspace })).status, 400);
    assert.strictEqual((await h.api('code/open', { path: path.parse(proj).root })).status, 400);
    const op = await h.api('code/open', { path: proj });
    assert.strictEqual(op.status, 200, JSON.stringify(op));
    const pid = op.project.id;
    // 再打开同一个文件夹 = 回到同一个项目
    assert.strictEqual((await h.api('code/open', { path: proj })).project.id, pid);

    const tree = await h.api(`code/tree?project=${pid}&dir=`);
    const names = tree.items.map((x) => x.name);
    assert.ok(names.includes('README.md') && names.includes('node_modules'));
    assert.ok(tree.items.find((x) => x.name === 'node_modules').heavy, 'node_modules 标成灰的');
    assert.strictEqual((await h.api(`code/tree?project=${pid}&dir=../`)).error, 'bad path', '不能跑出项目文件夹');

    // 编辑器：读、存；别人改过之后再存 = 冲突，不覆盖
    const f = await h.api(`code/file?project=${pid}&path=README.md`);
    assert.strictEqual(f.text, '# 小项目\n');
    const sv = await h.api('code/file/save', { project: pid, path: 'README.md', text: '# 小项目\n\n用户改的\n', base: f.hash });
    assert.strictEqual(sv.status, 200);
    fs.writeFileSync(path.join(proj, 'README.md'), '# 别人改的\n');
    const cf = await h.api('code/file/save', { project: pid, path: 'README.md', text: '旧的', base: sv.hash });
    assert.strictEqual(cf.status, 409);
    assert.strictEqual(fs.readFileSync(path.join(proj, 'README.md'), 'utf8'), '# 别人改的\n');

    // 新任务 → 让搭子干活
    const t = await h.api('code/task/new', { project: pid });
    assert.ok(t.id && t.mate);
    assert.strictEqual((await h.api('code/send', { task: t.id, text: '加一个打招呼的函数 greet' })).status, 200);
    let tv = await waitTask(h, t.id);
    const ans = tv.messages.find((m) => m.reason === 'code');
    assert.strictEqual(ans.status, 'done', JSON.stringify(ans).slice(0, 400));
    const paths = ans.changes.map((c) => c.path + ':' + c.status).sort();
    assert.deepStrictEqual(paths, ['README.md:modified', 'src/hello.js:added']);
    assert.ok(!fs.existsSync(path.join(proj, '.hola', 'chat.json')), 'Hola 的聊天记录不放进用户项目');
    assert.ok(fs.existsSync(path.join(proj, 'CLAUDE.md')), '项目自己的 CLAUDE.md 不挪走');
    assert.ok(!(await h.init()).convs.some((c) => c.id === t.id), '编程任务不出现在聊天侧栏');

    // 看对比
    const df = await h.api(`code/diff?task=${t.id}&msg=${ans.id}&path=README.md`);
    assert.ok(df.rows.some((r) => r.k === 'add' && /打招呼/.test(r.rt)));

    // 审一下（只看不改）
    assert.strictEqual((await h.api('code/review', { task: t.id, msg: ans.id, reviewer: 'codex' })).status, 200);
    tv = await waitTask(h, t.id);
    const rv = tv.messages.find((m) => m.reason === 'code-review');
    assert.strictEqual(rv.verdict, 'fix');
    assert.match(rv.text, /【要改】/);

    // 撤销整轮：新文件删掉、改过的文件回到这一轮之前
    const un = await h.api('code/undo', { task: t.id, msg: ans.id });
    assert.ok(Object.values(un.results).every((r) => r.ok), JSON.stringify(un));
    assert.ok(!fs.existsSync(path.join(proj, 'src', 'hello.js')));
    assert.strictEqual(fs.readFileSync(path.join(proj, 'README.md'), 'utf8'), '# 别人改的\n');
    // 恢复
    await h.api('code/undo', { task: t.id, msg: ans.id, redo: true });
    assert.ok(fs.existsSync(path.join(proj, 'src', 'hello.js')));
    // 用户之后自己又改了：撤销不动它，告诉页面
    fs.writeFileSync(path.join(proj, 'src', 'hello.js'), '用户自己改的\n');
    const un2 = await h.api('code/undo', { task: t.id, msg: ans.id, path: 'src/hello.js' });
    assert.ok(un2.results['src/hello.js'].changed);
    assert.strictEqual(fs.readFileSync(path.join(proj, 'src', 'hello.js'), 'utf8'), '用户自己改的\n');

    // 接着聊（同一个任务）：删掉的文件也能撤销回来
    await h.api('code/send', { task: t.id, text: '删掉说明' });
    tv = await waitTask(h, t.id);
    const del = tv.messages.filter((m) => m.reason === 'code').pop();
    assert.deepStrictEqual(del.changes.map((c) => c.path + ':' + c.status), ['README.md:deleted']);
    await h.api('code/undo', { task: t.id, msg: del.id });
    assert.ok(fs.existsSync(path.join(proj, 'README.md')));

    // 简化终端（测试里没有外壳）：跑一条命令，输出推回来
    const term = await h.api('code/term/open', { project: pid, cols: 80, rows: 20 });
    assert.strictEqual(term.mode, 'line');
    await h.api('code/term/write', { id: term.id, data: 'node -e "console.log(6*7)"\r' });
    let buf = '';
    for (let i = 0; i < 100 && !/42/.test(buf); i++) { await sleep(100); buf = (await h.api('code/term/buffer?id=' + term.id)).data; }
    assert.match(buf, /42/);
    await h.api('code/term/kill', { id: term.id });
  } finally {
    await h.stop();
    fs.rmSync(proj, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});
