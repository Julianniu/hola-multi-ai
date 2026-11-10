// 密码保存器的页面部分（外壳 7 起才有 holaDesktop.vault，没有就什么都不显示）：
// ① 内置浏览器里登录了一个网站，地址栏下面出一条"保存这个登录吗"；② 设置 → 连接 → 保存的登录：看、加、删。
// 页面只拿得到"哪个网站、哪个用户名"；密码只能交给外壳存，拿不回来（存的时候经过这里一次，不留）。
import { t, useStore } from '../store.ts';
import { ask } from '../ui/ask.ts';
import { esc, toast } from './util.ts';
import { L } from './legacy/port.ts';

type Login = { id: string; origin: string; user: string; at: number; used: number };
const V = () => (window as any).holaDesktop && (window as any).holaDesktop.vault;
const host = (o: string) => { try { return new URL(o).host; } catch (_) { return o; } };
const KEY = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2.5 2.5M19 4l1.5 1.5"/></svg>';

let state: { available: boolean; logins: Login[]; never: string[] } = { available: false, logins: [], never: [] };
let adding = false;
const box = () => document.getElementById('vaultBox');

function html() {
  if (!state.available) return `<p class="vnote">${t('这台电脑的系统保险箱现在用不了，所以不保存密码（HolaBot 不会把密码写成明文）。', "This computer's secure storage isn't available, so passwords are not saved (HolaBot never writes them in plain text).")}</p>`;
  const rows = state.logins.map((x) => `<div class="vrow" data-id="${esc(x.id)}">${KEY}<span class="vsite">${esc(host(x.origin))}</span><span class="vuser">${esc(x.user || t('（没有用户名）', '(no username)'))}</span><span class="vpw">••••••••</span><button type="button" class="btn sm" data-vdel="${esc(x.id)}">${t('删除', 'Delete')}</button></div>`).join('');
  const never = state.never.length ? `<div class="vnever"><span>${t('不保存的网站：', 'Never saved: ')}</span>${state.never.map((o) => `<button type="button" class="chip" data-vallow="${esc(o)}" title="${t('点一下恢复询问', 'Click to ask again')}">${esc(host(o))} ×</button>`).join('')}</div>` : '';
  const form = adding
    ? `<div class="vadd"><input id="vSite" placeholder="${t('网站，比如 www.example.com', 'Site, e.g. www.example.com')}" autocomplete="off" spellcheck="false"><input id="vUser" placeholder="${t('用户名 / 手机号 / 邮箱', 'Username / phone / email')}" autocomplete="off" spellcheck="false"><input id="vPass" type="password" placeholder="${t('密码', 'Password')}" autocomplete="new-password"><div class="fsrow"><button type="button" class="btn pri" data-vsave>${t('保存', 'Save')}</button><button type="button" class="btn" data-vcancel>${t('取消', 'Cancel')}</button></div></div>`
    : `<div class="fsrow"><button type="button" class="btn" data-vadd>${t('添加一个登录', 'Add a login')}</button></div>`;
  return (rows ? `<div class="vlist">${rows}</div>` : `<p class="vnote">${t('还没有保存的登录。在内置浏览器里登录网站时，会问你要不要保存。', 'No saved logins yet. When you sign in to a site in the built-in browser, HolaBot asks whether to save it.')}</p>`) + never + form;
}
function render() { const b = box(); if (b) b.innerHTML = html(); }
async function reload() {
  const v = V(); if (!v) return;
  try { const r = await v.list(); if (r) state = { available: !!r.available, logins: r.logins || [], never: r.never || [] }; } catch (_) {}
  render();
}

