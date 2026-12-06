// 多开分屏（老板 2026-11-10："内置浏览器，还有文件，是不是可以双开，不管是并排还是上下……三开四开都是有可能的"，
// "类似 claude desktop 的逻辑就行"）。右边那一块（#splitDock）里最多四格：
//   · 第一格就是原来的预览 / 内置浏览器（#split，搬来的老代码管着，队友用的浏览器也是它；外壳 9 起每个对话各有一间）；
//   · 多出来的格子在这里管：每格放一个文件预览，或者一个自己的浏览器（外壳 8 起，和第一个共用登录）。
// 规矩：点哪一格，哪一格就是"当前格"，接下来点聊天里的文件就开在它里面；浏览器开着时点文件，文件开到旁边新的一格，不顶掉浏览器；
// 每格右上角：再开一格、换排列（并排 / 上下 / 田字）、关闭。
import { t, useStore } from '../store.ts';
import { toast } from './util.ts';
import { L } from './legacy/port.ts';
import { C, useChat } from './cstore.ts';
import { afterOpen } from './actions.ts';

type Kind = 'empty' | 'file' | 'web';
type Pane = { id: string; el: HTMLElement; kind: Kind; hasPage: boolean; url?: string; file?: { name: string; viewUrl: string; rawUrl: string; img: boolean; title: string } };
type FileArg = { name: string; viewUrl: string; rawUrl: string; img: boolean; title?: string; frame: string };
const MAX = 4;
const LAYOUTS = ['row', 'col', 'grid'] as const;
const panes: Pane[] = [];
let active = '';   // '' = 第一格（#split）
let layout: string = 'row';
let seq = 0;

const dock = () => document.getElementById('splitDock');
const prim = () => document.getElementById('split');
const primOn = () => { const p = prim(); return !!p && !p.hidden; };
const TAB = () => { const d = (window as any).holaDesktop; return d && d.browser && d.browser.tab ? d.browser.tab : null; };
const count = () => (primOn() ? 1 : 0) + panes.length;
const svg = (d: string) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  add: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="M12 8.5v7M8.5 12h7"/>'),
  row: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M12 4.5v15"/>'),
  col: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M3.5 12h17"/>'),
  grid: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="3.5"/><path d="M12 4.5v15M3.5 12h17"/>'),
};
const use = (id: string) => `<svg class="i"><use href="#${id}"/></svg>`;

// 现在实际用哪种排列：只有一格时无所谓；田字要三格以上
function eff() { const n = count(); return n < 2 ? 'row' : layout === 'grid' && n < 3 ? 'row' : layout; }
const layoutName = (l: string) => (l === 'row' ? t('并排', 'side by side') : l === 'col' ? t('上下', 'stacked') : t('田字', 'grid'));

function ctlHtml() {
  return `<button type="button" class="ibtn xadd" data-xadd>${IC.add}</button><button type="button" class="ibtn xlay" data-xlay hidden></button>`;
}
// 第一格的标题栏里也放上这两个按钮（那块是搬来的固定结构，这里只往里加，不改原来的）
function primCtl() {
  const p = prim();
  if (!p || p.querySelector('[data-xadd]')) return;
  const close = p.querySelector('#spClose');
  if (!close) return;
  const box = document.createElement('span');
  box.className = 'xctl'; box.setAttribute('data-raw', '');
  box.innerHTML = ctlHtml();
  close.parentElement!.insertBefore(box, close);
}

