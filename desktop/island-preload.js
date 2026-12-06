// Hola 6.0 · 独立桌面灵动岛窗口的受限桥接（sandbox + contextIsolation）
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('holaIsland', {
  platform: process.platform,
  getEnv: () => ipcRenderer.invoke('hola:island-get'),
  setPref: (patch) => ipcRenderer.invoke('hola:island-set', patch),
  setHitRect: (rect, expanded) => ipcRenderer.send('hola:island-hit', { rect, expanded: !!expanded }),
  setInteractive: (on) => ipcRenderer.send('hola:island-interactive', !!on),
  setInputFocus: (on) => ipcRenderer.send('hola:island-focus', !!on),
  openMain: (convId) => ipcRenderer.send('hola:island-open-main', convId ? String(convId) : ''),
  openExternal: (url) => ipcRenderer.send('hola:island-open-url', url ? String(url) : ''),
  drag: (op, screenX) => ipcRenderer.send('hola:island-drag', { op: String(op), screenX: Number(screenX) || 0 }),
  onEnv: (fn) => {
    const h = (_, env) => fn(env);
    ipcRenderer.on('hola:island-env', h);
    return () => ipcRenderer.removeListener('hola:island-env', h);
  },
  onCmd: (fn) => {
    const h = (_, cmd) => fn(cmd);
    ipcRenderer.on('hola:island-cmd', h);
    return () => ipcRenderer.removeListener('hola:island-cmd', h);
  },
});
