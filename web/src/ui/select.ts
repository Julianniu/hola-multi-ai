// 5.1.12 统一的下拉框（老板 2026-11-07："所有的下拉栏还是 windows 自带的，都要统一 ui"）。
// 页面上每个 <select>（老网页搬来的、React 画的都算）旁边放一个 HolaBot 样式的按钮，点开是自己画的菜单；
// 原来的 <select> 还在，只是看不见，值、change 事件、老代码和测试都照旧用它。
// 程序改了 select 的值（.value = …）或者换了选项，按钮上的字跟着变。
const MARK = 'hselDone';
let menu: HTMLDivElement | null = null;
let openFor: HTMLSelectElement | null = null;
let openAt = { x: 0, y: 0 };   // 打开时按钮在哪：滚动以后按钮真的挪了位置才收起菜单

const btnOf = new WeakMap<HTMLSelectElement, HTMLButtonElement>();
const all = new Set<HTMLSelectElement>();

function label(sel: HTMLSelectElement) {
  const o = sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
  return o ? (o.textContent || '').trim() : '';
}
export function syncSelect(sel: HTMLSelectElement) {
  const b = btnOf.get(sel);
  if (!b) return;
  const t = b.querySelector('.hsl') as HTMLElement;
  const v = label(sel);
  if (t.textContent !== v) t.textContent = v;
  b.disabled = sel.disabled;
  b.hidden = sel.hidden;
  const tip = sel.getAttribute('title');
  if (tip) b.title = tip; else b.removeAttribute('title');
  const al = sel.getAttribute('aria-label') || (sel.id && document.querySelector(`label[for="${sel.id}"]`)?.textContent) || '';
  if (al) b.setAttribute('aria-label', al.trim());
}

// 弹窗（showModal 打开的 dialog）在浏览器的最顶层，挂在 body 上的菜单 z-index 再高也压不过它，而且弹窗外面的东西点不动
// （老板 2026-11-12：队友编辑窗口里"读取可用模型"的下拉栏在背后一层）。
// 所以菜单打开时搬进按钮所在的那个弹窗里，再用 popover 放到最顶层（比弹窗还上面，位置按整个窗口算）。
const canPop = () => !!menu && typeof (menu as any).showPopover === 'function';
function popHide() { try { if (canPop() && menu!.matches(':popover-open')) (menu as any).hidePopover(); } catch (_) {} }
function popShow(host: Element) {
  popHide();
  if (menu!.parentElement !== host) host.appendChild(menu!);
  try { if (canPop()) (menu as any).showPopover(); } catch (_) {}
}
function close() {
  if (!menu) return;
  popHide();
  menu.hidden = true;
  const b = openFor && btnOf.get(openFor);
  if (b) b.setAttribute('aria-expanded', 'false');
  openFor = null;
}
function pick(sel: HTMLSelectElement, i: number) {
  close();
  if (sel.selectedIndex === i) return;
  sel.selectedIndex = i;
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  syncSelect(sel);
  btnOf.get(sel)?.focus();
}
function open(sel: HTMLSelectElement) {
  if (openFor === sel) { close(); return; }
  const b = btnOf.get(sel)!;
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'hselMenu';
    menu.className = 'hselmenu';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('popover', 'manual');
    document.body.appendChild(menu);
    menu.addEventListener('mousedown', (e) => e.preventDefault());
    menu.addEventListener('click', (e) => {
      const it = (e.target as Element).closest<HTMLElement>('[data-i]');
      if (it && openFor && !it.hasAttribute('aria-disabled')) pick(openFor, Number(it.dataset.i));
    });
  }
  menu.innerHTML = '';
  let grp: string | null = null;
  [...sel.options].forEach((o, i) => {
    const g = o.parentElement && o.parentElement.tagName === 'OPTGROUP' ? (o.parentElement as HTMLOptGroupElement).label : null;
    if (g && g !== grp) { const h = document.createElement('div'); h.className = 'hsg'; h.textContent = g; menu!.appendChild(h); }
    grp = g;
    if (o.hidden) return;
    const it = document.createElement('div');
    it.className = 'hso' + (i === sel.selectedIndex ? ' on' : '');
    it.dataset.i = String(i);
    it.setAttribute('role', 'option');
    it.setAttribute('aria-selected', String(i === sel.selectedIndex));
    if (o.disabled) it.setAttribute('aria-disabled', 'true');
    it.textContent = (o.textContent || '').trim();
    menu!.appendChild(it);
  });
  // 跟着页面语言：菜单是新画的，交给页面的翻译（老网页那几块会自己翻；这里的字就是 <option> 里已经翻好的）
  menu.hidden = false;
  popShow(b.closest('dialog[open]') || document.body);
  openFor = sel;
  b.setAttribute('aria-expanded', 'true');
  const r = b.getBoundingClientRect();
  openAt = { x: r.left, y: r.top };
  menu.style.minWidth = Math.max(160, r.width) + 'px';
  const mh = Math.min(menu.scrollHeight, 320), mw = menu.offsetWidth;
  menu.style.left = Math.max(8, Math.min(r.left, innerWidth - mw - 8)) + 'px';
  menu.style.top = (r.bottom + 4 + mh > innerHeight - 8 ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + 'px';
  const on = menu.querySelector('.hso.on') as HTMLElement | null;
  if (on) on.scrollIntoView({ block: 'nearest' });
}
function move(sel: HTMLSelectElement, d: number) {
  const n = sel.options.length;
  let i = sel.selectedIndex;
  for (let k = 0; k < n; k++) { i = (i + d + n) % n; const o = sel.options[i]; if (!o.disabled && !o.hidden) break; }
  if (menu && !menu.hidden) {
    menu.querySelectorAll('.hso').forEach((x) => x.classList.toggle('hot', (x as HTMLElement).dataset.i === String(i)));
    (menu.querySelector(`.hso[data-i="${i}"]`) as HTMLElement | null)?.scrollIntoView({ block: 'nearest' });
    (menu as any)._hot = i;
  } else pick(sel, i);
}

