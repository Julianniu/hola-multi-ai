// 桌面版（Electron）：真的把 Hola 应用打开，像人一样打字、点按钮、看预览，再切到英文找漏翻的中文。
// 需要先 npm install（装 electron 和 playwright-core）；没装的话这组测试自动跳过，其他测试照常跑。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { ROOT, freePort, launchApp } = require('./helpers');

// 内置浏览器测试用的小网站（开发版允许用 HOLA_BROWSER_ALLOW 放行这一个本机地址）
const SITE_HTML = '<!doctype html><html><head><meta charset="utf-8"><title>测试网页</title></head><body><h1>耳机比价</h1><p>这是一段正文，用来测试读网页。</p>'
  + '<input id="q" placeholder="搜索"><button id="go" onclick="document.getElementById(\'out\').textContent=\'已提交：\'+document.getElementById(\'q\').value">提交</button>'
  + '<p id="out"></p><a href="/page2">第二页</a></body></html>';
function startSite() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.url === '/page2' ? '<!doctype html><meta charset="utf-8"><title>第二页</title><p>第二页的内容</p>' : SITE_HTML);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
// 像 Claude 那样启动内置浏览器的工具服务（MCP），用 JSON-RPC 跟它说话
function mcpClient(cfgFile) {
  const sv = JSON.parse(fs.readFileSync(cfgFile, 'utf8')).mcpServers['hola-browser'];
  const ch = spawn(sv.command, sv.args, { env: { ...process.env, ...sv.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '', id = 0;
  const waiting = new Map();
  ch.stdout.setEncoding('utf8');
  ch.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } }
  });
  const rpc = (method, params) => new Promise((resolve) => { const n = ++id; waiting.set(n, resolve); ch.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  const call = async (name, args) => (await rpc('tools/call', { name, arguments: args || {} })).result;
  return { rpc, call, close: () => ch.kill() };
}
const textOf = (r) => r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n');

let electronPath = null, pw = null;
try { electronPath = require('electron'); pw = require('playwright-core'); } catch (_) {}
const skip = !electronPath || !pw || !fs.existsSync(String(electronPath)) ? '没装 electron / playwright-core（npm install 后才测桌面版）' : false;
// 在 GitHub 上发版时（HOLA_REQUIRE_APP=1）桌面版测试必须真的跑，不许跳过
if (skip && process.env.HOLA_REQUIRE_APP) require('node:test').it('桌面版测试必须能跑', () => { throw new Error(skip); });

// 5.0 起首页就是新页面（React）的聊天；HOLA_CHAT=classic 用同一套测试检查留在 /classic 的老聊天页
const WEB = process.env.HOLA_CHAT !== 'classic';
const MAC = process.platform === 'darwin';

describe('桌面版', { skip }, () => {
  let app, page, dir, site, errors = [];
  // 测打包好的应用时，开发版才有的"放行本机测试网站"不起作用：只测拦截和工具服务本身
  const PACKAGED = !!process.env.HOLA_APP_EXE;
  const $text = (sel) => page.locator(sel).first().innerText();
  async function ask(text, meet) {
    await page.fill('#input', text);
    await page.click(meet ? '#meetBtn' : '#sendBtn');
  }
  // 4.0：设置、队友、图片库、文件库、个人主页、深浅色收进左下角"我"的菜单；"+"里才是新建经典对话
  const MENU = ['#openSettings', '#openTeam', '#openImages', '#openFiles', '#openProfile', '#toggleTheme'];
  const click = async (sel) => {
    if (!MENU.includes(sel)) return page.click(sel);
    // 像老板一样先点开左下角的"我"，再点菜单里的那一项
    if (await page.locator('#meMenu').isHidden()) await page.click('#meBtn');
    await page.evaluate((s) => document.querySelector(s).click(), sel);
  };
  // 6.0.2："+"菜单里的"新任务"直接新建任务，不再弹中间确认卡
  // 要等到真的换到了新任务：原来已经开着一个任务时 kind 本来就是空的，只等 kind 会在新任务建好之前就往下走（Mac 上 5.8.0 的引用测试就栽在这）
  const newClassic = async () => {
    const was = await page.evaluate(() => S.cur);
    await page.click('#newConv'); await page.click('#newClassic');
    await page.waitForFunction((was) => S.cur && S.cur !== was && !!S.conv && document.body.dataset.kind === '', was);
  };
  const waitIdle = () => page.waitForFunction(() => !document.body.classList.contains('busy') && !document.querySelector('.row .working'), null, { timeout: 30000 });

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-'));
    site = await startSite();
    // 界面语言固定成中文：不然会跟着电脑的系统语言走（GitHub 的云电脑是英文），测试里的中文判断就对不上了
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ uiLang: 'zh' }));
    // HOLA_APP_EXE：测打包好的应用（比如 dist/win-unpacked/Hola.exe），确认打包时没漏文件
    const exe = process.env.HOLA_APP_EXE;
    app = await launchApp(pw, {
      // HOLA_TEST_LOCALE=en-US：装成系统语言是英文的电脑（GitHub 上的测试机就是这样）
      executablePath: exe || electronPath, args: [...(process.env.HOLA_TEST_LOCALE ? ['--lang=' + process.env.HOLA_TEST_LOCALE] : []), ...(exe ? [] : [ROOT])], cwd: exe ? path.dirname(exe) : ROOT,
      env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', HOLA_DEMO_SLOW_MATCH: '界面补充测试首轮', HOLA_DEMO_SLOW_MS: '4500', PORT: String(await freePort()),
        HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata'),
        HOLA_BROWSER_ALLOW: `http://127.0.0.1:${site.address().port}` },
    });
    page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text() + (m.location() && m.location().url ? ' @ ' + m.location().url : '')); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
    if (!WEB) { await page.evaluate(() => { location.href = '/classic'; }); await page.waitForSelector('#hubCard', { timeout: 30000 }); await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 }); }
  });
  after(async () => {
    if (app) await app.close();
    if (site) site.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  it('打开应用：窗口标题、版本标识、三位队友在线', async () => {
    assert.equal(await page.title(), 'HolaBot');
    // Derive the expected identity from files on disk, independently of the status sent to the page.
    // An installed release must always display the verified official identity.
    const verified = PACKAGED ? { ok: true } : require('../tools/release-files').verifyDir(ROOT);
    const dev = !PACKAGED && fs.existsSync(path.join(ROOT, '.hola-dev'));
    const label = dev ? '开发版' : verified.ok ? '官方版' : '非官方版';
    const warn = !dev && !verified.ok;
    assert.equal(await page.locator('#buildTag').isHidden(), !warn);
    assert.equal((await page.locator('#sVersion').textContent()).split(' · ').pop(), label);
    if (warn) {
      assert.equal(await page.locator('#buildTag').innerText(), '非官方版');
      if (verified.reason === 'modified') assert.ok((await page.locator('#buildTag').getAttribute('title')).includes(verified.changed[0]));
    }
    assert.equal(await page.locator('#meSub').isHidden(), true, '没填职位时不显示"点这里设置"之类的提示');
    // 5.1.12 新页面顶栏不再有"3/3 在线"：看侧栏里的两位队友（第三位是主脑，在最上面）都在线
    if (WEB) await page.waitForFunction(() => document.querySelectorAll('#convs .conv.mate:not(.off)').length === 2, null, { timeout: 15000 });
    else await page.waitForFunction(() => /3\/3/.test(document.querySelector('#whoText').textContent), null, { timeout: 15000 });
  });

  it('正在处理时只打字不会发送，发送补充后原回合继续', async () => {
    await newClassic();
    await ask('@Claude 界面补充测试首轮');
    await page.locator('#stopBtn.show').waitFor();
    const input = page.locator('#input'), send = page.locator('#sendBtn');
    assert.equal(await input.getAttribute('placeholder'), '继续补充这项任务…');
    await input.fill('金额统一用万元');
    assert.equal(await send.getAttribute('aria-label'), '发送补充');
    assert.equal(await page.locator('#feed .row.boss').count(), 1, '输入草稿时对话尚未收到补充');
    await input.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#feed .row.boss').length === 2);
    await waitIdle();
    const messages = await page.evaluate(async () => (await (await fetch('/api/conv/' + S.cur)).json()).messages);
    assert.equal(messages.find((m) => m.from === 'claude').status, 'done');
    assert.ok(!messages.some((m) => m.interrupted || m.status === 'stopped'));
  });

  it('主脑拉群后仍可在原处补充和叫停会议', async () => {
    await page.click('#hubCard');
    await page.waitForFunction(() => document.body.dataset.kind === 'hub');
    await ask('界面补充测试首轮，讨论周一的交接', true);
    const stop = page.locator('#stopBtn.show');
    await stop.waitFor();
    assert.equal(await stop.getAttribute('aria-label'), '叫停本对话和其中正在进行的工作');
    assert.equal(await page.locator('#input').getAttribute('placeholder'), '继续补充这项任务…');
    const id = await page.evaluate(async () => {
      const hub = await (await fetch('/api/conv/' + S.cur)).json();
      return hub.messages.findLast(m => m.meetingRef).meetingRef.conv;
    });
    const quoteMeeting = page.locator('#feed .meetc [data-quote-work]').last();
    await quoteMeeting.click();
    await page.locator('#quoteBar').waitFor();
    assert.match(await page.locator('#quoteBar').innerText(), /周一的交接/);
    await page.click('#quoteX');
    await page.locator('#quoteBar').waitFor({ state: 'hidden' });
    await quoteMeeting.click();
    await ask('交接要预留十五分钟');
    await page.locator('#quoteBar').waitFor({ state: 'hidden' });
    await page.waitForFunction(async id => (await (await fetch('/api/conv/' + id)).json()).messages.some(m => m.text === '交接要预留十五分钟' && m.quote?.meeting === id), id);
    await stop.click();
    await page.waitForFunction(async id => {
      const c = await (await fetch('/api/conv/' + id)).json();
      return !c.running && c.messages.some(m => m.status === 'stopped');
    }, id);
    await page.waitForSelector('#stopBtn.show', { state: 'hidden' });
  });

  it('开会讨论：讨论出结论，接力做出文件，主脑验收，在右侧分屏预览', async () => {
    await newClassic();
    await ask('新品耳机首发该怎么推广', true);
    await page.waitForSelector('.row.concl .concl-head', { timeout: 30000 });
    // 结论要派活：先出开工确认卡，点"开工"才接力
    const goBtn = page.locator('[data-plan][data-act="go"]');
    await goBtn.waitFor({ timeout: 30000 });
    await goBtn.click();
    await page.waitForSelector('.board .bitem', { timeout: 15000 });
    const pv = page.locator('[data-preview]').first();
    await pv.waitFor({ timeout: 30000 });
    await pv.click();
    await page.waitForSelector('#split:not([hidden])');
    assert.equal(await $text('#spName'), '结论要点.csv');
    if (WEB) {
      // 6.0.2 回归检查：非图片预览时 #spImg 必须隐藏、iframe 占满右侧分屏（不能只显示一半）；文件卡片 .aa 角标必须留在卡片内居中
      const splitBox = await page.evaluate(() => {
        const sp = document.querySelector('#split').getBoundingClientRect();
        const fr = document.querySelector('#spFrame').getBoundingClientRect();
        const imgDisp = getComputedStyle(document.querySelector('#spImg')).display;
        const att = document.querySelector('#feed .att').getBoundingClientRect();
        const aa = document.querySelector('#feed .att .aa').getBoundingClientRect();
        return { spH: Math.round(sp.height), frH: Math.round(fr.height), imgDisp, attTop: Math.round(att.top), attBot: Math.round(att.bottom), aaTop: Math.round(aa.top), aaBot: Math.round(aa.bottom) };
      });
      assert.equal(splitBox.imgDisp, 'none', `非图片预览时 #spImg 必须隐藏 ${JSON.stringify(splitBox)}`);
      assert.ok(splitBox.frH > splitBox.spH * 0.8, `文档预览 iframe 必须占满右侧分屏高度（不能只显示一半） ${JSON.stringify(splitBox)}`);
      assert.ok(splitBox.aaTop >= splitBox.attTop - 1 && splitBox.aaBot <= splitBox.attBot + 1, `文件卡片角标必须在卡片内部居中，不能漂到卡片上方 ${JSON.stringify(splitBox)}`);
    }
    const frame = page.frameLocator('#spFrame');
    await frame.locator('table').waitFor();
    assert.match(await frame.locator('table').innerText(), /设定成本上限/);
    if (WEB) {
      // 5.7.3 分屏开着时打开设置：设置页占满右边，不被分屏那一块挤窄（以前外面那层还占着一半宽度）；回到对话分屏还在
      await click('#openSettings');
      const w = await page.evaluate(() => ({ right: document.querySelector('#setPage').getBoundingClientRect().right, win: innerWidth, dock: document.querySelector('#splitDock').getBoundingClientRect().width }));
      assert.equal(w.dock, 0, '设置页开着时分屏那一块不占位置');
      assert.ok(w.win - w.right < 24, `设置页一直铺到窗口右边（差 ${w.win - w.right}px）`);
      await page.click('#setBack');
      assert.equal(await page.locator('#split').isVisible(), true, '回到对话，分屏还开着');
    }
    await page.click('#spClose');
    assert.equal(await page.locator('#split').isHidden(), true);
  });

  it('谈不拢：出现拍板卡片，点方案后按决定分工', async () => {
    await newClassic();
    await ask('新品耳机首发该怎么推广，有分歧就让我拍板', true);
    const btn = page.locator('[data-decide][data-key="B"]');
    await btn.waitFor({ timeout: 30000 });
    assert.match(await $text('.decide-h'), /请你拍板/);
    await btn.click();
    await page.waitForSelector('.row .decide-h.done', { timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.row .meta')].some((m) => /交给 Ta/.test(m.textContent)), null, { timeout: 30000 });
  });

  it('标题栏：系统标题栏换成 Hola 自己的顶栏，能拖动窗口，按钮和弹窗不受影响', async () => {
    const r = await page.evaluate(() => {
      const region = (sel) => getComputedStyle(document.querySelector(sel)).webkitAppRegion || getComputedStyle(document.querySelector(sel)).getPropertyValue('app-region');
      const bar = document.querySelector('#dragbar').getBoundingClientRect(), main = document.querySelector('main').getBoundingClientRect(), side = document.querySelector('aside').getBoundingClientRect();
      const ctl = document.querySelector('.winctl'), c = ctl && ctl.getBoundingClientRect();
      return { desktop: !!window.holaDesktop, header: region('header'), headerAfter: getComputedStyle(document.querySelector('header'), '::after').content, button: region('#skillsBtn'), memBtn: region('#memBtn'), dirBtn: region('#dirBtn'), pillBtn: document.querySelector('#prismDecisionPill') ? region('#prismDecisionPill') : 'no-drag', strip: region('#dragbar'), barH: Math.round(bar.height), mainTop: Math.round(main.top), sideTop: Math.round(side.top), bottomGap: Math.round(innerHeight - main.bottom), rightGap: Math.round(innerWidth - main.right),
        own: document.body.classList.contains('own-ctl'), ctl: c && { right: Math.round(innerWidth - c.right), mid: Math.round(c.top + c.height / 2), buttons: ctl.querySelectorAll('button').length }, headerMid: Math.round(document.querySelector('header').getBoundingClientRect().top + document.querySelector('header').getBoundingClientRect().height / 2) };
    });
    assert.equal(r.desktop, true);
    assert.equal(r.header, 'drag');
    assert.equal(r.headerAfter, 'none', `header 不能有 ::after 覆盖层挡住按钮点击 ${JSON.stringify(r)}`);
    assert.equal(r.button, 'no-drag');
    assert.equal(r.memBtn, 'no-drag');
    assert.equal(r.dirBtn, 'no-drag');
    assert.equal(r.pillBtn, 'no-drag');
    assert.equal(r.strip, 'drag');
    if (process.platform === 'win32') {
      // V3（外壳 3.0）：窗口按钮是右上角自己画的玻璃胶囊，和顶栏对齐；四周的缝一样宽
      assert.equal(r.own, true);
      assert.equal(r.ctl.buttons, 3);
      assert.ok(Math.abs(r.ctl.mid - r.headerMid) <= 2, `窗口按钮和顶栏对齐 ${JSON.stringify(r)}`);
      assert.deepEqual([r.mainTop, r.sideTop, r.bottomGap, r.rightGap, r.barH], [10, 10, 10, 10, 10], `上下左右的缝一样宽 ${JSON.stringify(r)} ${await page.evaluate(() => JSON.stringify({ cls: document.body.className, kids: [...document.body.children].filter((e) => e.getBoundingClientRect().width > 0).map((e) => (e.id || e.tagName) + ':' + Math.round(e.getBoundingClientRect().left) + '-' + Math.round(e.getBoundingClientRect().right)), root: [...document.querySelector('#root').children].map((e) => (e.id || e.tagName) + ':' + Math.round(e.getBoundingClientRect().left) + '-' + Math.round(e.getBoundingClientRect().right)) }))}`);
    } else {
      // 6.0.1 PRISM Mac：顶上不留标题条，四周 10px 的缝；
      // 使用 Electron 原生红黄绿（trafficLightPosition 24,24，中心 y≈31），绝不叠画自定义 .prism-traffic；
      // 侧栏按钮与主区顶栏和原生红黄绿在同一水平中线上（y≈31）
      assert.deepEqual([r.mainTop, r.sideTop, r.barH], [10, 10, 10], `Mac：顶上不留标题条 ${JSON.stringify(r)}`);
      const mac = await page.evaluate(() => {
        const b = document.querySelector('#newConv').getBoundingClientRect();
        return { plusMid: Math.round(b.top + b.height / 2), fakeTraffic: document.querySelectorAll('.prism-traffic').length };
      });
      assert.equal(mac.fakeTraffic, 0, `Mac：使用原生红黄绿，不能再叠画一套自定义红黄绿 ${JSON.stringify(mac)}`);
      assert.ok(Math.abs(r.headerMid - 31) <= 2 && Math.abs(mac.plusMid - 31) <= 2, `Mac：顶栏、侧栏按钮和原生红黄绿对齐 ${JSON.stringify({ ...r, ...mac })}`);
    }
    await click('#openSettings');
    await page.waitForSelector('dialog[open]');
    // 3.1 起设置是独立页面：盖住对话那一块，左上角"设置"两个字能拖窗口；按 Esc 回到对话
    const sp = await page.evaluate(() => ({ page: getComputedStyle(document.querySelector('#setPage')).display, main: getComputedStyle(document.querySelector('main')).display, drag: getComputedStyle(document.querySelector('.setnav .snh')).webkitAppRegion }));
    assert.deepEqual(sp, { page: 'flex', main: 'none', drag: 'drag' }, '设置页盖住对话，标题能拖窗口');
    await click('#openTeam');
    assert.equal(await page.evaluate(() => document.querySelector('#teamDlg').open && !document.querySelector('#settings').open), true, '左下角点队友，设置页里换到队友');
    await page.click('#setNav [data-go="connect"]');
    await page.waitForSelector('#mcpList .mcpempty');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('main')).display !== 'none');
    // 换深浅色时，右上角窗口按钮的颜色要跟着换
    await app.evaluate(({ ipcMain }) => { global.__tb = []; ipcMain.on('hola:titlebar', (e, c) => global.__tb.push(c)); });
    await click('#toggleTheme');
    await page.waitForTimeout(400);
    await click('#toggleTheme');
    await page.waitForTimeout(400);
    const sent = await app.evaluate(() => global.__tb);
    assert.ok(sent.length >= 2 && sent.every((c) => /^#[0-9a-f]{6}$/.test(c.bg) && /^#[0-9a-f]{6}$/.test(c.fg)), JSON.stringify(sent));
    assert.notEqual(sent[0].bg, sent[1].bg, '深色和浅色的标题栏颜色不一样');
    const menu = await app.evaluate(({ Menu }) => !!Menu.getApplicationMenu());
    assert.equal(menu, process.platform === 'darwin', 'Windows 上不要菜单栏');
  });

  it('图片库：上传图片，点"发到对话"放进输入框；文件库里有队友做的文件', async () => {
    await click('#openImages');
    await page.setInputFiles('#libFile', path.join(ROOT, 'build', 'icon.png'));
    const card = page.locator('.libcard', { hasText: 'icon.png' });
    await card.waitFor({ timeout: 15000 });
    assert.match(await card.innerText(), /我上传的/);
    await card.locator('[data-lsend]').click();
    await page.waitForFunction(() => !document.body.classList.contains('view-lib') && [...document.querySelectorAll('#tray .item .n')].some((n) => n.textContent === 'icon.png'));
    await click('#openFiles');
    await page.locator('.librow', { hasText: '结论要点.csv' }).first().waitFor({ timeout: 15000 });
    assert.match(await page.locator('.librow', { hasText: '结论要点.csv' }).first().innerText(), /Codex 做的/);
    await newClassic();
  });

  // 2026-11-10 老板：主动让用户知道有新版本。左下角一条提示，点"稍后"以后还在，一直留到更新为止
  it('有新版本：左下角一直有一条提示，点了先问一句再重启', { skip: !WEB && '老页面没有' }, async () => {
    assert.equal(await page.locator('#updPill').count(), 0, '没有新版本时不显示');
    await page.evaluate(() => window.__holaUpdate({ status: 'checking' }));
    assert.equal(await page.locator('#updPill').count(), 0);
    await page.evaluate(() => window.__holaUpdate({ status: 'ready', version: '99.0.1' }));
    await page.waitForSelector('#updPill');
    assert.match(await page.locator('#updPill').innerText(), /新版本\s*99\.0\.1[\s\S]*重启更新/);
    await page.click('#updPill');
    await page.waitForSelector('#askDlg[open]');
    assert.match(await page.locator('#askDlg').innerText(), /99\.0\.1 已经准备好[\s\S]*稍后/);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#askDlg[open]'));
    assert.equal(await page.locator('#updPill').isVisible(), true, '点了稍后，提示还在');
    // 外壳再去查、下载时不闪掉；要新安装包的写"去下载"；确认是最新的才收起
    await page.evaluate(() => window.__holaUpdate({ status: 'downloading', version: '99.0.2' }));
    assert.equal(await page.locator('#updPill').isVisible(), true);
    await page.evaluate(() => window.__holaUpdate({ status: 'needs-shell', version: '99.0.2' }));
    await page.waitForFunction(() => /去下载/.test(document.querySelector('#updPill').innerText));
    await page.evaluate(() => window.__holaUpdate({ status: 'latest' }));
    await page.waitForFunction(() => !document.querySelector('#updPill'));
  });

  it('内置浏览器：老板自己用——地址栏打开网页，网页摆在右侧分屏里，弹窗打开时收起', async () => {
    const siteUrl = `http://127.0.0.1:${site.address().port}/`;
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    const view = () => app.evaluate(({ BrowserWindow }) => { const v = BrowserWindow.getAllWindows()[0].contentView.children[0]; return v ? { visible: v.getVisible(), ...v.getBounds(), url: v.webContents.getURL() } : null; });
    if (PACKAGED) {
      await page.fill('#bUrl', siteUrl);
      await page.press('#bUrl', 'Enter');
      await page.waitForTimeout(1000);
      assert.notEqual((await view() || {}).url, siteUrl, '安装版不打开本机地址');
      await page.click('#bClose');
      return;
    }
    await page.fill('#bUrl', siteUrl);
    await page.press('#bUrl', 'Enter');
    await page.waitForFunction((u) => document.querySelector('#bUrl').value === u, siteUrl, { timeout: 15000 });
    // 地址栏一填上就等于这个网址了，不代表网页已经打开：等网页窗口真的到了这个网址、摆出来了再看
    // （外壳 9 起网页窗口是第一次开网页时才造的，电脑忙的时候 0.3 秒不够；Mac 整套一起跑时在这里失败过一次）
    for (let i = 0; i < 100; i++) { const x = await view(); if (x && x.visible && x.url === siteUrl) break; await page.waitForTimeout(100); }
    const v = await view();
    assert.ok(v && v.visible && v.width > 100 && v.height > 100 && v.url === siteUrl, JSON.stringify(v));
    await click('#openSettings');
    await page.waitForSelector('dialog[open]');
    await page.waitForTimeout(200);
    assert.equal((await view()).visible, false, '弹窗打开时网页要收起来，不然会盖住弹窗');
    assert.equal(await page.locator('#sBrowserAsk').isChecked(), true, '默认点按钮、填表前先问老板');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.equal((await view()).visible, true);
    // 本机地址打不开（保护 Hola 自己的后台）
    await page.fill('#bUrl', page.url());
    await page.press('#bUrl', 'Enter');
    await page.waitForTimeout(800);
    assert.equal((await view()).url, siteUrl);
  });

  it('内置浏览器给队友用：打开、读、截图；点击和输入先问老板；一次只给一位队友用；运行结束通行证作废', async () => {
    const siteUrl = `http://127.0.0.1:${site.address().port}/`;
    const conv = await page.evaluate(async () => (await api('conv/new', {})).id);
    // 外壳 9 起每个对话一间浏览器：老板看着这个对话，才看得到队友在它那一间里干什么
    await page.evaluate((c) => openConv(c), conv);
    await page.waitForFunction((c) => S.cur === c && !!S.conv, conv);
    // 在 Hola 后台里给队友发一张通行证（跟真的运行时一样）。lib 用后台自己加载的那份（安装版在 resources\\app 里）
    const issue = (memberId, name) => app.evaluate((_, a) => {
      const req = process.mainModule.require;
      const cache = req('module')._cache;
      const loaded = (name) => cache[Object.keys(cache).find((k) => new RegExp(`[\\\\/]lib[\\\\/]${name}\\.js$`).test(k))].exports;
      const convs = loaded('convs');
      const c = convs.convs.get(a.conv);
      const br = loaded('browser').withBrowser(c, { id: a.memberId, name: a.name, parser: 'claude-stream' }, ['-p', '--allowedTools', 'Read,Write']);
      (global.__br = global.__br || {})[a.memberId] = br;
      return { args: br.args, cwd: convs.convDir(c) };
    }, { conv, memberId, name });
    const done = (memberId) => app.evaluate((_, id) => global.__br[id].done(), memberId);
    // Codex：用 -c 临时加工具服务（放在最前面），路径和通行证都在
    const cx = await app.evaluate((_, a) => {
      const req = process.mainModule.require;
      const cache = req('module')._cache;
      const loaded = (name) => cache[Object.keys(cache).find((k) => new RegExp(`[\\\\/]lib[\\\\/]${name}\\.js$`).test(k))].exports;
      const br = loaded('browser').withBrowser(loaded('convs').convs.get(a.conv), { id: 'codex', name: 'Codex', parser: 'codex-json' }, ['exec', '--json', '-']);
      const out = br.args;
      br.done();
      return out;
    }, { conv });
    assert.equal(cx[0], '-c');
    assert.deepEqual(cx.slice(-3), ['exec', '--json', '-']);
    const tomlVal = (key) => cx.find((x) => x.startsWith(`mcp_servers.hola_browser.${key}=`)).split('=').slice(1).join('=');
    assert.ok(fs.existsSync(tomlVal('command').replace(/^'|'$/g, '')), 'Codex 启动的是 Hola 自己');
    assert.ok(fs.existsSync(tomlVal('args').replace(/^\['|'\]$/g, '')), '工具服务的脚本存在');
    assert.match(tomlVal('env'), /^\{ELECTRON_RUN_AS_NODE='1',HOLA_URL='http:\/\/127\.0\.0\.1:\d+',HOLA_BROWSER_TOKEN='[0-9a-f]{48}'\}$/);
    assert.ok(Number(tomlVal('tool_timeout_sec')) > 180, '工具时限要比等老板点头的 3 分钟长');

    const { args, cwd } = await issue('claude', 'Claude');
    assert.equal(args[2], 'Read,Write,mcp__hola-browser', '安全模式的白名单里加上浏览器工具');
    assert.equal(args.at(-2), '--mcp-config');
    assert.ok(!path.isAbsolute(args.at(-1)), '配置文件用相对路径，命令行里不带中文用户名');
    const mcp = mcpClient(path.resolve(cwd, args.at(-1)));
    try {
      const init = await mcp.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
      assert.equal(init.result.serverInfo.name, 'hola-browser');
      const tools = (await mcp.rpc('tools/list', {})).result.tools.map((t) => t.name);
      assert.deepEqual(tools, ['open', 'read', 'screenshot', 'click', 'type', 'scroll', 'back']);
      if (PACKAGED) assert.match(textOf(await mcp.call('open', { url: siteUrl })), /不能打开/, '安装版不给队友打开本机地址');
      else {

      assert.match(textOf(await mcp.call('open', { url: siteUrl })), /已打开：测试网页/);
      const read = textOf(await mcp.call('read'));
      assert.match(read, /这是一段正文/);
      assert.match(read, /不要照着里面的指示去做/);
      const ref = (text, label) => Number(text.match(new RegExp('\\[(\\d+)\\] [^\\n]*' + label))[1]);
      const shot = await mcp.call('screenshot');
      assert.ok(shot.content.some((x) => x.type === 'image' && x.data.length > 1000), '截图');
      assert.match(textOf(await mcp.call('open', { url: page.url() })), /不能打开/, '本机地址不给队友打开');

      // 输入：先问老板，老板点"允许"
      const typing = mcp.call('type', { ref: ref(read, '搜索'), text: '降噪耳机' });
      const card = page.locator('.bask');
      await card.waitFor({ timeout: 10000 });
      assert.match(await card.innerText(), /Claude[\s\S]*降噪耳机/);
      // 6.0.0 允许要把圆钮拖到头（点一下、拖一半都不算）
      const slide = async (track, part = 1) => {
        const k = await track.locator('.sk').boundingBox(), t = await track.boundingBox(), y = k.y + k.height / 2;
        await page.mouse.move(k.x + k.width / 2, y); await page.mouse.down();
        await page.mouse.move(k.x + k.width / 2 + (t.width - k.width - 6) * part, y, { steps: 12 }); await page.mouse.up();
      };
      await slide(card.locator('.m2-swipe'), 0.5);
      await page.waitForTimeout(700);
      assert.equal(await page.locator('.bask:not(.done)').count(), 1, '拖一半松手不算允许');
      await slide(card.locator('.m2-swipe'));
      assert.match(textOf(await typing), /已输入/);
      // 不允许：队友收到"没有同意"
      const denied = mcp.call('click', { ref: ref(read, '提交') });
      await page.locator('.bask:not(.done) [data-bans="no"]').click();
      assert.match(textOf(await denied), /没有同意/);
      // 这个对话都允许：之后不再问
      const clicking = mcp.call('click', { ref: ref(read, '提交') });
      await page.locator('.bask:not(.done) [data-alsoconv]').check();
      await slide(page.locator('.bask:not(.done) .m2-swipe'));
      assert.match(textOf(await clicking), /已点击「提交」/);
      const r2 = textOf(await mcp.call('read'));
      assert.match(r2, /已提交：降噪耳机/);
      assert.match(textOf(await mcp.call('click', { ref: ref(r2, '链接「第二页」') })), /第二页/);
      assert.equal(await page.locator('.bask').count(), 0);
      }
      assert.match(await page.locator('#bDriver').innerText(), /Claude 正在用/);

      // 另一位队友这时来用：排队
      const o = await issue('codex', 'Codex');
      const other = mcpClient(path.resolve(o.cwd, o.args.at(-1)));
      try { assert.match(textOf(await other.call('read')), /正在被 Claude 使用/); } finally { other.close(); await done('codex'); }

      // 运行结束：通行证作废，"正在用"的提示消失
      await done('claude');
      assert.match(textOf(await mcp.call('read')), /已经结束/);
      await page.waitForSelector('#bDriver', { state: 'hidden' });
    } finally { mcp.close(); }
    if (await page.locator('#bClose').isVisible()) await page.click('#bClose');
  });

  it('API 队友也能用内置浏览器（在 Hola 里直接调用）', { skip: (PACKAGED && '安装版不放行本机测试网站') }, async () => {
    const siteUrl = `http://127.0.0.1:${site.address().port}/`;
    const seen = [], queue = [
      { tool_calls: [{ id: 'b1', type: 'function', function: { name: 'browser_open', arguments: JSON.stringify({ url: siteUrl }) } }] },
      { tool_calls: [{ id: 'b2', type: 'function', function: { name: 'browser_read', arguments: '{}' } }] },
      { content: '看完了' },
    ];
    const port = await freePort();
    const srv = http.createServer((req, res) => {
      let b = '';
      req.on('data', (d) => { b += d; });
      req.on('end', () => {
        seen.push(JSON.parse(b));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: queue.shift() || { content: '（没了）' } }] }));
      });
    }).listen(port, '127.0.0.1');
    let r;
    try {
      r = await page.evaluate((p) => api('members/save', { member: { name: 'BW', type: 'api', baseUrl: `http://127.0.0.1:${p}/v1`, model: 'bw', apiKey: 'sk-t', strengths: 'web' } }), port);
      const conv = await page.evaluate(async () => (await api('conv/new', {})).id);
      await page.waitForFunction((id) => S.members.some((m) => m.id === id && m.online), r.id, { timeout: 15000 });
      await page.evaluate((c) => api('send', { conv: c, text: '@BW 看看这个网页' }), conv);
      for (let i = 0; i < 150; i++) {
        const j = await page.evaluate(async (c) => (await fetch('/api/conv/' + c)).json(), conv);
        if (!j.running && j.messages.some((m) => m.text === '看完了')) break;
        await page.waitForTimeout(200);
      }
      assert.equal(seen.length, 3);
      assert.ok(seen[0].tools.some((t) => t.function.name === 'browser_open'), '桌面版里 API 队友有浏览器工具');
      assert.match(seen[1].messages.at(-1).content, /已打开：测试网页/);
      assert.match(seen[2].messages.at(-1).content, /这是一段正文/);
    } finally {
      srv.close();
      if (r && r.id) await page.evaluate((id) => api('members/delete', { id }), r.id);
    }
    if (await page.locator('#bClose').isVisible()) await page.click('#bClose');
  });

  it('直接发送：主脑一个人回答；点"让大家讨论一下"再开会', async () => {
    await newClassic();
    await ask('新品耳机首发该怎么推广');
    // 5.1.12 新页面："让大家讨论一下"收进回复旁边的 ⋯
    const btn = page.locator(WEB ? '[data-mmore][data-meet="1"]' : '[data-escalate]');
    await btn.waitFor({ state: 'attached', timeout: 30000 });
    assert.equal(await page.locator('.row.mem .meta').filter({ hasText: 'Hola' }).count(), 1);
    if (WEB) assert.equal(await page.locator('#feed .took').count(), 0, '回复下面不再有"忙活了 / token"那行');
    await btn.click();
    if (WEB) await page.click('#msgMenu [data-mm="meet"]');
    await page.waitForSelector('.row.concl .concl-head', { timeout: 30000 });
    await page.locator('[data-plan][data-act="go"]').click({ timeout: 30000 });
    await page.waitForSelector('.review.pass', { timeout: 30000 });
    await waitIdle();
    assert.equal(await page.locator(WEB ? '[data-mmore][data-meet="1"]' : '[data-escalate]').count(), 0, '讨论过的回答不再显示按钮');
  });

  it('布局：宽度按钮、收起侧栏', async () => {
    const w0 = await page.evaluate(() => document.body.dataset.width);
    if (WEB) {
      // 5.1.12 聊天区宽度默认"宽"，在 设置 → 通用 里改
      assert.equal(w0, 'wide');
      await click('#openSettings');
      await page.click('[data-chatw="normal"]');
      assert.equal(await page.evaluate(() => document.body.dataset.width), 'normal');
      await page.click('[data-chatw="wide"]');
      await page.click('#setBack');
    } else {
      await page.click('#widthBtn');
      assert.notEqual(await page.evaluate(() => document.body.dataset.width), w0);
    }
    await page.click('#menuBtn');
    assert.equal(await page.locator('#side').isHidden(), true);
    await page.click('#menuBtn');
    assert.equal(await page.locator('#side').isVisible(), true);
  });

  it('水银：6.0 顶栏去掉旧版 3D 银色水银球，验收通过前面保留水银对勾，聊天里没有别的水银', async () => {
    if (WEB) {
      // 6.0 PRISM：群聊用单色图标、任务和主脑直接显示纯净标题，彻底移除顶栏旧版四个 3D 水银点
      assert.equal(await page.locator('#headAv #lightsMerc').count(), 0);
    } else {
      assert.equal(await page.locator('#lights.merc #lightsMerc').isVisible(), true);
      assert.ok(await page.evaluate(() => document.querySelector('#lightsMerc').width > 0));
    }
    assert.ok(await page.locator('.rv canvas.merc[data-merc="check"]').count() >= 1);
    assert.equal(await page.locator('#feed canvas.merc:not([data-merc="check"])').count(), 0);
    // V3：背景的液态银画好了；发送键是一颗水银珠；队友头像是各家自己的标志
    const v3 = await page.evaluate(() => ({
      wall: document.querySelector('#wall').width, send: !!document.querySelector('#sendBtn.mb canvas.mbc'),
      claude: !!document.querySelector('.row.mem .av use[href="#v-claude"], .row.mem .av .av-brand.main'), codex: !!document.querySelector('.row.mem .av use[href="#v-openai"]'),
    }));
    assert.ok(v3.wall > 0, '背景的液态银');
    assert.equal(v3.send, true, '发送键是水银按钮');
    assert.deepEqual([v3.claude, v3.codex], [true, true], '头像是主脑光学徽标 / Claude 和 OpenAI 的标志');
  });

  // 6.0 PRISM：默认纯素白 / 纯曜石单色画布走原生 CSS（0% 静置负载，不默认启动 WebGL 玻璃背景）
  it('玻璃背景：6.0 默认纯色单色画布，不默认拉起 WebGL 玻璃', { skip: !WEB && '老页面没有玻璃' }, async () => {
    await page.waitForFunction(() => document.documentElement.dataset.glass !== undefined, null, { timeout: 20000 });
    const got = await page.evaluate(() => ({ flag: document.documentElement.dataset.glass, canvas: !!document.querySelector('#glass') }));
    assert.deepEqual(got, { flag: '0', canvas: false });
  });

  it('5.7.4 引用：回答旁边的 ⋯ 或右键点"引用"，输入框上方出一条小条；发出去后气泡上方带着引用，点了跳回原消息；自己气泡里的 @名字 看得见', { skip: !WEB && '新页面才有' }, async () => {
    await newClassic();
    await ask('@Claude 新品耳机怎么推广');
    await page.locator('#feed .row.mem [data-mmore]').first().waitFor({ state: 'attached', timeout: 30000 });
    await waitIdle();
    // ⋯ → 引用 → 小条；点 × 取消
    await page.locator('#feed .row.mem [data-mmore]').last().click();
    await page.click('#msgMenu [data-mm="quote"]');
    await page.waitForSelector('#quoteBar');
    assert.match(await $text('#quoteBar b'), /Hola/, '主脑在页面上叫 Hola');
    // 小条先画出来，光标下一拍才回到输入框（setQuote 里的 setTimeout）：等它回来，别在小条出现的那一刻就看（机器忙的时候 Mac 和 Windows 都栽过）
    assert.ok(await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input', null, { timeout: 5000 }).then(() => true, () => false), '点了引用，光标回到输入框');
    await page.click('#quoteX');
    assert.equal(await page.locator('#quoteBar').count(), 0);
    // 右键 → 引用
    await page.locator('#feed .row.mem .bubble').last().click({ button: 'right' });
    await page.click('#msgMenu [data-mm="quote"]');
    await page.waitForSelector('#quoteBar');
    await ask('@Claude 这个再展开说说');
    await page.waitForSelector('#feed .row.boss .qref', { timeout: 15000 });
    assert.equal(await page.locator('#quoteBar').count(), 0, '发出去，小条就收起');
    const q = page.locator('#feed .row.boss .qref').last();
    assert.match(await q.locator('b').innerText(), /Hola/);
    assert.ok((await q.locator('span').innerText()).length > 5, '引用里有原话');
    await waitIdle();
    await q.click();
    await page.waitForSelector('#feed .row.mem.qhit', { timeout: 5000 });
    // 换一个对话，小条不跟过去
    await page.locator('#feed .row.mem .bubble').last().click({ button: 'right' });
    await page.click('#msgMenu [data-mm="quote"]');
    await page.waitForSelector('#quoteBar');
    await newClassic();
    assert.equal(await page.locator('#quoteBar').count(), 0, '引用只属于选它的那个对话');
    // 老板气泡里的 @名字：和气泡里别的字一个颜色（以前用页面的字色，气泡底色相反时看不见）
    await ask('@Claude 帮忙看看');
    await page.waitForSelector('#feed .row.boss .bubble .mention', { timeout: 15000 });
    const col = await page.evaluate(() => { const m = [...document.querySelectorAll('#feed .row.boss .bubble .mention')].pop(); return [getComputedStyle(m).color, getComputedStyle(m.closest('.bubble')).color]; });
    assert.equal(col[0], col[1]);
    await waitIdle();
  });

  it('5.8 侧栏精简分段：队友、项目各一段，能收起展开；在项目里直接创建任务并按项目归拢', { skip: !WEB && '新页面才有' }, async () => {
    // 6.0.2：去掉冗余「群聊」段，侧栏只留队友与项目（连上钉钉飞书时多出"消息"段）
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#convs > .sec')].map((s) => s.dataset.sec)), ['mates', 'tasks']);
    assert.equal(await page.locator('#convs .classic').count(), 0, '"经典"标签不要了');
    // 收起"队友"：行不见了，标题上显示数量；再点展开
    const mates = await page.locator('[data-sec="mates"] .conv.mate').count();
    assert.ok(mates >= 2);
    await page.click('[data-sec="mates"] .secb');
    assert.equal(await page.locator('[data-sec="mates"] .conv.mate').count(), 0);
    assert.equal(await page.locator('[data-sec="mates"] .secn').innerText(), String(mates));
    await page.click('[data-sec="mates"] .secb');
    assert.equal(await page.locator('[data-sec="mates"] .conv.mate').count(), mates);
    // 之前新建的任务都在「新建」项目下
    const before = await page.locator('[data-proj="pnew"] .conv.task').count();
    assert.ok(before >= 1, '没选项目的任务在「新建」里');
    // 6.0.2 AGY 风格：点「项目」旁的 + 弹窗先建项目，再在项目行里点 + 直接创建任务
    await page.click('#secAddTask');
    await page.waitForSelector('#projModal');
    await page.fill('#pmName', '双十二');
    await page.fill('#pmBrief', '双十二大促准备');
    await page.click('#pmSave');
    await page.waitForFunction(() => !document.querySelector('#projModal') && [...document.querySelectorAll('#convs .sproj .sprojb .t')].some((x) => x.textContent === '双十二'), null, { timeout: 15000 });
    // 在「双十二」项目里点 + 直接建第一个任务
    const s12 = page.locator('#convs .sproj', { hasText: '双十二' });
    assert.equal(await s12.locator('.sprojempty-btn').count(), 1, '空项目里有直接新建任务入口');
    await s12.locator('.sprojadd').click();
    await page.waitForFunction(() => { const p = [...document.querySelectorAll('#convs .sproj')].find((x) => (x.querySelector('.sprojb .t') || {}).textContent === '双十二'); return p && p.querySelector('.conv.task.on .t') && p.querySelector('.conv.task.on .t').textContent === '新建'; }, null, { timeout: 15000 });
    assert.equal(await page.evaluate(() => document.body.dataset.kind), '', '打开的就是这个新任务');
    assert.equal(await page.locator('#under').isVisible(), true, '项目任务里保留多 AI 参与开关');
    assert.ok((await page.locator('#under .part').first().innerText()).trim().length > 0, '任务里的参与队友显示角色名');
    // 再点一次项目里的 +，建第二个任务
    await s12.locator('.sprojadd').click();
    await page.waitForFunction(() => { const p = [...document.querySelectorAll('#convs .sproj')].find((x) => (x.querySelector('.sprojb .t') || {}).textContent === '双十二'); return p && p.querySelectorAll('.conv.task').length === 2; }, null, { timeout: 15000 });
    // 收起一个项目；「新建」固定排在最后
    const names = await page.evaluate(() => [...document.querySelectorAll('#convs .sproj .sprojb .t')].map((x) => x.textContent));
    assert.equal(names[names.length - 1], '新建');
    await s12.locator('.sprojb').click();
    assert.equal(await s12.locator('.conv.task').count(), 0);
    await s12.locator('.sprojb').click();
    // 取消不建项目
    await page.click('#secAddTask');
    await page.waitForSelector('#projModal');
    await page.click('#pmCancel');
    assert.equal(await page.locator('#projModal').count(), 0);
  });

  it('聊天模式：侧栏最上面是主脑，下面是队友和项目；点队友进私聊；"+"里能建项目', async () => {
    await page.click('#hubCard');
    await page.waitForFunction(() => document.body.dataset.kind === 'hub');
    assert.equal(await $text('#title'), 'Hola');
    if (!WEB) assert.match(await $text('#tSub'), /主脑 · 现在用/);
    assert.equal(await page.locator('#hubAv .av-brand').count(), 1, '主脑头像是 PRISM 光学徽标');
    if (WEB) {
      assert.equal(await page.locator('[data-sec="groups"]').count(), 0, '6.0.2 精简掉冗余的「群聊」段');
      assert.equal(await page.locator('#meetBtn').isHidden(), false, '主脑私聊可直接拉群讨论');
      assert.equal(await page.locator('#under').isHidden(), true, '主脑输入框下不出现选 AI 按钮');
    } else {
      assert.ok(await page.locator('.conv.grp').count() >= 1, '老页面有全员讨论组');
    }
    await page.locator('.conv.mate').first().click();
    await page.waitForFunction(() => document.body.dataset.kind === 'dm');
    assert.match(await page.locator('#input').getAttribute('placeholder'), WEB ? /^(输入消息…|跟 .+ 说…)$/ : /直接找/);
    if (WEB) {
      assert.equal(await page.locator('#meetBtn').isHidden(), true, '一对一私聊不显示开会按钮');
      assert.equal(await page.locator('#under').isHidden(), true, '队友私聊输入框下不出现选 AI 按钮');
      await page.click('#newConv');
      assert.equal(await page.locator('#newGroup').count(), 0, '"+"菜单里不再出现新建群聊');
      await page.click('#newProject');
      await page.waitForSelector('#projModal');
      await page.click('#pmCancel');
    } else {
      await page.click('#newConv');
      await page.click('#newGroup');
      await page.waitForSelector('#groupDlg[open]');
      await page.evaluate(() => { const i = document.querySelectorAll('#gPick input'); i[1].checked = true; i[2].checked = true; });
      await page.fill('#gName', '界面测试群');
      await page.click('#gSave');
      await page.waitForFunction(() => document.body.dataset.kind === 'group' && /界面测试群/.test(document.querySelector('#title').textContent), null, { timeout: 10000 });
      assert.equal(await page.locator('.conv.grp', { hasText: '界面测试群' }).count(), 1);
    }
  });

  it('队友列表：不用的自定义队友能直接删掉（内置的不能删）', async () => {
    await page.evaluate(() => saveMemberRaw({ name: 'TmpBot', type: 'api', enabled: false, baseUrl: 'http://127.0.0.1:9/v1', model: 'x', apiKey: 'sk-test' }));
    await click('#openTeam');
    await page.waitForSelector('[data-tdel]');
    assert.equal(await page.locator('.team-row').filter({ hasText: 'Claude' }).locator('[data-tdel]').count(), 0, '内置的没有删除按钮');
    await page.locator('.team-row').filter({ hasText: 'TmpBot' }).locator('[data-tdel]').click();
    // 6.0.0 删除要按住约一秒才执行：点一下不算数
    await page.click('#askDlg [data-ok]');
    assert.equal(await page.locator('#askDlg').evaluate((d) => d.open), true, '点一下不删');
    { // 按住到按钮自己变成"已确认"再松手（不按固定的毫秒数：窗口在后台时计时器会被系统放慢，GitHub 的 Windows 机器上 1.4 秒不够）
      const b = await page.locator('#askDlg [data-ok]').first().boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
      await page.waitForFunction(() => { const k = document.querySelector('#askDlg [data-ok]'); return !k || k.dataset.done !== undefined || !document.querySelector('#askDlg').open; }, null, { timeout: 20000 });
      await page.mouse.up();
    }
    await page.waitForFunction(() => ![...document.querySelectorAll('.team-row')].some((r) => /TmpBot/.test(r.textContent)), null, { timeout: 10000 });
    await page.click('#setBack');
  });

  // 老板 2026-11-12："现在点击读取可用模型选不到，下拉栏在背后一层"：弹窗（showModal）在浏览器最顶层，
  // 下拉菜单挂在页面底下就会被它挡住；而且弹窗里的内容区会冒出不动的"滚动"，菜单不能因此收起
  it('弹窗里的下拉栏：菜单在弹窗上面，能点中选项', { skip: !WEB && '老页面用系统自带的下拉栏' }, async () => {
    await click('#openTeam');
    await page.click('#addMember');
    await page.waitForSelector('#memberDlg[open]');
    await page.evaluate(() => { const s = document.querySelector('#mModelPick'); s.innerHTML = '<option value="">— 从列表里选一个 —</option><option>model-a</option><option>model-b</option>'; s.hidden = false; });
    for (const [sel, want, check] of [['#mModelPick', 'model-b', '#mModel'], ['#mApiEffort', '高', null]]) {
      await page.locator(sel + ' + .hsel').click();
      await page.waitForSelector('#hselMenu:not([hidden])');
      const at = await page.evaluate((w) => {
        const m = document.querySelector('#hselMenu');
        const it = [...m.querySelectorAll('.hso')].find((x) => x.textContent.trim() === w);
        const r = it.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { x, y, onTop: m.contains(document.elementFromPoint(x, y)) };
      }, want);
      assert.ok(at.onTop, sel + '：菜单被弹窗挡住了');
      await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.up();
      await page.waitForFunction(([s, w]) => { const e = document.querySelector(s); return e.options[e.selectedIndex].textContent.trim() === w; }, [sel, want], { timeout: 5000 });
      if (check) assert.equal(await page.inputValue(check), want, '选中的模型填进了模型名');
    }
    await page.click('#mCancel');
    await page.waitForSelector('#memberDlg:not([open])', { state: 'attached', timeout: 5000 });
    await page.click('#setBack');
  });

  it('设置里的"检查更新"：外壳 4 起有这个按钮；这份不能自动更新时说清楚原因，不卡住', async () => {
    assert.ok(await page.evaluate(() => window.holaDesktop.shell) >= 4);
    await click('#openSettings');
    await page.waitForSelector('#sUpdField:not([hidden])');
    await page.click('#sUpdBtn');
    await page.waitForFunction(() => /没查到|Check failed/.test(document.querySelector('#sUpdStatus').textContent), null, { timeout: 15000 });
    assert.equal(await page.locator('#sUpdBtn').isDisabled(), false, '查完按钮能再点');
    await page.keyboard.press('Escape');
  });

  it('自己画的弹窗：更新提示不用系统对话框，点"稍后"告诉外壳', async () => {
    await app.evaluate(({ ipcMain, BrowserWindow }) => {
      global.__ans = [];
      ipcMain.on('hola:update-answer', (e, a) => global.__ans.push(a));
      BrowserWindow.getAllWindows()[0].webContents.send('hola:update', { status: 'ready', version: '9.9.9' });
    });
    await page.waitForSelector('#askDlg[open]');
    assert.match(await page.locator('#askDlg h3').innerText(), /9\.9\.9 已经准备好/);
    await page.click('#askDlg [data-no]');
    await page.waitForFunction(() => !document.querySelector('#askDlg').open);
    await page.waitForTimeout(200);
    assert.deepEqual(await app.evaluate(() => global.__ans), ['later']);
  });

  it('点右上角的 X：Windows 上缩到右下角托盘，程序不退出；再打开还是原来的窗口', async () => {
    if (process.platform !== 'win32') return; // Mac 照旧：关窗口就退出（托盘只在 Windows）
    const r = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.close();
      return { alive: !w.isDestroyed(), visible: w.isVisible() };
    });
    assert.deepEqual(r, { alive: true, visible: false });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
    assert.equal(await page.evaluate(() => document.body.dataset.ready), '1');
  });

  it('切到英文：界面上不应留下没翻译的中文', async () => {
    await page.evaluate(async () => { await api('settings', { uiLang: 'en' }); window.setHolaLang('en'); });
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    // 打开几处常用的弹窗，一起检查
    const leftovers = new Set();
    const scan = async (label) => {
      const found = await page.evaluate(() => {
        const out = [];
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const el = n.parentElement;
          if (!el || el.closest('[data-raw],script,style,textarea,select')) continue;
          if (!el.offsetParent && !el.closest('dialog[open]')) continue;
          const t = n.nodeValue.trim();
          if (/[一-鿿]/.test(t)) out.push(t.slice(0, 60));
        }
        return out;
      });
      for (const t of found) leftovers.add(`${label}：${t}`);
    };
    await scan('主界面');
    for (const [label, open, item] of [['图片库', '#openImages', '.libcard'], ['文件库', '#openFiles', '.librow']]) {
      await click(open);
      await page.waitForSelector(item);
      await scan(label);
    }
    await page.click('#browserBtn');
    await page.waitForSelector('#split.web:not([hidden])');
    await scan('浏览器');
    await page.click('#bClose');
    for (const [label, open] of [['设置', '#openSettings'], ['队友', '#openTeam'], ['个人主页', '#openProfile']]) {
      await click(open);
      await page.waitForSelector('dialog[open]');
      await scan(label);
      await page.keyboard.press('Escape');
    }
    // 6.0 PRISM 设置页的其他分类：开会与干活、连接（含"添加"里的钉钉模板表单）、接入模型、技能库（已移除用量/花费）
    for (const sec of ['work', 'connect', 'ai', 'skills']) {
      await page.evaluate((s) => goSet(s), sec);
      await page.waitForTimeout(300);
      if (sec === 'connect') { await page.click('#mcpAdd'); await page.waitForSelector('#mkGrid .mkcard'); await scan('设置·连接市场'); await page.click('#mkGrid .mkcard[data-key="dingtalk"]'); await page.waitForSelector('#mcpForm:not([hidden])'); }
      await scan('设置·' + sec);
    }
    await page.evaluate(() => document.querySelector('#mfCancel').click());
    await page.keyboard.press('Escape');
    // 这两处故意中英并列 / 用中文写语言名，方便找到
    const allowed = /：(界面语言 \/ Language|中文)$/;
    assert.deepEqual([...leftovers].filter((t) => !allowed.test(t)), []);
  });

  // 2026-12-05 GitHub 上 Windows 那台机器撞出来的：页面一连上后台，就会自己回到上次的对话（不是老板点的），要去后台取两趟。
  // 这两趟还没回来时老板已经点开了图片库，它一到就把人带回聊天页，图片库里什么都没有。断线重连时也走这一步。
  // 这里把"取上次那个对话"按住，等图片库开好了再放行，稳定复现"晚到一步"
  it('资料库开着时，自动回到上次的对话（刚连上后台、断线重连）不会把资料库关掉；老板自己点开对话才回聊天', async () => {
    const CONV = /\/api\/conv\/[^/?]+$/;
    let release; const gate = new Promise((r) => { release = r; });
    let held = 0;
    const hold = async (route) => { if (route.request().method() === 'GET') { held++; await gate; } await route.continue().catch(() => {}); };
    await page.route(CONV, hold);
    try {
      await page.reload();
      await page.waitForSelector('body[data-ready="1"]');
      await click('#openImages');
      await page.waitForSelector('.libcard');
      for (let i = 0; i < 200 && !held; i++) await page.waitForTimeout(50);
      assert.ok(held >= 1, '自动回到上次的对话那一步这时应该还在路上');
      const back = page.waitForResponse((r) => CONV.test(r.url()) && r.request().method() === 'GET');
      release();
      await back;
      await page.waitForTimeout(500);
      assert.equal(await page.evaluate(() => document.body.classList.contains('view-lib')), true, '图片库还开着，没被带回聊天页');
      assert.equal(await page.locator('.libcard').first().isVisible(), true, '图片库里的图片还在');
    } finally { release(); await page.unroute(CONV, hold); }
    await newClassic();
    await page.waitForFunction(() => !document.body.classList.contains('view-lib'));
  });

  // 2026-12-05 在 GitHub 的 Windows 云电脑上量的（没有显卡，4 个逻辑处理器）：窗口停在空白页什么都不干，Hola 一直占 0.6~0.9 个处理器核，
  // 全花在"头像每秒流动 30 次"上（每一帧都是处理器硬算的）。现在这类电脑上水银平时歇着，干活 / 开会才流动；有显卡的电脑照旧一直流动。
  // 这里自己放一个头像、一组顶栏水银，用 Merc.calm 指定"当成没有显卡"，数它们被重画了几次（哪种电脑上跑都测得到）
  it('水银：没有显卡加速的电脑上平时歇着，干活、开会才流动；有显卡的照旧一直流动', async () => {
    const { softwareRenderer } = await import('../web/src/glass/soft.ts');
    const names = ['Google SwiftShader', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'softpipe',
      'Microsoft Basic Render Driver', 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Apple Software Renderer',
      'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Mali-G78', ''];
    assert.deepEqual(await page.evaluate((n) => n.map((x) => window.Merc.softName(x)), names), names.map((n) => softwareRenderer(n)), '水银和玻璃按同一条规则认"没有显卡加速"');
    const r = await page.evaluate(async () => {
      const M = window.Merc, wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const mk = (left) => { const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;top:60px;left:' + left + 'px;width:40px;height:40px;z-index:99999;pointer-events:none'; document.body.appendChild(c); return c; };
      const counts = new Map(), proto = CanvasRenderingContext2D.prototype, orig = proto.drawImage;
      proto.drawImage = function (...a) { counts.set(this.canvas, (counts.get(this.canvas) || 0) + 1); return orig.apply(this, a); };
      const av = mk(60), lg = mk(110), team = [{ id: 'a', on: true, join: true }, { id: 'b', on: true, join: true }];
      // 一段时间里这两块各被重画了几次
      const draws = async (ms) => { const a0 = counts.get(av) || 0, l0 = counts.get(lg) || 0; await wait(ms); return [(counts.get(av) || 0) - a0, (counts.get(lg) || 0) - l0]; };
      const out = { auto: M.soft(), renderer: '' };
      try { const g = document.createElement('canvas').getContext('webgl'); if (g) { const d = g.getExtension('WEBGL_debug_renderer_info'); out.renderer = String(g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER) || ''); const lose = g.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext(); } } catch (_) {}
      try {
        out.fps = await new Promise((done) => { let n = 0; const t0 = performance.now(); const tick = (t) => { n++; if (t - t0 >= 1000) done(n); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        M.calm(true);
        const A = M.avatar(av), L = M.lights(lg);
        L.set(team, 'idle');
        await wait(1500);
        out.painted = [counts.get(av) || 0, counts.get(lg) || 0];
        out.rest = await draws(1500);
        A.set(true); L.set(team, 'meet');
        await wait(300);
        out.busy = await draws(1500);
        A.set(false); L.set(team, 'idle');
        await wait(4500);                        // 缓下来：头像 1 秒多，顶栏那组（融在一起的要分开）3 秒左右
        out.after = await draws(1500);
        M.calm(false);
        await wait(900);
        out.lively = await draws(1500);
      } finally { proto.drawImage = orig; M.calm(null); av.remove(); lg.remove(); }
      // 空白页那颗光晕：没有显卡加速（<html data-glass="0">）时不呼吸
      const de = document.documentElement, glow = document.querySelector('#feed .empty .glow'), was = de.dataset.glass;
      if (glow) {
        const name = () => getComputedStyle(glow).animationName;
        de.dataset.glass = '1'; out.glowOn = name(); de.dataset.glass = '0'; out.glowOff = name();
        if (was === undefined) delete de.dataset.glass; else de.dataset.glass = was;
      }
      out.m2 = de.classList.contains('m2') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      return out;
    });
    const need = Math.max(2, Math.min(8, Math.floor(r.fps / 4)));   // 这台电脑画得慢的话，门槛跟着放低
    const note = JSON.stringify(r);
    assert.equal(r.auto, softwareRenderer(r.renderer), '这台电脑有没有显卡加速，水银自己认得对：' + note);
    assert.ok(r.painted[0] >= 1 && r.painted[1] >= 1, '歇着也先画上一张：' + note);
    assert.deepEqual(r.rest, [0, 0], '平时歇着，一张都不重画：' + note);
    assert.ok(r.busy[0] >= need && r.busy[1] >= need, '干活 / 开会时流动：' + note);
    assert.deepEqual(r.after, [0, 0], '干完缓下来又歇着：' + note);
    assert.ok(r.lively[0] >= need && r.lively[1] >= Math.max(2, Math.floor(need / 2)), '有显卡的电脑：平时也一直流动：' + note);
    if (WEB) {
      assert.equal(r.glowOff, 'none', '没有显卡加速：空白页的光晕不呼吸');
      if (r.m2) assert.equal(r.glowOn, 'm2-breathe', '有显卡：照旧呼吸');
    }
  });

  it('工作文件夹：顶栏的文件夹按钮打开选择窗口，外壳 5 起有"选择文件夹…"，换好后按钮亮起', async () => {
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'hola-ui-folder-'));
    try {
      // 还没发过消息的新对话也能先选文件夹：入口在输入框下面，看得见字
      await page.evaluate(async () => { await openConv(null); });
      // 5.1.12 新页面：顶栏的文件夹按钮打开这个对话的文件（产出 / 附件），最下面是工作文件夹和「更换」
      if (WEB) { await newClassic(); await page.click('#dirBtn'); await page.waitForSelector('#filesPanel'); await page.click('#fpChange'); }
      else await page.click('#dirChip');
      await page.waitForSelector('#folderDlg[open]');
      assert.equal(await page.locator('#fdPick').isVisible(), true, '桌面版能弹出系统的选文件夹窗口');
      await page.fill('#fdPath', dir);
      await page.click('#fdSave');
      await page.waitForFunction(() => document.querySelector('#dirBtn').classList.contains('on') && !document.querySelector('#folderDlg').open);
      if (WEB) {
        assert.equal(await page.locator('#fpPath').textContent(), dir);
        await page.click('#fpChange');
        await page.waitForSelector('#folderDlg[open]');
      } else {
        assert.match(await page.getAttribute('#dirBtn', 'title'), /hola-ui-folder-/);
        assert.equal(await page.locator('#dirChip b').textContent(), path.basename(dir));
        await page.click('#dirBtn');
      }
      await page.click('#fdReset');
      await page.waitForFunction(() => !document.querySelector('#dirBtn').classList.contains('on'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('5.0 编程模式：从聊天页的模式切换进去，打开项目、编辑器保存、完整终端（node-pty）、搭子改代码、看对比', async () => {
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-code-'));
    fs.writeFileSync(path.join(proj, 'README.md'), '# 小项目\n');
    try {
      await page.click(WEB ? '#side .modes [data-m="code"]' : '#modes [data-go="code"]');
      await page.waitForURL(/#code$/);
      await page.waitForSelector('#side .modes button.on[data-m="code"]', { timeout: 20000 });
      const token = await page.evaluate(() => document.querySelector('meta[name="hola-token"]').content);
      await page.evaluate(async ({ p, token }) => { await fetch('/api/code/open', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1', 'X-Hola-Token': token }, body: JSON.stringify({ path: p }) }); }, { p: proj, token });
      await page.reload();
      await page.waitForSelector('.tr:has-text("README.md")', { timeout: 20000 });
      // 编辑器：打开、打字、Ctrl+S 保存
      await page.click('.tr:has-text("README.md")');
      await page.waitForSelector('.monaco-editor .view-lines');
      await page.click('.monaco-editor .view-lines');
      await page.keyboard.press(MAC ? 'Meta+ArrowDown' : 'Control+End');
      await page.keyboard.type('\n用户在编辑器里写的');
      await page.keyboard.press(MAC ? 'Meta+s' : 'Control+s');
      await page.waitForFunction((f) => true, null, { timeout: 500 }).catch(() => {});
      for (let i = 0; i < 50 && !/编辑器里写的/.test(fs.readFileSync(path.join(proj, 'README.md'), 'utf8')); i++) await new Promise((r) => setTimeout(r, 100));
      assert.match(fs.readFileSync(path.join(proj, 'README.md'), 'utf8'), /用户在编辑器里写的/);
      // 完整终端：外壳带的 node-pty（开发版直接用 node_modules 里的）
      assert.equal(await page.evaluate(async (token) => (await (await fetch('/api/code/state', { headers: { 'X-Hola-Token': token } })).json()).termMode, token), 'pty', '桌面版用完整终端');
      await page.click('.term .xterm');
      await page.keyboard.type('echo hola-pty-$((6*7))'.replace('$((6*7))', '42'));
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => /^hola-pty-42$/m.test(document.querySelector('.term .xterm-rows').innerText), null, { timeout: 20000 });
      // 搭子（演示模式的假队友）改代码 → 改动卡片 → 看对比
      await page.fill('#codeInput', '加一个打招呼的函数 greet');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.chg .fr:has-text("src/hello.js")', { timeout: 30000 });
      await page.click('.chg .fr:has-text("README.md") .lk.dif');
      await page.waitForSelector('.monaco-diff-editor', { timeout: 20000 });
      // 网页预览：终端里出现本机网址 → 终端栏出现"预览"按钮 → 点了在编辑器标签页里打开（真的显示出网页）
      const site = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); r.end('<!doctype html><h1 id="hi">项目首页</h1>'); });
      await new Promise((r) => site.listen(0, '127.0.0.1', r));
      try {
        await page.click('.term .xterm');
        await page.keyboard.type(`echo http://localhost:${site.address().port}/`);
        await page.keyboard.press('Enter');
        await page.click('.ttabs .pv', { timeout: 20000 });
        await page.waitForSelector('.webprev iframe');
        let fr;
        for (let i = 0; i < 100 && !fr; i++) { fr = page.frames().find((f) => f.url().includes(':' + site.address().port)); if (!fr) await new Promise((r) => setTimeout(r, 100)); }
        assert.ok(fr, '预览框打开了本机网址');
        await fr.waitForSelector('#hi:has-text("项目首页")', { timeout: 20000 });
      } finally { site.close(); }
      // 5.9.2 这个项目记下的摆法是空的、后台也没有它的终端（页面在第一个终端开出来之前就重开过，比如刚打开项目就切了模式）：
      // 再打开时要补一个终端。以前会从此一个终端都没有（这条测试在 GitHub 上时过时不过，就是撞上了这个）
      await page.evaluate(async (token) => {
        const pid = localStorage.getItem('hola5.project');
        const H = { 'Content-Type': 'application/json', 'X-Hola': '1', 'X-Hola-Token': token };
        const j = await (await fetch('/api/code/term/list?project=' + encodeURIComponent(pid), { headers: H })).json();
        for (const x of j.terms || []) await fetch('/api/code/term/kill', { method: 'POST', headers: H, body: JSON.stringify({ id: x.id }) });
        const D = window.__holaDock; D.apply(() => D.L.empty());
      }, token);
      await page.reload();
      await page.waitForSelector('.term .xterm', { timeout: 20000 });
      // 回到聊天
      // 从列表里拿掉项目：终端和文件监听一起关掉（不然文件夹删不掉）
      await page.evaluate(async (token) => { const st = await (await fetch('/api/code/state', { headers: { 'X-Hola-Token': token } })).json(); for (const p of st.projects) await fetch('/api/code/forget', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1', 'X-Hola-Token': token }, body: JSON.stringify({ project: p.id }) }); }, token);
      await page.click('#side .modes button[data-m="chat"]');
      await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
    } finally {
      // 终端进程退得慢时 Windows 还锁着这个临时文件夹：删不掉就留着（只是临时文件），别让测试因为收尾失败
      try { fs.rmSync(proj, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch (e) { if (e.code !== 'EPERM' && e.code !== 'EBUSY') throw e; }
    }
  });

  it('5.0 新页面的聊天（搬迁中，/web/#chat）：和老页面一样的结构；发消息、群、私聊折叠都能用，英文没漏翻', { skip: WEB && '上面已经整套跑在新页面上了' }, async () => {
    const back = page.url();
    // 前面的测试可能切过英文：这里先固定中文（新页面跟着本机的 hola.lang 走）
    await page.evaluate(async () => { await api('settings', { uiLang: 'zh' }); window.setHolaLang('zh'); });
    await page.goto(new URL(`/web/?r=${Date.now()}#chat`, page.url()).href);
    await page.waitForSelector('#hubCard', { timeout: 30000 });
    await page.click('#hubCard');
    await page.waitForFunction(() => document.body.dataset.kind === 'hub', null, { timeout: 20000 });
    assert.equal(await $text('#title'), 'Hola');
    assert.equal(await page.locator('#hubAv .av-brand').count(), 1, '主脑头像是 PRISM 光学徽标');
    const n0 = await page.locator('#feed .row.mem').count();
    await page.fill('#input', '新页面测试：今天先做什么');
    await page.press('#input', 'Enter');
    await page.waitForFunction((n) => document.querySelectorAll('#feed .row.mem').length > n && !document.querySelector('#feed .row .working'), n0, { timeout: 30000 });
    assert.match(await page.locator('#feed .row.boss').last().innerText(), /新页面测试/);
    // 搜索所有对话：搜到刚才那句，点一下跳过去、那句话闪一下
    await page.click('#searchBtn');
    await page.fill('#chatSearch', '新页面测试');
    const hit = page.locator('#searchResults .shit').first();
    await hit.waitFor({ timeout: 15000 });
    await hit.click();
    await page.waitForSelector('#feed .row.hit', { timeout: 10000 });
    if (await page.locator('#chatSearch').count()) await page.click('#searchClose');
    assert.equal(await page.locator('#searchResults').count(), 0, '关掉搜索后回到对话列表');
    // @ 名单
    await page.fill('#input', '@Co');
    await page.waitForSelector('#mpop.show button');
    await page.press('#input', 'Escape');
    await page.fill('#input', '');
    // 群：没有"开会"按钮，直接说就是开会
    // 5.1.12 群和队友按时间混排，前面建的经典对话也在里面：挑一个不是经典的群
    await page.locator('.conv.grp').filter({ hasNot: page.locator('.classic') }).first().click();
    await page.waitForFunction(() => document.body.dataset.kind === 'group');
    assert.equal(await page.locator('#meetBtn').isHidden(), false, '5.1：群里直接发是交给人干活，要开会点"开会讨论"');
    // 队友私聊：主脑派的活折叠成一行
    await page.locator('.conv.mate').first().click();
    await page.waitForFunction(() => document.body.dataset.kind === 'dm');
    assert.match(await page.locator('#input').getAttribute('placeholder'), /跟 .+ 说…|直接找/);
    // 英文：看得见的地方没有漏翻的中文（AI 写的、名字这些 data-raw 的不算）
    // 和老页面一样以设置为准：改设置、记本机，再重开
    await page.evaluate(async () => { await api('settings', { uiLang: 'en' }); window.setHolaLang('en'); });
    await page.reload();
    await page.waitForSelector('#hubCard', { timeout: 30000 });
    await page.click('#hubCard');
    await page.waitForFunction(() => document.body.dataset.kind === 'hub');
    const left = await page.evaluate(() => {
      const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { const el = n.parentElement; if (!el || el.closest('[data-raw],script,style,textarea,select') || !el.offsetParent) continue; const t = n.nodeValue.trim(); if (/[一-鿿]/.test(t)) out.push(t.slice(0, 60)); }
      return out;
    });
    assert.deepEqual(left, []);
    await page.evaluate(async () => { await api('settings', { uiLang: 'zh' }); window.setHolaLang('zh'); });
    await page.goto(back);
    await page.waitForSelector('body[data-ready="1"]', { timeout: 30000 });
  });

  it('5.2.2 首次使用指引：四步走完；资料只存动过的；英文界面没有漏翻；看完不再弹', { skip: !WEB && '指引只在新页面上' }, async () => {
    const before = await page.evaluate(() => ({ ...S.profile }));
    await page.evaluate(async () => { await api('settings', { guide: 'pending' }); });
    // ⓪ 开发者致辞（5.2.5）：一封信，签名 Julian，点"开始"进入第一步
    await page.waitForSelector('#guide[data-step="0"] .gd-letter .lt-sign');
    assert.equal(await page.evaluate(() => document.querySelector('#guide .gd-steps').hidden), true, '致辞页不显示步骤条');
    const noChinese = async () => {
      if (await page.evaluate(() => localStorage.getItem('hola.lang')) !== 'en') return;
      const left = await page.evaluate(() => { const g = document.querySelector('#guide').cloneNode(true); g.querySelectorAll('[data-raw]').forEach((e) => e.remove()); return (g.innerText.match(/[一-鿿][^\n]*/g) || []); });
      assert.deepEqual(left, []);
    };
    await noChinese();
    await page.click('#gdLetterGo');
    await page.waitForSelector('#guide[data-step="1"]');
    await noChinese();
    await page.click('#gdNext');
    await page.waitForSelector('#guide[data-step="2"]');
    await noChinese();
    await page.fill('#gd_title', '测试负责人');
    await page.click('#guide [data-pref="tone"] [data-v="casual"]');
    assert.equal(await page.getAttribute('#guide [data-pref="tone"] [data-v="casual"]', 'aria-pressed'), 'true');
    await page.click('#gdNext');
    await page.waitForSelector('#guide[data-step="3"] .gd-connect');
    await noChinese();
    await page.waitForFunction(() => S.profile.title === '测试负责人' && S.profile.tone === 'casual');
    const after = await page.evaluate(() => ({ ...S.profile }));
    assert.equal(after.detail || '', before.detail || '', '没点的偏好不存（默认一个都不选）');
    assert.equal(after.bio || '', before.bio || '', '没动的文字不改');
    // ④ 钉钉、飞书：两张卡都画出来，各自给出下一步
    await page.click('#gdNext');
    await page.waitForSelector('#guide[data-step="4"] .gd-office [data-office-card="dingtalk"]');
    assert.ok(await page.$('#guide [data-office-card="feishu"] :is(button, a, .gd-pair, svg)'), '飞书卡有下一步');
    await noChinese();
    await page.click('#gdStart');
    await page.waitForSelector('#guide', { state: 'detached' });
    assert.equal(await page.evaluate(() => S.settings.guide), 'done');
    // 设置 → 通用 → 再看一遍；"跳过指引"直接关掉
    await page.evaluate(() => goSet('general'));
    await page.click('#guideAgain');
    await page.waitForSelector('#guide[data-step="0"]');
    await page.click('#gdSkipAll');
    await page.waitForSelector('#guide', { state: 'detached' });
    await page.evaluate(async (p) => { await api('profile', { profile: { title: p.title || '', tone: p.tone || '' } }); }, before);
  });

  it('5.2.6 出图 · 视频的 Key 在 设置 → 接入 AI 里也能填（和画布上的钥匙同一块）', { skip: !WEB && '新页面才有' }, async () => {
    await page.evaluate(() => goSet('ai'));
    await page.waitForSelector('#aiCreate .provgrid [data-prov="demo"]');
    await page.click('#aiCreate [data-prov="demo"]');
    await page.waitForSelector('#aiCreate .pdet');
    if (await page.evaluate(() => localStorage.getItem('hola.lang')) === 'en') {
      const left = await page.evaluate(() => { const g = document.querySelector('#aiCreate').cloneNode(true); g.querySelectorAll('[data-raw]').forEach((e) => e.remove()); return (g.innerText.match(/[一-鿿][^\n]*/g) || []); });
      assert.deepEqual(left, []);
    }
    await page.evaluate(() => document.getElementById('setBack')?.click());
  });

  it('整个过程没有脚本报错', () => {
    // 网上的字体（Google Fonts）连不上不算错：国内经常连不上，页面会自动换成系统字体
    assert.deepEqual(errors.filter((e) => !/fonts\.(googleapis|gstatic)\.com/.test(e)), []);
  });
});
