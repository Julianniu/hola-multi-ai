// Hola 6.0.0 · 同对话图片快速预览切换（右侧预览框 + 多开分屏 + 全屏大图共用）
import { C, useChat } from './cstore.ts';
import { t, useStore } from '../store.ts';
import { fileUrl } from './util.ts';
import { L } from './legacy/port.ts';
import type { Json } from '../api.ts';

export type GalleryImage = {
  name: string;
  viewUrl: string;
  rawUrl: string;
  title: string;
};

type SwitchFn = (item: GalleryImage, dir: -1 | 1) => void;
type Ctx = { list: GalleryImage[]; idx: number; url: string; onSwitch: SwitchFn | null };

const IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const ctxMap = new WeakMap<HTMLElement, Ctx>();
const containers = new Set<HTMLElement>();

function normPath(u: string): string {
  if (!u) return '';
  try { return new URL(u, location.origin).pathname; } catch (_) { return u.split('?')[0]; }
}

function isImgFile(f: Json | null | undefined): boolean {
  if (!f) return false;
  return !!(f.image || IMG_RE.test(String(f.path || f.name || '')));
}

// 收集当前对话里的全部图片（按时间正序，覆盖老板发的附件、队友产出的图片、以及外部消息里的图片）
export function collectChatImages(): GalleryImage[] {
  const st = C();
  const c = st.conv;
  const out: GalleryImage[] = [];
  const seen = new Set<string>();
  const pushFile = (f: Json, msgConv: string) => {
    if (!isImgFile(f) || !f.path) return;
    const cv = String(f.conv || msgConv || st.cur || '');
    const viewUrl = fileUrl(String(f.path), false, cv);
    const key = normPath(viewUrl);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const pathStr = String(f.path);
    const name = String(f.name || pathStr.split('/').pop() || 'image');
    out.push({ name, viewUrl, rawUrl: viewUrl, title: pathStr });
  };

  if (c) {
    type Entry = { ts: number; msgs: Json[]; conv: string };
    const entries: Entry[] = [];
    if (c.kind === 'group') {
      st.kids.forEach((k) => {
        if (k && k.kind === 'meeting') entries.push({ ts: Number(k.created) || 0, msgs: k.messages || [], conv: String(k.id) });
      });
    }
    for (const m of (c.messages || []) as Json[]) {
      entries.push({ ts: Number(m.ts) || 0, msgs: [m], conv: String(st.cur || c.id || '') });
    }
    entries.sort((a, b) => a.ts - b.ts);
    for (const e of entries) {
      for (const m of e.msgs) {
        for (const f of (m.attachments || []) as Json[]) pushFile(f, e.conv);
        for (const f of (m.files || []) as Json[]) pushFile(f, e.conv);
        for (const ib of (m.inbox || []) as Json[]) { if (ib && ib.file) pushFile(ib.file, e.conv); }
      }
    }
  }
  return out;
}

// 图片库里点开预览时，回退用图片库列表
function collectLibImages(): GalleryImage[] {
  const items: Json[] = (L && L.LIB && Array.isArray(L.LIB.items)) ? L.LIB.items : [];
  const out: GalleryImage[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    if (!it || !it.image || !it.url) continue;
    const key = normPath(String(it.url));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: String(it.name || 'image'), viewUrl: String(it.url), rawUrl: String(it.url), title: String(it.name || '') });
  }
  return out;
}

export function resolveGallery(currentUrl: string): { list: GalleryImage[]; idx: number } {
  const key = normPath(currentUrl);
  if (!key) return { list: [], idx: -1 };
  const chatImgs = collectChatImages();
  const ci = chatImgs.findIndex((x) => normPath(x.viewUrl) === key);
  if (ci >= 0) return { list: chatImgs, idx: ci };
  const libImgs = collectLibImages();
  const li = libImgs.findIndex((x) => normPath(x.viewUrl) === key);
  if (li >= 0) return { list: libImgs, idx: li };
  return { list: [], idx: -1 };
}

function ensureControls(box: HTMLElement) {
  if (box.querySelector('.prism-img-nav')) return;
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'prism-img-nav prev';
  prev.dataset.imgNav = '-1';
  prev.hidden = true;
  prev.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';

  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'prism-img-nav next';
  next.dataset.imgNav = '1';
  next.hidden = true;
  next.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';

  const badge = document.createElement('div');
  badge.className = 'prism-img-idx';
  badge.setAttribute('aria-live', 'polite');
  badge.hidden = true;

  prev.addEventListener('click', (e) => { e.stopPropagation(); step(box, -1); });
  next.addEventListener('click', (e) => { e.stopPropagation(); step(box, 1); });

  box.append(prev, next, badge);
  paintLabels(box);
}

function paintLabels(box: HTMLElement) {
  const prev = box.querySelector<HTMLElement>('.prism-img-nav.prev');
  const next = box.querySelector<HTMLElement>('.prism-img-nav.next');
  if (prev) {
    const l = t('上一张', 'Previous');
    prev.setAttribute('aria-label', l);
    prev.setAttribute('data-tip', t('上一张 (←)', 'Previous (←)'));
  }
  if (next) {
    const l = t('下一张', 'Next');
    next.setAttribute('aria-label', l);
    next.setAttribute('data-tip', t('下一张 (→)', 'Next (→)'));
  }
}

