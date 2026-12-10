'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-harness-failure-'));
process.env.HOLA_DATA_DIR = path.join(dir, 'data');
process.env.HOLA_WORKSPACE = path.join(dir, 'workspace');
const { rt, createConv, convs } = require('../lib/convs');
const { members } = require('../lib/members');
const { settings, tapBroadcast } = require('../lib/core');
const { enqueue, pump, stopConv, resumeWork } = require('../lib/engine');
const { runExclusive } = require('../lib/harness/run-boundary');
const { missingCliSession, observedWork } = require('../lib/harness/retry');
settings.autoMemory = false;
after(() => {
  // Prompt construction reads the local SQLite index. Windows keeps its file locked until close().
  require('../lib/db').close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const make = (name, options = {}) => createConv(name, null, options);

test('已进入真实队列的回合遇到提示组装异常，只终止本对话的调度并保留原任务和交付', async () => {
  const owner = make('failed', { kind: 'hub' });
  const child = make('child', { kind: 'task', parent: owner.id });
  const peer = make('independent');
  const old = members.boundaryTest;
  members.boundaryTest = { id: 'boundaryTest', name: 'Test', type: 'api', api: { vision: true }, enabled: true, online: true };
  const r = rt(owner);
  let childStopped = false; let peerStopped = false;
  rt(child).running = true; rt(child).children.add({ abort: () => { childStopped = true; } });
  rt(peer).running = true; rt(peer).children.add({ abort: () => { peerStopped = true; } });
  // The invalid rule simulates an exception inside prompt construction after the actor and board switched to running.
  const rule = { text: 'ok' }; owner.rules = [rule];
  owner.messages.push({ id: 'old-delivery', from: 'worker', status: 'done', text: '已确认的交付', process: [] });
  owner.board = { items: [{ id: 'done', status: 'done' }], log: [] };
  enqueue(owner, { type: 'turn', member: 'boundaryTest', reason: 'mention', title: '写摘要' });
  enqueue(owner, { type: 'turn', member: 'boundaryTest', reason: 'mention', title: '发给客户' });
  let inject = true;
  Object.defineProperty(rule, 'text', { configurable: true, get() { if (inject) { inject = false; throw Object.assign(new Error('do not leak private state'), { code: 'EIO' }); } return 'ok'; } });
  let hit = false;
  const untap = tapBroadcast(ev => { if (ev.type === 'state' && ev.conv?.id === owner.id && ev.conv.working?.includes('boundaryTest')) hit = true; });
  try {
    await pump(owner);
    assert.ok(hit);
    assert.equal(r.running, false);
    assert.equal(r.phase, ''); assert.equal(r.working.size, 0); assert.equal(r.jobs.length, 0);
    assert.deepEqual(owner.board.items.map(x => x.status), ['done','error','stopped']);
    assert.equal(owner.messages[0].text, '已确认的交付');
    assert.ok(owner.messages.some(m => m.from === 'boundaryTest' && m.status === 'error' && m.outcomeUnknown));
    const note = owner.messages.find(m => m.reason === 'harnessError');
    assert.equal(note.errorCode, 'EIO'); assert.doesNotMatch(note.text, /do not leak/);
    assert.equal(resumeWork(owner), false, '重新进入程序不重试不明结果');
    assert.ok(rt(child).running && rt(peer).running && !childStopped && !peerStopped);
  } finally {
    untap(); owner.rules = [];
    if (old) members.boundaryTest = old; else delete members.boundaryTest;
    for (const c of [owner, child, peer]) convs.delete(c.id);
  }
});

test('队列异常时保留已完成的模型回答，队友产生的部分草稿标为待核对', async () => {
  const c = make('delivery'); let aborted = false;
  await runExclusive(c, () => {
    const r = rt(c);
    c.messages.push({ id:'delivery',from:'one',status:'done',text:'完成的答复',process:[] },
      { id:'partial',from:'two',status:'running',text:'',draft:'已取得证据但还没核实',process:[] });
    c.board = { items:[{id:'delivered',status:'running',msg:'delivery'},{id:'still-open',status:'running',msg:'partial'}],log:[] };
    r.working.add('two'); r.children.add({ abort() { aborted = true; } });
    throw new Error('delivery-hook fault');
  }, () => assert.fail('发生异常不进入正常收尾'));
  assert.ok(aborted); assert.equal(rt(c).children.size, 0);
  assert.equal(c.messages[0].status,'done'); assert.equal(c.messages[1].text,'已取得证据但还没核实');
  assert.ok(c.messages[1].outcomeUnknown); assert.equal(c.messages[1].status,'error');
  assert.deepEqual(c.board.items.map(x=>x.status), ['done','error']);
  convs.delete(c.id);
});

test('上一执行代次的迟到异常不能清理叫停之后的新工作', async () => {
  const c = make('overlap'), r = rt(c);
  let rejectOld, finishNew;
  const first = runExclusive(c, () => new Promise((_resolve,reject) => { rejectOld=reject; }), () => {});
  stopConv(c, '', true);
  const next = runExclusive(c, () => new Promise(resolve => { r.working.add('new-owner'); finishNew=resolve; }), () => {});
  const owner = r.pumpOwner;
  rejectOld(new Error('late')); await first;
  assert.ok(r.running && r.working.has('new-owner') && r.pumpOwner === owner);
  assert.ok(!c.messages.some(m=>m.reason==='harnessError'));
  r.working.delete('new-owner'); finishNew(); await next;
  assert.equal(r.running, false); convs.delete(c.id);
});

test('明确在恢复会话之前被拒才可以重试，含工具执行证据的失败不会被归作可重试', () => {
  const empty = { process:[] }, action = { process:[{ k:'tool', t:'保存报表' }] };
  assert.ok(missingCliSession('No conversation found with session ID', empty));
  assert.equal(missingCliSession('unexpected EOF or timeout', empty), false);
  assert.equal(missingCliSession('No conversation found with session ID', action), false);
  assert.equal(observedWork(action), true);
});

test('命令行已经落文件才报丢失会话，调度器不会再次启动命令或另派队友', async () => {
  const { newMsg, convDir } = require('../lib/convs');
  const fixture = path.join(dir, 'worker.cjs');
  fs.writeFileSync(fixture, [
    "const fs = require('fs');",
    "fs.appendFileSync('.hola/invocations', 'start\\n');",
    "if (process.argv.includes('--resume')) {",
    "  fs.appendFileSync('changes.txt', 'once\\n');",
    "  console.log(JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',name:'Write',input:{file_path:'changes.txt'}}]}}));",
    "  console.error('No conversation found with session ID'); process.exitCode = 1;",
    "} else console.log(JSON.stringify({type:'result',result:'已确认'}));",
  ].join('\n'));
  const c = make('cli-fault');
  settings.wick = { ...settings.wick, sessions:true, teamMcp:false };
  members.localWorker = { id:'localWorker', name:'Local', type:'cli', parser:'claude-stream', enabled:true, online:true,
    cmd:process.execPath, resolved:{file:process.execPath}, args:[fixture,'-p','--output-format','stream-json','--verbose'] };
  try {
    const send = async text => {
      newMsg(c,'boss',text); enqueue(c,{type:'turn',member:'localWorker',reason:'mention',title:text}); await pump(c);
    };
    await send('先商定预算'); await send('按计划生成文件');
    const steps = c.messages.filter(m=>m.from==='localWorker');
    assert.deepEqual(steps.map(m=>m.status), ['done','error']);
    assert.ok(steps[1].resumed && steps[1].outcomeUnknown);
    assert.equal(fs.readFileSync(path.join(convDir(c),'changes.txt'),'utf8'),'once\n');
    assert.deepEqual(fs.readFileSync(path.join(convDir(c),'.hola','invocations'),'utf8').trim().split('\n'),['start','start']);
  } finally { delete members.localWorker; convs.delete(c.id); }
});
