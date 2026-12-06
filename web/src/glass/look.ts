// 外观：窗口这块压花玻璃后面放什么。官方三款（老板 2026-11-10 定的）：浅色、深色（水银，白天 / 夜里两种光）、绿植；
// 再加"我的图片"（自己上传一张，存在这台电脑的数据文件夹里，不传到别处）。
// 记在这台电脑上（localStorage hola.look，和深浅色 hola.theme 一样是每台电脑自己的事）：
//   light / dark  → 水银，界面跟着是浅色 / 深色（右上角月亮按钮一按，就在这两款之间换）
//   garden / photo → 绿植 / 图片，界面深浅另外选（月亮按钮照常）
// <html data-scene="mercury|garden|photo"> 给样式用（强调色不一样）；图片的主色调记在 --ah。
import type { Glass, SceneName } from './engine.ts';
import { toast, fillStills } from '../chat/util.ts';
import { tz } from '../chat/i18n.ts';
import { t, useStore } from '../store.ts';
import { cleanTexture, type Texture } from './texture.ts';

export type Look = 'light' | 'dark' | 'garden' | 'photo' | 'white' | 'black';
// 5.6.1 纯白 / 纯黑：有压花玻璃，后面什么都没有，也不动（给不爱看背景的人）；界面跟着是浅色 / 深色，月亮按钮在这两款之间换
const PAIR: Record<string, [Look, Look]> = { light: ['light', 'dark'], dark: ['light', 'dark'], white: ['white', 'black'], black: ['white', 'black'] };
const KEY = 'hola.look', HUE = 'hola.lookHue';
const de = document.documentElement;
const read = (k: string) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (_) {} };
const themeNow = () => (de.dataset.theme ? de.dataset.theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

let glass: Glass | null = null;
let look: Look = 'garden';
const subs = new Set<() => void>();
export const getLook = () => look;
export const hasGlass = () => !!glass;
export function onLook(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
const sceneOf = (l: Look): SceneName => (l === 'garden' ? 'garden' : l === 'photo' ? 'photo' : l === 'white' || l === 'black' ? 'plain' : 'mercury');

// 6.0 PRISM 默认纯素白（white）/ 纯曜石（black）单色画布，不再默认拉起绿植或 WebGL 压花背景
function initial(): Look {
  const v = read(KEY);
  if (v === 'photo' && hasPhoto()) return 'photo';
  return themeNow() === 'dark' ? 'black' : 'white';
}
// 水银（头像、按钮……）照的是玻璃后面那个世界：外观变了就全部重画一遍
function remerc() { try { const M = (window as any).Merc; if (M && M.redraw) M.redraw(); fillStills(true); } catch (_) {} }
function apply() {
  de.dataset.scene = sceneOf(look);
  if (glass) glass.setScene(sceneOf(look), texOf(look));
  remerc();
  for (const f of subs) f();
}
function setTheme(t: 'light' | 'dark') { if (de.dataset.theme !== t) { de.dataset.theme = t; write('hola.theme', t); } }

export function setLook(l: Look) {
  look = l; write(KEY, l);
  if (PAIR[l]) setTheme(l === PAIR[l][1] ? 'dark' : 'light');
  apply();
  if (l === 'photo') ensureGlass().then(() => loadPhoto());
}

// ---------------------------------------------------------------- 玻璃质感（每款外观各记各的）
// 老板 2026-11-11："把这些选项开放给用户自己选"，看过原型后："就做成这种感觉吧"。
// 默认：纯白、纯黑、绿植 = 很细的毛玻璃；浅色、深色（水银）和自己的图片 = 原来的压花。
const FROSTED: Texture = { tex: 'frost', relief: 30, grain: 'fine', blur: 55 };
const PEBBLED: Texture = { tex: 'pebble', relief: 100, grain: 'mid', blur: 55 };
const TEX_DEFAULT: Record<Look, Texture> = { white: FROSTED, black: FROSTED, garden: FROSTED, light: PEBBLED, dark: PEBBLED, photo: PEBBLED };
const TEX_KEY = 'hola.lookTex';
let texSaved: Record<string, any> = {};
try { const j = JSON.parse(read(TEX_KEY) || '{}'); if (j && typeof j === 'object') texSaved = j; } catch (_) {}
function texOf(l: Look): Texture { return cleanTexture(texSaved[l], TEX_DEFAULT[l]); }
export const getTexture = () => texOf(look);
export function setTexture(patch: Partial<Texture>) {
  const next = cleanTexture({ ...texOf(look), ...patch }, TEX_DEFAULT[look]);
  texSaved[look] = next; write(TEX_KEY, JSON.stringify(texSaved));
  if (glass) glass.setTexture(next);
}
export function resetTexture() {
  delete texSaved[look]; write(TEX_KEY, JSON.stringify(texSaved));
  if (glass) glass.setTexture(texOf(look));
}
// 设置 → 通用 → 玻璃质感 那一块（#glassBox，islands.tsx 放的空壳）。字按当前语言写，所以语言到了 / 换了外观都重画
function paintGlassBox() {
  const box = document.getElementById('glassBox');
  if (!box) return;
  const x = texOf(look), plain = sceneOf(look) === 'plain';
  const seg = (attr: string, cur: string, items: [string, string][]) => `<div class="seg2">${items.map(([v, label]) => `<button type="button" data-${attr}="${v}"${v === cur ? ' class="on"' : ''}>${label}</button>`).join('')}</div>`;
  const range = (id: string, v: number, label: string) => `<span class="grange"><input type="range" id="${id}" min="0" max="100" step="1" value="${v}" aria-label="${label}"><output for="${id}">${v}</output></span>`;
  box.innerHTML = `<div class="grow"><span>${t('质感', 'Finish')}</span>${seg('gtex', x.tex, [['frost', t('毛玻璃', 'Frosted')], ['pebble', t('压花', 'Hammered')]])}</div>`
    + `<div class="grow"><span>${t('纹理深浅', 'Texture strength')}</span>${range('gRelief', x.relief, t('纹理深浅', 'Texture strength'))}</div>`
    + (x.tex === 'frost' && !plain ? `<div class="grow"><span>${t('散开多少', 'Diffusion')}</span>${range('gBlur', x.blur, t('散开多少', 'Diffusion'))}</div>` : '')
    + `<div class="grow"><span>${t('颗粒粗细', 'Grain size')}</span>${seg('ggrain', x.grain, [['fine', t('细', 'Fine')], ['mid', t('中', 'Medium')], ['coarse', t('粗', 'Coarse')]])}</div>`
    + `<div class="grow"><span></span><button type="button" class="btn small" data-greset>${t('恢复这款外观的默认', 'Reset for this look')}</button></div>`;
}

// ---------------------------------------------------------------- 我的图片
let photoV = Number(read('hola.lookPhotoV') || 0) || 0;
export const photoUrl = () => '/api/look/photo?v=' + photoV;
export const hasPhoto = () => photoV > 0;
function useImage(img: HTMLImageElement) {
  if (!glass) return;
  const tone = glass.setPhoto(img);
  if (tone) { de.style.setProperty('--ah', String(tone.hue)); write(HUE, String(tone.hue)); remerc(); }
}
function loadPhoto() {
  if (!glass || !photoV) return;
  const img = new Image();
  img.onload = () => { if (look === 'photo') useImage(img); };
  img.onerror = () => { photoV = 0; write('hola.lookPhotoV', '0'); if (look === 'photo') setLook('garden'); };
  img.src = photoUrl();
}
// 选了一张图：缩到长边最多 2400（再大也是隔着磨砂看），存到这台电脑上，然后换上
export async function choosePhoto(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('bad image')); i.src = url; });
    const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(img.naturalWidth * k)); c.height = Math.max(2, Math.round(img.naturalHeight * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
    if (!blob) return 'bad image';
    const r = await fetch('/api/look/photo', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'image/jpeg' }, body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) return j.error || 'HTTP ' + r.status;
    photoV = j.v || Date.now(); write('hola.lookPhotoV', String(photoV));
    setLook('photo');
    return null;
  } catch (_) { return 'bad image'; } finally { URL.revokeObjectURL(url); }
}

