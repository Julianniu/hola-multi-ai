// Hola 6.0 · 独立原生桌面灵动岛控制器（Electron 主进程）
// 脱离主窗口运行，根据屏幕硬件自动适配：
// - MacBook 刘海屏：置顶贴合 y=0 物理刘海，纯黑融合 + 左右长耳朵
// - Mac mini / 外接无刘海屏：悬浮在菜单栏下方，支持横向拖动与多屏切换
// - Windows：顶边居中浮岛，配合托盘后台护航，支持横向拖动
'use strict';
const { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen, shell, systemPreferences } = require('electron');
const fs = require('fs');
const path = require('path');

const WIN_W = 480;
const WIN_H = 520;
const SHORTCUT = 'Alt+Shift+Space';
const SAFE_EXTERNAL_URL = /^(?:https?|dingtalk|lark|feishu):\/\/[^\s"'<>]+$/i;

const DEFAULT_PREF = {
  enabled: true,
  style: 'auto', // 'auto' | 'notch' | 'capsule'
  followCursor: false,
  idleHide: true,
  offsets: {},
};

function createIsland({ getMainWin, showMainWin, baseUrl, hiddenForTest = false }) {
  const prefFile = path.join(app.getPath('userData'), 'island.json');
  let pref = loadPref();
  let iw = null;
  let activeDisplayId = null;
  let mainFocused = false;
  let interactive = false;
  let pointerInside = false;
  let inputFocused = false;
  let expanded = false;
  let hitRect = null; // 窗口内可见实体区域 { x, y, width, height }
  let cachedBounds = null;
  let cachedInfo = null;
  let cursorTimer = null;
  let dragAnchor = null; // { startScreenX, startOffset, displayId }
  let currentTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  let shortcutOk = false;
  let spaceSubId = null;
  let destroyed = false;

  function loadPref() {
    try {
      const raw = JSON.parse(fs.readFileSync(prefFile, 'utf8'));
      return {
        ...DEFAULT_PREF,
        ...(raw && typeof raw === 'object' ? raw : {}),
        offsets: raw && raw.offsets && typeof raw.offsets === 'object' ? raw.offsets : {},
      };
    } catch (_) {
      return { ...DEFAULT_PREF, offsets: {} };
    }
  }

  function savePref() {
    try { fs.writeFileSync(prefFile, JSON.stringify(pref, null, 2)); } catch (_) {}
  }

  function inspectDisplay(d) {
    const isMac = process.platform === 'darwin';
    const topInset = Math.max(0, d.workArea.y - d.bounds.y);
    // macOS 无刘海标准菜单栏约 24-25px；Apple Silicon 刘海屏菜单栏高度为 32-40px
    const hwNotch = isMac && topInset >= 30;
    let form;
    if (pref.style === 'notch' && isMac) form = 'notch';
    else if (pref.style === 'capsule') form = isMac ? 'mac-capsule' : 'win-capsule';
    else form = hwNotch ? 'notch' : (isMac ? 'mac-capsule' : 'win-capsule');
    const notchHeight = hwNotch ? Math.min(42, Math.max(32, topInset)) : 34;
    // 按屏幕缩放比例计算刘海宽：待机宽度严格小于物理刘海（完全隐身），活跃/展开预留安全避让区严格大于物理刘海（绝不挡图标文字）
    const notchWidth = hwNotch ? Math.round(notchHeight * 4.8) : 180;
    const notchDeadWidth = hwNotch ? Math.round(notchHeight * 6.0) : 180;
    return {
      id: String(d.id),
      form,
      isMac,
      hwNotch,
      topInset,
      notchHeight,
      notchWidth,
      notchDeadWidth,
      bounds: d.bounds,
      workArea: d.workArea,
      scaleFactor: d.scaleFactor || 1,
    };
  }

  function pickDisplay() {
    const all = screen.getAllDisplays();
    if (!all.length) return screen.getPrimaryDisplay();
    if (pref.followCursor) {
      try {
        const pt = screen.getCursorScreenPoint();
        const hit = screen.getDisplayNearestPoint(pt);
        if (hit) return hit;
      } catch (_) {}
    }
    if (activeDisplayId) {
      const found = all.find((d) => String(d.id) === activeDisplayId);
      if (found) return found;
    }
    return screen.getPrimaryDisplay();
  }

  function clampOffset(d, off) {
    const max = Math.max(0, Math.round(d.bounds.width / 2 - 140));
    return Math.max(-max, Math.min(max, Math.round(Number(off) || 0)));
  }

  function calcBounds(info) {
    const off = info.form === 'notch' ? 0 : clampOffset(info, pref.offsets[info.id] || 0);
    const x = Math.round(info.bounds.x + (info.bounds.width - WIN_W) / 2 + off);
    // 刘海态紧贴屏幕最顶边 y = bounds.y；无刘海 Mac 贴在原生菜单栏下方；Windows 贴在工作区顶边
    const y = info.form === 'notch' ? info.bounds.y : info.workArea.y;
    return { x, y, width: WIN_W, height: WIN_H, offsetX: off };
  }

  function getSnapshot() {
    const d = pickDisplay();
    const info = inspectDisplay(d);
    const b = calcBounds(info);
    return {
      enabled: !!pref.enabled,
      style: pref.style,
      followCursor: !!pref.followCursor,
      idleHide: !!pref.idleHide,
      shortcut: shortcutOk ? (process.platform === 'darwin' ? '⌥⇧Space' : 'Alt+Shift+Space') : '',
      platform: process.platform,
      display: {
        id: info.id,
        form: info.form,
        hwNotch: info.hwNotch,
        topInset: info.topInset,
        notchHeight: info.notchHeight,
        notchWidth: info.notchWidth,
        notchDeadWidth: info.notchDeadWidth,
        offsetX: b.offsetX,
      },
      mainFocused,
      theme: currentTheme,
    };
  }

  function notifyMain() {
    const mw = getMainWin();
    if (mw && !mw.isDestroyed()) {
      try { mw.webContents.send('hola:island-state', getSnapshot()); } catch (_) {}
    }
  }

  function pushState() {
    const snap = getSnapshot();
    if (iw && !iw.isDestroyed()) {
      try { iw.webContents.send('hola:island-env', snap); } catch (_) {}
    }
    notifyMain();
    return snap;
  }

  function ensureAllSpaces() {
    if (!iw || iw.isDestroyed() || process.platform !== 'darwin') return;
    try {
      // type: 'panel'（ElectronNSPanel）自带 NonactivatingPanel + FullScreenAuxiliary，
      // 传 skipTransformProcessType: true 避免触发 DockHide 破坏主窗口/程序坞，稳稳浮在任意全屏 Space 之上
      iw.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    } catch (_) {}
  }

  function applyLevel() {
    if (!iw || iw.isDestroyed()) return;
    try {
      // macOS：打字态切到 modal-panel (layer=8)，严格低于系统中文输入法选词框 (layer=20/24) 且高于普通/全屏应用 (0/3)；
      // 非打字态用 screen-saver (layer=1000)，稳压全屏应用、全屏网页视频、物理刘海与自动滑出菜单栏之上
      iw.setAlwaysOnTop(true, process.platform === 'darwin' ? (inputFocused ? 'modal-panel' : 'screen-saver') : 'floating');
    } catch (_) {}
  }

  function positionWindow(displayObj) {
    if (!iw || iw.isDestroyed()) return null;
    const d = displayObj || pickDisplay();
    const info = inspectDisplay(d);
    activeDisplayId = info.id;
    const b = calcBounds(info);
    cachedInfo = info;
    cachedBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    applyLevel();
    try { iw.setBounds(cachedBounds, false); } catch (_) {}
    return info;
  }

  function setInteractive(on) {
    const want = !!on;
    if (interactive === want || !iw || iw.isDestroyed()) return;
    interactive = want;
    try {
      if (want) iw.setIgnoreMouseEvents(false);
      else iw.setIgnoreMouseEvents(true, { forward: true });
    } catch (_) {}
  }

  function setInputFocus(on) {
    const want = !!on;
    inputFocused = want;
    if (!iw || iw.isDestroyed()) return;
    try {
      applyLevel();
      if (want) {
        setInteractive(true);
        iw.setFocusable(true);
        if (!iw.isVisible()) iw.show();
        iw.focus();
      } else {
        if (iw.isFocused()) iw.blur();
        iw.setFocusable(false);
        // macOS：Electron 的 blur() 底层会执行 orderOut + orderBack，若此时应留在全屏/桌面可见必须立即 showInactive() 恢复
        if (process.platform === 'darwin' && pref.enabled && !mainFocused && !hiddenForTest) {
          ensureAllSpaces();
          iw.showInactive();
          applyLevel();
        }
      }
    } catch (_) {}
  }

  function createWin() {
    if (iw && !iw.isDestroyed()) return iw;
    if (destroyed) return null;
    const isMac = process.platform === 'darwin';
    const d = pickDisplay();
    const info = inspectDisplay(d);
    const b = calcBounds(info);
    iw = new BrowserWindow({
      width: b.width,
      height: b.height,
      x: b.x,
      y: b.y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      enableLargerThanScreen: true,
      roundedCorners: false,
      show: false,
      // macOS 必须用 type: 'panel'（ElectronNSPanel / NSWindowStyleMaskNonactivatingPanel）：
      // 1) 原生支持浮在任意全屏应用与全屏网页 Space 之上；2) 点击/打字时不激活 Hola 主应用，绝不把桌面切离全屏空间
      ...(isMac ? { type: 'panel', hiddenInMissionControl: true } : {}),
      webPreferences: {
        preload: path.join(__dirname, 'island-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    ensureAllSpaces();
    applyLevel();
    iw.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }, false);
    interactive = false;
    iw.setIgnoreMouseEvents(true, { forward: true });

    iw.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    iw.on('blur', () => {
      const wasInput = inputFocused;
      inputFocused = false;
      applyLevel();
      try { iw.setFocusable(false); } catch (_) {}
      // 用户点击了屏幕其他区域（失焦）：立刻通知灵动岛收起并取消输入态，绝不卡在屏幕上
      if (wasInput || expanded) {
        expanded = false;
        try { iw.webContents.send('hola:island-cmd', { op: 'blur-dismiss' }); } catch (_) {}
      }
    });
    iw.on('closed', () => { iw = null; stopCursorWatch(); });

    iw.once('ready-to-show', () => {
      if (!iw || iw.isDestroyed()) return;
      positionWindow();
      // 铁律：主界面在前台时，灵动岛绝不显示
      if (pref.enabled && !hiddenForTest && !mainFocused) {
        iw.showInactive();
        startCursorWatch();
      }
      pushState();
    });

    iw.loadURL(baseUrl + '/#island');
    return iw;
  }

  function startCursorWatch() {
    if (cursorTimer || hiddenForTest) return;
    cursorTimer = setInterval(() => {
      if (!iw || iw.isDestroyed() || !iw.isVisible()) return;
      if (dragAnchor) return;
      try {
        const pt = screen.getCursorScreenPoint();
        // 多屏跟随：未展开且未输入时，鼠标切到另一块屏就平滑迁移过去
        if (pref.followCursor && !expanded && !inputFocused) {
          const near = screen.getDisplayNearestPoint(pt);
          if (near && String(near.id) !== activeDisplayId) {
            positionWindow(near);
            pushState();
          }
        }
        const b = cachedBounds || iw.getBounds();
        const lx = pt.x - b.x;
        const ly = pt.y - b.y;
        const info = cachedInfo || inspectDisplay(pickDisplay());
        // 顶部中心触发带：
        // - 刘海态：覆盖物理刘海区
        // - 无刘海 Mac（Mac mini / 外接屏）：兼容屏幕最顶边居中（ly >= -topInset）到胶囊微条区！
        //   应用/网页全屏隐藏菜单栏时，鼠标推到屏幕最顶边中间即可立刻唤起，且窗口本身留在 workArea.y，既不拦桌面菜单栏点击，也不被全屏滑出菜单栏盖住
        const triggerW = info.form === 'notch' ? info.notchDeadWidth + 24 : 180;
        const triggerH = info.form === 'notch' ? info.notchHeight + 6 : 24;
        const tLeft = (WIN_W - triggerW) / 2;
        const minLy = info.form === 'mac-capsule' ? -Math.max(0, info.topInset || 0) : 0;
        const inTrigger = lx >= tLeft && lx <= tLeft + triggerW && ly >= minLy && ly <= triggerH;

        let inRect = false;
        if (hitRect && hitRect.width > 0 && hitRect.height > 0) {
          const pad = expanded ? 8 : 6;
          inRect = lx >= hitRect.x - pad && lx <= hitRect.x + hitRect.width + pad && ly >= Math.max(0, hitRect.y - pad) && ly <= hitRect.y + hitRect.height + pad;
        }
        // 关键：空白透明区域绝不因 inputFocused 拦截点击！这样用户点击岛外任意处都能 1 次点击立刻切回原应用并失焦收起灵动岛
        const shouldCapture = inRect || inTrigger;
        setInteractive(shouldCapture);
        // 主进程直接通知渲染层鼠标进出，彻底根治 macOS 快速移出透明窗口时 DOM mouseleave 偶发丢失导致灵动岛卡住不收起的问题！
        if (shouldCapture !== pointerInside) {
          pointerInside = shouldCapture;
          try { iw.webContents.send('hola:island-cmd', { op: shouldCapture ? 'pointer-enter' : 'pointer-leave' }); } catch (_) {}
        }
      } catch (_) {}
    }, 85);
  }

  function stopCursorWatch() {
    pointerInside = false;
    if (cursorTimer) { clearInterval(cursorTimer); cursorTimer = null; }
  }

  function syncMainFocus() {
    const mw = getMainWin();
    const nowFocused = !!(mw && !mw.isDestroyed() && mw.isVisible() && !mw.isMinimized() && mw.isFocused());
    if (nowFocused === mainFocused) return;
    mainFocused = nowFocused;
    // 铁律：只要 Hola 主界面处于前台聚焦状态，系统层直接隐藏灵动岛并停止顶部监听，任何动作（悬停/快捷键/提醒）都无法唤醒
    if (mainFocused) {
      expanded = false;
      hitRect = null;
      setInputFocus(false);
      stopCursorWatch();
      if (iw && !iw.isDestroyed()) {
        try { iw.webContents.send('hola:island-cmd', { op: 'blur-dismiss' }); } catch (_) {}
        try { iw.hide(); } catch (_) {}
      }
    } else if (pref.enabled && !hiddenForTest) {
      const w = createWin();
      if (w && !w.isDestroyed()) {
        ensureAllSpaces();
        positionWindow();
        w.showInactive();
        applyLevel();
        startCursorWatch();
      }
    }
    pushState();
  }

  function attachMainWindow() {
    const mw = getMainWin();
    if (!mw || mw.isDestroyed()) return;
    const sync = () => syncMainFocus();
    mw.on('focus', sync);
    mw.on('blur', sync);
    mw.on('minimize', sync);
    mw.on('restore', sync);
    mw.on('hide', sync);
    mw.on('show', sync);
    sync();
  }

  const onAppWinFocus = () => syncMainFocus();

  function setEnabled(on) {
    pref.enabled = !!on;
    savePref();
    if (pref.enabled) {
      if (!shortcutOk) registerShortcut();
      if (!hiddenForTest) {
        const w = createWin();
        if (w && !w.isDestroyed()) {
          positionWindow();
          // 铁律：主界面在前台时不弹出；切出主界面后立刻显示生效
          if (mainFocused) {
            stopCursorWatch();
            if (w.isVisible()) w.hide();
          } else {
            if (!w.isVisible()) w.showInactive();
            startCursorWatch();
          }
        }
      }
    } else {
      expanded = false;
      hitRect = null;
      setInputFocus(false);
      stopCursorWatch();
      unregisterShortcut();
      if (iw && !iw.isDestroyed()) {
        try { iw.destroy(); } catch (_) {}
      }
      iw = null;
    }
    return pushState();
  }

  function peek(opts = {}) {
    // 铁律：未开启或主界面在前台时，任何动作（包括全局快捷键）都绝不唤醒灵动岛
    if (!pref.enabled || mainFocused) return getSnapshot();
    const w = createWin();
    if (w && !w.isDestroyed() && !hiddenForTest) {
      ensureAllSpaces();
      positionWindow();
      w.showInactive();
      applyLevel();
      startCursorWatch();
      try { w.webContents.send('hola:island-cmd', { op: opts.quickInput ? 'quick-input' : 'toggle-expand' }); } catch (_) {}
    }
    return pushState();
  }

  function updatePref(patch) {
    if (!patch || typeof patch !== 'object') return getSnapshot();
    if (typeof patch.enabled === 'boolean') return setEnabled(patch.enabled);
    if (patch.style === 'auto' || patch.style === 'notch' || patch.style === 'capsule') pref.style = patch.style;
    if (typeof patch.followCursor === 'boolean') pref.followCursor = patch.followCursor;
    if (typeof patch.idleHide === 'boolean') pref.idleHide = patch.idleHide;
    if (patch.resetOffset) {
      const d = pickDisplay();
      delete pref.offsets[String(d.id)];
    }
    savePref();
    if (iw && !iw.isDestroyed()) positionWindow();
    return pushState();
  }

  function setTheme(theme) {
    if (theme === 'dark' || theme === 'light') {
      currentTheme = theme;
      pushState();
    }
  }

  function registerShortcut() {
    if (hiddenForTest || !pref.enabled) return;
    try {
      shortcutOk = globalShortcut.register(SHORTCUT, () => {
        if (pref.enabled && !mainFocused) peek({ quickInput: true });
      });
    } catch (_) { shortcutOk = false; }
  }

  function unregisterShortcut() {
    if (!shortcutOk) return;
    try { globalShortcut.unregister(SHORTCUT); } catch (_) {}
    shortcutOk = false;
  }

  function bindIpc() {
    const fromIsland = (e) => iw && !iw.isDestroyed() && e.sender === iw.webContents;
    const fromMain = (e) => { const mw = getMainWin(); return mw && !mw.isDestroyed() && e.sender === mw.webContents; };

    ipcMain.handle('hola:island-get', (e) => (fromIsland(e) || fromMain(e) ? getSnapshot() : null));
    ipcMain.handle('hola:island-set', (e, patch) => (fromIsland(e) || fromMain(e) ? updatePref(patch) : null));
    ipcMain.handle('hola:island-peek', (e, opts) => (fromMain(e) ? peek(opts || {}) : null));

    ipcMain.on('hola:island-theme', (e, theme) => { if (fromMain(e)) setTheme(String(theme || '')); });
    ipcMain.on('hola:island-hit', (e, data) => {
      if (!fromIsland(e) || !data) return;
      expanded = !!data.expanded;
      const r = data.rect;
      if (r && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(r[k]))) hitRect = r;
      else hitRect = null;
      if (!expanded && !hitRect) setInteractive(false);
    });
    ipcMain.on('hola:island-interactive', (e, on) => { if (fromIsland(e)) setInteractive(!!on); });
    ipcMain.on('hola:island-focus', (e, on) => { if (fromIsland(e)) setInputFocus(!!on); });
    ipcMain.on('hola:island-open-url', (e, url) => {
      if (!fromIsland(e)) return;
      const u = String(url || '').trim();
      if (SAFE_EXTERNAL_URL.test(u)) { try { shell.openExternal(u); } catch (_) {} }
    });
    ipcMain.on('hola:island-open-main', (e, convId) => {
      if (!fromIsland(e)) return;
      setInputFocus(false);
      expanded = false;
      showMainWin();
      const mw = getMainWin();
      if (convId && mw && !mw.isDestroyed()) {
        try { mw.webContents.send('hola:open-conv', String(convId)); } catch (_) {}
      }
    });
    ipcMain.on('hola:island-drag', (e, a) => {
      if (!fromIsland(e) || !a || !iw || iw.isDestroyed()) return;
      const d = pickDisplay();
      const info = inspectDisplay(d);
      if (info.form === 'notch') return;
      if (a.op === 'start') {
        dragAnchor = { startScreenX: Number(a.screenX) || 0, startOffset: Number(pref.offsets[info.id]) || 0, displayId: info.id };
      } else if (a.op === 'move' && dragAnchor) {
        const dx = (Number(a.screenX) || 0) - dragAnchor.startScreenX;
        const off = clampOffset(info, dragAnchor.startOffset + dx);
        pref.offsets[info.id] = off;
        const b = calcBounds(info);
        cachedInfo = info;
        cachedBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
        try { iw.setBounds(cachedBounds, false); } catch (_) {}
      } else if (a.op === 'end' && dragAnchor) {
        dragAnchor = null;
        savePref();
        pushState();
      }
    });
  }

  function onDisplayChange() {
    if (!iw || iw.isDestroyed()) return;
    ensureAllSpaces();
    positionWindow();
    pushState();
  }

  function onActiveSpaceChange() {
    if (destroyed || !pref.enabled || hiddenForTest) return;
    syncMainFocus();
    if (mainFocused || !iw || iw.isDestroyed()) return;
    // 切进/切出 macOS 应用或网页全屏 Space 后，主动在当前 Space 重新置顶展示，避免系统滞留旧 Space
    setTimeout(() => {
      if (destroyed || !pref.enabled || mainFocused || hiddenForTest || !iw || iw.isDestroyed()) return;
      ensureAllSpaces();
      positionWindow();
      iw.showInactive();
      applyLevel();
    }, 120);
  }

  function start() {
    bindIpc();
    attachMainWindow();
    if (pref.enabled) registerShortcut();
    app.on('browser-window-focus', onAppWinFocus);
    app.on('browser-window-blur', onAppWinFocus);
    screen.on('display-metrics-changed', onDisplayChange);
    screen.on('display-added', onDisplayChange);
    screen.on('display-removed', onDisplayChange);
    if (process.platform === 'darwin' && systemPreferences && typeof systemPreferences.subscribeWorkspaceNotification === 'function') {
      try {
        spaceSubId = systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', onActiveSpaceChange);
      } catch (_) { spaceSubId = null; }
    }
    nativeTheme.on('updated', () => {
      currentTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
      pushState();
    });
    if (pref.enabled && !hiddenForTest) createWin();
    else notifyMain();
  }

  function destroy() {
    destroyed = true;
    stopCursorWatch();
    unregisterShortcut();
    if (spaceSubId != null && process.platform === 'darwin' && systemPreferences && typeof systemPreferences.unsubscribeWorkspaceNotification === 'function') {
      try { systemPreferences.unsubscribeWorkspaceNotification(spaceSubId); } catch (_) {}
      spaceSubId = null;
    }
    try { app.removeListener('browser-window-focus', onAppWinFocus); } catch (_) {}
    try { app.removeListener('browser-window-blur', onAppWinFocus); } catch (_) {}
    try { screen.removeListener('display-metrics-changed', onDisplayChange); } catch (_) {}
    try { screen.removeListener('display-added', onDisplayChange); } catch (_) {}
    try { screen.removeListener('display-removed', onDisplayChange); } catch (_) {}
    if (iw && !iw.isDestroyed()) { try { iw.destroy(); } catch (_) {} }
    iw = null;
  }

  return { start, destroy, getSnapshot, setEnabled, peek, updatePref, setTheme, attachMainWindow, getWindow: () => iw };
}

module.exports = { createIsland };
