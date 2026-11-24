// 编程模式中间那一块的摆法（老板 2026-11-24："应该可以开很多个子界面，有浏览器的，有环境的，有阅读器的……按照 Claude 的模式来"）。
// 一个"子界面"（pane）= 一个标签：文件、对比、浏览器、终端、改动、进展。标签放在"组"里，组可以左右并排成几栏，一栏里还能上下叠两组，
// 最下面另有一条通栏的底栏（默认放终端，和以前一样）。这个文件只管数据怎么变，不碰页面，所以能直接在测试里跑。
export type PaneKind = 'file' | 'diff' | 'web' | 'term' | 'changes' | 'tasks';
export type Pane = {
  key: string; kind: PaneKind; title: string;
  path?: string; task?: string; msg?: string;   // 文件 / 对比
  url?: string;                                   // 浏览器：现在的网址
  room?: boolean;                                 // 浏览器：搭子用的那一个（跟着当前任务走）
  tab?: string;                                   // 浏览器：外壳里那个网页窗口的名字
  term?: string;                                  // 终端：后台那个终端的编号
};
export type Group = { id: string; tabs: string[]; active: string; size: number };
export type Col = { id: string; size: number; groups: Group[] };
export type Layout = { v: 1; panes: Record<string, Pane>; cols: Col[]; dock: Group | null; dockOpen: boolean; focus: string; seq: number };
export type Where = 'auto' | 'right' | 'down' | 'dock' | { group: string };

export const MAX_COLS = 3;
export const MAX_ROWS = 2;
const KINDS: PaneKind[] = ['file', 'diff', 'web', 'term', 'changes', 'tasks'];

export const empty = (): Layout => ({ v: 1, panes: {}, cols: [], dock: null, dockOpen: true, focus: '', seq: 0 });

function nid(l: Layout, p: string): [Layout, string] { const seq = l.seq + 1; return [{ ...l, seq }, p + seq]; }
export const groups = (l: Layout): Group[] => [...l.cols.flatMap((c) => c.groups), ...(l.dock ? [l.dock] : [])];
export const groupOf = (l: Layout, key: string): Group | null => groups(l).find((g) => g.tabs.includes(key)) || null;
export const groupById = (l: Layout, id: string): Group | null => groups(l).find((g) => g.id === id) || null;
export const colOf = (l: Layout, gid: string): Col | null => l.cols.find((c) => c.groups.some((g) => g.id === gid)) || null;
export const isDock = (l: Layout, gid: string) => !!l.dock && l.dock.id === gid;
// 现在"在用"的那一组里摆在面上的标签（文件树高亮、面包屑用）
export function activeKey(l: Layout): string {
  const g = groupById(l, l.focus);
  if (g && !isDock(l, g.id)) return g.active;
  const first = l.cols[0] && l.cols[0].groups[0];
  return first ? first.active : '';
}

function mapGroups(l: Layout, f: (g: Group) => Group): Layout {
  return { ...l, cols: l.cols.map((c) => ({ ...c, groups: c.groups.map(f) })), dock: l.dock ? f(l.dock) : null };
}
// 空的组、空的栏拿掉；"在用"的那一组没了就换一组
function tidy(l: Layout): Layout {
  const cols = l.cols.map((c) => ({ ...c, groups: c.groups.filter((g) => g.tabs.length) })).filter((c) => c.groups.length);
  const dock = l.dock && l.dock.tabs.length ? l.dock : null;
  const fix = (g: Group): Group => (g.tabs.includes(g.active) ? g : { ...g, active: g.tabs[g.tabs.length - 1] || '' });
  let n: Layout = { ...l, cols: cols.map((c) => ({ ...c, groups: c.groups.map(fix) })), dock: dock ? fix(dock) : null };
  if (!groupById(n, n.focus)) n = { ...n, focus: (n.cols[0] && n.cols[0].groups[0] ? n.cols[0].groups[0].id : n.dock ? n.dock.id : '') };
  return n;
}

// 新开的标签默认放哪：终端去底栏；其他的放进"在用"的那一组（在用的是底栏，就放第一栏）
function target(l: Layout, pane: Pane): Group | null {
  if (pane.kind === 'term') return l.dock;
  const f = groupById(l, l.focus);
  if (f && !isDock(l, f.id)) return f;
  return l.cols[0] ? l.cols[0].groups[0] : null;
}