// ---------------------------------------------------------------- 设置 → 通用 → 外观 的四个按钮
function paintButtons() { document.querySelectorAll<HTMLElement>('[data-look]').forEach((b) => b.classList.toggle('on', b.dataset.look === look)); }
function startLookUI() {
  onLook(paintButtons);
  onLook(paintGlassBox);
  useStore.subscribe((s, p) => { if (s.lang !== p.lang) paintGlassBox(); });
  // 玻璃质感：点一档马上生效；拖滑杆时只改数字和玻璃，松手再整块重画（拖的时候重画会把滑杆弄丢）
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest && (e.target as Element).closest<HTMLElement>('[data-gtex],[data-ggrain],[data-greset]');
    if (!b) return;
    if (b.dataset.greset !== undefined) resetTexture();
    // 换质感时深浅和粗细跟着换成那种质感的常用值（压花 = 原来的样子；毛玻璃 = 很细的一层），不然换过去是一个不上不下的样子
    else if (b.dataset.gtex) { const d = b.dataset.gtex === 'frost' ? FROSTED : PEBBLED; if (b.dataset.gtex !== texOf(look).tex) setTexture({ tex: d.tex, relief: d.relief, grain: d.grain }); }
    else if (b.dataset.ggrain) setTexture({ grain: b.dataset.ggrain as Texture['grain'] });
    paintGlassBox();
  });
  document.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (!el || (el.id !== 'gRelief' && el.id !== 'gBlur')) return;
    const v = Number(el.value);
    setTexture(el.id === 'gRelief' ? { relief: v } : { blur: v });
    const out = el.parentElement && el.parentElement.querySelector('output'); if (out) out.textContent = String(v);
  });
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest && (e.target as Element).closest<HTMLElement>('[data-look]');
    if (!b) return;
    const l = b.dataset.look as Look;
    // 我的图片：还没有图、或者已经在用图片（再点一次 = 换一张）就去选文件
    if (l === 'photo' && (!hasPhoto() || look === 'photo')) { const f = document.getElementById('lookFile') as HTMLInputElement | null; if (f) f.click(); return; }
    setLook(l);
  });
  document.addEventListener('change', async (e) => {
    const inp = e.target as HTMLInputElement;
    if (!inp || inp.id !== 'lookFile') return;
    const f = inp.files && inp.files[0]; inp.value = '';
    if (!f) return;
    const err = await choosePhoto(f);
    if (err) toast(err === 'bad image' ? tz('这张图片打不开，换一张 JPG 或 PNG 试试') : tz('图片没存上：') + err);
  });
  // 设置页是后放进页面的：它一出现就把当前选的那个标出来
  new MutationObserver(() => {
    if (document.querySelector('[data-look]') && !document.querySelector('[data-look].on')) paintButtons();
    const gb = document.getElementById('glassBox'); if (gb && !gb.firstChild) paintGlassBox();
  }).observe(document.body, { childList: true, subtree: true });
}

