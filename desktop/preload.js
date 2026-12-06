// 桌面版给页面开的一个小口子：页面只能通过这里跟外壳说话（换标题栏颜色、控制内置浏览器）。
// 页面里用 window.holaDesktop 判断"是不是在桌面版里"；不在（网页版、压缩包版、老版本外壳）就没有这个对象，功能自动不显示。
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// 内置浏览器的状态从两条路过来：外壳主动推的（onState），和页面问了以后的回信（open / back / state……）。谁先到不一定：
// 回信是早先算的，要是比后来推的那条还晚到，就会把新状态盖回旧的（进度条卡在"加载中"不消失）。外壳给每次算的状态编了号（seq），
// 这里按号认新旧：晚到的旧状态，换成已经见过的最新那份；它自己带的话（error、reveal 这些）照样留着。
const newest = new Map();
function fresh(key, s) {
  if (!s || typeof s.seq !== 'number') return s;
  const had = newest.get(key);
  if (had && had.seq > s.seq) return { ...s, url: had.url, title: had.title, loading: had.loading, canBack: had.canBack, canForward: had.canForward, seq: had.seq };
  newest.set(key, s);
  return s;
}
const roomAsk = (a) => ipcRenderer.invoke('hola:browser', a).then((s) => fresh('r:' + (s && s.room), s));
const tabAsk = (id, a) => ipcRenderer.invoke('hola:browser-tab', { ...a, id: String(id) }).then((s) => fresh('t:' + String(id), s));

contextBridge.exposeInMainWorld('holaDesktop', {
  shell: 10, // 10 起有独立原生桌面灵动岛（island）；9 起每个对话一间自己的内置浏览器（browser.room），换对话时多开的格子不关； 8 起分屏能多开浏览器（browser.tab）；7 起有密码保存器（vault）、透明底的托盘图标； 6.0 起编程模式有完整终端（node-pty）； 外壳能力的版本：1.1 起有标题栏和内置浏览器；2.0 起有托盘和页面画的更新提示；3.0 起设置里能手动检查更新；3.2 起能弹出选文件夹的窗口
  pickFolder: (start) => ipcRenderer.invoke('hola:pick-folder', start ? String(start) : ''),
  // 外壳 3.0 起：设置里的"检查更新"。check() 返回最后的结果；检查、下载的过程通过 onProgress 推过来
  // 外壳 3.0 起（Windows）：窗口按钮由页面自己画（右上角的玻璃胶囊），通过这里最小化 / 最大化 / 关闭（关闭 = 缩到托盘）
  win: process.platform === 'win32' ? {
    minimize: () => ipcRenderer.send('hola:win', 'min'),
    toggleMaximize: () => ipcRenderer.send('hola:win', 'max'),
    close: () => ipcRenderer.send('hola:win', 'close'),
    state: () => ipcRenderer.invoke('hola:win-state'),
    onState: (fn) => ipcRenderer.on('hola:win-state', (_, s) => fn(s)),
  } : null,
  updates: {
    check: () => ipcRenderer.invoke('hola:update-check'),
    state: () => ipcRenderer.invoke('hola:update-state'),
    onProgress: (fn) => ipcRenderer.on('hola:update-progress', (_, u) => fn(u)),
  },
  platform: process.platform,
  setTitleBarColors: (bg, fg) => ipcRenderer.send('hola:titlebar', { bg: String(bg), fg: String(fg) }),
  // 有事等老板（比如队友要点网页）而 Hola 不在前台：任务栏图标闪一闪
  attention: () => ipcRenderer.send('hola:attention'),
  // 外壳 2.0 起：更新提示交给页面自己画（页面先说一声自己会画）
  ui: (info) => ipcRenderer.send('hola:ui', { updates: !!(info && info.updates) }),
  onUpdate: (fn) => ipcRenderer.on('hola:update', (_, u) => fn(u)),
  updateAnswer: (a) => ipcRenderer.send('hola:update-answer', String(a)),
  // 外壳 7 起：密码保存器。list() 只有网站和用户名；密码只能存进去，拿不出来
  vault: {
    list: () => ipcRenderer.invoke('hola:vault', { op: 'list' }),
    save: (origin, user, password) => ipcRenderer.invoke('hola:vault', { op: 'save', origin: String(origin), user: String(user), password: String(password) }),
    remove: (id) => ipcRenderer.invoke('hola:vault', { op: 'remove', id: String(id) }),
    allow: (origin) => ipcRenderer.invoke('hola:vault', { op: 'allow', origin: String(origin) }),
    answer: (a) => ipcRenderer.invoke('hola:vault', { op: 'answer', answer: String(a) }),
    onOffer: (fn) => ipcRenderer.on('hola:vault-offer', (_, o) => fn(o)),
  },
  // 外壳 10 起：独立原生桌面灵动岛控制与从灵动岛跳转对话
  island: {
    get: () => ipcRenderer.invoke('hola:island-get'),
    set: (patch) => ipcRenderer.invoke('hola:island-set', patch),
    peek: (opts) => ipcRenderer.invoke('hola:island-peek', opts || {}),
    setTheme: (theme) => ipcRenderer.send('hola:island-theme', String(theme || '')),
    onState: (fn) => { const h = (_, s) => fn(s); ipcRenderer.on('hola:island-state', h); return () => ipcRenderer.removeListener('hola:island-state', h); },
  },
  onOpenConv: (fn) => { const h = (_, id) => fn(id); ipcRenderer.on('hola:open-conv', h); return () => ipcRenderer.removeListener('hola:open-conv', h); },
  browser: {
    // 外壳 8 起：分屏里多开的浏览器格子（id 是页面给每一格起的名字）
    tab: {
      open: (id, url) => tabAsk(id, { op: 'open', url: String(url) }),
      back: (id) => tabAsk(id, { op: 'back' }),
      forward: (id) => tabAsk(id, { op: 'forward' }),
      reload: (id) => tabAsk(id, { op: 'reload' }),
      state: (id) => tabAsk(id, { op: 'state' }),
      close: (id) => { newest.delete('t:' + String(id)); return ipcRenderer.invoke('hola:browser-tab', { op: 'close', id: String(id) }); },
      setBounds: (id, rect) => ipcRenderer.send('hola:browser-tab-bounds', { id: String(id), rect }),
      onState: (fn) => ipcRenderer.on('hola:browser-tab-state', (_, s) => fn(fresh('t:' + (s && s.id), s))),
    },
    // 告诉外壳浏览器区域在窗口里的位置（外壳把真正的网页摆在那儿）；null = 收起
    setBounds: (rect) => ipcRenderer.send('hola:browser-bounds', rect),
    // 外壳 9：换对话了，现在看的是这一间（key = 对话的编号）；返回这一间现在的状态
    room: (key) => roomAsk({ op: 'room', key: String(key || '') }),
    open: (url) => roomAsk({ op: 'open', url: String(url) }),
    back: () => roomAsk({ op: 'back' }),
    forward: () => roomAsk({ op: 'forward' }),
    reload: () => roomAsk({ op: 'reload' }),
    state: () => roomAsk({ op: 'state' }),
    onState: (fn) => ipcRenderer.on('hola:browser-state', (_, s) => fn(fresh('r:' + (s && s.room), s))),
  },
});
