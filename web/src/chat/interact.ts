// 聊天页的几处交互（2026-11-10 把常用操作走了一遍查出来的，老板："现在的一些交互有些问题"）：
// 1. 光标该在输入框里的时候就在：打开对话、关掉菜单 / 面板 / 设置、切回窗口；光标不在任何地方时直接打字也会进输入框。
//    以前每次都要先点一下输入框才能打字。
// 2. 对话记忆抽屉：点外面就收起（里面有没保存的改动时不收，免得白写）。
// 3. 往上翻看旧消息时，右下角出现"回到最新"；这期间来了新消息，按钮上亮一个点。
import { afterOpen } from './actions.ts';
import { tz } from './i18n.ts';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T | null;
const isText = (el: Element | null) => !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|file|submit)$/i.test((el as HTMLInputElement).type)) || (el as HTMLElement).isContentEditable);
const shown = (el: HTMLElement | null) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

// 现在能不能把光标放进输入框：在聊天界面、输入框看得见、没有弹窗 / 菜单 / 面板开着、没在别的地方打字
function canFocus() {
  const b = document.body, inp = $('#input');
  if (!shown(inp) || b.classList.contains('view-set') || b.classList.contains('view-lib')) return false;
  if (document.querySelector('dialog:modal')) return false;
  if (shown($('#loginGate')) || shown($('#guide')) || shown($('#splash'))) return false;
  if (document.querySelector('.popmenu:not([hidden]), #cmenu.show, .fpanel, .drawer.show, .rtpanel, .hselmenu, #msgMenu:not([hidden]), #chatSearch')) return false;
  const a = document.activeElement;
  if (isText(a)) return false;
  if (a && a !== b && (a as HTMLElement).closest && (a as HTMLElement).closest('dialog, .popmenu, #cmenu, .fpanel, .drawer, .rtpanel')) return false;
  return true;
}
export function focusInput() { if (canFocus()) { try { $('#input')!.focus({ preventScroll: true }); } catch (_) {} } }
const soon = (ms = 0) => setTimeout(focusInput, ms);

function startFocus() {
  afterOpen.push(() => soon(30));
  window.addEventListener('focus', () => soon(0));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { soon(80); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    // 光标不在任何输入的地方时直接打字：字进输入框（空格、回车留给按钮）
    if ((e.key.length === 1 && e.key !== ' ') || e.key === 'Process') focusInput();
  });
  // 点了一下之后光标哪儿都不在（比如点外面关掉了菜单）：放回输入框；正在选字的不打扰
  document.addEventListener('click', () => setTimeout(() => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    if (document.activeElement === document.body || !document.activeElement) focusInput();
  }, 60));
  // 从设置、图片库 / 文件库回到对话
  let was = document.body.className;
  new MutationObserver(() => {
    const now = document.body.className;
    const left = (c: string) => was.split(' ').includes(c) && !now.split(' ').includes(c);
    if (left('view-set') || left('view-lib')) soon(120);
    was = now;
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  soon(400);
}

function startDrawer() {
  let dirty = false;
  document.addEventListener('input', (e) => { const t = e.target as HTMLElement; if (t && t.closest && t.closest('#drawer')) dirty = true; });
  document.addEventListener('click', (e) => { const t = e.target as HTMLElement; if (t && t.closest && t.closest('#memBtn, #memSave, #rulesSave, #memReload')) dirty = false; }, true);
  document.addEventListener('pointerdown', (e) => {
    const d = $('#drawer'), t = e.target as HTMLElement;
    if (!d || !d.classList.contains('show') || dirty) return;
    if (t.closest && t.closest('#drawer, #memBtn, dialog, .hselmenu, .toast')) return;
    const c = $('#memClose'); if (c) c.click();
  });
}

function startJump() {
  let btn: HTMLButtonElement | null = null, fresh = false, seen = 0;
  const scroller = () => $('#scroll');
  const away = () => { const s = scroller(); return !!s && s.scrollHeight - s.scrollTop - s.clientHeight > 320; };
  const ensure = () => {
    const wrap = $('.composer-wrap');
    if (!wrap) return null;
    if (btn && btn.isConnected) return btn;
    btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'toBottom'; btn.hidden = true;
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6"/></svg>';
    btn.onclick = () => { const s = scroller(); if (s) s.scrollTo({ top: s.scrollHeight, behavior: 'smooth' }); };
    wrap.appendChild(btn);
    return btn;
  };
  const paint = () => {
    const b = ensure(); if (!b) return;
    const on = away() && !document.body.classList.contains('view-lib');
    if (!on) fresh = false;
    b.hidden = !on;
    b.classList.toggle('new', on && fresh);
    const label = tz(fresh ? '有新消息，回到最新' : '回到最新');
    b.title = label; b.setAttribute('aria-label', label);
  };
  document.addEventListener('scroll', (e) => { if ((e.target as HTMLElement).id === 'scroll') paint(); }, true);
  // 有新的一行消息进来：人在上面看旧的，就在按钮上亮个点
  const watch = () => {
    const f = $('#feed');
    if (!f || (f as any)._jump) return;
    (f as any)._jump = true;
    // 数"已经有内容的行"：队友刚开始回的时候那一行是空的、不显示，等它说出话来才算来了新消息
    new MutationObserver(() => { const n = f.querySelectorAll('.row:not(.waiting)').length; if (n > seen && away()) fresh = true; seen = n; paint(); }).observe(f, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  };
  afterOpen.push(() => { fresh = false; seen = 0; setTimeout(() => { watch(); const f = $('#feed'); seen = f ? f.querySelectorAll('.row:not(.waiting)').length : 0; paint(); }, 300); });
  setTimeout(() => { watch(); paint(); }, 800);
}

export function startInteract() {
  try { startFocus(); startDrawer(); startJump(); } catch (e) { console.error(e); }
}