function paneHtml() {
  return `<div class="sph"><span class="spk xk">${use('i-file')}</span><b class="xname" data-raw></b>`
    + `<a class="ibtn xopen" target="_blank" rel="noopener" hidden>${use('i-open')}</a><button type="button" class="ibtn xwith" data-openwith hidden>${use('i-chev')}</button><a class="ibtn xdown" hidden>${use('i-down')}</a>`
    + `<span class="xctl">${ctlHtml()}</span><button type="button" class="spx xclose" data-xclose>${use('i-x')}<span></span></button></div>`
    + `<div class="spbar xbar"><button type="button" class="ibtn" data-xnav="back">${use('i-back')}</button><button type="button" class="ibtn" data-xnav="forward">${use('i-fwd')}</button><button type="button" class="ibtn" data-xnav="reload">${use('i-reload')}</button><input class="xurl" spellcheck="false" autocomplete="off"></div>`
    + `<div class="spweb xweb"><p class="xtip"></p></div>`
    + `<iframe class="xframe" hidden></iframe><div class="spimg ximg" hidden><img alt=""></div>`
    + `<div class="xempty"><p class="xhint"></p><button type="button" class="btn" data-xweb hidden></button></div>`;
}
// 每格里的字（按当前语言写；语言换了重写一遍）
function label(p: Pane) {
  const q = (s: string) => p.el.querySelector(s) as HTMLElement | null;
  const name = q('.xname')!;
  if (p.kind === 'empty') name.textContent = t('新的一格', 'New pane');
  else if (p.kind === 'web') name.textContent = t('内置浏览器', 'Built-in browser');
  else if (p.file) { name.textContent = p.file.name; name.title = p.file.title || p.file.name; }
  q('.xk')!.innerHTML = use(p.kind === 'web' ? 'i-globe' : 'i-file');
  q('.xclose span')!.textContent = t('关闭', 'Close');
  (q('.xclose') as HTMLElement).title = t('关闭这一格', 'Close this pane');
  (q('.xopen') as HTMLElement).title = t('用电脑上的软件打开', 'Open in an app on this computer');
  (q('.xwith') as HTMLElement).title = t('换一个软件打开', 'Open with another app');
  (q('.xdown') as HTMLElement).title = t('下载原文件', 'Download the file');
  (q('.xurl') as HTMLInputElement).placeholder = t('输入网址或要搜索的内容', 'Type an address or something to search');
  q('.xtip')!.textContent = t('在上面输入网址打开网页。这一格是你自己用的；队友用的是第一个浏览器。', 'Type an address above. This pane is yours; teammates use the first browser.');
  q('.xhint')!.textContent = t('点聊天里的任意一个文件，它会开在这一格。', 'Click any file in the chat and it opens in this pane.');
  const wb = q('[data-xweb]')!;
  wb.textContent = t('在这一格打开浏览器', 'Open a browser here');
  wb.hidden = !TAB();
  for (const [sel, zh, en] of [['[data-xnav="back"]', '后退', 'Back'], ['[data-xnav="forward"]', '前进', 'Forward'], ['[data-xnav="reload"]', '刷新', 'Reload']] as const) (q(sel) as HTMLElement).title = t(zh, en);
}
function show(p: Pane) {
  const q = (s: string) => p.el.querySelector(s) as HTMLElement;
  p.el.classList.toggle('web', p.kind === 'web');
  q('.xempty').hidden = p.kind !== 'empty';
  const f = p.file;
  q('.xframe').hidden = !(p.kind === 'file' && f && !f.img);
  q('.ximg').hidden = !(p.kind === 'file' && f && f.img);
  q('.xopen').hidden = q('.xdown').hidden = p.kind !== 'file';
  q('.xwith').hidden = p.kind !== 'file' || !f || !/^\/files\//.test(f.rawUrl);
  label(p);
}

function setActive(id: string) { if (active !== id) { active = id; refresh(); } }
function addPane(keepId?: string): Pane | null {
  const d = dock();
  if (!d) return null;
  if (count() >= MAX) { if (!restoring) toast(t('最多开四格', 'Four panes at most')); return null; }
  const el = document.createElement('section');
  const id = keepId && /^[a-z0-9]{1,16}$/i.test(keepId) && !panes.some((x) => x.id === keepId) ? keepId : 'x' + Date.now().toString(36) + (++seq % 1000);
  el.className = 'split xpane'; el.dataset.pane = id; el.setAttribute('data-raw', '');
  el.innerHTML = paneHtml();
  d.appendChild(el);
  const p: Pane = { id, el, kind: 'empty', hasPage: false };
  panes.push(p);
  show(p);
  active = id;
  refresh();
  return p;
}
function closePane(id: string) {
  const i = panes.findIndex((x) => x.id === id);
  if (i < 0) return;
  const p = panes[i];
  if (p.kind === 'web') { try { TAB() && TAB().close(p.id); } catch (_) {} }
  p.el.remove();
  panes.splice(i, 1);
  if (active === id) active = '';
  refresh();
}
function putFile(p: Pane, a: FileArg) {
  if (p.kind === 'web') { try { TAB() && TAB().close(p.id); } catch (_) {} p.hasPage = false; }
  p.kind = 'file';
  p.file = { name: a.name, viewUrl: a.viewUrl, rawUrl: a.rawUrl, img: !!a.img, title: a.title || a.name };
  const q = (s: string) => p.el.querySelector(s) as any;
  q('.xdown').href = a.rawUrl + (a.rawUrl.includes('?') ? '&' : '?') + 'download';
  q('.xopen').href = a.viewUrl;
  q('.xwith').hidden = !/^\/files\//.test(a.rawUrl);
  if (a.img) { q('.ximg img').src = a.viewUrl; q('.xframe').src = 'about:blank'; } else { q('.xframe').src = a.frame; q('.ximg img').removeAttribute('src'); }
  show(p);
  const nav = (window as any).__holaImgNav;
  if (nav) nav.sync(q('.ximg'), a.img ? a.viewUrl : '', a.img ? (it: any) => putFile(p, { name: it.name, viewUrl: it.viewUrl, rawUrl: it.rawUrl, img: true, title: it.title, frame: '' }) : null);
  refresh();
}
function putWeb(p: Pane, quiet?: boolean) {
  if (!TAB()) return;
  p.kind = 'web'; p.file = undefined; p.hasPage = false;
  const q = (s: string) => p.el.querySelector(s) as any;
  q('.xframe').src = 'about:blank'; q('.ximg img').removeAttribute('src');
  show(p);
  refresh();
  if (!quiet) q('.xurl').focus();
}

