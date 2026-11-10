// 内置浏览器（桌面版外壳这一侧）：在 Hola 窗口右侧分屏里摆一个真正的网页窗口。
// 这里只提供最基本的动作（打开网址、在网页里执行脚本、点一下、输入文字、截图），
// 怎么"读网页、给元素编号、先问老板再点"这些逻辑在 lib/browser.js 里（那边跟着程序自动更新）。
'use strict';
const { app, WebContentsView, session, ipcMain } = require('electron');
const path = require('path');

// 网页不许碰本机：localhost、127.x、[::1]、0.0.0.0、本地文件（Hola 自己的后台也在本机，不能让网页去碰）
// HOLA_BROWSER_ALLOW：测试用，开发版才认，放行一个本机测试网站
const ALLOW = !app.isPackaged && process.env.HOLA_BROWSER_ALLOW ? String(process.env.HOLA_BROWSER_ALLOW).replace(/\/+$/, '') : '';
function allowed(url) {
  let u;
  try { u = new URL(url); } catch (_) { return false; }
  if (ALLOW && u.origin === ALLOW) return true;
  if (['data:', 'blob:', 'about:'].includes(u.protocol)) return true;
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return false;
  const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return !(h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '0.0.0.0' || h === '::1' || h === '::' || /^::ffff:127\./.test(h) || /^::ffff:7f/.test(h));
}

