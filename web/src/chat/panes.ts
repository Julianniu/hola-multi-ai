// 多开分屏（老板 2026-11-10："内置浏览器，还有文件，是不是可以双开，不管是并排还是上下……三开四开都是有可能的"，
// "类似 claude desktop 的逻辑就行"）。右边那一块（#splitDock）里最多四格：
//   · 第一格就是原来的预览 / 内置浏览器（#split，搬来的老代码管着，队友用的浏览器也是它）；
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
    + `<a class="ibtn xopen" target="_blank" rel="noopener" hidden>${use('i-open')}</a><a class="ibtn xdown" hidden>${use('i-down')}</a>`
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
  (q('.xopen') as HTMLElement).title = t('在新窗口打开', 'Open in a new window');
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
  label(p);
}

function setActive(id: string) { if (active !== id) { active = id; refresh(); } }
function addPane(): Pane | null {
  const d = dock();
  if (!d) return null;
  if (count() >= MAX) { if (!restoring) toast(t('最多开四格', 'Four panes at most')); return null; }
  const el = document.createElement('section');
  const id = 'x' + (++seq);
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
  if (a.img) { q('.ximg img').src = a.viewUrl; q('.xframe').src = 'about:blank'; } else { q('.xframe').src = a.frame; q('.ximg img').removeAttribute('src'); }
  show(p);
  refresh();
}
function putWeb(p: Pane) {
  if (!TAB()) return;
  p.kind = 'web'; p.file = undefined; p.hasPage = false;
  const q = (s: string) => p.el.querySelector(s) as any;
  q('.xframe').src = 'about:blank'; q('.ximg img').removeAttribute('src');
  show(p);
  refresh();
  q('.xurl').focus();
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
  p.url = p.hasPage ? String(s.url) : '';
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


// ---------------------------------------------------------------- 每个对话各记各的（5.6.2）
// 老板 2026-11-11："我在主脑打开了浏览器，然后跳到了一个经典对话或者队友那，内置浏览器不会自动关闭，而是会继承到新对话……
// 当前打开的内置浏览器、文件什么的，只能继承在当前对话。新对话打开的窗户，也不能影响之前对话的框。"
// 换对话时：把这个对话右边开着的东西记下来（第一格是文件还是浏览器、浏览器停在哪个网址、多出来的每一格、排列、当前格），
// 全部收起；再把要去的那个对话上次开着的东西原样摆回来（没开过就什么都没有）。只记在内存里，重开页面就清空。
// 第一格的浏览器全应用只有一个（队友用的也是它），所以记一下"现在这个网页是哪个对话开的"（primOwner）：
//   老板在地址栏回车 / 后退 / 前进 / 刷新 → 归当前对话；队友在用 → 归队友那个对话（老板正看着它或它的事项，就归当前对话）。
//   不是当前对话开的网页，在当前对话里当作"还没打开"（note() 告诉老代码，网页不摆出来，地址栏是空的）。
//   回到一个对话时，如果浏览器停在别的网址（在别的对话里被换走了），再打开回这个对话当时的网址；有队友正在用的时候不去动。
// 多出来的浏览器格子离开时关掉、回来时重新打开那个网址。
// 没做到的：后退按钮能退到别的对话开过的网页（历史是同一个浏览器的）；多出来的浏览器格子回来时是重新打开的，滚到哪、填了什么不留。
type SavedFile = { name: string; viewUrl: string; rawUrl: string; img: boolean; title: string; frame: string };
type Saved = { prim: null | { web: true; url: string } | { file: SavedFile }; panes: { kind: Kind; file?: SavedFile; url?: string }[]; active: number; layout: string };
const savedByConv = new Map<string, Saved>();
let restoring = false, primUrl = '', primOwner = '', primForeign = false;
try { primOwner = sessionStorage.getItem('hola.dock.owner') || ''; } catch (_) {}   // 聊天 / 创作 / 编程之间切换会重开页面，浏览器还在：归谁要留着
function setOwner(c: string) { if (c === primOwner) return; primOwner = c; try { sessionStorage.setItem('hola.dock.owner', c); } catch (_) {} }
const BR = () => { const d = (window as any).holaDesktop; return d && d.browser ? d.browser : null; };
const here = (conv?: string) => { const st = C(); return !conv || conv === st.cur || st.kids.has(conv); };
const driverConv = () => { const b = C().browser as any; return b && b.driver ? String(b.driver.conv || '') : null; };
// 老代码每次收到第一格浏览器的状态先问这里：记下网址和归属，回答"这个网页是不是别的对话开的"
function note(s: any): boolean {
  if (!s) return false;
  const dc = driverConv();
  if (dc) setOwner(here(dc) ? C().cur || dc : dc);
  primUrl = s.url && s.url !== 'about:blank' ? String(s.url) : '';
  return (primForeign = !!primUrl && !!primOwner && !here(primOwner));
}
// 老板自己在第一格浏览器里开网页 / 后退 / 前进 / 刷新：这个网页归当前对话
function claim() { setOwner(C().cur || ''); primForeign = false; }
const askState = () => { const br = BR(); if (br) { try { br.state().then((s: any) => { try { L.webState(s); } catch (_) {} }).catch(() => {}); } catch (_) {} } };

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
// 注意：调到这里时对话已经换了，所以"这个网页是不是别的对话开的"用换之前算好的 primForeign，不能现算
function snapshot(): Saved {
  const p0 = prim();
  let pr: Saved['prim'] = null;
  if (primOn() && p0) { if (p0.classList.contains('web')) pr = { web: true, url: primForeign ? '' : primUrl }; else { const f = primFile(); if (f) pr = { file: f }; } }
  return {
    prim: pr,
    panes: panes.map((p) => (p.kind === 'file' && p.file ? { kind: 'file' as Kind, file: { ...p.file, frame: (p.el.querySelector('.xframe') as HTMLIFrameElement).getAttribute('src') || '' } } : p.kind === 'web' ? { kind: 'web' as Kind, url: p.url || '' } : { kind: 'empty' as Kind })),
    active: panes.findIndex((p) => p.id === active),
    layout,
  };
}
function clearAll() {
  for (const p of panes.slice()) { if (p.kind === 'web') { try { TAB() && TAB().close(p.id); } catch (_) {} } p.el.remove(); }
  panes.length = 0; active = '';
  if (primOn()) { try { L.closePreview(); } catch (_) {} }
}
function openPrimWeb(url: string) {
  const p0 = prim(), br = BR();
  if (!p0 || !br) return;
  p0.hidden = false;
  const fr = p0.querySelector('#spFrame') as HTMLIFrameElement | null, im = p0.querySelector('#spImg img');
  if (fr) fr.src = 'about:blank'; if (im) im.removeAttribute('src');
  try { L.setWebMode(true); } catch (_) {}
  if (!url) return;
  if (url === primUrl) { if (driverConv() === null) claim(); return; }   // 还停在这个对话当时的网页上
  // 网页在别的对话里被换走了：打开回这个对话当时的那个（队友正在用的时候不动它）
  if (driverConv() === null) { claim(); try { br.open(url).then((s: any) => { try { L.webState(s); } catch (_) {} }).catch(() => {}); } catch (_) {} }
}
function restore(s: Saved | undefined) {
  if (!s) return;
  restoring = true;
  try {
    if (s.layout) layout = s.layout;
    if (s.prim && 'web' in s.prim) openPrimWeb(s.prim.url);
    else if (s.prim && 'file' in s.prim) { const f = s.prim.file; try { L.openPreviewUrl(f.name, f.viewUrl, f.rawUrl, f.img, f.title); } catch (_) {} }
    for (const x of s.panes) {
      const p = addPane();
      if (!p) break;
      if (x.kind === 'file' && x.file) putFile(p, x.file);
      else if (x.kind === 'web' && TAB()) { putWeb(p); if (x.url) { p.url = x.url; TAB().open(p.id, x.url).then(onTabStateOf(p.id)).catch(() => {}); } }
    }
    active = s.active >= 0 && panes[s.active] ? panes[s.active].id : '';
  } finally { restoring = false; }
}
function swapConv(prev: string, next: string) {
  if (prev === next) return;
  savedByConv.set(prev, snapshot());
  clearAll();
  restore(savedByConv.get(next));
  refresh();
  askState();   // 第一格的浏览器：按新对话重新算一遍"有没有网页"
}

let started = false;
export function startPanes() {
  const d = dock(), p0 = prim();
  if (started || !d || !p0) return;
  started = true;
  try { const l = localStorage.getItem('hola.dockLayout'); if (l && (LAYOUTS as readonly string[]).includes(l)) layout = l; } catch (_) {}
  (window as any).__holaPanes = { here, note, claim, saved: () => savedByConv.size, take, beforeBrowser, syncBounds, add: addPane, close: closePane, count, list: () => panes.map((x) => ({ id: x.id, kind: x.kind, name: x.file ? x.file.name : '' })), active: () => active };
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
  // 换对话：右边这一块各记各的
  useChat.subscribe((st, p) => { if (st.cur !== p.cur) swapConv(p.cur || '', st.cur || ''); });
  // 回到一个对话、发现它的队友这会儿正在用浏览器：把浏览器打开让老板看得到（对话读完以后才知道哪些隐藏的事项是它的）
  afterOpen.push(() => {
    if (!BR()) return;
    const dc = driverConv(), p0 = prim();
    if (dc && here(dc) && p0 && !(primOn() && p0.classList.contains('web'))) { beforeBrowser(); openPrimWeb(''); refresh(); }
    askState();
  });
  askState();
  // 换了浅色 / 深色：多出来的格子里的预览页也跟着换；换了语言：字重写一遍
  new MutationObserver(() => {
    const th = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    for (const p of panes) { const f = p.el.querySelector('.xframe') as HTMLIFrameElement, u = f.getAttribute('src') || ''; if (/[?&]theme=(dark|light)/.test(u)) f.src = u.replace(/([?&]theme=)(dark|light)/, '$1' + th); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  useStore.subscribe((s, p) => { if (s.lang !== p.lang) { panes.forEach(label); refresh(); } });
  refresh();
}