// 搬来的老代码要打开一个文件时先问这里：当前格是多出来的格子 → 开在它里面；
// 第一格正开着浏览器（或者第一格已经关了）→ 开到旁边新的一格，不顶掉浏览器
function take(a: FileArg): boolean {
  if (restoring) return false;   // 换对话时把第一格的文件摆回去：就放第一格，不往别处让
  const cur = panes.find((x) => x.id === active);
  if (cur) { putFile(cur, a); return true; }
  const p0 = prim();
  if (primOn() && p0 && p0.classList.contains('web') && count() < MAX) {
    const free = panes.find((x) => x.kind === 'empty') || addPane();
    if (free) { putFile(free, a); return true; }
  }
  return false;
}
// 第一格正看着文件、这时候点了"内置浏览器"：把文件挪到旁边新的一格，第一格让给浏览器
function beforeBrowser() {
  const p0 = prim();
  if (!primOn() || !p0 || p0.classList.contains('web') || count() >= MAX) return;
  const name = (p0.querySelector('#spName') as HTMLElement | null)?.textContent || '';
  const fr = p0.querySelector('#spFrame') as HTMLIFrameElement | null, im = p0.querySelector('#spImg img') as HTMLImageElement | null;
  const img = !!(im && im.getAttribute('src')), frame = (fr && fr.getAttribute('src')) || '';
  if (!name || (!img && (!frame || frame === 'about:blank'))) return;
  const down = ((p0.querySelector('#spDown') as HTMLAnchorElement | null)?.getAttribute('href') || '').replace(/[?&]download$/, '');
  const view = (p0.querySelector('#spOpen') as HTMLAnchorElement | null)?.getAttribute('href') || '';
  const keep = active;
  const p = addPane();
  if (p) putFile(p, { name, viewUrl: img ? im!.getAttribute('src')! : view, rawUrl: down || view, img, frame, title: (p0.querySelector('#spName') as HTMLElement).title });
  active = keep;
}