function enhance(sel: HTMLSelectElement) {
  if ((sel.dataset as any)[MARK] || sel.multiple || sel.size > 1 || sel.closest('[data-native-select]')) return;
  (sel.dataset as any)[MARK] = '1';
  const w = sel.offsetWidth;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'hsel';
  b.setAttribute('aria-haspopup', 'listbox');
  b.setAttribute('aria-expanded', 'false');
  b.innerHTML = '<span class="hsl" data-raw></span><svg class="hsc" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (w > 0 && !sel.closest('.field')) b.style.minWidth = w + 'px';
  sel.classList.add('hsel-native');
  sel.tabIndex = -1;
  sel.after(b);
  btnOf.set(sel, b);
  all.add(sel);
  b.addEventListener('click', (e) => { e.stopPropagation(); if (!sel.disabled) open(sel); });
  b.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(sel, e.key === 'ArrowDown' ? 1 : -1); }
    else if ((e.key === 'Enter' || e.key === ' ') && menu && !menu.hidden && openFor === sel && (menu as any)._hot != null) { e.preventDefault(); pick(sel, (menu as any)._hot); (menu as any)._hot = null; }
    else if (e.key === 'Escape' && openFor === sel) { e.preventDefault(); e.stopPropagation(); close(); }
  });
  sel.addEventListener('change', () => syncSelect(sel));
  new MutationObserver(() => syncSelect(sel)).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'disabled', 'title', 'aria-label'] });
  syncSelect(sel);
}

function scan(root: ParentNode) {
  if ((root as Element).tagName === 'SELECT') enhance(root as HTMLSelectElement);
  root.querySelectorAll?.('select').forEach((s) => enhance(s as HTMLSelectElement));
}
function cleanup() {
  for (const s of all) if (!s.isConnected) { const b = btnOf.get(s); if (b) b.remove(); all.delete(s); }
}

let started = false;
export function startSelects() {
  if (started) return;
  started = true;
  // 程序直接改 .value / .selectedIndex 不会有事件：在这两个属性上挂一下，改完让按钮跟上
  for (const k of ['value', 'selectedIndex'] as const) {
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, k);
    if (!d || !d.set) continue;
    Object.defineProperty(HTMLSelectElement.prototype, k, { ...d, set(v: any) { d.set!.call(this, v); if (btnOf.has(this)) syncSelect(this); } });
  }
  const od = Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'selected');
  if (od && od.set) Object.defineProperty(HTMLOptionElement.prototype, 'selected', { ...od, set(v: any) { od.set!.call(this, v); const s = (this as HTMLOptionElement).parentElement?.closest('select') as HTMLSelectElement | null; if (s && btnOf.has(s)) syncSelect(s); } });
  scan(document.body);
  new MutationObserver((list) => {
    for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1) scan(n as Element); });
    cleanup();
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('mousedown', (e) => { if (menu && !menu.hidden && !menu.contains(e.target as Node) && !(e.target as Element).closest?.('.hsel')) close(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu && !menu.hidden) { e.stopPropagation(); close(); } }, true);
  addEventListener('resize', close);
  // 外面滚动了就收起菜单——但弹窗里的内容区有时会发出一个"滚动"而其实没动（菜单搬进弹窗以后鼠标一移上去就会这样），
  // 那样菜单会在点到之前就没了。所以只在按钮真的挪了位置时才收起。
  document.addEventListener('scroll', (e) => {
    if (!menu || menu.hidden || menu.contains(e.target as Node)) return;
    const b = openFor && btnOf.get(openFor), r = b && b.getBoundingClientRect();
    if (!r || Math.abs(r.left - openAt.x) > 1 || Math.abs(r.top - openAt.y) > 1) close();
  }, true);
}
