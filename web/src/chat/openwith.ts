// 5.9.0 预览顶栏的"打开"按钮：以前是在 Hola 的新窗口里再开一遍预览，现在交给电脑上的软件（WPS、Word、预览……）。
// 点按钮 = 用上次给这类文件挑的软件，没挑过就用系统默认的；旁边的小箭头可以换软件。挑的结果按扩展名记在这台电脑上。
import { post } from '../api.ts';
import { t } from '../store.ts';
import { toast } from './util.ts';

type Info = { conv: string; file: string; ext: string };
type Saved = Record<string, { app: string; name: string }>;
const KEY = 'hola.openWith';
const load = (): Saved => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { return {}; } };
const save = (s: Saved) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {} };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

// 这一格开着的是哪个文件：从"下载原文件"的地址 /files/<对话>/<路径> 里认；库里的文件不走这条路，认不出就照旧在新窗口打开
function infoOf(el: Element): Info | null {
  const box = el.closest('.split');
  const a = box && (box.querySelector('.xdown,#spDown') as HTMLAnchorElement | null);
  const href = a && a.getAttribute('href');
  if (!href) return null;
  let parts: string[];
  try { parts = new URL(href, location.origin).pathname.split('/').filter(Boolean); } catch (_) { return null; }
  if (parts[0] !== 'files' || parts.length < 3) return null;
  let file: string;
  try { file = parts.slice(2).map(decodeURIComponent).join('/'); } catch (_) { return null; }
  const m = /\.([a-z0-9]{1,8})$/i.exec(file);
  return { conv: decodeURIComponent(parts[1]), file, ext: m ? m[1].toLowerCase() : '' };
}

async function open(i: Info, how: 'auto' | 'default' | 'choose') {
  const s = load();
  if (how === 'default') { delete s[i.ext]; save(s); }
  const mine = how === 'auto' ? s[i.ext] : undefined;
  const r = await post('open', { conv: i.conv, file: i.file, app: mine ? mine.app : undefined, choose: how === 'choose' ? true : undefined });
  if (r && r.error) { toast(t('没打开：', "Couldn't open: ") + r.error); return; }
  if (how === 'choose' && r && r.app && i.ext) { s[i.ext] = { app: r.app, name: r.name || r.app }; save(s); toast(t(`以后 .${i.ext} 文件都用 ${s[i.ext].name} 打开`, `.${i.ext} files will open in ${s[i.ext].name} from now on`)); }
  if (mine && r && r.gone) { delete s[i.ext]; save(s); toast(t(`找不到 ${mine.name} 了，已改用默认软件`, `${mine.name} is gone; opened with the default app`)); }
}

function menu(at: HTMLElement, i: Info) {
  let m = document.getElementById('openWithMenu');
  if (!m) { m = document.createElement('div'); m.id = 'openWithMenu'; m.className = 'popmenu msgmenu'; m.setAttribute('role', 'menu'); m.setAttribute('data-raw', ''); document.body.appendChild(m); }
  const box = m, mine = load()[i.ext];
  box.innerHTML = (mine ? `<button type="button" role="menuitem" data-ow="auto">${esc(t(`用 ${mine.name} 打开`, `Open in ${mine.name}`))}</button>` : '')
    + `<button type="button" role="menuitem" data-ow="default">${esc(mine ? t('改回系统默认的软件', 'Back to the default app') : t('用默认软件打开', 'Open in the default app'))}</button>`
    + `<button type="button" role="menuitem" data-ow="choose">${esc(t('选择其他软件…', 'Choose another app…'))}</button>`;
  box.hidden = false; box.classList.add('show');
  const r = at.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  box.style.top = (r.bottom + 4 + h > innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px';
  const shut = () => { box.hidden = true; box.classList.remove('show'); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', key, true); };
  const off = (e: Event) => { if (!box.contains(e.target as Node)) shut(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
  setTimeout(() => { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', key, true); }, 0);
  box.onclick = (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-ow]'); if (!b) return; shut(); open(i, b.dataset.ow as 'auto' | 'default' | 'choose'); };
}

let on = false;
export function startOpenWith() {
  if (on) return; on = true;
  document.addEventListener('click', (e) => {
    const el = e.target as Element | null;
    if (!el || !el.closest) return;
    const more = el.closest<HTMLElement>('[data-openwith]');
    const main = more ? null : el.closest<HTMLElement>('#spOpen,.xopen');
    if (!more && !main) return;
    const i = infoOf(more || main!);
    if (!i) return;                       // 库里的文件：照旧（新窗口）
    e.preventDefault(); e.stopPropagation();
    if (more) menu(more, i); else open(i, 'auto');
  }, true);
}
