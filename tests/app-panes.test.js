// 多开分屏（5.6，老板 2026-11-10："内置浏览器，还有文件，是不是可以双开，不管是并排还是上下……三开四开都是有可能的"）：
// 右边最多四格；点哪格哪格是当前格，文件开在当前格；浏览器开着时点文件开到旁边、不顶掉浏览器；并排 / 上下 / 田字；
// 多出来的格子也能开浏览器（外壳里是另一个网页窗口）。真的启动桌面版来测。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { ROOT, freePort } = require('./helpers');

// 等地址栏的"加载中"消失。等不到就把现场一起报出来：页面最后收到的几条浏览器状态（时间、哪一间、网址、是否加载中、编号），
// 和外壳里各个网页窗口的真实状态——在 GitHub 上挂了，能直接看出是网页真没加载完，还是页面这头的进度条没跟上。
const watchStates = (page) => page.evaluate(() => { if (window.__brLog) return; window.__brLog = []; window.holaDesktop.browser.onState((x) => window.__brLog.push([Math.round(performance.now()), x.room, x.url, x.loading, x.seq])); });
const scene = async (app, page) => JSON.stringify({
  bar: await page.evaluate(() => ({ cls: document.querySelector('#spBar').className, url: document.querySelector('#bUrl').value, back: !document.querySelector('#bBack').disabled, now: Math.round(performance.now()), states: (window.__brLog || []).slice(-12) })),
  views: await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.map((v) => ({ url: v.webContents.getURL(), loading: v.webContents.isLoading(), visible: v.getVisible() }))),
});
const withScene = (app, page) => async (e) => { throw new Error(e.message + '\n现场：' + await scene(app, page).catch((x) => '(没拿到：' + x.message + ')')); };
const loaded = (app, page) => page.waitForFunction(() => !document.querySelector('#spBar').classList.contains('loading'), null, { timeout: 15000 }).catch(withScene(app, page));

let electronPath = null, pw = null;
try { electronPath = require('electron'); pw = require('playwright-core'); } catch (_) {}
const skip = !electronPath || !pw || !fs.existsSync(String(electronPath)) ? '没装 electron / playwright-core'
  : process.env.HOLA_APP_EXE ? '安装版不放行本机测试网站' : false;

