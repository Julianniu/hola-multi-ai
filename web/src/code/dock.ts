// 编程模式中间那一块现在摆成什么样（layout.ts 的数据 + 记到本机 + 跟老的 tabs / active 对上）。
// 每个项目记自己的一份（localStorage hola5.dock.<项目>），重开 Hola 还是原来的摆法。
import { create } from 'zustand';
import { get, post, type Json } from '../api.ts';
import { S, useStore, t, type Tab } from '../store.ts';
import * as L from './layout.ts';

export type { Pane, Group, Col, Layout, Where, PaneKind } from './layout.ts';

type DockState = { project: string; layout: L.Layout };
export const useDock = create<DockState>(() => ({ project: '', layout: L.empty() }));
export const dock = () => useDock.getState().layout;

const KEY = (project: string) => 'hola5.dock.' + project;
let saveT: ReturnType<typeof setTimeout> | null = null;
// 这个项目的摆法读完、终端也对完了没有。没对完之前不往本机记：
// 5.9.2 以前，刚打开项目就重开页面（切模式就是重开）或者马上换到别的项目，记下的是"还没开出终端"的半截摆法，
// 下次打开它不算第一次用、后台也没有它的终端，于是这个项目从此一个终端都没有（GitHub 上"编程模式"那条测试时过时不过就是这个）
let ready = false;
function saveNow() {
  if (saveT) { clearTimeout(saveT); saveT = null; }
  const { project, layout } = useDock.getState();
  if (!project || !ready) return;
  try { localStorage.setItem(KEY(project), JSON.stringify(L.dump(layout))); } catch (_) {}
}
// 老的 tabs / active（文件树高亮、关标签时清文件、编辑器的模型清理都看它们）跟着新的摆法走
function mirror(l: L.Layout) {
  const tabs: Tab[] = Object.values(l.panes).filter((p) => p.kind === 'file' || p.kind === 'diff' || p.kind === 'web')
    .map((p) => ({ key: p.key, kind: p.kind as Tab['kind'], path: p.path || '', msg: p.msg, task: p.task, title: p.title, url: p.url }));
  const active = L.activeKey(l);
  const st = S();
  const same = st.active === active && st.tabs.length === tabs.length && st.tabs.every((x, i) => x.key === tabs[i].key && x.url === tabs[i].url);
  if (!same) st.set({ tabs, active });
}
export function apply(f: (l: L.Layout) => L.Layout) {
  const cur = useDock.getState();
  const next = f(cur.layout);
  if (next === cur.layout) return;
  useDock.setState({ layout: next });
  mirror(next);
  if (!saveT) saveT = setTimeout(saveNow, 400);
}
addEventListener('pagehide', saveNow);

// ---------------------------------------------------------------- 各种标签

let n = 0;
const uid = (p: string) => (p + Date.now().toString(36) + (++n).toString(36)).slice(0, 16);
export const fileKey = (p: string) => 'f:' + p;
export const diffKey = (task: string, msg: string, p: string) => `d:${task}:${msg}:${p}`;
export const termKey = (id: string) => 't:' + id;
const base = (p: string) => p.split('/').pop() || p;
const hostOf = (u: string) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');

export const openPane = (p: L.Pane, where: L.Where = 'auto') => apply((l) => L.open(l, p, where));
export const filePane = (path: string): L.Pane => ({ key: fileKey(path), kind: 'file', path, title: base(path) });
export const diffPane = (task: string, msg: string, path: string): L.Pane => ({ key: diffKey(task, msg, path), kind: 'diff', path, task, msg, title: base(path) });
export const openChanges = (where: L.Where = 'auto') => openPane({ key: 'changes', kind: 'changes', title: '' }, where);
export const openTasks = (where: L.Where = 'auto') => openPane({ key: 'tasks', kind: 'tasks', title: '' }, where);

// 浏览器。三种：
// - 本机网址（自己项目跑起来的开发服务器）：页面里的预览框（内置浏览器为了安全不碰本机地址）；key 固定是 'web'，再开一个本机网址就换它的地址
// - 外面的网页：桌面版里是内置浏览器的一格（和聊天里多开的格子同一种，登录是共用的）
// - 搭子的浏览器（room）：搭子用浏览器工具打开的网页，跟着当前任务走；只有一个
export function openLocalPreview(url: string, where: L.Where = 'auto') {
  const had = dock().panes.web;
  if (had) apply((l) => L.focus(L.patch(l, 'web', { url, title: hostOf(url) }), 'web'));
  else openPane({ key: 'web', kind: 'web', url, title: hostOf(url) }, where);
}
export function openBrowser(url = '', where: L.Where = 'auto') {
  const tab = uid('c');
  openPane({ key: 'web:' + tab, kind: 'web', url, title: url ? hostOf(url) : '', tab }, where);
}
export const ROOM = 'web:room';
// 自己冒出来的一格（搭子开了网页、这一轮改了文件）：不盖住正在看的东西。只有一栏就在右边新开一栏；已经有两栏以上，放进不是正在用的那一栏
function beside(pane: L.Pane, grab: boolean) {
  const l = dock();
  if (l.panes[pane.key]) { apply((x) => { const g = L.groupOf(x, pane.key)!; const y = L.focus(x, pane.key); return grab || L.isDock(x, g.id) ? y : L.focusGroup(y, x.focus); }); return; }
  const f = L.groupById(l, l.focus);
  const fc = f && !L.isDock(l, f.id) ? L.colOf(l, f.id) : l.cols[0] || null;
  const keep = (x: L.Layout, y: L.Layout) => (grab || !L.groupById(y, x.focus) ? y : L.focusGroup(y, x.focus));
  if (l.cols.length >= 2) { const dst = [...l.cols].reverse().find((c) => c !== fc)!.groups[0]; apply((x) => keep(x, L.open(x, pane, { group: dst.id }))); }
  else if (l.cols.length === 1) apply((x) => keep(x, L.open(L.focusGroup(x, x.cols[0].groups[0].id), pane, 'right')));
  else apply((x) => keep(x, L.open(x, pane, 'right')));
}
// 搭子打开了网页：浏览器那一格要出现
export const revealRoom = () => beside({ key: ROOM, kind: 'web', title: '', room: true }, true);
// 这一轮改了文件：改动那一格要出现
export const revealChanges = () => beside({ key: 'changes', kind: 'changes', title: '' }, false);

