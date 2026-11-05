// 5.0 编程模式 + Wick（用户自己配的 API 模型）：编程版的工具（glob、改项目里的 AGENTS.md、指定文件夹跑命令），
// 关掉"放手干"时运行命令先弹卡片问用户（同意才跑、不同意不跑），ask_user 问一句等回答
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const { startHola, freePort, sleep } = require('./helpers');

describe('编程模式 + Wick', () => {
  let h, srv, base, queue = [], seen = [], proj, pid, mate;
  const sse = (res, list) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const o of list) res.write('data: ' + JSON.stringify(o) + '\n\n'); res.end('data: [DONE]\n\n'); };
  const jsonRes = (res, o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const say = (text) => (res) => sse(res, [{ choices: [{ delta: { content: text } }] }]);
  const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const tools = (...calls) => (res) => jsonRes(res, { choices: [{ message: { content: null, tool_calls: calls } }] });
  const lastTool = () => { const m = seen[seen.length - 1].messages.filter((x) => x.role === 'tool'); return m[m.length - 1].content; };
  async function waitTask(id, pred, timeout = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { const t = await h.api('code/task?id=' + id); if (pred(t)) return t; await sleep(80); }
    throw new Error('等太久了\n' + h.log().slice(-1500));
  }

  before(async () => {
    h = await startHola({ settings: { autoMemory: false } });
    const port = await freePort();
    base = `http://127.0.0.1:${port}/v1`;
    srv = http.createServer((req, res) => {
      let b = '';
      req.on('data', (d) => { b += d; });
      req.on('end', () => { seen.push(JSON.parse(b)); const step = queue.shift(); if (!step) return say('（剧本用完了）')(res); step(res); });
    }).listen(port, '127.0.0.1');
    const r = await h.post('members/save', { member: { name: 'DS', type: 'api', baseUrl: base, model: 'm-ds', apiKey: 'sk-t', strengths: '写代码' } });
    mate = r.id;
    for (let i = 0; i < 50; i++) { const m = (await h.init()).members.find((x) => x.id === mate); if (m && m.online) break; await sleep(100); }
    proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-wick-'));
    fs.mkdirSync(path.join(proj, 'src', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'src', 'deep', 'a.test.js'), 'x');
    fs.writeFileSync(path.join(proj, 'AGENTS.md'), '规矩：用中文写注释\n');
    const op = await h.api('code/open', { path: proj });
    pid = op.project.id;
  });
  after(async () => { srv.close(); await h.stop(); fs.rmSync(proj, { recursive: true, force: true }); });

  it('放手干：编程版的工具、项目说明进提示词、项目里的 AGENTS.md 能改、指定子文件夹跑命令', async () => {
    const t = await h.api('code/task/new', { project: pid, mate });
    queue.push(
      tools(call('g1', 'glob', { pattern: '**/*.test.js' }), call('rd', 'read_file', { path: 'AGENTS.md' })),
      tools(call('e1', 'edit_file', { path: 'AGENTS.md', old_string: '规矩：用中文写注释', new_string: '规矩：用中文写注释；改完跑测试' })),
      tools(call('r1', 'run_command', { command: 'node -e "console.log(process.cwd())"', cwd: 'src' })),
      say('都做好了。'),
    );
    await h.api('code/send', { task: t.id, text: '整理一下' });
    const tv = await waitTask(t.id, (x) => !x.running && x.messages.some((m) => m.reason === 'code' && m.status !== 'running'));
    const ans = tv.messages.find((m) => m.reason === 'code');
    assert.equal(ans.status, 'done', ans.text);
    const first = seen[seen.length - 4];
    const names = first.tools.map((x) => x.function.name);
    assert.ok(names.includes('glob') && names.includes('run_command') && !names.includes('team_assign') && !names.includes('search_history'), names.join(','));
    assert.ok(!JSON.stringify(first.tools).includes('对话文件夹'), '编程版的工具说明讲"项目文件夹"');
    assert.match(JSON.stringify(first.messages), /规矩：用中文写注释/, '项目自带的说明放进了提示词');
    const glob = seen[seen.length - 1].messages.find((x) => x.role === 'tool' && x.tool_call_id === 'g1').content;
    assert.match(glob, /src\/deep\/a\.test\.js/);
    assert.match(fs.readFileSync(path.join(proj, 'AGENTS.md'), 'utf8'), /改完跑测试/);
    assert.match(lastTool(), /退出码 0[\s\S]*[\\/]src/, '在 src 里运行');
    assert.deepEqual(ans.changes.map((c) => c.path), ['AGENTS.md']);
  });

  it('关掉放手干：运行命令先问用户；不同意就不跑，同意才跑；ask_user 等用户回答', async () => {
    await h.api('code/project/set', { project: pid, free: false });
    const t = await h.api('code/task/new', { project: pid, mate });
    const mark = path.join(proj, 'ran.txt');
    queue.push(
      tools(call('a1', 'ask_user', { question: '用哪个端口？' })),
      tools(call('r1', 'run_command', { command: 'node -e "require(\'fs\').writeFileSync(\'ran.txt\',\'1\')"' })),
      tools(call('r2', 'run_command', { command: 'node -e "require(\'fs\').writeFileSync(\'ran.txt\',\'2\')"' })),
      say('好了。'),
    );
    await h.api('code/send', { task: t.id, text: '跑一下' });
    let tv = await waitTask(t.id, (x) => (x.asks || []).length === 1);
    assert.equal(tv.asks[0].kind, 'question');
    await h.api('code/answer', { id: tv.asks[0].id, ok: true, text: '5173' });
    tv = await waitTask(t.id, (x) => (x.asks || []).length === 1 && x.asks[0].kind === 'command');
    assert.match(seen[seen.length - 1].messages.filter((x) => x.role === 'tool').pop().content, /用户回答：5173/);
    assert.match(tv.asks[0].detail, /ran\.txt/);
    await h.api('code/answer', { id: tv.asks[0].id, ok: false });
    tv = await waitTask(t.id, (x) => (x.asks || []).length === 1 && x.asks[0].detail.includes("'2'"));
    assert.ok(!fs.existsSync(mark), '没同意的命令没有跑');
    assert.match(seen[seen.length - 1].messages.filter((x) => x.role === 'tool').pop().content, /用户没同意/);
    await h.api('code/answer', { id: tv.asks[0].id, ok: true });
    tv = await waitTask(t.id, (x) => !x.running && x.messages.some((m) => m.reason === 'code' && m.status === 'done'));
    assert.equal(fs.readFileSync(mark, 'utf8'), '2');
  });
});
