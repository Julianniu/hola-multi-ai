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
  const preview = async (name) => { await page.locator('#libItems .librow', { hasText: name }).locator('[data-lpv]').click(); };

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-panes-'));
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
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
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
    const a = await rect('#split'), b = await rect('.xpane');
    assert.ok(b.x > a.x + a.w - 2 && Math.abs(a.y - b.y) < 3 && Math.abs(a.w - b.w) < 40, '并排：' + JSON.stringify([a, b]));
  });

  it('换排列：上下；点第一格，文件又开回第一格', async () => {
    await page.click('#split [data-xlay]', { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('#splitDock').dataset.layout === 'col', null, { timeout: 5000 });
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

  it('全关掉：右边整块收起；没有报错', async () => {
    for (const p of (await dockState()).panes) await page.evaluate((i) => window.__holaPanes.close(i), p.id);
    await page.click('#bClose');
    await page.waitForFunction(() => document.querySelector('#splitDock').hidden && document.querySelector('#splitGrip').hidden);
    assert.deepEqual(errors, []);
  });
});