// ---------------------------------------------------------------- 终端

type TermInfo = { id: string; title: string; mode: 'pty' | 'line'; alive: boolean };
export const terms = create<{ list: TermInfo[] }>(() => ({ list: [] }));
const termTitle = () => t('终端', 'Terminal');
// 刚点出来的新终端：一出现就能打字
export const freshTerms = new Set<string>();
export async function newTerminal(where: L.Where = 'auto') {
  const project = S().projectId;
  if (!project) return;
  const j = await post('code/term/open', { project, cols: 100, rows: 12 });
  if (!j.id || S().projectId !== project) return;
  terms.setState({ list: [...terms.getState().list, j as any] });
  freshTerms.add(j.id);
  openPane({ key: termKey(j.id), kind: 'term', term: j.id, title: termTitle() }, where);
}
export async function closePane(key: string) {
  const p = dock().panes[key];
  if (!p) return;
  if (p.kind === 'term' && p.term) { await post('code/term/kill', { id: p.term }); terms.setState({ list: terms.getState().list.filter((x) => x.id !== p.term) }); }
  apply((l) => L.close(l, key));
}

// 换项目（或刚打开页面）：读回这个项目记下的摆法，再跟后台现有的终端对一遍。
// 记下的终端重开 Hola 之后已经不在了：在原来的位置各开一个新的（最多四个）；后台有、页面没有的放进底栏；第一次用就在底栏开一个，和以前一样
let loadSeq = 0;
export async function loadProject(project: string) {
  const my = ++loadSeq;
  saveNow();
  ready = false;
  let l = L.empty(), first = true;
  if (project) {
    try { const raw = localStorage.getItem(KEY(project)); if (raw) { l = L.restore(JSON.parse(raw)); first = false; } } catch (_) {}
    // 记下的摆法里一格都没有（以前记下的半截摆法就是这样）：当第一次用，下面会在底栏补一个终端
    if (!Object.keys(l.panes).length) first = true;
  }
  // 搭子的浏览器跟着任务走，对比是某一轮的：都照样留着；外壳没有内置浏览器时，那几格也留着（格子里会说明）
  useDock.setState({ project, layout: l });
  mirror(l);
  terms.setState({ list: [] });
  if (!project) return;
  const j: Json = await get('code/term/list?project=' + encodeURIComponent(project));
  if (my !== loadSeq) return;
  const live: TermInfo[] = j.terms || [];
  const used = new Set<string>();
  let born = 0;
  for (const p of Object.values(dock().panes)) {
    if (p.kind !== 'term') continue;
    if (live.some((x) => x.id === p.term)) { used.add(p.term!); continue; }
    // 原来的终端没了：原地换一个新的
    const g = L.groupOf(dock(), p.key);
    const nw: Json = born++ < 4 && g ? await post('code/term/open', { project, cols: 100, rows: 12 }) : {};
    if (my !== loadSeq) return;
    if (nw.id && g) {
      live.push(nw as any); used.add(nw.id);
      const wasActive = g.active === p.key, keep = dock().focus;
      apply((x) => { let y = L.open(x, { key: termKey(nw.id), kind: 'term', term: nw.id, title: termTitle() }, { group: g.id }); y = L.close(y, p.key); if (!wasActive && L.groupById(y, g.id)) y = L.focus(y, g.active); return L.focusGroup(y, keep); });
    } else apply((x) => L.close(x, p.key));
  }
  const keep = dock().focus;
  for (const x of live) if (!used.has(x.id)) apply((y) => L.open(y, { key: termKey(x.id), kind: 'term', term: x.id, title: termTitle() }, 'dock'));
  if (first && !live.length) {
    const nw: Json = await post('code/term/open', { project, cols: 100, rows: 12 });
    if (my !== loadSeq) return;
    if (nw.id) { live.push(nw as any); apply((y) => L.open(y, { key: termKey(nw.id), kind: 'term', term: nw.id, title: termTitle() }, 'dock')); }
  }
  if (keep) apply((y) => L.focusGroup(y, keep));
  terms.setState({ list: live });
  ready = true;
  saveNow();
}
useStore.subscribe((s, prev) => { if (s.projectId !== prev.projectId) loadProject(s.projectId); });
if (S().projectId) loadProject(S().projectId);

// 测试和排查用：看现在的摆法
(window as any).__holaDock = { get: dock, apply, L };