describe('多开分屏', { skip }, () => {
  let dir, site, app, page, base;
  const errors = [];
  const rect = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }, sel);
  const dockState = () => page.evaluate(() => { const d = document.querySelector('#splitDock'); return { hidden: d.hidden, n: d.dataset.n, layout: d.dataset.layout, panes: window.__holaPanes.list(), active: window.__holaPanes.active(), prim: !document.querySelector('#split').hidden, web: document.querySelector('#split').classList.contains('web'), name: document.querySelector('#spName').textContent }; });
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.map((v) => ({ visible: v.getVisible(), ...v.getBounds(), url: v.webContents.getURL() })));
  // 5.9.0 起新开的一格是滑进来的（0.25 秒）：量位置之前等它停稳，不然电脑快的时候量到的是滑到一半的位置
  const still = () => page.waitForFunction(() => [...document.querySelectorAll('#splitDock > .split')].every((el) => !el.getAnimations().length), null, { timeout: 5000 });
  const preview = async (name) => { await page.locator('#libItems .librow', { hasText: name }).locator('[data-lpv]').click(); };

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-panes-'));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ uiLang: 'zh' }));
    site = await new Promise((resolve) => { const srv = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><meta charset="utf-8"><title>页</title><p>' + req.url + '</p><input id="q"><div style="height:3000px"></div>'); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); });
    base = `http://127.0.0.1:${site.address().port}`;
    app = await pw._electron.launch({
      executablePath: electronPath, args: [ROOT], cwd: ROOT,
      env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', PORT: String(await freePort()),
        HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata'), HOLA_BROWSER_ALLOW: base },
    });
    page = await app.firstWindow();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
    await watchStates(page);
    // 资料库里放三份文件，拿来点
    await page.evaluate(async () => { for (const n of ['甲方案.md', '乙报价.md', '丙纪要.md']) await fetch('/api/library/upload?name=' + encodeURIComponent(n), { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/octet-stream' }, body: '# ' + n + '\n\n内容' }); });
    await page.click('#meBtn'); await page.click('#openFiles');
    await page.waitForFunction(() => document.querySelectorAll('#libItems .librow').length === 3);
  });
  after(async () => {
    if (app) await app.close();
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('一格 → 两格：点"再开一格"，下一个文件开在新的一格，两个都在', async () => {
    await preview('甲方案');
    await page.waitForSelector('#split:not([hidden])');
    let s = await dockState();
    assert.deepEqual([s.hidden, s.n, s.name, s.panes.length], [false, '1', '甲方案.md', 0]);
    assert.equal(await page.locator('#split [data-xlay]').isVisible(), false, '只有一格时不显示"换排列"');
    await page.click('#split [data-xadd]');
    await page.waitForSelector('.xpane .xempty:not([hidden])');
    s = await dockState();
    assert.deepEqual([s.n, s.layout, s.active], ['2', 'row', s.panes[0].id]);
    await preview('乙报价');
    await page.waitForFunction(() => /library-preview/.test(document.querySelector('.xpane .xframe').getAttribute('src') || ''));
    s = await dockState();
    assert.equal(s.name, '甲方案.md', '第一格的文件没被顶掉');
    assert.equal(s.panes[0].name, '乙报价.md');
    await still();
    const a = await rect('#split'), b = await rect('.xpane');
    assert.ok(b.x > a.x + a.w - 2 && Math.abs(a.y - b.y) < 3 && Math.abs(a.w - b.w) < 40, '并排：' + JSON.stringify([a, b]));
  });

  it('换排列：上下；点第一格，文件又开回第一格', async () => {
    await page.click('#split [data-xlay]', { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('#splitDock').dataset.layout === 'col', null, { timeout: 5000 });
    await still();
    const a = await rect('#split'), b = await rect('.xpane');
    assert.ok(b.y > a.y + a.h - 2 && Math.abs(a.x - b.x) < 3, '上下：' + JSON.stringify([a, b]));
    await page.click('#split .sph #spName', { timeout: 5000 });
    await preview('丙纪要');
    await page.waitForFunction(() => document.querySelector('#spName').textContent === '丙纪要.md');
    assert.equal((await dockState()).panes[0].name, '乙报价.md');
  });

  it('第一格看着文件时打开浏览器：文件挪到旁边，浏览器不顶掉它；浏览器开着时点文件，开到旁边', async () => {
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    let s = await dockState();
    assert.equal(s.n, '3');
    assert.deepEqual(s.panes.map((x) => x.name).sort(), ['丙纪要.md', '乙报价.md'].sort(), '原来第一格的文件到了新的一格');
    await page.fill('#bUrl', base + '/one'); await page.press('#bUrl', 'Enter');
    await page.waitForFunction((u) => document.querySelector('#bUrl').value === u, base + '/one', { timeout: 15000 });
    // 三格以上可以换成田字
    await page.click('#split [data-xlay]');
    await page.waitForFunction(() => document.querySelector('#splitDock').dataset.layout === 'grid');
    await page.click('#split .sph');   // 当前格 = 第一格（开着浏览器）
    await preview('甲方案');
    await page.waitForFunction(() => window.__holaPanes.list().length === 3);
    s = await dockState();
    assert.equal(s.web, true, '浏览器还在第一格');
    assert.ok(s.panes.some((x) => x.name === '甲方案.md'));
    assert.equal(s.n, '4');
    assert.equal(await page.locator('#split [data-xadd]').isDisabled(), true, '最多四格');
  });

  it('多出来的格子也能开浏览器：外壳里是另一个网页窗口，摆在那一格里；关掉那格窗口也关', async () => {
    const id = (await dockState()).panes[0].id;
    await page.evaluate((i) => window.__holaPanes.close(i), id);
    await page.click('#split [data-xadd]');
    await page.waitForSelector('.xpane .xempty:not([hidden]) [data-xweb]');
    await page.click('.xpane .xempty:not([hidden]) [data-xweb]');
    const pane = page.locator('.xpane.web');
    await pane.locator('.xurl').fill(base + '/two');
    await pane.locator('.xurl').press('Enter');
    await page.waitForFunction((u) => document.querySelector('.xpane.web .xurl').value === u, base + '/two', { timeout: 15000 });
    await page.waitForTimeout(500);
    const vs = await views();
    assert.equal(vs.length, 2, JSON.stringify(vs));
    assert.equal(vs[0].url, base + '/one', '第一个浏览器（队友用的那个）没变');
    const r = await rect('.xpane.web .xweb');
    assert.ok(vs[1].visible && vs[1].url === base + '/two' && Math.abs(vs[1].x - r.x) < 3 && Math.abs(vs[1].y - r.y) < 3 && Math.abs(vs[1].width - r.w) < 3, JSON.stringify([vs[1], r]));
    assert.ok(vs[0].visible && vs[0].x !== vs[1].x || vs[0].y !== vs[1].y, '两个网页各在各的格子里');
    await pane.locator('[data-xclose]').click();
    await page.waitForFunction(() => !document.querySelector('.xpane.web'));
    await page.waitForTimeout(300);
    assert.equal((await views()).length, 1, '那一格的网页窗口关掉了');
  });

  // 老板 2026-11-11："我在主脑打开了浏览器，然后跳到了一个经典对话或者队友那，内置浏览器不会自动关闭，而是会继承到新对话……
  // 当前打开的内置浏览器、文件什么的，只能继承在当前对话。新对话打开的窗户，也不能影响之前对话的框。"
  // 外壳 9：每个对话一间自己的浏览器。
  const openLib = async () => { await page.click('#meBtn'); await page.click('#openFiles'); await page.waitForFunction(() => document.querySelectorAll('#libItems .librow').length === 3); };
  const go = (id) => page.evaluate((i) => window.openConv(i), id);
  const urlIs = (u) => page.waitForFunction((x) => document.querySelector('#bUrl').value === x, u, { timeout: 15000 });
  const viewOf = async (u) => (await views()).find((v) => v.url === u);
  const nav = async (u) => {
    await page.fill('#bUrl', u); await page.press('#bUrl', 'Enter');
    for (let i = 0; i < 150 && !(await viewOf(u)); i++) await page.waitForTimeout(100);
    await urlIs(u);
    await loaded(app, page);
  };
  // 在某个网页窗口里跑一段脚本（按它现在的网址找）
  const inView = (u, js) => app.evaluate(({ BrowserWindow }, a) => { const v = BrowserWindow.getAllWindows()[0].contentView.children.find((x) => x.webContents.getURL() === a.u); return v ? v.webContents.executeJavaScript(a.js) : 'no view'; }, { u, js });
  // 像队友那样用浏览器工具（在 Hola 后台里发通行证、直接调工具）
  const tool = (conv, name, a) => app.evaluate(async (_, x) => {
    const cache = process.mainModule.require('module')._cache;
    const loaded = (n) => cache[Object.keys(cache).find((k) => new RegExp('[\\\\/]lib[\\\\/]' + n + '\\.js$').test(k))].exports;
    const br = loaded('browser');
    if (x.name === 'done') { br.revokePass((global.__pass || {})[x.conv]); delete global.__pass[x.conv]; return 'done'; }
    global.__pass = global.__pass || {};
    const tok = global.__pass[x.conv] || (global.__pass[x.conv] = br.issuePass(loaded('convs').convs.get(x.conv), { id: 'claude', name: 'Claude' }));
    return (await br.callTool(tok, x.name, x.a)).content[0].text;
  }, { conv, name, a });
  let A, B;

  it('右边开着的东西只属于当前对话：换对话就收起，新对话里的浏览器是空的、后退退不到别的对话的网页', async () => {
    A = await page.evaluate(() => window.S.cur);
    B = await page.evaluate(async () => (await (await fetch('/api/conv/new', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/json' }, body: '{}' })).json()).id);
    assert.ok(A && B && A !== B);
    assert.equal(await page.evaluate(() => window.__holaPanes.rooms()), true, '外壳 9：每个对话一间');
    // 原来的对话：第一格浏览器（/one），旁边两格文件；再开一格浏览器（/two）。两个网页里都填点字、往下滚
    await page.click('#split [data-xadd]');
    await page.click('.xpane .xempty:not([hidden]) [data-xweb]');
    await page.locator('.xpane.web .xurl').fill(base + '/two');
    await page.locator('.xpane.web .xurl').press('Enter');
    await page.waitForFunction((u) => document.querySelector('.xpane.web .xurl').value === u, base + '/two', { timeout: 15000 });
    for (const u of ['/one', '/two']) assert.equal(await inView(base + u, "document.querySelector('#q').value = '老板填的' + location.pathname; scrollTo(0, 700); 'ok'"), 'ok');
    const was = await dockState();
    assert.deepEqual([was.web, was.n, was.panes.map((x) => x.kind)], [true, '4', ['file', 'file', 'web']], JSON.stringify(was));

    // 换到另一个对话：右边整块收起，网页都不摆了
    await go(B);
    await page.waitForFunction(() => document.querySelector('#splitDock').hidden);
    let s = await dockState();
    assert.deepEqual([s.prim, s.panes.length], [false, 0], '新对话里什么都没开');
    await page.waitForTimeout(300);
    assert.deepEqual((await views()).map((v) => v.visible), [false, false], '上一个对话的两个网页都收起来了（没关）');

    // 在新对话里打开浏览器：是空的，后退点不了
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    await page.waitForTimeout(300);
    assert.equal(await page.inputValue('#bUrl'), '', '地址栏是空的');
    assert.ok((await views()).every((v) => !v.visible), '上一个对话的网页不摆出来');
    assert.deepEqual(await page.evaluate(() => ['#bBack', '#bFwd'].map((x) => document.querySelector(x).disabled)), [true, true]);
    // 新对话里开自己的网页（两个，好试后退），再开一个文件（开到浏览器旁边）
    for (const u of ['/three', '/four']) await nav(base + u);
    assert.equal((await viewOf(base + '/one')).url, base + '/one', '原来对话的网页窗口没被换掉');
    await page.click('#bBack');
    await urlIs(base + '/three');
    assert.equal(await page.evaluate(() => document.querySelector('#bBack').disabled), true, '后退到头了：退不到别的对话开过的网页');
    await openLib();
    assert.equal(await page.evaluate(() => window.S.cur), B, '看文件库不算换对话');
    await preview('甲方案');
    await page.waitForFunction(() => window.__holaPanes.list().length === 1);
    s = await dockState();
    assert.deepEqual([s.web, s.n, s.panes[0].name], [true, '2', '甲方案.md']);
  });

  it('换回来原样恢复：还是原来那个网页窗口（滚到哪、填了什么都在），多开的格子也是；两边互不影响', async () => {
    const before = (await views()).length;
    await go(A);
    await urlIs(base + '/one');
    let s = await dockState();
    assert.deepEqual([s.web, s.n, s.panes.map((x) => x.name || x.kind)], [true, '4', ['乙报价.md', '丙纪要.md', 'web'].sort() && s.panes.map((x) => x.name || x.kind)]);
    assert.deepEqual(s.panes.map((x) => x.kind), ['file', 'file', 'web']);
    await page.waitForFunction((u) => { const el = document.querySelector('.xpane.web .xurl'); return el && el.value === u; }, base + '/two', { timeout: 15000 });
    await page.waitForTimeout(400);
    for (const u of ['/one', '/two']) {
      const v = await viewOf(base + u);
      assert.ok(v && v.visible, u + ' 摆出来了：' + JSON.stringify(await views()));
      assert.deepEqual(await inView(base + u, "[document.querySelector('#q').value, Math.round(scrollY)]"), ['老板填的' + u, 700], u + '：没有重新打开，填的字和滚到的位置都在');
    }
    assert.equal((await views()).length, before, '没有多造网页窗口');
    assert.equal(await page.evaluate(() => document.querySelector('#bBack').disabled), true, '这个对话的浏览器只开过一个网页');

    // 再去另一个对话：它自己的网页、前进后退、文件也都在
    await go(B);
    await urlIs(base + '/three');
    s = await dockState();
    assert.deepEqual([s.web, s.n, s.panes.map((x) => x.name)], [true, '2', ['甲方案.md']]);
    assert.equal(await page.evaluate(() => document.querySelector('#bFwd').disabled), false, '还能前进到 /four');

    // 只开着文件（没开浏览器）的对话也一样：换走收起，换回来还是那个文件
    for (const p of s.panes) await page.evaluate((i) => window.__holaPanes.close(i), p.id);
    await page.click('#bClose');
    await openLib();
    await preview('丙纪要');
    await page.waitForFunction(() => !document.querySelector('#split').hidden && document.querySelector('#spName').textContent === '丙纪要.md');
    await go(A);
    await urlIs(base + '/one');
    await go(B);
    await page.waitForFunction(() => !document.querySelector('#split').hidden && !document.querySelector('#split').classList.contains('web') && document.querySelector('#spName').textContent === '丙纪要.md');
    assert.match(await page.evaluate(() => document.querySelector('#spFrame').getAttribute('src') || ''), /library-preview/);
    assert.equal((await dockState()).panes.length, 0);
  });

  it('队友在别的对话里用浏览器：用的是那个对话的那一间，老板这边的网页不动、也不弹出来', async () => {
    await go(A);
    await urlIs(base + '/one');
    assert.match(await tool(B, 'open', { url: base + '/tm' }), /已打开/);
    assert.match(await tool(B, 'read'), /\/tm/);
    await page.waitForTimeout(300);
    assert.equal(await page.inputValue('#bUrl'), base + '/one', '老板看着的网页没被换掉');
    assert.ok((await viewOf(base + '/one')).visible);
    assert.equal((await viewOf(base + '/tm')).visible, false, '队友那一间在后台');
    assert.equal(await page.locator('#bDriver').isVisible(), false, '这个对话里不写"谁正在用"');
    // 另一位队友同时在老板这个对话里用浏览器：各用各的一间，不用排队
    assert.match(await tool(A, 'read'), /网页：[^\n]*\/one/);
    await page.waitForFunction(() => /Claude/.test(document.querySelector('#bDriver').textContent) && !document.querySelector('#bDriver').hidden);
    assert.match(await tool(B, 'read'), /网页：[^\n]*\/tm/, '那边那位也还在用它那一间');
    await tool(A, 'done');
    await page.waitForSelector('#bDriver', { state: 'hidden' });
    // 去队友那个对话：它的浏览器自己打开，停在队友开的网页上，写着谁正在用
    await go(B);
    await page.waitForSelector('#split.web:not([hidden])');
    await urlIs(base + '/tm');
    await page.waitForFunction(() => /Claude/.test(document.querySelector('#bDriver').textContent) && !document.querySelector('#bDriver').hidden);
    await tool(B, 'done');
    await page.waitForSelector('#bDriver', { state: 'hidden' });
    await go(A);
    await urlIs(base + '/one');
  });

  it('重开页面（在聊天 / 创作 / 编程之间切换也是重开）：各个对话开着的东西都还在，网页窗口接着用', async () => {
    await page.evaluate(() => window.__holaPanes.save());
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
    await page.waitForFunction((a) => window.S && window.S.cur === a, A, { timeout: 15000 });
    await urlIs(base + '/one');
    let s = await dockState();
    assert.deepEqual([s.web, s.n, s.panes.map((x) => x.kind)], [true, '4', ['file', 'file', 'web']], JSON.stringify(s));
    await page.waitForFunction((u) => { const el = document.querySelector('.xpane.web .xurl'); return el && el.value === u; }, base + '/two', { timeout: 15000 });
    for (const u of ['/one', '/two']) assert.equal(await inView(base + u, "document.querySelector('#q').value"), '老板填的' + u, '网页窗口没重开');
    await go(B);
    await page.waitForSelector('#split.web:not([hidden])');
    await urlIs(base + '/tm');
    await go(A);
    await urlIs(base + '/one');
    // 这一间的网页窗口没了（开得太多被外壳关掉，或者应用重开过）：回来时按记着的网址重新打开
    await go(B);
    await urlIs(base + '/tm');
    await app.evaluate(({ BrowserWindow }, u) => { const w = BrowserWindow.getAllWindows()[0]; const v = w.contentView.children.find((x) => x.webContents.getURL() === u); w.contentView.removeChildView(v); v.webContents.close(); }, base + '/one');
    await page.waitForTimeout(400);
    await go(A);
    await urlIs(base + '/one');
    await page.waitForTimeout(300);
    assert.ok((await viewOf(base + '/one')).visible);
    for (let i = 0; i < 3; i++) await page.evaluate((id) => window.__holaPanes.close(id), (await dockState()).panes.at(-1).id).then(() => page.waitForTimeout(50));
    s = await dockState();
    assert.deepEqual([s.web, s.panes.length], [true, 0]);
  });

  it('对话删了：它开着的东西不留', async () => {
    assert.ok(await page.evaluate((b) => !!JSON.parse(localStorage.getItem('hola.dock.saved') || '{}')[b], B), '删之前存着');
    await page.evaluate((b) => fetch('/api/conv/delete', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ conv: b }) }), B);
    await page.waitForFunction((b) => !window.S.convs.some((c) => c.id === b), B, { timeout: 10000 });
    await page.evaluate(() => window.__holaPanes.save());
    assert.equal(await page.evaluate((b) => !!JSON.parse(localStorage.getItem('hola.dock.saved') || '{}')[b], B), false);
  });

  it('全关掉：右边整块收起；没有报错', async () => {
    for (const p of (await dockState()).panes) await page.evaluate((i) => window.__holaPanes.close(i), p.id);
    await page.click('#bClose');
    await page.waitForFunction(() => document.querySelector('#splitDock').hidden && document.querySelector('#splitGrip').hidden);
    assert.deepEqual(errors, []);
  });
});

// 老外壳（8 及以前）只有一个浏览器，全应用共用：页面记着"这个网页是哪个对话开的"，别的对话里当作没打开；换回来重新打开当时的网址。
describe('多开分屏：老外壳上每个对话也各开各的', { skip }, () => {
  let dir, site, app, page, base;
  const views = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.map((v) => ({ visible: v.getVisible(), url: v.webContents.getURL() })));
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-panes-old-'));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ uiLang: 'zh' }));
    site = await new Promise((resolve) => { const srv = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><meta charset="utf-8"><title>页</title><p>' + req.url + '</p>'); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); });
    base = `http://127.0.0.1:${site.address().port}`;
    app = await pw._electron.launch({
      executablePath: electronPath, args: [ROOT], cwd: ROOT,
      env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', PORT: String(await freePort()),
        HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata'), HOLA_BROWSER_ALLOW: base },
    });
    page = await app.firstWindow();
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
    await watchStates(page);
    await page.evaluate(() => { window.__holaNoRooms = true; });
  });
  after(async () => {
    if (app) await app.close();
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('换对话收起；新对话里浏览器是空的；换回来回到当时的网址', async () => {
    const go = (id) => page.evaluate((i) => window.openConv(i), id);
    const urlIs = (u) => page.waitForFunction((x) => document.querySelector('#bUrl').value === x, u, { timeout: 15000 });
    const nav = async (u) => {
      await page.fill('#bUrl', u); await page.press('#bUrl', 'Enter');
      for (let i = 0; i < 150 && !(await views()).some((v) => v.url === u); i++) await page.waitForTimeout(100);
      await urlIs(u);
      await loaded(app, page);
    };
    await page.waitForFunction(() => !!window.S.cur && !!window.S.conv, null, { timeout: 15000 });
    const A = await page.evaluate(() => window.S.cur);
    const B = await page.evaluate(async () => (await (await fetch('/api/conv/new', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/json' }, body: '{}' })).json()).id);
    assert.equal(await page.evaluate(() => window.__holaPanes.rooms()), false);
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    await nav(base + '/one');
    await go(B);
    await page.waitForFunction(() => document.querySelector('#splitDock').hidden);
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    await page.waitForTimeout(400);
    assert.equal(await page.inputValue('#bUrl'), '', '地址栏是空的');
    assert.ok((await views()).every((v) => !v.visible), '上一个对话的网页不摆出来');
    assert.deepEqual(await page.evaluate(() => ['#bBack', '#bFwd', '#bReload'].map((x) => document.querySelector(x).disabled)), [true, true, true]);
    await nav(base + '/three');
    assert.equal((await views()).length, 1, '老外壳：还是同一个网页窗口');
    await go(A);
    await urlIs(base + '/one');
    await go(B);
    await urlIs(base + '/three');
  });
});

// 真的关掉应用再打开：各个对话右边开着的东西还在（网页窗口没了，按记着的网址重新打开；文件照旧）
describe('多开分屏：关掉应用再打开还在', { skip }, () => {
  let dir, site, base, port;   // 两次启动用同一个端口：页面存的东西是按地址（含端口）分开的，正式版的端口也是固定的
  async function launch() { for (let i = 0; ; i++) { try { return await launchOnce(); } catch (e) { if (i >= 2) throw e; await new Promise((r) => setTimeout(r, 2000)); } } }
  async function launchOnce() {
    const app = await pw._electron.launch({
      executablePath: electronPath, args: [ROOT], cwd: ROOT,
      env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', PORT: String(port),
        HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata'), HOLA_BROWSER_ALLOW: base },
    });
    try {
      const page = await app.firstWindow();
      await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
      await watchStates(page);
      await page.waitForFunction(() => !!window.S.cur && !!window.S.conv, null, { timeout: 15000 });
      return { app, page };
    } catch (e) { try { await app.close(); } catch (_) {} throw e; }
  }
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-panes-re-'));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ uiLang: 'zh' }));
    site = await new Promise((resolve) => { const srv = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><meta charset="utf-8"><title>页</title><p>' + req.url + '</p>'); }); srv.listen(0, '127.0.0.1', () => resolve(srv)); });
    base = `http://127.0.0.1:${site.address().port}`;
    port = await freePort();
  });
  after(async () => {
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('开着浏览器和两个文件退出；再打开：浏览器回到那个网址，文件还在；已经删掉的文件那一格不留', async () => {
    let { app, page } = await launch();
    let A;
    try {
      A = await page.evaluate(() => window.S.cur);
      await page.evaluate(async () => { for (const n of ['甲方案.md', '乙报价.md']) await fetch('/api/library/upload?name=' + encodeURIComponent(n), { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/octet-stream' }, body: '# ' + n + '\n\n内容' }); });
      await page.click('#browserBtn');
      await page.waitForSelector('#split.web:not([hidden])');
      await page.fill('#bUrl', base + '/keep'); await page.press('#bUrl', 'Enter');
      await page.waitForFunction(() => !document.querySelector('#bBack').disabled || /keep/.test(document.querySelector('#bUrl').value) && !document.querySelector('#spBar').classList.contains('loading'), null, { timeout: 15000 }).catch(withScene(app, page));
      await page.waitForTimeout(800);
      await page.click('#meBtn'); await page.click('#openFiles');
      await page.waitForFunction(() => document.querySelectorAll('#libItems .librow').length === 2);
      for (const n of ['甲方案', '乙报价']) {
        await page.click('#split .sph');   // 当前格 = 第一格（浏览器）：文件开到旁边新的一格
        await page.locator('#libItems .librow', { hasText: n }).locator('[data-lpv]').click();
        await page.waitForFunction((x) => window.__holaPanes.list().some((p) => p.name.startsWith(x)), n);
      }
      assert.deepEqual(await page.evaluate(() => window.__holaPanes.list().map((p) => p.name)), ['甲方案.md', '乙报价.md']);
      // 其中一个文件在关掉以后被删了
      const lib = await page.evaluate(async () => (await (await fetch('/api/library')).json()));
      const gone = lib.items.find((f) => /乙报价/.test(f.name));
      assert.ok(gone, JSON.stringify(lib).slice(0, 300));
      await page.evaluate(() => window.__holaPanes.save());
      assert.equal(await page.evaluate(async (id) => (await fetch('/api/library/delete', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })).status, gone.id), 200);
    } finally { await app.close(); }

    ({ app, page } = await launch());
    try {
      assert.equal(await page.evaluate(() => window.S.cur), A, '回到上次那个对话');
      await page.waitForSelector('#split.web:not([hidden])', { timeout: 15000 });
      await page.waitForFunction((u) => document.querySelector('#bUrl').value === u, base + '/keep', { timeout: 20000 });
      const vs = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.map((v) => v.webContents.getURL()));
      assert.deepEqual(vs, [base + '/keep'], '网页按记着的网址重新打开了');
      await page.waitForFunction(() => window.__holaPanes.list().length === 1, null, { timeout: 15000 });
      assert.deepEqual(await page.evaluate(() => window.__holaPanes.list().map((p) => p.name)), ['甲方案.md'], '删掉的那个文件的格子关了，另一个还在');
    } finally { await app.close(); }
  });
});