async function onClick(e: Event) {
  const v = V(), el = e.target as HTMLElement;
  if (!v || !el || !el.closest) return;
  const del = el.closest('[data-vdel]') as HTMLElement | null;
  if (del) {
    const x = state.logins.find((y) => y.id === del.dataset.vdel);
    if (!x) return;
    const ok = await ask(t(`删除 ${host(x.origin)} 的登录？\n\n删掉以后，下次打开这个网站要自己输账号密码。`, `Delete the login for ${host(x.origin)}?\n\nNext time you open this site you'll type the username and password yourself.`), { ok: t('删除', 'Delete'), tone: 'danger' });
    if (ok) { await v.remove(x.id); reload(); }
    return;
  }
  const al = el.closest('[data-vallow]') as HTMLElement | null;
  if (al) { await v.allow(al.dataset.vallow); reload(); return; }
  if (el.closest('[data-vadd]')) { adding = true; render(); (document.getElementById('vSite') as HTMLInputElement | null)?.focus(); return; }
  if (el.closest('[data-vcancel]')) { adding = false; render(); return; }
  if (el.closest('[data-vsave]')) {
    const val = (id: string) => ((document.getElementById(id) as HTMLInputElement | null)?.value || '');
    const r = await v.save(val('vSite').trim(), val('vUser').trim(), val('vPass'));
    if (r && r.ok) { adding = false; toast(t('已保存', 'Saved')); reload(); }
    else toast(r && r.error === 'origin' ? t('网站地址不对（只支持 https 的网站）', 'That site address is not valid (https sites only)') : r && r.error === 'password' ? t('还没填密码', 'Enter the password') : r && r.error === 'full' ? t('存得太多了，先删掉几个', 'Too many saved logins; delete some first') : t('没存上', "Couldn't save"));
  }
}

// ---- 内置浏览器里："保存这个登录吗"
let offerT: any = null;
function bar(): HTMLElement | null {
  let b = document.getElementById('vaultBar');
  if (b) return b;
  const web = document.getElementById('spWeb');
  if (!web || !web.parentElement) return null;
  b = document.createElement('div');
  b.id = 'vaultBar'; b.className = 'vaultbar'; b.hidden = true; b.setAttribute('data-raw', '');
  web.parentElement.insertBefore(b, web);
  b.addEventListener('click', async (e) => {
    const a = ((e.target as HTMLElement).closest('[data-va]') as HTMLElement | null)?.dataset.va;
    if (!a) return;
    hideBar();
    try { const r = await V().answer(a); if (a === 'save') toast(r && r.ok ? t('已保存，下次自动填好', 'Saved. It will be filled in next time') : t('没存上', "Couldn't save")); } catch (_) {}
    reload();
  });
  return b;
}
const sync = () => { try { L.syncWeb(); } catch (_) {} };
function hideBar() { clearTimeout(offerT); const b = document.getElementById('vaultBar'); if (b && !b.hidden) { b.hidden = true; sync(); } }
function showOffer(o: { origin: string; user: string; update: boolean }) {
  const b = bar();
  if (!b) return;
  const who = `<b>${esc(host(o.origin))}</b>${o.user ? ' · ' + esc(o.user) : ''}`;
  b.innerHTML = `${KEY}<span class="vt">${o.update ? t('更新保存的密码？', 'Update the saved password?') : t('保存这个登录？', 'Save this login?')} ${who}</span>`
    + `<button type="button" class="btn pri sm" data-va="save">${o.update ? t('更新', 'Update') : t('保存', 'Save')}</button>`
    + (o.update ? '' : `<button type="button" class="btn sm" data-va="never">${t('这个网站不存', 'Never for this site')}</button>`)
    + `<button type="button" class="vx" data-va="no" title="${t('这次不存', 'Not now')}" aria-label="${t('这次不存', 'Not now')}">×</button>`;
  b.hidden = false;
  sync();
  clearTimeout(offerT);
  offerT = setTimeout(() => { hideBar(); try { V().answer('no'); } catch (_) {} }, 110000);
}

let started = false;
export function startVault() {
  const v = V();
  if (started || !v) return;
  started = true;
  const f = document.getElementById('sVaultField');
  if (f) f.hidden = false;
  box()?.addEventListener('click', onClick);
  try { v.onOffer((o: any) => { if (o && o.origin) showOffer(o); }); } catch (_) {}
  reload();
  // 界面语言到了 / 换了：重画一遍（这里的字是画的时候按当时的语言写的）
  useStore.subscribe((s, p) => { if (s.lang !== p.lang) render(); });
  (window as any).__holaVault = { reload };
}