// 多出来的浏览器格子：网页由外壳摆在 .xweb 的位置上（和第一格一样，有弹窗时先收起）
function syncBounds() {
  const tab = TAB();
  if (!tab) return;
  const covered = !!document.querySelector('dialog[open]') || !!document.getElementById('lightbox')?.classList.contains('show');
  for (const p of panes) {
    if (p.kind !== 'web') continue;
    const r = p.hasPage && !covered && !dock()!.hidden ? (p.el.querySelector('.xweb') as HTMLElement).getBoundingClientRect() : null;
    tab.setBounds(p.id, r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
  }
}
function onTabState(s: any) {
  const p = panes.find((x) => x.id === (s && s.id));
  if (!p || p.kind !== 'web') return;
  p.hasPage = !!s.url && s.url !== 'about:blank';
  if (p.hasPage) { if (p.url !== s.url) { p.url = String(s.url); persist(); } } else if (!s.loading && p.url) { p.url = ''; persist(); }   // 正在打开时网址还是空的：先不清掉记着的
  const q = (sel: string) => p.el.querySelector(sel) as any;
  if (document.activeElement !== q('.xurl')) q('.xurl').value = p.hasPage ? s.url : '';
  q('[data-xnav="back"]').disabled = !s.canBack; q('[data-xnav="forward"]').disabled = !s.canForward;
  q('.xbar').classList.toggle('loading', !!s.loading);
  if (s.error === 'blocked') toast(t('内置浏览器不打开本机地址和本地文件', "The built-in browser doesn't open local addresses or files"));
  else if (s.error === 'full') toast(t('浏览器开得太多了，先关掉一格', 'Too many browsers open; close a pane first'));
  else if (s.error) toast(t('打不开这个网页', "Can't open this page"));
  syncBounds();
}

let raf = 0;
function refresh() {
  const d = dock();
  if (!d) return;
  primCtl();
  const n = count();
  if (active && !panes.some((x) => x.id === active)) active = '';
  if (!active && !primOn() && panes.length) active = panes[0].id;
  d.hidden = n === 0;
  const grip = document.getElementById('splitGrip');
  if (grip) grip.hidden = n === 0;
  const lay = eff();
  d.dataset.n = String(n); d.dataset.layout = lay;
  // 右上角那一格的标题栏要给窗口按钮让位置
  const order: HTMLElement[] = [...(primOn() ? [prim()!] : []), ...panes.map((x) => x.el)];
  const tr = lay === 'row' ? order.length - 1 : lay === 'grid' ? Math.min(1, order.length - 1) : 0;
  order.forEach((el, i) => { el.classList.toggle('dock-tr', i === tr); el.classList.toggle('active', n > 1 && (el.id === 'split' ? active === '' : el.dataset.pane === active)); });
  const next = LAYOUTS[(LAYOUTS.indexOf(lay as any) + 1) % (n >= 3 ? 3 : 2)];
  d.querySelectorAll('[data-xlay]').forEach((b) => { const el = b as HTMLElement; el.hidden = n < 2; if (el.dataset.lay !== lay) { el.dataset.lay = lay; el.innerHTML = (IC as any)[lay]; } el.title = t(`现在是${layoutName(lay)}，点一下换成${layoutName(next)}`, `Now ${layoutName(lay)}; click for ${layoutName(next)}`); });
  d.querySelectorAll('[data-xadd]').forEach((b) => { (b as HTMLElement).title = n >= MAX ? t('最多开四格', 'Four panes at most') : t('再开一格', 'Add a pane'); (b as HTMLButtonElement).disabled = n >= MAX; });
  // 第一格的网页位置也跟着排列变（它那边再回头叫 syncBounds）
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => { try { L.syncWeb(); } catch (_) { syncBounds(); } });
  persist();
}

function onClick(e: Event) {
  const el = e.target as HTMLElement;
  if (!el || !el.closest) return;
  const pane = el.closest('.xpane') as HTMLElement | null;
  const id = pane ? pane.dataset.pane || '' : '';
  if (el.closest('[data-xadd]')) { addPane(); return; }
  if (el.closest('[data-xlay]')) {
    const n = count(), lay = eff();
    layout = LAYOUTS[(LAYOUTS.indexOf(lay as any) + 1) % (n >= 3 ? 3 : 2)];
    try { localStorage.setItem('hola.dockLayout', layout); } catch (_) {}
    refresh();
    return;
  }
  if (!pane) return;
  if (el.closest('[data-xclose]')) { closePane(id); return; }
  const p = panes.find((x) => x.id === id);
  if (!p) return;
  if (el.closest('[data-xweb]')) { putWeb(p); return; }
  const nav = (el.closest('[data-xnav]') as HTMLElement | null)?.dataset.xnav;
  if (nav && TAB()) TAB()[nav](p.id).then(onTabStateOf(p.id)).catch(() => {});
}
const onTabStateOf = (id: string) => (s: any) => { if (s) onTabState({ id, ...s }); };
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLInputElement;
  if (e.key !== 'Enter' || !el.classList || !el.classList.contains('xurl')) return;
  const pane = el.closest('.xpane') as HTMLElement | null, p = panes.find((x) => x.id === (pane && pane.dataset.pane));
  if (!p || !TAB() || !el.value.trim()) return;
  TAB().open(p.id, el.value.trim()).then(onTabStateOf(p.id)).catch(() => {});
  el.blur();
}


