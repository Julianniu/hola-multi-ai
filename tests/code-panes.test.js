// 编程模式的工作区（5.9）：子界面怎么摆（标签、并排、上下、底栏、拖大小、记到本机再读回来）——只测摆法的数据，不开页面；
// 还有 Mac / Linux 上完整终端开不起来的那个毛病（node-pty 的 spawn-helper 没有可执行权限）
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const load = () => import('../web/src/code/layout.ts');
const file = (p) => ({ key: 'f:' + p, kind: 'file', path: p, title: p });
const term = (id) => ({ key: 't:' + id, kind: 'term', term: id, title: '终端' });
const web = { key: 'web:room', kind: 'web', title: '', room: true };
const shape = (L, l) => l.cols.map((c) => c.groups.map((g) => g.tabs.join(',')).join(' / ')).join(' | ') + (l.dock ? ' __ ' + l.dock.tabs.join(',') : '');

test('摆法：文件进同一组成标签，终端进底栏，往右并排、往下叠，最多三栏、每栏两组', async () => {
  const L = await load();
  let l = L.empty();
  l = L.open(l, term('1'));
  assert.strictEqual(shape(L, l), ' __ t:1', '第一个终端在底栏，上面还是空的（显示欢迎页）');
  l = L.open(l, file('a.js'));
  l = L.open(l, file('b.js'));
  assert.strictEqual(shape(L, l), 'f:a.js,f:b.js __ t:1');
  assert.strictEqual(L.activeKey(l), 'f:b.js');
  l = L.open(l, file('a.js'));
  assert.strictEqual(shape(L, l), 'f:a.js,f:b.js __ t:1', '已经开着的不会开第二份');
  assert.strictEqual(L.activeKey(l), 'f:a.js', '只是翻到面上');
  l = L.open(l, web, 'right');
  assert.strictEqual(shape(L, l), 'f:a.js,f:b.js | web:room __ t:1');
  l = L.open(l, term('2'), 'down');
  assert.strictEqual(shape(L, l), 'f:a.js,f:b.js | web:room / t:2 __ t:1', '终端也能放在上面的格子里');
  l = L.open(l, file('c.js'), 'down');
  assert.strictEqual(l.cols[1].groups.length, 2, '一栏最多上下两组，再往下就并进最下面那组');
  l = L.move(l, 'f:c.js', 'right');
  assert.strictEqual(l.cols.length, 3);
  l = L.open(l, file('d.js'), 'right');
  assert.strictEqual(l.cols.length, 3, '最多三栏');
  assert.ok(l.panes['f:d.js'] && L.groupOf(l, 'f:d.js'));
});

test('摆法：关掉、挪动、拖大小；空的组和栏自己消失', async () => {
  const L = await load();
  let l = L.empty();
  for (const p of [term('1'), file('a.js'), file('b.js')]) l = L.open(l, p);
  l = L.move(l, 'f:b.js', 'right');
  assert.strictEqual(shape(L, l), 'f:a.js | f:b.js __ t:1');
  l = L.resizeCols(l, 0, 3, 1);
  assert.deepStrictEqual(l.cols.map((c) => c.size), [3, 1]);
  assert.strictEqual(L.resizeCols(l, 0, 0, 4), l, '不能拖成 0');
  l = L.move(l, 'f:b.js', 'dock');
  assert.strictEqual(shape(L, l), 'f:a.js __ t:1,f:b.js', '挪走后空了的那一栏没了');
  l = L.move(l, 't:1', { group: l.cols[0].groups[0].id });
  assert.strictEqual(shape(L, l), 'f:a.js,t:1 __ f:b.js');
  l = L.close(l, 'f:b.js');
  assert.strictEqual(l.dock, null, '底栏空了就没了');
  l = L.close(l, 't:1');
  assert.strictEqual(L.activeKey(l), 'f:a.js', '关掉面上的，换成左边那个');
  l = L.close(l, 'f:a.js');
  assert.strictEqual(shape(L, l), '');
  assert.deepStrictEqual(l.panes, {});
  assert.strictEqual(L.close(l, 'nope'), l);
});