function addTo(l: Layout, gid: string, key: string): Layout {
  return { ...mapGroups(l, (g) => (g.id === gid ? { ...g, tabs: g.tabs.includes(key) ? g.tabs : [...g.tabs, key], active: key } : g)), focus: gid };
}
function newCol(l: Layout, key: string, at: number): Layout {
  let gid: string, cid: string;
  [l, gid] = nid(l, 'g'); [l, cid] = nid(l, 'c');
  const size = l.cols.length ? l.cols.reduce((n, c) => n + c.size, 0) / l.cols.length : 1;
  const cols = l.cols.slice();
  cols.splice(Math.max(0, Math.min(cols.length, at)), 0, { id: cid, size, groups: [{ id: gid, tabs: [key], active: key, size: 1 }] });
  return { ...l, cols, focus: gid };
}
function newRow(l: Layout, col: Col, key: string): Layout {
  let gid: string;
  [l, gid] = nid(l, 'g');
  const size = col.groups.reduce((n, g) => n + g.size, 0) / col.groups.length;
  return { ...l, cols: l.cols.map((c) => (c.id === col.id ? { ...c, groups: [...c.groups, { id: gid, tabs: [key], active: key, size }] } : c)), focus: gid };
}
function toDock(l: Layout, key: string): Layout {
  if (l.dock) return { ...addTo(l, l.dock.id, key), dockOpen: true };
  let gid: string;
  [l, gid] = nid(l, 'g');
  return { ...l, dock: { id: gid, tabs: [key], active: key, size: 1 }, dockOpen: true, focus: gid };
}

// 把一个已经登记的标签放到某个位置（它原来不在任何组里）
function place(l: Layout, key: string, where: Where): Layout {
  const pane = l.panes[key];
  if (where === 'dock') return toDock(l, key);
  if (typeof where === 'object') { const g = groupById(l, where.group); if (g) return isDock(l, g.id) ? { ...addTo(l, g.id, key), dockOpen: true } : addTo(l, g.id, key); where = 'auto'; }
  if (where === 'right') {
    const f = groupById(l, l.focus), c = f ? colOf(l, f.id) : null;
    const at = c ? l.cols.indexOf(c) + 1 : l.cols.length;
    if (l.cols.length < MAX_COLS) return newCol(l, key, at);
    // 栏数到头了：放进右边那一栏（已经是最右就放它自己那一栏）
    const dst = l.cols[Math.min(l.cols.length - 1, at)];
    return addTo(l, dst.groups[0].id, key);
  }
  if (where === 'down') {
    const f = groupById(l, l.focus), c = (f && colOf(l, f.id)) || l.cols[l.cols.length - 1] || null;
    if (!c) return newCol(l, key, 0);
    if (c.groups.length < MAX_ROWS) return newRow(l, c, key);
    return addTo(l, c.groups[c.groups.length - 1].id, key);
  }
  const g = target(l, pane);
  if (g) return isDock(l, g.id) ? { ...addTo(l, g.id, key), dockOpen: true } : addTo(l, g.id, key);
  return pane.kind === 'term' ? toDock(l, key) : newCol(l, key, l.cols.length);
}

// 打开一个标签：已经开着就翻到它（顺手更新标题、网址）；没开就按 where 放
export function open(l: Layout, pane: Pane, where: Where = 'auto'): Layout {
  const had = l.panes[pane.key];
  if (had) return focus({ ...l, panes: { ...l.panes, [pane.key]: { ...had, ...pane } } }, pane.key);
  return tidy(place({ ...l, panes: { ...l.panes, [pane.key]: pane } }, pane.key, where));
}
export function focus(l: Layout, key: string): Layout {
  const g = groupOf(l, key);
  if (!g) return l;
  return { ...mapGroups(l, (x) => (x.id === g.id ? { ...x, active: key } : x)), focus: g.id, dockOpen: isDock(l, g.id) ? true : l.dockOpen };
}
export const focusGroup = (l: Layout, gid: string): Layout => (groupById(l, gid) && l.focus !== gid ? { ...l, focus: gid } : l);
export function patch(l: Layout, key: string, p: Partial<Pane>): Layout {
  const had = l.panes[key];
  if (!had) return l;
  const next = { ...had, ...p };
  if ((Object.keys(p) as (keyof Pane)[]).every((k) => had[k] === next[k])) return l;
  return { ...l, panes: { ...l.panes, [key]: next } };
}
export function close(l: Layout, key: string): Layout {
  if (!l.panes[key]) return l;
  const panes = { ...l.panes };
  delete panes[key];
  // 关掉的是面上那个：换成它左边的那个标签
  const n = mapGroups({ ...l, panes }, (g) => {
    const i = g.tabs.indexOf(key);
    if (i < 0) return g;
    const tabs = g.tabs.filter((k) => k !== key);
    return { ...g, tabs, active: g.active === key ? tabs[Math.max(0, i - 1)] || '' : g.active };
  });
  return tidy(n);
}
// 把标签挪个地方：另一组、右边新开一栏、这一栏下面、底栏
export function move(l: Layout, key: string, where: Where): Layout {
  const from = groupOf(l, key);
  if (!l.panes[key] || !from) return l;
  if (typeof where === 'object' && where.group === from.id) return focus(l, key);
  // 只有它一个标签的一栏再"往右"、底栏再"去底栏"：等于没动
  if (where === 'dock' && isDock(l, from.id)) return l;
  const anchor = { ...l, focus: isDock(l, from.id) ? l.focus : from.id };
  const out = mapGroups(anchor, (g) => {
    const i = g.tabs.indexOf(key);
    if (i < 0) return g;
    const tabs = g.tabs.filter((k) => k !== key);
    return { ...g, tabs, active: g.active === key ? tabs[Math.max(0, i - 1)] || '' : g.active };
  });
  return tidy(place(out, key, where));
}
// 拖分隔条：idx 和 idx+1 两栏（或同一栏里的两组）之间重新分
export function resizeCols(l: Layout, idx: number, a: number, b: number): Layout {
  if (!l.cols[idx] || !l.cols[idx + 1] || !(a > 0) || !(b > 0)) return l;
  return { ...l, cols: l.cols.map((c, i) => (i === idx ? { ...c, size: a } : i === idx + 1 ? { ...c, size: b } : c)) };
}
export function resizeRows(l: Layout, colId: string, idx: number, a: number, b: number): Layout {
  if (!(a > 0) || !(b > 0)) return l;
  return { ...l, cols: l.cols.map((c) => (c.id !== colId || !c.groups[idx + 1] ? c : { ...c, groups: c.groups.map((g, i) => (i === idx ? { ...g, size: a } : i === idx + 1 ? { ...g, size: b } : g)) })) };
}
export const setDockOpen = (l: Layout, on: boolean): Layout => (l.dockOpen === on ? l : { ...l, dockOpen: on });
// 所有栏一样宽、所有组一样高
export const even = (l: Layout): Layout => ({ ...l, cols: l.cols.map((c) => ({ ...c, size: 1, groups: c.groups.map((g) => ({ ...g, size: 1 })) })) });