// ---------------------------------------------------------------- 每个对话各开各的
// 老板 2026-11-11："我在主脑打开了浏览器，然后跳到了一个经典对话或者队友那，内置浏览器不会自动关闭，而是会继承到新对话……
// 当前打开的内置浏览器、文件什么的，只能继承在当前对话。新对话打开的窗户，也不能影响之前对话的框。"
// 换对话时：把这个对话右边开着的东西记下来（第一格是文件还是浏览器、多出来的每一格、排列、当前格），全部收起；
// 再把要去的那个对话上次开着的东西原样摆回来（没开过就什么都没有）。记在 localStorage（hola.dock.saved）里，重开应用也在。
//
// 浏览器分两种情况：
// · 外壳 9 起（ROOMS）：每个对话一间自己的浏览器（desktop/browser.js 的 rooms），换对话时告诉外壳"现在看这一间"。
//   各间各有各的网页、前进后退、滚到哪、填了什么；队友用的是它那个对话的那一间，老板在别的对话里看不到。
//   多出来的浏览器格子换对话时只收起不关（编号不变），回来还是原来那个网页窗口。
//   网页窗口被外壳关掉了（开得太多、或者应用重开过）：按记着的网址重新打开。
// · 老外壳（8 及以前）：浏览器全应用只有一个，所以记一下"现在这个网页是哪个对话开的"（primOwner）：
//   老板在地址栏回车 / 后退 / 前进 / 刷新 → 归当前对话；队友在用 → 归队友那个对话。不是当前对话开的网页，在当前对话里当作"还没打开"；
//   回到一个对话时浏览器停在别的网址，就再打开回当时的网址（有队友正在用时不动）。多出来的浏览器格子离开时关掉、回来重新打开。
//   老外壳上做不到的：后退能退到别的对话开过的网页；网页是重新打开的，滚到哪、填了什么不留。
type SavedFile = { name: string; viewUrl: string; rawUrl: string; img: boolean; title: string; frame: string };
type SavedPane = { kind: Kind; id?: string; file?: SavedFile; url?: string };
type Saved = { prim: null | { web: true; url: string } | { file: SavedFile }; panes: SavedPane[]; active: number; layout: string; at?: number; cold?: boolean };
const LS = 'hola.dock.saved';
const savedByConv = new Map<string, Saved>();
let restoring = false, primUrl = '', wantUrl = '', primOwner = '', primForeign = false, roomKey = '';
try { primOwner = sessionStorage.getItem('hola.dock.owner') || ''; } catch (_) {}   // 聊天 / 创作 / 编程之间切换会重开页面，浏览器还在：归谁要留着
function setOwner(c: string) { if (c === primOwner) return; primOwner = c; try { sessionStorage.setItem('hola.dock.owner', c); } catch (_) {} }
const BR = () => { const d = (window as any).holaDesktop; return d && d.browser ? d.browser : null; };
// __holaNoRooms：测试用，装作是老外壳
const ROOMS = () => { const br = BR(); return !!(br && br.room) && !(window as any).__holaNoRooms; };
const EMPTY = { url: '', title: '', loading: false, canBack: false, canForward: false };
const here = (conv?: string) => { const st = C(); return !conv || conv === st.cur || st.kids.has(conv); };
// 这会儿正在用浏览器的队友。外壳 9：各间各用各的，这里说的是当前对话这一间的那位（别的对话里的不算）
const driver = () => {
  const b = C().browser as any;
  if (!b) return null;
  if (ROOMS() && Array.isArray(b.drivers)) return b.drivers.find((d: any) => d.room === (C().cur || '')) || null;
  return b.driver || null;
};
const driverConv = () => { const d = driver(); return d ? String(d.conv || '') : null; };
// 正在用浏览器的队友是不是这个对话的（老板正看着它，或者它的事项 / 会议）
const driverHere = () => { const d = driver(); return !!d && (ROOMS() && typeof d.room === 'string' ? d.room === (C().cur || '') : here(String(d.conv || ''))); };
// 老代码每次收到第一格浏览器的状态先问这里。回答：'skip' = 别的对话那一间的动静，不用管；true = 这个网页是别的对话开的（老外壳）；false = 照常
function note(s: any): boolean | 'skip' {
  if (!s) return false;
  const url = s.url && s.url !== 'about:blank' ? String(s.url) : '';
  if (ROOMS()) {
    if (typeof s.room === 'string' && s.room !== roomKey) return 'skip';
    if (url !== primUrl && (url || !s.loading)) { primUrl = url; persist(); }
    if (url) wantUrl = '';
    return (primForeign = false);
  }
  const dc = driverConv();
  if (dc) setOwner(here(dc) ? C().cur || dc : dc);
  if (url !== primUrl) { primUrl = url; persist(); }
  return (primForeign = !!primUrl && !!primOwner && !here(primOwner));
}
// 老板自己在第一格浏览器里开网页 / 后退 / 前进 / 刷新：这个网页归当前对话（老外壳才用得着）
function claim() { if (ROOMS()) return; setOwner(C().cur || ''); primForeign = false; }
const tellPort = (st: any) => { try { L.webState(st); } catch (_) {} };
const askState = () => { const br = BR(); if (br) { try { br.state().then(tellPort).catch(() => {}); } catch (_) {} } };