let glassBoot: Promise<void> | null = null;
function ensureGlass(): Promise<void> {
  if (glass) return Promise.resolve();
  if (glassBoot) return glassBoot;
  glassBoot = (async () => {
    try {
      const { createGlass } = await import('./engine.ts');
      const canvas = document.createElement('canvas');
      canvas.id = 'glass'; canvas.setAttribute('aria-hidden', 'true');
      const wall = document.getElementById('wall');
      (wall && wall.parentNode ? wall.parentNode : document.body).insertBefore(canvas, wall ? wall.nextSibling : document.body.firstChild);
      const sw = (window as any).__holaSwap;
      const g = createGlass(canvas, sceneOf(look), sw && sw.scene === sceneOf(look) && sw.theme === themeNow() && typeof sw.clock === 'number' ? { clock: sw.clock } : null, texOf(look));
      if (!g) { canvas.remove(); de.dataset.glass = '0'; return; }
      glass = g;
      de.dataset.glass = '1';
      (window as any).__holaGlass = g;
      if (look === 'photo') loadPhoto();
      apply();
      const M = (window as any).Merc;
      if (M && M.setPainter) {
        const { createPainter } = await import('./merc3.ts');
        const paint = createPainter();
        if (paint) { M.setPainter(paint); fillStills(true); }
      }
    } catch (e) { console.warn('glass', e); if (!glass) de.dataset.glass = '0'; }
  })();
  return glassBoot;
}

// ---------------------------------------------------------------- 开始
export function bootLook() {
  look = initial();
  const hue = read(HUE); if (hue) de.style.setProperty('--ah', hue);
  if (PAIR[look]) { const t = look === PAIR[look][1] ? 'dark' : 'light'; if (themeNow() !== t) setTheme(t); }
  de.dataset.scene = sceneOf(look);
  startLookUI();
  // 月亮按钮（或别处）换了深浅色：素白 / 曜石跟着换
  new MutationObserver(() => {
    const t = themeNow() as 'light' | 'dark';
    if (PAIR[look]) { const l = PAIR[look][t === 'dark' ? 1 : 0]; if (l !== look) { look = l; write(KEY, l); apply(); } }
  }).observe(de, { attributes: true, attributeFilter: ['data-theme'] });
  // 6.0 PRISM：纯素白 / 纯曜石单色画布走原生 GPU CSS（0% 静置负载），仅在用户主动选用「我的图片」时才按需加载 WebGL 玻璃
  if (look !== 'photo') { de.dataset.glass = '0'; return; }
  (window.requestIdleCallback || ((f: () => void) => setTimeout(f, 200)))(() => { ensureGlass(); }, { timeout: 1500 });
}
export function setBusy(on: boolean) { if (glass) glass.setBusy(on); }
// 重开页面之前调：把这一刻的玻璃存下来（index.html 开头那段脚本会取出来垫在底下），新页面的面板也不再做进场动画
export function beforeSwap(to?: string) {
  try {
    const s = glass ? glass.snap() : null;
    // 侧栏和主区的位置也记下来：新页面的脚本跑起来之前，先在原地摆两张空的磨砂片（不然会有一瞬间只剩背景）
    const box = (e: Element | null) => { if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 40 ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null; };
    const a = document.querySelector('aside'), ab = box(a), mb = box(document.querySelector('main'));
    const shell = ab ? { a: ab, r: a ? getComputedStyle(a).borderTopLeftRadius : '20px', m: to !== 'chat' && mb ? [mb[0], mb[1], innerWidth - mb[0] - ab[0], mb[3]] : null } : null;
    sessionStorage.setItem('hola.swap', JSON.stringify({ t: Date.now(), scene: sceneOf(look), theme: themeNow(), w: innerWidth, h: innerHeight, img: s ? s.img : '', clock: s ? s.clock : null, shell }));
  } catch (_) { try { sessionStorage.removeItem('hola.swap'); } catch (_) {} }
}
