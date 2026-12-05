// 内置浏览器要记住登录（老板 2026-11-10："登录一次要一直登录"）：网站给的是"会话 Cookie"（没写过期时间），
// 登录完两秒就把 Hola 硬关掉（Hola 平时退出就是直接结束进程），再打开，网站还认得。真的启动两次桌面版来测。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { ROOT, freePort, launchApp } = require('./helpers');

let electronPath = null, pw = null;
try { electronPath = require('electron'); pw = require('playwright-core'); } catch (_) {}
const skip = !electronPath || !pw || !fs.existsSync(String(electronPath)) ? '没装 electron / playwright-core'
  : process.env.HOLA_APP_EXE ? '安装版不放行本机测试网站' : false;

describe('内置浏览器记住登录（真的重启一次）', { skip }, () => {
  let dir, site;
  const seen = [];
  // 刚硬关掉的那一个可能还没完全退干净（整套测试一起跑、电脑忙的时候）：启动不了就等两秒再来，最多三次
  async function launch() { for (let i = 0; ; i++) { try { return await launchOnce(); } catch (e) { if (i >= 2) throw e; await new Promise((r) => setTimeout(r, 2000)); } } }
  async function launchOnce() {
    const app = await launchApp(pw, {
      executablePath: electronPath, args: [ROOT], cwd: ROOT,
      env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', PORT: String(await freePort()),
        HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata'),
        HOLA_BROWSER_ALLOW: `http://127.0.0.1:${site.address().port}` },
    });
    try {
      const page = await app.firstWindow();
      await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
      return { app, page };
    } catch (e) { hardKill(app); throw e; }
  }
  // 像安装包覆盖安装、或者 Hola 自己退出那样：整棵进程树直接结束
  const hardKill = (app) => { const pid = app.process().pid; try { if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(pid, 'SIGKILL'); } catch (_) {} };
  const open = (page, p) => page.evaluate((u) => window.holaDesktop.browser.open(u), `http://127.0.0.1:${site.address().port}${p}`);

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-keep-'));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ uiLang: 'zh' }));
    site = await new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        const h = { 'Content-Type': 'text/html; charset=utf-8' };
        // 登录：一个没写过期时间的 Cookie（关浏览器就该没的那种），和一个只在这个网站自己名下的
        if (req.url === '/login') h['Set-Cookie'] = ['sid=abc123; Path=/; HttpOnly; SameSite=Lax', 'theme=dark; Path=/'];
        if (req.url === '/logout') h['Set-Cookie'] = ['sid=; Path=/; Max-Age=0'];
        if (req.url === '/whoami') seen.push(String(req.headers.cookie || ''));
        res.writeHead(200, h);
        res.end('<!doctype html><meta charset="utf-8"><title>' + req.url + '</title><p>ok</p>');
      });
      srv.listen(0, '127.0.0.1', () => resolve(srv));
    });
  });
  after(async () => {
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('登录完就硬关掉，再打开还登录着；网站让它失效（退出登录）以后就没了', async () => {
    let { app, page } = await launch();
    await open(page, '/login');
    await new Promise((r) => setTimeout(r, 2500));   // 1 秒后落盘，再留一点余量
    hardKill(app);                                    // 直接结束进程，不给它收尾的机会
    await new Promise((r) => setTimeout(r, 1500));

    ({ app, page } = await launch());
    await open(page, '/whoami');
    assert.match(seen[seen.length - 1] || '', /sid=abc123/, '重启以后网站还认得：' + JSON.stringify(seen));
    assert.match(seen[seen.length - 1], /theme=dark/);
    // 退出登录：网站把 Cookie 作废，就真的没了，不会被"留 30 天"留回来
    await open(page, '/logout');
    await open(page, '/whoami');
    assert.doesNotMatch(seen[seen.length - 1], /sid=/);
    await new Promise((r) => setTimeout(r, 2500));
    hardKill(app);
    await new Promise((r) => setTimeout(r, 1500));

    ({ app, page } = await launch());
    await open(page, '/whoami');
    assert.doesNotMatch(seen[seen.length - 1], /sid=/, '退出登录以后重启也不会回来');
    assert.match(seen[seen.length - 1], /theme=dark/);
    await app.close();
  });
});
