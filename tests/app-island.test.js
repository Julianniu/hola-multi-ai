// 独立原生桌面灵动岛（外壳 10）：脱离主窗口运行、三端硬件自适应、快速派活与流式回复、定时提醒、钉钉/飞书快回、主界面隐藏铁律
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, freePort, launchApp } = require('./helpers');

let electronPath = null, pw = null;
try { electronPath = require('electron'); pw = require('playwright-core'); } catch (_) {}
const NEED = !!process.env.HOLA_REQUIRE_APP;
const skip = !electronPath || !pw ? (NEED ? false : '未安装 electron 或 playwright-core') : false;

describe('独立原生桌面灵动岛', { skip }, () => {
  let app, mainPage, islPage, dir, port;

  const hideMain = () => app.evaluate(({ BrowserWindow }) => {
    const m = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#island'));
    if (m && !m.isDestroyed()) { try { m.blur(); m.hide(); } catch (_) {} }
  });

  before(async () => {
    if (!electronPath || !pw) throw new Error('缺少 electron 或 playwright-core');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-island-test-'));
    port = String(await freePort());
    app = await launchApp(pw, {
      executablePath: electronPath,
      args: ['.', '--demo', '--user-data-dir=' + path.join(dir, 'ud')],
      cwd: ROOT,
      env: {
        ...process.env,
        HOLA_TEST_HIDDEN: '1',
        HOLA_TEST_ISLAND: '1',
        HOLA_USER_DATA: path.join(dir, 'ud'),
        HOLA_WORKSPACE: path.join(dir, 'ws'),
        HOLA_NO_UPDATE: '1',
        PORT: port,
      },
    });
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const ws = app.windows();
      mainPage = ws.find((w) => w.url().startsWith(`http://127.0.0.1:${port}/`) && !w.url().includes('#island'));
      islPage = ws.find((w) => w.url().includes('#island'));
      if (mainPage && islPage) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.ok(mainPage, '主窗口应启动');
    assert.ok(islPage, '独立灵动岛窗口应启动');
    await mainPage.waitForSelector('body[data-ready="1"]', { timeout: 25000 });
    await islPage.waitForSelector('#nativeIsland', { timeout: 25000 });
    // 确保主窗口处于后台（即使在 HOLA_TEST_SHOW=1 的 CI 环境下也不抢占前台焦点）
    await hideMain();
    await new Promise((r) => setTimeout(r, 150));
  });

  after(async () => {
    if (app) await app.close().catch(() => {});
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('外壳 10 主窗口不再叠放旧的窗口内假灵动岛，独立透明窗口全程无背景色', async () => {
    const shell = await mainPage.evaluate(() => window.holaDesktop && window.holaDesktop.shell);
    assert.ok(shell >= 10, '外壳版本应 >= 10');
    assert.equal(await mainPage.locator('#prismIsland').count(), 0, '主窗口内不再出现重复假灵动岛');
    const bg = await islPage.evaluate(() => ({
      cls: document.documentElement.classList.contains('island-win'),
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(bg.cls, true, '独立窗口带 island-win 标记');
    assert.equal(bg.htmlBg, 'rgba(0, 0, 0, 0)', 'html 透明');
    assert.equal(bg.bodyBg, 'rgba(0, 0, 0, 0)', 'body 透明');
  });

  it('按硬件屏幕自动适配形态，且刘海态与悬浮胶囊态可自由切换', async () => {
    const env0 = await islPage.evaluate(() => window.holaIsland.getEnv());
    assert.ok(env0 && env0.enabled === true);
    assert.ok(['notch', 'mac-capsule', 'win-capsule'].includes(env0.display.form));

    const cap = await islPage.evaluate(() => window.holaIsland.setPref({ style: 'capsule' }));
    assert.ok(cap.display.form === 'mac-capsule' || cap.display.form === 'win-capsule');
    await islPage.waitForFunction(() => document.querySelector('#nativeIsland')?.className.includes('capsule'));

    if (process.platform === 'darwin') {
      const notch = await islPage.evaluate(() => window.holaIsland.setPref({ style: 'notch' }));
      assert.equal(notch.display.form, 'notch');
      const bounds = await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('#island'));
        return w ? w.getBounds() : null;
      });
      assert.equal(bounds.y, 0, 'macOS 刘海态应紧贴屏幕最顶边 y=0');
    }
    await islPage.evaluate(() => window.holaIsland.setPref({ style: 'auto' }));
  });

  it('支持直接在独立灵动岛展开、切换角色、发指令给主脑并在灵动岛内实时收到回复', async () => {
    await hideMain();
    await islPage.locator('.ni-compact').click();
    await islPage.waitForSelector('#nativeIsland.ni-is-open', { timeout: 10000 });

    // 自绘角色切换条可在面板内正常展开与选择
    await islPage.locator('.ni-target-btn').click();
    await islPage.waitForSelector('.ni-target-menu');
    await islPage.locator('.ni-target-menu button').first().click();
    assert.equal(await islPage.locator('.ni-target-menu').count(), 0, '选完角色自动收起角色条');

    const text = '灵动岛快捷派活测试_' + Date.now();
    await islPage.fill('.ni-input', text);
    await islPage.press('.ni-input', 'Enter');

    // 1. 发完不静默消失，灵动岛内立即出现回复卡片，并实时渲染队友回复正文
    await islPage.waitForSelector('.ni-reply-card', { timeout: 10000 });
    await islPage.waitForSelector('.ni-reply-txt', { timeout: 25000 });
    assert.ok((await islPage.locator('.ni-reply-txt').innerText()).trim().length > 0, '灵动岛内应直接展示 AI 回复内容');

    // 2. 同时后台主脑对话已持久化同步
    const synced = await islPage.evaluate(async (t) => {
      const h = await fetch('/api/hub', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json());
      const c = await fetch('/api/conv/' + h.hub).then((r) => r.json());
      return (c.messages || []).some((m) => String(m.text || '').includes(t));
    }, text);
    assert.equal(synced, true, '灵动岛发出的消息应完整同步到主脑对话');
    await islPage.locator('.ni-reply-x').click();
  });

  it('进入输入框但不想输入了：光标移开自动退出输入并收起，失焦同样立刻收起', async () => {
    await hideMain();
    if (!(await islPage.locator('#nativeIsland.ni-is-open').count())) await islPage.locator('.ni-compact').click();
    await islPage.waitForSelector('#nativeIsland.ni-is-open', { timeout: 10000 });
    await islPage.locator('.ni-input').click();
    await islPage.mouse.move(4, 480);
    await islPage.waitForFunction(() => !document.querySelector('#nativeIsland')?.classList.contains('ni-is-open'), null, { timeout: 5000 });

    await islPage.locator('.ni-compact').click();
    await islPage.waitForSelector('#nativeIsland.ni-is-open', { timeout: 10000 });
    await islPage.locator('.ni-input').click();
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('#island'));
      if (w) w.webContents.send('hola:island-cmd', { op: 'blur-dismiss' });
    });
    await islPage.waitForFunction(() => !document.querySelector('#nativeIsland')?.classList.contains('ni-is-open'), null, { timeout: 5000 });
  });

  it('定时提醒到点自动弹出灵动岛，支持点「知道了」确认与「稍后提醒」续期', async () => {
    await hideMain();
    const remPath = path.join(ROOT, 'lib', 'im', 'remind.ts');
    await app.evaluate((_, rp) => {
      const req = process.mainModule ? process.mainModule.require : globalThis.require;
      const r = req(rp);
      r.pushAlert({ id: 'test-rem-1', kind: 'remind', title: '定时提醒', body: '下午三点开产品评审会', conv: '', at: Date.now() });
    }, remPath);
    await islPage.waitForSelector('#nativeIsland.ni-is-open .ni-card.alert', { timeout: 10000 });
    assert.match(await islPage.locator('.ni-card.alert').innerText(), /下午三点开产品评审会/);
    await islPage.locator('.ni-card.alert button', { hasText: /10 分钟|Snooze/ }).click();
    await islPage.waitForFunction(() => !document.querySelector('.ni-card.alert'), null, { timeout: 10000 });
    const rems = await islPage.evaluate(() => fetch('/api/reminders').then((x) => x.json()));
    assert.ok((rems.reminders || []).some((x) => x.text === '下午三点开产品评审会'), '稍后提醒应真实写入提醒队列');

    await app.evaluate((_, rp) => {
      const req = process.mainModule ? process.mainModule.require : globalThis.require;
      const r = req(rp);
      r.pushAlert({ id: 'test-rem-2', kind: 'routine', title: '定时任务完成', body: '今日日报已生成', conv: '', at: Date.now() });
    }, remPath);
    await islPage.waitForSelector('#nativeIsland.ni-is-open .ni-card.alert', { timeout: 10000 });
    await islPage.locator('.ni-card.alert button', { hasText: /知道了|Got it/ }).click();
    await islPage.waitForFunction(() => !document.querySelector('.ni-card.alert'), null, { timeout: 10000 });
    const alertsAfter = await islPage.evaluate(() => fetch('/api/alerts').then((x) => x.json()));
    assert.equal((alertsAfter.alerts || []).length, 0, '确认后未读提醒归零');
  });

  it('钉钉 / 飞书消息到达后在灵动岛弹出消息与预填草稿，可原地快速编辑回复或跳过', async () => {
    await hideMain();
    const corePath = path.join(ROOT, 'lib', 'core.js');
    await app.evaluate((_, cp) => {
      const req = process.mainModule ? process.mainModule.require : globalThis.require;
      const core = req(cp);
      core.broadcast({
        type: 'inboxItems',
        items: [{
          id: 'ib-demo-1', n: 99, src: 'dingtalk', kind: 'dm', chat: '', fromName: '王总监',
          text: '下午两点把 Q4 方案发我一份？', ts: Date.now(), status: 'draft',
          draft: '好的王总，两点前发您。', conv: '',
        }],
      });
    }, corePath);
    if (!(await islPage.locator('#nativeIsland.ni-is-open').count())) await islPage.locator('.ni-compact').click();
    await islPage.waitForSelector('.ni-card.im.dingtalk', { timeout: 10000 });
    assert.match(await islPage.locator('.ni-card.im').innerText(), /王总监/);
    assert.equal(await islPage.locator('.ni-im-in').inputValue(), '好的王总，两点前发您。', '预填主脑起草的快速回复草稿');
    await islPage.locator('.ni-card.im button', { hasText: /不用回|Skip/ }).click();
    await islPage.waitForFunction(() => !document.querySelector('.ni-card.im'), null, { timeout: 10000 });
  });

  it('钉钉处理即时撤下草稿和关联提醒；旧快照和重放不会挤走同会话其他事项', async () => {
    await hideMain();
    const emit = events => app.evaluate((_, { file, events }) => {
      const req = process.mainModule ? process.mainModule.require : globalThis.require;
      for (const event of events) req(file).broadcast(event);
    }, { file: path.join(ROOT, 'lib', 'core.js'), events });
    const base = { src: 'dingtalk', kind: 'at', fromName: '同事甲', chat: '项目群', conv: '', ts: Date.now(), status: 'draft' };
    const a = { ...base, id: 'test-island-A', n: 1, text: '待撤下的旧事项', draft: '旧草稿' };
    const b = { ...base, id: 'test-island-B', n: 2, text: '同一群的另一事项', draft: '独立草稿' };
    const alert = { id:'ding:'+a.id, kind:'ding', inboxId:a.id, title:'DING', body:a.text, at:Date.now() };
    const receipt = { type:'msg', conv:'test-hub', msg:{id:'state', from:'system', inbox:[{id:a.id, status:'skipped'}]} };
    let resume;
    const delay = new Promise(r => { resume = r; });
    const oldSnapshot = async route => {
      await delay;
      await route.fulfill({ json: { inbox:[a], alerts:[alert], reminders:[{id:'hydrated',text:'同步完成标记',at:Date.now()+600000}] } });
    };
    await islPage.route('**/api/alerts', oldSnapshot);
    try {
      await Promise.all([
        islPage.waitForRequest(r => new URL(r.url()).pathname === '/api/alerts', { timeout:10000 }),
        islPage.reload({waitUntil:'domcontentloaded'}),
      ]);
      await emit([{type:'inboxItems',items:[a,b]}, {type:'alerts',alerts:[alert]}]);
      await islPage.waitForSelector('#nativeIsland.ni-is-open .ni-card.alert');
      assert.match(await islPage.locator('.ni-card.alert').innerText(), /待撤下的旧事项/);

      // 钉钉上已处理的更新先抵达，旧连接上的快照仍可能在路上。
      await emit([receipt, {type:'alerts',alerts:[]}, {type:'inboxItems',items:[b]}]);
      await islPage.waitForSelector('.ni-card.im.dingtalk');
      assert.equal(await islPage.locator('.ni-im-in').inputValue(), b.draft);
      const flushed = islPage.waitForResponse(r => new URL(r.url()).pathname === '/api/alerts');
      resume();
      await flushed;
      await islPage.waitForFunction(() => document.body.textContent.includes('同步完成标记'));
      assert.equal(await islPage.locator('.ni-card.alert').count(), 0);
      assert.equal(await islPage.locator('.ni-card.im .ni-card-desc').textContent(), b.text);

      // 重放已结项的消息和强提醒时，未处理的同群事项仍可单独回复。
      await emit([{type:'inboxItems',items:[a,b]}, {type:'alerts',alerts:[alert]}, {type:'reminders',reminders:[]}]);
      await islPage.waitForFunction(() => !document.body.textContent.includes('同步完成标记'));
      assert.equal(await islPage.locator('.ni-card.alert').count(), 0);
      assert.equal(await islPage.locator('.ni-card.im .ni-card-desc').textContent(), b.text);
      assert.equal(await islPage.locator('.ni-pager').count(), 0);
      await emit([{type:'inboxItems',items:[]}]);
      await islPage.waitForFunction(() => !document.querySelector('.ni-card.im') && !document.querySelector('#nativeIsland.ni-is-open'));
    } finally {
      resume(); await islPage.unroute('**/api/alerts', oldSnapshot);
      await emit([{type:'alerts',alerts:[]},{type:'inboxItems',items:[]},{type:'reminders',reminders:[]}]);
    }
  });

  it('主界面完成决策 / 开工确认后，灵动岛实时同步消除，绝不残留卡住', async () => {
    await hideMain();
    const convsPath = path.join(ROOT, 'lib', 'convs.js');
    // 在后台注入一条待拍板结论，验证灵动岛立刻弹出待拍板卡片
    const info = await app.evaluate((_, cp) => {
      const req = process.mainModule ? process.mainModule.require : globalThis.require;
      const cm = req(cp);
      const hub = cm.ensureHub();
      const msg = cm.newMsg(hub, 'claude', '请老板拍板方案', {
        reason: 'conclusion',
        awaitDecision: true,
        options: [{ key: 'A', text: '方案 A' }, { key: 'B', text: '方案 B' }],
      });
      cm.broadcastState(hub);
      return { conv: hub.id, msg: msg.id };
    }, convsPath);
    if (!(await islPage.locator('#nativeIsland.ni-is-open').count())) await islPage.locator('.ni-compact').click();
    await islPage.waitForSelector('.ni-card.pending', { timeout: 10000 });
    assert.match(await islPage.locator('.ni-card.pending').innerText(), /请老板拍板方案/);

    // 模拟在主界面直接调用 /api/decide 完成决策
    const r = await mainPage.evaluate(async (p) => fetch('/api/decide', {
      method: 'POST',
      headers: { 'X-Hola': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ conv: p.conv, msg: p.msg, option: 'A' }),
    }).then((x) => x.json()), info);
    assert.equal(r.ok, true, '主界面拍板成功');
    await islPage.waitForFunction(() => !document.querySelector('.ni-card.pending'), null, { timeout: 10000 });
  });

  it('主窗口左下角按钮作为总开关：关闭后彻底销毁灵动岛窗口与快捷键，再点彻底重新启动', async () => {
    await mainPage.click('#prismIslandBtn');
    await new Promise((r) => setTimeout(r, 350));
    const afterOff = await mainPage.evaluate(() => window.holaDesktop.island.get());
    assert.equal(afterOff.enabled, false, '关闭后状态为 false');
    assert.equal(afterOff.shortcut, '', '关闭后注销全局快捷键');
    const winCountOff = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    assert.equal(winCountOff, 1, '关闭后彻底销毁灵动岛窗口，只剩主窗口');
    assert.equal(await mainPage.locator('#prismIslandBtn').evaluate((b) => b.classList.contains('on')), false, '按钮熄灭');

    await mainPage.click('#prismIslandBtn');
    await new Promise((r) => setTimeout(r, 800));
    const afterOn = await mainPage.evaluate(() => window.holaDesktop.island.get());
    assert.equal(afterOn.enabled, true, '再点按钮重新开启灵动岛');
    const winCountOn = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    assert.equal(winCountOn, 2, '重新开启后恢复独立灵动岛窗口');
    assert.equal(await mainPage.locator('#prismIslandBtn').evaluate((b) => b.classList.contains('on')), true, '按钮点亮');
  });
});