// getWin：取 Hola 的主窗口（窗口可能重开）；vault：密码保存器（desktop/vault.js，没有就不管密码的事）
function createBrowser(getWin, vault) {
  const ses = session.fromPartition('persist:hola-browser');
  // 网页要摄像头、麦克风、定位、通知等权限：一律不给
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  // 所有请求都过一遍（包括跳转、网页里的图片和脚本请求），本机地址一律拦下
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !allowed(d.url) }));
  // 有的网站看到"Electron"就不让登录：用跟普通 Chrome 一样的标识
  ses.setUserAgent(ses.getUserAgent().replace(/ (Electron|hola|Hola)\/\S+/g, ''));
  // 记住登录（老板 2026-11-10："内置浏览器没有记忆，登录一次要一直登录"）。两个原因，都在这里补上：
  // 1) 很多网站的登录 Cookie 是"会话 Cookie"（没写过期时间），浏览器一关就丢。普通浏览器靠"继续上次浏览"留着它，
  //    这里改成给它 30 天（网站自己让它失效、或者你点了退出登录，照样会没）。
  // 2) Hola 退出是直接结束进程，而 Cookie 平时 30 秒才写一次硬盘，刚登录就退出会丢。所以一有变化，1 秒后就落盘。
  const KEEP_S = 30 * 24 * 3600;
  let flushT = null;
  const flush = () => ses.cookies.flushStore().catch(() => {});
  ses.cookies.on('changed', (_e, c, _cause, removed) => {
    if (!flushT) flushT = setTimeout(() => { flushT = null; flush(); }, 1000);
    if (removed || !c || !c.session) return;
    const host = String(c.domain || '').replace(/^\./, '');
    if (!host) return;
    const d = { url: (c.secure ? 'https://' : 'http://') + host + (c.path || '/'), name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly, expirationDate: Math.floor(Date.now() / 1000) + KEEP_S };
    if (c.sameSite) d.sameSite = c.sameSite;
    if (!c.hostOnly) d.domain = c.domain;
    ses.cookies.set(d).catch(() => {});
  });

  let view = null, shown = false;
  const state = () => {
    if (!view) return { url: '', title: '', loading: false, canBack: false, canForward: false };
    const wc = view.webContents, h = wc.navigationHistory;
    return { url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), canBack: h.canGoBack(), canForward: h.canGoForward() };
  };
  const send = (extra) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send('hola:browser-state', { ...state(), ...extra }); };

  // 造一个网页窗口（第一个和多开的都用它）：onChange = 网页有变化时告诉 Hola 的页面
  function makeView(onChange) {
    const v = new WebContentsView({ webPreferences: { partition: 'persist:hola-browser', preload: path.join(__dirname, 'browser-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false } });
    v.setBackgroundColor('#ffffff');
    // 还没摆进分屏时也给一个大小，队友在后台用它时才截得了图
    v.setBounds({ x: 0, y: 0, width: 1100, height: 760 });
    v.setVisible(false);
    const wc = v.webContents;
    // 网页想开新窗口：就在这个浏览器里打开
    wc.setWindowOpenHandler(({ url }) => { if (allowed(url) && /^https?:/i.test(url)) wc.loadURL(url).catch(() => {}); return { action: 'deny' }; });
    for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) wc.on(ev, () => onChange());
    // 点了登录以后页面换了 = 多半登进去了：这时候再问要不要保存
    for (const ev of ['did-navigate', 'did-navigate-in-page']) wc.on(ev, () => setTimeout(offer, 400));
    const w = getWin();
    if (w) w.contentView.addChildView(v);
    return v;
  }
  function ensure() {
    if (view && !view.webContents.isDestroyed()) return view;
    view = makeView(() => send());
    return view;
  }

  // ---- 多开（外壳 8，老板 2026-11-10："内置浏览器，还有文件，是不是可以双开……三开四开都是有可能的"）：
  // 分屏里多出来的浏览器格子，每格一个自己的网页窗口，和第一个共用同一份登录。队友用的始终是第一个。
  const tabs = new Map();
  const TAB_MAX = 3;
  const stateOf = (v) => { const wc = v.webContents, h = wc.navigationHistory; return { url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), canBack: h.canGoBack(), canForward: h.canGoForward() }; };
  const tabState = (id) => { const v = tabs.get(id); return v && !v.webContents.isDestroyed() ? stateOf(v) : { url: '', title: '', loading: false, canBack: false, canForward: false }; };
  const tabSend = (id) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send('hola:browser-tab-state', { id, ...tabState(id) }); };
  function tabEnsure(id) {
    id = String(id || '');
    if (!/^[a-z0-9]{1,16}$/i.test(id)) return null;
    const old = tabs.get(id);
    if (old && !old.webContents.isDestroyed()) return old;
    if (tabs.size >= TAB_MAX) return null;
    const v = makeView(() => tabSend(id));
    tabs.set(id, v);
    return v;
  }
  const ours = (wc) => (!!view && !view.webContents.isDestroyed() && wc === view.webContents) || [...tabs.values()].some((v) => !v.webContents.isDestroyed() && v.webContents === wc);

  // ---- 密码保存器：只认内置浏览器最外层网页发来的话，网站是哪个看它的真实地址
  const WANT = app.isPackaged ? '' : ALLOW;
  const fromPage = (e) => ours(e.sender) && e.senderFrame === e.sender.mainFrame;
  const pageOrigin = (e) => { try { const o = vault.originOf(e.senderFrame.url); return o && (o.startsWith('https://') || o === WANT) ? o : ''; } catch (_) { return ''; } };
  let pending = null;   // 刚才登录用的那一组（只在内存里，2 分钟不处理就丢）
  function offer() {
    if (!vault || !pending || pending.offered) return;
    if (Date.now() - pending.at > 120000) { pending = null; return; }
    const st = vault.state(pending.origin, pending.user, pending.password);
    if (st === 'same' || vault.isNever(pending.origin)) { pending = null; return; }
    pending.offered = true;
    const w = getWin();
    if (w && !w.isDestroyed()) w.webContents.send('hola:vault-offer', { origin: pending.origin, user: pending.user, update: st === 'changed' });
  }
  if (vault) {
    ipcMain.handle('hola:vault-fill', (e) => {
      if (!fromPage(e) || !vault.available()) return [];
      const o = pageOrigin(e);
      return o ? vault.find(o).slice(0, 5) : [];
    });
    ipcMain.on('hola:vault-used', (e, id) => { if (fromPage(e)) vault.touch(String(id || '')); });
    ipcMain.on('hola:vault-seen', (e, d) => {
      if (!fromPage(e) || !vault.available() || !d || typeof d.password !== 'string' || !d.password) return;
      const o = pageOrigin(e);
      if (!o || vault.isNever(o)) return;
      pending = { origin: o, user: String(d.user || '').slice(0, 200), password: d.password.slice(0, 500), at: Date.now(), offered: false };
    });
    ipcMain.on('hola:vault-gone', (e) => { if (fromPage(e)) offer(); });
  }

  // 等网页加载完（最多 ms 毫秒）
  async function waitIdle(ms) {
    const wc = ensure().webContents;
    const end = Date.now() + (ms || 10000);
    await new Promise((r) => setTimeout(r, 150));
    while (wc.isLoading() && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  }

  return {
    v: 1,
    allowed,
    state,
    // 多开的浏览器格子（外壳 8）
    tab: {
      state: tabState,
      async open(id, url) {
        const v = tabEnsure(id);
        if (!v) return { error: 'full' };
        if (!allowed(url) || !/^https?:/i.test(url)) return { error: 'blocked' };
        try { await Promise.race([v.webContents.loadURL(url), new Promise((r) => setTimeout(r, 20000))]); }
        catch (e) { if (!/ERR_ABORTED/.test(String(e && e.message))) return { error: String(e && e.message || e) }; }
        return {};
      },
      back(id) { const v = tabs.get(id); if (v && v.webContents.navigationHistory.canGoBack()) v.webContents.navigationHistory.goBack(); },
      forward(id) { const v = tabs.get(id); if (v && v.webContents.navigationHistory.canGoForward()) v.webContents.navigationHistory.goForward(); },
      reload(id) { const v = tabs.get(id); if (v) v.webContents.reload(); },
      setBounds(id, rect, zoom) {
        const v = tabs.get(id);
        if (!v || v.webContents.isDestroyed()) return;
        if (!rect) { v.setVisible(false); return; }
        const z = zoom || 1, n = (x) => Math.max(0, Math.round(Number(x) * z || 0));
        v.setBounds({ x: n(rect.x), y: n(rect.y), width: Math.max(1, n(rect.width)), height: Math.max(1, n(rect.height)) });
        v.setVisible(true);
      },
      close(id) {
        const v = tabs.get(id);
        if (!v) return;
        tabs.delete(id);
        try { const w = getWin(); if (w && !w.isDestroyed()) w.contentView.removeChildView(v); } catch (_) {}
        try { v.webContents.close(); } catch (_) {}
      },
    },
    // 退出前把 Cookie 写进硬盘
    flush,
    // 老板对"保存这个登录吗"的回答：save / never（这个网站不要再问）/ 其他 = 这次不存
    vaultAnswer(a) {
      const p = pending; pending = null;
      if (!vault || !p) return { ok: false };
      if (a === 'save') return vault.save(p);
      if (a === 'never') return vault.never(p.origin);
      return { ok: true };
    },
    // 分屏里浏览器区域的位置（页面坐标）；null = 收起。zoom：Hola 页面自己的缩放
    setBounds(rect, zoom) {
      const v = ensure();
      if (!rect) { shown = false; v.setVisible(false); return; }
      const z = zoom || 1, n = (x) => Math.max(0, Math.round(Number(x) * z || 0));
      v.setBounds({ x: n(rect.x), y: n(rect.y), width: Math.max(1, n(rect.width)), height: Math.max(1, n(rect.height)) });
      shown = true;
      v.setVisible(true);
    },
    // 让 Hola 页面把浏览器分屏打开（队友打开网页时，老板能看到它在干什么）
    reveal() { if (!shown) send({ reveal: true }); },
    async navigate(url) {
      if (!allowed(url) || !/^https?:/i.test(url)) return { error: 'blocked' };
      const wc = ensure().webContents;
      try { await Promise.race([wc.loadURL(url), new Promise((r) => setTimeout(r, 20000))]); }
      catch (e) { if (!/ERR_ABORTED/.test(String(e && e.message))) return { error: String(e && e.message || e) }; }
      return {};
    },
    back() { const h = ensure().webContents.navigationHistory; if (h.canGoBack()) h.goBack(); },
    forward() { const h = ensure().webContents.navigationHistory; if (h.canGoForward()) h.goForward(); },
    reload() { ensure().webContents.reload(); },
    waitIdle,
    exec(js) { return ensure().webContents.executeJavaScript(js, true); },
    // 用真实的鼠标事件点一下（坐标是网页里的位置）
    click(x, y) {
      const wc = ensure().webContents;
      x = Math.round(x); y = Math.round(y);
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    },
    insertText(t) { return ensure().webContents.insertText(String(t)); },
    pressEnter() {
      const wc = ensure().webContents;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
      wc.sendInputEvent({ type: 'char', keyCode: '\r' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    },
    // 截图：太宽的缩到 1280，存成 JPEG，省得发给队友时太大
    async capture() {
      const img = await ensure().webContents.capturePage(undefined, { stayHidden: true });
      if (img.isEmpty()) return null;
      const s = img.getSize();
      const out = s.width > 1280 ? img.resize({ width: 1280 }) : img;
      return { data: out.toJPEG(75).toString('base64'), mimeType: 'image/jpeg', width: out.getSize().width, height: out.getSize().height };
    },
  };
}

module.exports = { createBrowser, allowed };
