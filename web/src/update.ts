// 主动告诉用户有新版本（老板 2026-11-10："再增加一个新版本推送的功能，主动让用户知道我们有新版本了"）。
// 以前：外壳只在启动时和每 6 小时查一次，查到了弹一次窗，点了"稍后"就再也不提，编程 / 创作页还收不到那个弹窗。
// 现在：三个页面的左下角都有一条"新版本"提示，一直留到更新为止；页面每半小时看一眼官网的版本表，
// 有更新的就让外壳去下载、核对（走的还是原来那套签名核对），准备好了发一条系统通知。老外壳（3.0 起）也能用。
import { useSyncExternalStore } from 'react';
import { get } from './api.ts';
import { t } from './store.ts';
import { ask } from './ui/ask.ts';

export type Upd = { status: 'ready' | 'needs-shell' | 'site'; version: string; page?: string };
let cur: Upd | null = null;
let running = '';
let askedFor = '', askedAt = 0, lastTick = 0;
const subs = new Set<() => void>();
const desk = () => (window as any).holaDesktop || null;
const parts = (v: string) => String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
export function newer(a: string, b: string) { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }

function tell(u: Upd) {
  // 同一个版本只通知一次；人就在窗口前时不弹系统通知（左下角已经看得到）
  try { if (localStorage.getItem('hola.updTold') === u.version) return; localStorage.setItem('hola.updTold', u.version); } catch (_) {}
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  const N = (window as any).Notification;
  const body = u.status === 'ready' ? t(`HolaBot ${u.version} 已经准备好，重启一下就更新。`, `HolaBot ${u.version} is ready. Restart to update.`) : t(`HolaBot ${u.version} 发布了，需要下载新的安装包。`, `HolaBot ${u.version} is out. It needs the new installer.`);
  const show = () => { try { const n = new N(t('HolaBot 有新版本了', 'A new HolaBot is here'), { body }); n.onclick = () => window.focus(); } catch (_) {} };
  if (N && N.permission === 'granted') show();
  else if (N && N.permission !== 'denied') N.requestPermission().then((p: string) => { if (p === 'granted') show(); }).catch(() => {});
  try { const d = desk(); if (d && d.attention) d.attention(); } catch (_) {}
}

// 外壳报来的状态：准备好了（重启就更新）/ 要下新的安装包 → 记下来；正在查、正在下载时不动；确认是最新的才收起
export function setUpdate(u: any) {
  const st = u && u.status;
  if (st === 'checking' || st === 'downloading' || st === 'error' || st === 'idle' || !st) return;
  const ok = (st === 'ready' || st === 'needs-shell' || st === 'site') && u.version && (!running || newer(String(u.version), running));
  const next: Upd | null = ok ? { status: st, version: String(u.version), page: u.page || '' } : null;
  if ((next && cur && next.status === cur.status && next.version === cur.version) || (!next && !cur)) return;
  cur = next;
  for (const f of subs) f();
  if (cur) tell(cur);
}

async function tick() {
  lastTick = Date.now();
  if (!running) return;
  let j: any;
  try { j = await get('cloud/versions'); } catch (_) { return; }
  const latest = ((j && j.versions) || []).map((v: any) => String(v.version)).reduce((a: string, b: string) => (newer(b, a) ? b : a), '');
  if (!latest || !newer(latest, running) || (cur && !newer(latest, cur.version))) return;
  const d = desk();
  // 不是桌面版（自己用浏览器开的）：没法自己更新，指到官网
  if (!d || !d.updates) { if (j.site) setUpdate({ status: 'site', version: latest, page: j.site }); return; }
  // 同一个版本 6 小时内只让外壳查一次（查不到多半是这一份不能自动更新，比如开发版）
  if (askedFor === latest && Date.now() - askedAt < 6 * 3600e3) return;
  askedFor = latest; askedAt = Date.now();
  try { setUpdate(await d.updates.check()); } catch (_) {}
}

let started = false;
export function startUpdate(version: string) {
  running = String(version || '');
  if (started) return;
  started = true;
  (window as any).__holaUpdate = setUpdate;   // 自动测试用
  const d = desk();
  if (d && d.updates) {
    try { d.updates.onProgress((u: any) => setUpdate(u)); } catch (_) {}
    try { d.updates.state().then((u: any) => setUpdate(u)).catch(() => {}); } catch (_) {}
  }
  setTimeout(tick, 30000);
  setInterval(() => { if (Date.now() - lastTick >= 30 * 60e3) tick(); }, 60e3);
  window.addEventListener('focus', () => { if (Date.now() - lastTick >= 30 * 60e3) tick(); });
}

// 点那条提示：准备好了的问一句再重启（正在干的活会被叫停）；要新安装包的直接打开下载页
export async function applyUpdate() {
  const u = cur, d = desk();
  if (!u) return;
  if (u.status === 'site') { if (u.page && /^https:\/\//.test(u.page)) window.open(u.page, '_blank', 'noopener'); return; }
  if (!d || !d.updateAnswer) return;
  if (u.status === 'needs-shell') { d.updateAnswer('download'); return; }
  const ok = await ask(t(`HolaBot ${u.version} 已经准备好\n\n新版本已下载并通过官方签名核对，重启后生效。正在干的活会被叫停。`, `HolaBot ${u.version} is ready\n\nThe new version has been downloaded and its official signature verified. It takes effect after a restart. Work in progress will be stopped.`), { ok: t('立即重启', 'Restart now'), cancel: t('稍后', 'Later') });
  if (ok) d.updateAnswer('restart');
}

export function useUpdate(): Upd | null {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => cur);
}