test('摆法：记到本机再读回来是一样的；坏数据读出来是空的，不会让页面坏掉', async () => {
  const L = await load();
  let l = L.empty();
  for (const p of [term('1'), file('a.js'), file('b.js')]) l = L.open(l, p);
  l = L.open(l, web, 'right');
  l = L.patch(l, 'web:room', { url: 'https://example.com/', title: 'Example' });
  l = L.resizeCols(l, 0, 2, 1);
  l = L.setDockOpen(l, false);
  const back = L.restore(JSON.parse(JSON.stringify(L.dump(l))));
  assert.strictEqual(shape(L, back), shape(L, l));
  assert.deepStrictEqual(back.cols.map((c) => c.size), [2, 1]);
  assert.strictEqual(back.dockOpen, false);
  assert.strictEqual(back.panes['web:room'].url, 'https://example.com/');
  assert.strictEqual(L.groupById(back, back.focus).tabs.join(), L.groupById(l, l.focus).tabs.join(), '在用的还是那一组');
  // 读回来以后还能接着开新的（编号不撞）
  const more = L.open(back, file('z.js'), 'down');
  assert.strictEqual(new Set(L.groups(more).map((g) => g.id)).size, L.groups(more).length);
  for (const bad of [null, 1, 'x', {}, { v: 2 }, { v: 1, panes: 3 }, { v: 1, panes: { a: { key: 'b', kind: 'file', title: 'x', path: 'p' } }, cols: [{ groups: [{ tabs: ['a'] }] }] }, { v: 1, panes: { a: { key: 'a', kind: 'evil', title: 'x' } }, cols: 'no' }]) {
    const e = L.restore(bad);
    assert.deepStrictEqual(e.panes, {});
    assert.strictEqual(e.cols.length, 0);
  }
  // 没放进任何组的、同一个标签出现两次的：丢掉 / 只留一处
  const odd = L.restore({ v: 1, panes: { 'f:a': { key: 'f:a', kind: 'file', title: 'a', path: 'a' }, 'f:b': { key: 'f:b', kind: 'file', title: 'b', path: 'b' } }, cols: [{ size: 1, groups: [{ tabs: ['f:a', 'f:a', 'ghost'], active: 'ghost', size: 1 }] }, { size: -5, groups: [{ tabs: ['f:a'] }] }] });
  assert.deepStrictEqual(Object.keys(odd.panes), ['f:a']);
  assert.strictEqual(shape(L, odd), 'f:a');
});

test('完整终端：spawn-helper 没有可执行权限时自己补上，终端开得起来（Mac 上的 posix_spawnp failed）', { skip: process.platform === 'win32' && 'Windows 没有这个文件' }, async () => {
  let root;
  try { root = path.dirname(require.resolve('node-pty/package.json')); } catch (_) { return; }   // 没装 node-pty（零依赖运行）就不测
  const helper = path.join(root, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
  if (!fs.existsSync(helper)) return;
  fs.chmodSync(helper, 0o644);   // npm 包里就是这个样子
  const pty = require('../desktop/pty.js');
  const b = pty.makeBackend();
  assert.ok(b);
  assert.strictEqual(fs.statSync(helper).mode & 0o111, 0o111, '启动时补上了');
  fs.chmodSync(helper, 0o644);   // 运行中又丢了：开终端时再补一次
  const p = b.spawn({ file: '/bin/sh', args: ['-c', 'echo pty-$((6*7))'], cwd: process.cwd(), cols: 80, rows: 10, env: process.env });
  const out = await new Promise((res) => { let s = ''; p.onData((d) => { s += d; }); p.onExit(() => res(s)); });
  assert.match(out, /pty-42/);
  assert.strictEqual(fs.statSync(helper).mode & 0o111, 0o111);
});

test('打包：Mac 版签名之前把 spawn-helper 设成可执行', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build', 'after-pack.js'), 'utf8');
  assert.ok(src.indexOf('spawn-helper') > 0 && src.indexOf('spawn-helper') < src.indexOf("'--force', '--deep'"));
});