function animateImg(box: HTMLElement, dir: -1 | 1) {
  const img = box.querySelector('img');
  if (!img) return;
  img.classList.remove('prism-img-enter-l', 'prism-img-enter-r');
  void img.offsetWidth;
  img.classList.add(dir > 0 ? 'prism-img-enter-r' : 'prism-img-enter-l');
}

function preloadNeighbors(list: GalleryImage[], idx: number) {
  if (list.length < 2 || idx < 0) return;
  const n = list.length;
  for (const k of [(idx - 1 + n) % n, (idx + 1) % n]) {
    const im = new Image();
    im.src = list[k].viewUrl;
  }
}

export function step(box: HTMLElement, dir: -1 | 1): boolean {
  const ctx = ctxMap.get(box);
  if (!ctx || !ctx.onSwitch || ctx.list.length < 2 || ctx.idx < 0) return false;
  const n = ctx.list.length;
  const nextIdx = (ctx.idx + dir + n) % n;
  const target = ctx.list[nextIdx];
  animateImg(box, dir);
  ctx.onSwitch(target, dir);
  return true;
}

export function syncImgNav(box: HTMLElement | null, currentUrl: string, onSwitch: SwitchFn | null) {
  if (!box) return;
  containers.add(box);
  ensureControls(box);
  const { list, idx } = currentUrl ? resolveGallery(currentUrl) : { list: [], idx: -1 };
  ctxMap.set(box, { list, idx, url: currentUrl, onSwitch });

  const show = list.length > 1 && idx >= 0 && !!onSwitch;
  const prev = box.querySelector<HTMLElement>('.prism-img-nav.prev');
  const next = box.querySelector<HTMLElement>('.prism-img-nav.next');
  const badge = box.querySelector<HTMLElement>('.prism-img-idx');
  if (prev) prev.hidden = !show;
  if (next) next.hidden = !show;
  if (badge) {
    badge.hidden = !show;
    if (show) badge.textContent = `${idx + 1} / ${list.length}`;
  }
  if (show) preloadNeighbors(list, idx);
}

// 全屏大图灯箱（#lightbox）：点击右侧预览图片放大，同样支持左右箭头 & 键盘切换
function openLightbox(url: string) {
  const lb = document.getElementById('lightbox');
  if (!lb) return;
  const img = lb.querySelector('img');
  if (!img || !url) return;
  const onSwitch: SwitchFn = (it) => {
    img.src = it.viewUrl;
    syncImgNav(lb, it.viewUrl, onSwitch);
  };
  img.src = url;
  lb.classList.add('show');
  syncImgNav(lb, url, onSwitch);
}

let started = false;
export function startImgGallery() {
  if (started) return;
  started = true;

  // 供 legacy/port.ts 与 panes.ts 统一调用
  (window as any).__holaImgNav = { sync: syncImgNav, openLightbox };

  // 点击预览框里的图片：在全屏灯箱中查看（同样带左右切换箭头）
  document.addEventListener('click', (e) => {
    const tEl = e.target as Element | null;
    if (!tEl || tEl.tagName !== 'IMG') return;
    const spimg = tEl.closest<HTMLElement>('.spimg');
    if (!spimg || spimg.hidden) return;
    const src = (tEl as HTMLImageElement).getAttribute('src') || '';
    if (src) openLightbox(src);
  });

  // 点击灯箱空白背景或图片关闭，点左右箭头 / 页码胶囊时不误关
  const lb = document.getElementById('lightbox');
  if (lb) {
    lb.onclick = (e) => {
      const target = e.target as Element | null;
      if (target && target.closest('.prism-img-nav, .prism-img-idx')) return;
      lb.classList.remove('show');
    };
  }

  // 键盘 ← / → 快速切换上一张 / 下一张图片
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && (/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || active.isContentEditable)) return;
    if (document.querySelector('dialog[open], #prismCmd.open, #prismDeck.open')) return;

    const dir: -1 | 1 = e.key === 'ArrowLeft' ? -1 : 1;
    const lbEl = document.getElementById('lightbox');
    if (lbEl && lbEl.classList.contains('show')) {
      if (step(lbEl, dir)) e.preventDefault();
      return;
    }
    // 优先控制当前激活的分屏格，否则控制第一格或首个可见图片预览框
    const target =
      document.querySelector<HTMLElement>('.split.active:not([hidden]) .spimg:not([hidden])')
      || document.querySelector<HTMLElement>('#split:not([hidden]) #spImg:not([hidden])')
      || document.querySelector<HTMLElement>('.split:not([hidden]) .spimg:not([hidden])');
    if (target && step(target, dir)) e.preventDefault();
  });

  // 对话里新来图片时实时刷新箭头状态；切语言时刷新提示词
  const refreshAll = () => {
    containers.forEach((box) => {
      if (!box.isConnected) { containers.delete(box); return; }
      const ctx = ctxMap.get(box);
      if (ctx && ctx.url && ctx.onSwitch) syncImgNav(box, ctx.url, ctx.onSwitch);
    });
  };
  useChat.subscribe((s, p) => { if (s.ver !== p.ver) refreshAll(); });
  useStore.subscribe((s, p) => {
    if (s.lang !== p.lang) containers.forEach((box) => { if (box.isConnected) paintLabels(box); });
  });
}