function primFile(): SavedFile | null {
  const p0 = prim();
  if (!p0) return null;
  const nameEl = p0.querySelector('#spName') as HTMLElement | null, name = (nameEl && nameEl.textContent) || '';
  const fr = p0.querySelector('#spFrame') as HTMLIFrameElement | null, im = p0.querySelector('#spImg img') as HTMLImageElement | null;
  const img = !!(im && im.getAttribute('src')), frame = (fr && fr.getAttribute('src')) || '';
  if (!name || (!img && (!frame || frame === 'about:blank'))) return null;
  const down = ((p0.querySelector('#spDown') as HTMLAnchorElement | null)?.getAttribute('href') || '').replace(/[?&]download$/, '');
  const view = (p0.querySelector('#spOpen') as HTMLAnchorElement | null)?.getAttribute('href') || '';
  return { name, viewUrl: img ? im!.getAttribute('src')! : view, rawUrl: down || view, img, title: (nameEl && nameEl.title) || name, frame };
}
// 注意：换对话时调到这里，对话已经换了，所以"这个网页是不是别的对话开的"用换之前算好的 primForeign，不能现算
function snapshot(): Saved {
  const p0 = prim();
  let pr: Saved['prim'] = null;
  if (primOn() && p0) { if (p0.classList.contains('web')) pr = { web: true, url: primForeign ? '' : primUrl || wantUrl }; else { const f = primFile(); if (f) pr = { file: f }; } }
  return {
    prim: pr,
    panes: panes.map((p): SavedPane => (p.kind === 'file' && p.file ? { kind: 'file', file: { ...p.file, frame: (p.el.querySelector('.xframe') as HTMLIFrameElement).getAttribute('src') || '' } } : p.kind === 'web' ? { kind: 'web', id: p.id, url: p.url || '' } : { kind: 'empty' })),
    active: panes.findIndex((p) => p.id === active),
    layout, at: Date.now(),
  };
}
const isEmpty = (v: Saved) => !v.prim && !v.panes.length;

// ---- 存进 localStorage：重开应用、在聊天 / 创作 / 编程之间切换以后还在
let saveT: any = 0;
function persist() { if (restoring) return; clearTimeout(saveT); saveT = setTimeout(writeSaved, 500); }
function writeSaved() {
  clearTimeout(saveT);
  try {
    const cur = C().cur || '';
    const all: [string, Saved][] = [];
    for (const [k, v] of savedByConv) if (k && k !== cur && !isEmpty(v)) all.push([k, v]);
    if (cur) { const v = snapshot(); if (!isEmpty(v)) all.push([cur, v]); }
    all.sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
    const out: Record<string, Saved> = {};
    for (const [k, v] of all.slice(0, 40)) out[k] = { prim: v.prim, panes: v.panes, active: v.active, layout: v.layout, at: v.at };
    localStorage.setItem(LS, JSON.stringify(out));
  } catch (_) {}
}
function loadSaved() {
  try {
    const j = JSON.parse(localStorage.getItem(LS) || '{}');
    for (const k of Object.keys(j || {})) {
      const v = j[k];
      if (!v || typeof v !== 'object' || !Array.isArray(v.panes)) continue;
      const okFile = (f: any) => f && typeof f.name === 'string' && typeof f.viewUrl === 'string' && typeof f.rawUrl === 'string' && typeof f.frame === 'string';
      const pr = v.prim && v.prim.web ? { web: true as const, url: String(v.prim.url || '') } : v.prim && okFile(v.prim.file) ? { file: v.prim.file as SavedFile } : null;
      const ps: SavedPane[] = v.panes.slice(0, MAX - 1).map((x: any): SavedPane | null => (x && x.kind === 'file' && okFile(x.file) ? { kind: 'file', file: x.file } : x && x.kind === 'web' ? { kind: 'web', id: typeof x.id === 'string' ? x.id : undefined, url: String(x.url || '') } : x && x.kind === 'empty' ? { kind: 'empty' } : null)).filter(Boolean);
      savedByConv.set(k, { prim: pr, panes: ps, active: Number(v.active) || 0, layout: String(v.layout || ''), at: Number(v.at) || 0, cold: true });
    }
  } catch (_) {}
}
// 隔了一次重开才摆回来的文件：先看看它还在不在，不在了就把那一格关掉（不留一格打不开的）
function checkFiles() {
  const there = (u: string) => fetch(u).then((r) => { try { if (r.body) r.body.cancel(); } catch (_) {} return r.status !== 404; }).catch(() => true);
  const f0 = primOn() && !prim()!.classList.contains('web') ? primFile() : null;
  if (f0) there(f0.rawUrl).then((ok) => { const now = primOn() && !prim()!.classList.contains('web') ? primFile() : null; if (!ok && now && now.rawUrl === f0.rawUrl) { try { L.closePreview(); } catch (_) {} refresh(); } });
  for (const p of panes.slice()) {
    if (p.kind !== 'file' || !p.file) continue;
    const raw = p.file.rawUrl, id = p.id;
    there(raw).then((ok) => { const q = panes.find((x) => x.id === id); if (!ok && q && q.file && q.file.rawUrl === raw) closePane(id); });
  }
}