// 从本机记录里读回来：不认识的、缺东西的一律丢掉，读不懂就是空的
export function restore(raw: unknown): Layout {
  const l = empty();
  if (!raw || typeof raw !== 'object') return l;
  const r = raw as any;
  if (r.v !== 1 || !r.panes || typeof r.panes !== 'object') return l;
  const str = (x: any, max = 2000) => (typeof x === 'string' && x.length <= max ? x : undefined);
  for (const [k, p] of Object.entries<any>(r.panes).slice(0, 60)) {
    if (!p || p.key !== k || !KINDS.includes(p.kind) || typeof p.title !== 'string') continue;
    const pane: Pane = { key: k, kind: p.kind, title: p.title.slice(0, 200) };
    for (const f of ['path', 'task', 'msg', 'url', 'tab', 'term'] as const) { const v = str(p[f]); if (v !== undefined) pane[f] = v; }
    if (p.room === true) pane.room = true;
    if ((pane.kind === 'file' || pane.kind === 'diff') && !pane.path) continue;
    if (pane.kind === 'diff' && (!pane.task || !pane.msg)) continue;
    if (pane.kind === 'term' && !pane.term) continue;
    l.panes[k] = pane;
  }
  const seen = new Set<string>();
  let n = 0;
  const grp = (g: any): Group | null => {
    if (!g || !Array.isArray(g.tabs)) return null;
    const tabs: string[] = [];
    for (const k of g.tabs) if (typeof k === 'string' && l.panes[k] && !seen.has(k)) { seen.add(k); tabs.push(k); }
    if (!tabs.length) return null;
    return { id: 'g' + (++n), tabs, active: tabs.includes(g.active) ? g.active : tabs[0], size: g.size > 0 && g.size < 1e6 ? Number(g.size) : 1 };
  };
  for (const c of Array.isArray(r.cols) ? r.cols.slice(0, MAX_COLS) : []) {
    const gs = (Array.isArray(c && c.groups) ? c.groups.slice(0, MAX_ROWS) : []).map(grp).filter(Boolean) as Group[];
    if (gs.length) l.cols.push({ id: 'c' + (++n), size: c.size > 0 && c.size < 1e6 ? Number(c.size) : 1, groups: gs });
  }
  l.dock = grp(r.dock);
  l.dockOpen = r.dockOpen !== false;
  for (const k of Object.keys(l.panes)) if (!seen.has(k)) delete l.panes[k];
  l.seq = n;
  const all = groups(l);
  const fi = Array.isArray(r.order) ? r.order.indexOf(r.focus) : -1;
  l.focus = all[fi] ? all[fi].id : all[0] ? all[0].id : '';
  return l;
}
// 记到本机的样子（order = 各组原来的编号，读回来时靠它找回"在用"的那一组）
export function dump(l: Layout) {
  return { v: 1, panes: l.panes, cols: l.cols, dock: l.dock, dockOpen: l.dockOpen, focus: l.focus, order: groups(l).map((g) => g.id) };
}
