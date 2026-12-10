// Two automatically dispatched tasks cannot share deliverables, even when their titles and timestamps match.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('同一分钟内派发同名事项，分别拥有独立的工作目录与交付文件', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-task-folders-'));
  process.env.HOLA_WORKSPACE = path.join(root, 'workspace');
  process.env.HOLA_DATA_DIR = path.join(root, 'data');
  const { settings } = require('../lib/core');
  const { createConv, convDir, newMsg, saveTimers, convs } = require('../lib/convs');
  const { spawnTask } = require('../lib/team/hub.ts');
  settings.autoMemory = false;
  t.after(() => {
    for (const timer of saveTimers.values()) clearTimeout(timer);
    saveTimers.clear();
    convs.clear();
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 12, 15, 36).getTime() });
  const hub = createConv('主脑', null, { kind: 'hub', folder: path.join(root, 'mine') });
  newMsg(hub, 'boss', '核对交付');
  const plan = newMsg(hub, 'claude', '整理结果', { reason: 'main' });
  const first = spawnTask(hub, hub, plan, []);
  const firstFile = path.join(convDir(first), 'results.txt');
  fs.writeFileSync(firstFile, 'first task');
  const second = spawnTask(hub, hub, plan, []);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(first.title, second.title);
  assert.equal(path.dirname(path.dirname(first.folder)), hub.folder);
  assert.match(path.basename(first.folder), /^20260112-1536 核对交付$/);
  assert.equal(second.folder, first.folder + ' (2)');
  const secondFile = path.join(convDir(second), 'results.txt');
  assert.equal(fs.existsSync(secondFile), false);
  fs.writeFileSync(secondFile, 'second task');
  assert.equal(fs.readFileSync(firstFile, 'utf8'), 'first task');
  assert.equal(fs.readFileSync(secondFile, 'utf8'), 'second task');
});
