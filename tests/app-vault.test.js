// 密码保存器（外壳 7，老板 2026-11-10）：在内置浏览器里登录一个网站 → 问要不要保存 → 存下来（文件里没有明文、页面拿不到密码）
// → 下次打开自动填好 → 设置里看得见、删得掉；"这个网站不存"以后不再问。真的启动桌面版来测，网站是本机的一个假登录页。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { ROOT, freePort, launchApp } = require('./helpers');

let electronPath = null, pw = null;
try { electronPath = require('electron'); pw = require('playwright-core'); } catch (_) {}
const skip = !electronPath || !pw || !fs.existsSync(String(electronPath)) ? '没装 electron / playwright-core'
  : process.env.HOLA_APP_EXE ? '安装版不放行本机测试网站' : false;

const LOGIN = '<!doctype html><meta charset="utf-8"><title>登录</title><form method="post" action="/in"><input id="u" name="user" type="text" placeholder="手机号"><input id="p" name="pass" type="password"><button id="go" type="submit">登录</button></form>';
const SECRET = 'S3cret-测试-9f2';

describe('密码保存器（真的在内置浏览器里登录一次）', { skip }, () => {
  let dir, site, app, page, base;
  // 内置浏览器那个网页（在外壳里找到它，在里面执行脚本：填表、读表单里的值）。
  // 找不到就报错：5.9.2 以前找不到只回一句话，"点登录"其实没点上，测试却接着等保存条，一直等到超时（GitHub 的 Windows 机器上出过）
  const inSite = async (js) => {
    const r = await app.evaluate(({ webContents }, [js, base]) => { const w = webContents.getAllWebContents().find((x) => x.getURL().startsWith(base)); return w ? w.executeJavaScript(js, true).then((v) => ({ v })) : null; }, [js, base]);
    if (!r) throw new Error('内置浏览器里没找到测试网站的网页');
    return r.v;
  };
  // 在地址栏输网址回车，等那个网页真的打开、加载完。
  // 不能只看地址栏：里面的字是自己刚打进去的，网页还没开出来时它就已经"对上了"
  const opened = async (u) => {
    for (let i = 0; ; i++) {
      if (await app.evaluate(({ webContents }, u) => webContents.getAllWebContents().some((x) => x.getURL() === u && !x.isLoading()), u)) return;
      if (i > 150) throw new Error('内置浏览器没打开 ' + u);
      await page.waitForTimeout(100);
    }
  };
  const go = async (p) => { await page.fill('#bUrl', base + p); await page.press('#bUrl', 'Enter'); await opened(base + p); await page.waitForFunction((u) => document.querySelector('#bUrl').value === u, base + p, { timeout: 15000 }); };
  const signIn = (user, pass) => inSite(`document.getElementById('u').value=${JSON.stringify(user)};document.getElementById('p').value=${JSON.stringify(pass)};document.getElementById('go').click();1`);
  const file = () => { try { return fs.readFileSync(path.join(dir, 'userdata', 'logins.json'), 'utf8'); } catch (_) { return ''; } };

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-vault-'));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ uiLang: 'zh' }));
    site = await new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(req.url === '/in' ? '<!doctype html><meta charset="utf-8"><title>欢迎</title><p>登录成功</p>' : LOGIN);
      });
      srv.listen(0, '127.0.0.1', () => resolve(srv));
    });
    base = `http://127.0.0.1:${site.address().port}`;
    app = await launchApp(pw, {
      executablePath: electronPath, args: [ROOT], cwd: ROOT,
      env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', PORT: String(await freePort()),
        HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata'), HOLA_BROWSER_ALLOW: base },
    });
    page = await app.firstWindow();
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
  });
  after(async () => {
    if (app) await app.close();
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('登录以后问要不要保存；保存的密码不落明文，页面也拿不到', async () => {
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    await go('/login');
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#vaultBar').isVisible().catch(() => false), false, '还没登录，不问');
    await signIn('13800000000', SECRET);
    await page.waitForSelector('#vaultBar:not([hidden])', { timeout: 10000 });
    const txt = await page.locator('#vaultBar').innerText();
    assert.match(txt, /保存这个登录/);
    assert.match(txt, /127\.0\.0\.1/);
    assert.match(txt, /13800000000/);
    assert.ok(!txt.includes(SECRET), '提示条上不显示密码');
    assert.equal(file().includes('13800000000'), false, '点保存之前什么都不存');
    await page.click('#vaultBar [data-va="save"]');
    await page.waitForFunction(() => document.querySelector('#vaultBar').hidden);
    const list = await page.evaluate(() => window.holaDesktop.vault.list());
    assert.equal(list.available, true);
    assert.equal(list.logins.length, 1);
    assert.deepEqual(Object.keys(list.logins[0]).sort(), ['at', 'id', 'origin', 'used', 'user'], '页面拿到的只有网站和用户名');
    assert.equal(list.logins[0].user, '13800000000');
    const raw = file();
    assert.ok(raw.includes('13800000000') && !raw.includes(SECRET) && !raw.includes(Buffer.from(SECRET).toString('base64')), '存的文件里没有明文密码');
  });

  it('下次打开登录页：账号密码已经填好；同一组再登录不会重复问', async () => {
    await go('/login?again=1');
    await page.waitForFunction(() => true);
    let got = null;
    for (let i = 0; i < 40 && !(got && got.p); i++) { await page.waitForTimeout(150); got = await inSite(`({u:document.getElementById('u').value,p:document.getElementById('p').value})`); }
    assert.deepEqual(got, { u: '13800000000', p: SECRET });
    await inSite(`document.getElementById('go').click();1`);
    await page.waitForFunction((u) => document.querySelector('#bUrl').value === u, base + '/in', { timeout: 15000 });
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('#vaultBar').isVisible(), false, '存过的不再问');
  });

  it('换了密码：问要不要更新；设置里看得见、删得掉', async () => {
    await go('/login?new=1');
    await page.waitForTimeout(800);
    await signIn('13800000000', SECRET + '-新');
    await page.waitForSelector('#vaultBar:not([hidden])', { timeout: 10000 });
    assert.match(await page.locator('#vaultBar').innerText(), /更新保存的密码/);
    await page.click('#vaultBar [data-va="save"]');
    await page.waitForFunction(() => document.querySelector('#vaultBar').hidden);
    assert.equal((await page.evaluate(() => window.holaDesktop.vault.list())).logins.length, 1, '还是一条，只是换了密码');
    await page.click('#bClose');
    // 设置 → 连接 → 保存的登录
    await page.evaluate(() => window.goSet('connect'));
    await page.waitForSelector('#sVaultField:not([hidden]) .vrow');
    const row = await page.locator('#vaultBox .vrow').innerText();
    assert.match(row, /127\.0\.0\.1/);
    assert.match(row, /13800000000/);
    assert.ok(!row.includes(SECRET));
    // 手动加一个；地址不对的不让存
    await page.click('#vaultBox [data-vadd]');
    await page.fill('#vSite', 'www.example.com'); await page.fill('#vUser', 'me@example.com'); await page.fill('#vPass', 'abc-123');
    await page.click('#vaultBox [data-vsave]');
    await page.waitForFunction(() => document.querySelectorAll('#vaultBox .vrow').length === 2);
    assert.equal((await page.evaluate(() => window.holaDesktop.vault.save('http://plain.example.com', 'a', 'b'))).error, 'origin', '不是 https 的网站不存');
    assert.ok(!file().includes('abc-123'));
    // 删掉第一条
    await page.locator('#vaultBox .vrow', { hasText: '127.0.0.1' }).locator('[data-vdel]').click();
    await page.waitForSelector('#askDlg[open]');
    // 5.9.1 删除要按住约一秒
    { // 按住到按钮自己变成"已确认"再松手（不按固定的毫秒数：窗口在后台时计时器会被系统放慢，GitHub 的 Windows 机器上 1.4 秒不够）
      const b = await page.locator('#askDlg .btn.pri, #askDlg [data-ok]').first().boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
      await page.waitForFunction(() => { const k = document.querySelector('#askDlg [data-ok]'); return !k || k.dataset.done !== undefined || !document.querySelector('#askDlg').open; }, null, { timeout: 20000 });
      await page.mouse.up();
    }
    await page.waitForFunction(() => document.querySelectorAll('#vaultBox .vrow').length === 1);
    assert.ok(!file().includes('13800000000'));
  });

  it('"这个网站不存"：以后在这个网站登录不再问', async () => {
    await page.keyboard.press('Escape');
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    await go('/login?never=1');
    await page.waitForTimeout(800);
    await signIn('someone', 'pw-1');
    await page.waitForSelector('#vaultBar:not([hidden])', { timeout: 10000 });
    await page.click('#vaultBar [data-va="never"]');
    await page.waitForFunction(() => document.querySelector('#vaultBar').hidden);
    await go('/login?never=2');
    await page.waitForTimeout(800);
    await signIn('someone', 'pw-1');
    await page.waitForFunction((u) => document.querySelector('#bUrl').value === u, base + '/in', { timeout: 15000 });
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('#vaultBar').isVisible(), false);
    const l = await page.evaluate(() => window.holaDesktop.vault.list());
    assert.deepEqual(l.never, [base]);
    assert.ok(!l.logins.some((x) => x.user === 'someone'));
  });
});