function clearAll() {
  const keep = ROOMS();
  for (const p of panes.slice()) {
    if (p.kind === 'web') { try { const tab = TAB(); if (tab) { if (keep) tab.setBounds(p.id, null); else tab.close(p.id); } } catch (_) {} }
    p.el.remove();
  }
  panes.length = 0; active = '';
  if (primOn()) { try { L.closePreview(); } catch (_) {} }
}
// 把第一格摆成浏览器。url：这个对话当时停在哪个网址
function openPrimWeb(url: string) {
  const p0 = prim(), br = BR();
  if (!p0 || !br) return;
  p0.hidden = false;
  const fr = p0.querySelector('#spFrame') as HTMLIFrameElement | null, im = p0.querySelector('#spImg img');
  if (fr) fr.src = 'about:blank'; if (im) im.removeAttribute('src');
  try { L.setWebMode(true); } catch (_) {}
  if (!url || ROOMS()) return;   // 外壳 9：这一间的网页还在不在，等外壳回话再说（enterRoom）
  if (url === primUrl) { if (driverConv() === null) claim(); return; }   // 还停在这个对话当时的网页上
  // 网页在别的对话里被换走了：打开回这个对话当时的那个（队友正在用的时候不动它）
  if (driverConv() === null) { claim(); try { br.open(url).then(tellPort).catch(() => {}); } catch (_) {} }
}
function restore(s: Saved | undefined) {
  if (!s) return;
  restoring = true;
  const keep = ROOMS();
  try {
    if (s.layout && (LAYOUTS as readonly string[]).includes(s.layout)) layout = s.layout;
    if (s.prim && 'web' in s.prim) openPrimWeb(s.prim.url);
    else if (s.prim && 'file' in s.prim) { const f = s.prim.file; try { L.openPreviewUrl(f.name, f.viewUrl, f.rawUrl, f.img, f.title); } catch (_) {} }
    for (const x of s.panes) {
      const tab = TAB();
      if (x.kind === 'web' && !tab) continue;
      const p = addPane(keep && x.kind === 'web' ? x.id : undefined);
      if (!p) break;
      if (x.kind === 'file' && x.file) putFile(p, x.file);
      else if (x.kind === 'web') {
        putWeb(p, true);
        const id = p.id, url = x.url || '';
        p.url = url;
        const open = () => { if (url) tab.open(id, url).then(onTabStateOf(id)).catch(() => {}); };
        // 外壳 9：那个网页窗口多半还在（只是收起了），在就接着用；不在了才重新打开
        if (keep && x.id === id) tab.state(id).then((st: any) => { if (st && st.url && st.url !== 'about:blank') onTabState({ id, ...st }); else open(); }).catch(open);
        else open();
      }
    }
    active = s.active >= 0 && panes[s.active] ? panes[s.active].id : '';
  } finally { restoring = false; }
  if (s.cold) { s.cold = false; checkFiles(); }
}
// 外壳 9：告诉外壳现在看的是哪一间，等它回话再定"有没有网页"
function enterRoom(key: string, saved?: Saved) {
  const br = BR();
  roomKey = key; primUrl = ''; wantUrl = ''; primForeign = false;
  tellPort({ ...EMPTY, room: key });   // 先当作没有网页（上一间的状态不能带过来）
  if (!br) return;
  br.room(key).then((st: any) => {
    if (roomKey !== key || !st) return;
    tellPort(st);
    // 这一间的网页窗口没了（开得太多被关了，或者应用重开过），而这个对话当时开着网页：重新打开
    const url = saved && saved.prim && 'web' in saved.prim ? saved.prim.url : '';
    const p0 = prim();
    if (url && !(st.url && st.url !== 'about:blank') && !driver() && primOn() && p0 && p0.classList.contains('web')) { wantUrl = url; br.open(url).then(tellPort).catch(() => {}); }
  }).catch(() => {});
}
function swapConv(prev: string, next: string) {
  if (prev === next) return;
  clearTimeout(saveT);
  if (prev) savedByConv.set(prev, snapshot());
  clearAll();
  const saved = savedByConv.get(next);
  if (ROOMS()) { enterRoom(next, saved); restore(saved); } else { restore(saved); askState(); }
  refresh();
  try { L.renderBrowser(); } catch (_) {}   // "谁正在用"那行字也按新对话重算
  persist();
}
// 对话被删了：它开着的东西也不留（多出来的浏览器格子的网页窗口关掉）
function forget(ids: string[]) {
  for (const k of ids) {
    const v = savedByConv.get(k);
    if (!v) continue;
    for (const x of v.panes) if (x.kind === 'web' && x.id) { try { const tab = TAB(); if (tab) tab.close(x.id); } catch (_) {} }
    savedByConv.delete(k);
  }
  if (ids.length) persist();
}

let started = false;
export function startPanes() {
  const d = dock(), p0 = prim();
  if (started || !d || !p0) return;
  started = true;
  try { const l = localStorage.getItem('hola.dockLayout'); if (l && (LAYOUTS as readonly string[]).includes(l)) layout = l; } catch (_) {}
  loadSaved();
  (window as any).__holaPanes = { here, note, claim, rooms: ROOMS, driverHere, driverNow: driver, saved: () => savedByConv.size, save: writeSaved, take, beforeBrowser, syncBounds, add: () => addPane(), close: closePane, count, list: () => panes.map((x) => ({ id: x.id, kind: x.kind, name: x.file ? x.file.name : '', url: x.url || '' })), active: () => active };
  d.addEventListener('click', onClick);
  d.addEventListener('keydown', onKey);
  // 点哪一格，哪一格就是当前格
  d.addEventListener('pointerdown', (e) => {
    const el = (e.target as HTMLElement).closest('.split') as HTMLElement | null;
    if (!el || (e.target as HTMLElement).closest('[data-xclose],#spClose,#bClose')) return;
    setActive(el.id === 'split' ? '' : el.dataset.pane || '');
  }, true);
  // 第一格开了、关了、在文件和浏览器之间换了：整块跟着变
  new MutationObserver(() => refresh()).observe(p0, { attributes: true, attributeFilter: ['hidden', 'class'] });
  new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { try { L.syncWeb(); } catch (_) { syncBounds(); } }); }).observe(d);
  try { const tab = TAB(); if (tab) tab.onState(onTabState); } catch (_) {}
  // 换对话：右边这一块各开各的
  useChat.subscribe((st, p) => {
    if (st.cur !== p.cur) swapConv(p.cur || '', st.cur || '');
    if (st.convs !== p.convs && p.convs.length) { const now = new Set(st.convs.map((c: any) => c.id)); forget(p.convs.map((c: any) => String(c.id)).filter((id: string) => !now.has(id) && id !== st.cur)); }
  });
  // 回到一个对话、发现它的队友这会儿正在用浏览器：把浏览器打开让老板看得到（对话读完以后才知道哪些隐藏的事项是它的）
  afterOpen.push(() => {
    if (!BR()) return;
    const p1 = prim();
    if (driverHere() && p1 && !(primOn() && p1.classList.contains('web'))) { beforeBrowser(); openPrimWeb(''); refresh(); }
    try { L.renderBrowser(); } catch (_) {}
    askState();
  });
  // 页面要重开了（在聊天 / 创作 / 编程之间切换）：先存一下；网页窗口是外壳的，不收起会盖在新页面上
  addEventListener('pagehide', () => {
    writeSaved();
    try { const br = BR(); if (br) br.setBounds(null); } catch (_) {}
    const tab = TAB(), keep = ROOMS();
    for (const p of panes) if (p.kind === 'web' && tab) { try { if (keep) tab.setBounds(p.id, null); else tab.close(p.id); } catch (_) {} }
  });
  // 一开始就在某个对话里（或者哪个都不在）：按它摆
  const cur0 = C().cur || '';
  if (cur0) swapConv('', cur0); else if (ROOMS()) enterRoom(''); else askState();
  // 换了浅色 / 深色：多出来的格子里的预览页也跟着换；换了语言：字重写一遍
  new MutationObserver(() => {
    const th = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    for (const p of panes) { const f = p.el.querySelector('.xframe') as HTMLIFrameElement, u = f.getAttribute('src') || ''; if (/[?&]theme=(dark|light)/.test(u)) f.src = u.replace(/([?&]theme=)(dark|light)/, '$1' + th); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  useStore.subscribe((s, p) => { if (s.lang !== p.lang) { panes.forEach(label); refresh(); } });
  refresh();
}
