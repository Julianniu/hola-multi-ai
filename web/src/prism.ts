// Hola 6.0.0 · PRISM Interactive Optical Layer
// Pointer-tracked 1px caustic rim luminescence + zero-lag glass tooltips + global ⌘K / ⌘1-3 / ⌘, / ⌘\ bus
import { create } from 'zustand';

export const usePrism = create<{
  cmdOpen: boolean;
  deckOpen: boolean;
  islandVisible: boolean;
  islandOpen: boolean;
  nativeIsland: boolean;
  teamSub: 'members' | 'connect';
  set: (patch: Partial<{ cmdOpen: boolean; deckOpen: boolean; islandVisible: boolean; islandOpen: boolean; nativeIsland: boolean; teamSub: 'members' | 'connect' }>) => void;
}>((set) => ({
  cmdOpen: false,
  deckOpen: false,
  islandVisible: false,
  islandOpen: false,
  nativeIsland: false,
  teamSub: 'members',
  set: (patch) => set(patch),
}));

export const P = () => usePrism.getState();

// 外壳 10 起作为桌面灵动岛的总开关（开启 = 后台待命，切出主界面自动生效；关闭 = 彻底销毁窗口、注销快捷键，完全关闭灵动岛功能）
export function toggleIsland() {
  const desk = (window as any).holaDesktop;
  const isl = desk?.island;
  if (isl && typeof isl.set === 'function') {
    const next = !P().nativeIsland;
    P().set({ nativeIsland: next });
    isl.set({ enabled: next }).then((s: any) => {
      if (s) P().set({ nativeIsland: !!s.enabled });
      Promise.all([import('./chat/util.ts'), import('./store.ts')]).then(([{ toast }, { t }]) => {
        toast(next
          ? t('已开启桌面灵动岛（切出 Hola 后在屏幕顶部生效）', 'Desktop Dynamic Island enabled (active at top of screen when Hola is in background)')
          : t('已关闭桌面灵动岛', 'Desktop Dynamic Island disabled'));
      }).catch(() => {});
    }).catch(() => {});
    return;
  }
  if (desk) {
    // 桌面端但外壳早于 6.1.0（外壳 10）：明确提示覆盖安装新版，保留所有数据
    Promise.all([import('./ui/ask.ts'), import('./store.ts')]).then(async ([{ ask }, { t }]) => {
      const ok = await ask(
        t(
          '独立桌面灵动岛需要 6.1.0 及以上的新版安装包（Mac / Windows 均适用）\n\n点「去下载」打开官网覆盖安装即可，所有对话、API Key 和设置都会完整保留。',
          'The native desktop Dynamic Island requires the 6.1.0+ installer (Mac & Windows).\n\nClick "Download" to install over your current app — all chats, API keys, and settings are preserved.'
        ),
        { ok: t('去下载', 'Download'), cancel: t('稍后', 'Later') }
      );
      if (ok) window.open('https://hola-ai.app/', '_blank', 'noopener');
    }).catch(() => {});
    return;
  }
  const on = P().islandVisible;
  P().set({ islandVisible: !on, islandOpen: !on });
}

const RIM_SEL = '.composer, .setpage, .hcard, .att, .remcard, .askcard, .prism-deck-box, .prism-cmd-box, .prism-island, .prism-decision-pill';

let started = false;
export function startPrism() {
  if (started) return;
  started = true;

  // 外壳 10：同步原生独立桌面灵动岛开关状态
  const nativeIsl = (window as any).holaDesktop?.island;
  if (nativeIsl && typeof nativeIsl.get === 'function') {
    nativeIsl.get().then((s: any) => { if (s) P().set({ nativeIsland: !!s.enabled }); }).catch(() => {});
    if (typeof nativeIsl.onState === 'function') {
      nativeIsl.onState((s: any) => { if (s) P().set({ nativeIsland: !!s.enabled }); });
    }
  }

  // 1. Tag glass surfaces for 1px pointer caustic rim glow & track cursor passively
  const tag = (root: ParentNode) => {
    root.querySelectorAll<HTMLElement>(RIM_SEL).forEach((el) => el.classList.add('prism-rim'));
  };
  tag(document);
  new MutationObserver(() => tag(document)).observe(document.body, { childList: true, subtree: true });

  // 2. Zero-lag frosted glass tooltip for [data-tip]
  const tip = document.createElement('div');
  tip.id = 'prismTip';
  tip.setAttribute('aria-hidden', 'true');
  document.body.appendChild(tip);
  let tipTarget: Element | null = null;

  document.addEventListener('pointermove', (e) => {
    const t = e.target as Element | null;
    if (!t || !t.closest) return;
    const rim = t.closest<HTMLElement>('.prism-rim');
    if (rim) {
      const r = rim.getBoundingClientRect();
      rim.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      rim.style.setProperty('--my', (e.clientY - r.top) + 'px');
    }
    const host = t.closest('[data-tip]');
    if (host !== tipTarget) {
      tipTarget = host;
      const text = host?.getAttribute('data-tip');
      if (host && text) {
        const r = host.getBoundingClientRect();
        tip.textContent = text;
        tip.style.left = Math.min(window.innerWidth - 96, Math.max(96, r.left + r.width / 2)) + 'px';
        tip.style.top = (r.top > 48 ? r.top - 34 : r.bottom + 8) + 'px';
        tip.classList.add('show');
      } else {
        tip.classList.remove('show');
      }
    }
  }, { passive: true });

  document.addEventListener('pointerdown', () => tip.classList.remove('show'), { passive: true });

  // 3. Global ⌘K / ⌘, / ⌘\ / ⌘1-3 / Esc shortcuts
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const k = (e.key || '').toLowerCase();
    if (mod && k === 'k') {
      e.preventDefault();
      P().set({ cmdOpen: !P().cmdOpen, deckOpen: false });
      return;
    }
    if (mod && k === ',') {
      e.preventDefault();
      const setPage = document.getElementById('setPage');
      if (setPage && !setPage.hidden) document.getElementById('setDone')?.click();
      else document.getElementById('openSettings')?.click();
      return;
    }
    if (mod && k === '\\') {
      e.preventDefault();
      document.getElementById('dirBtn')?.click();
      return;
    }
    if (mod && (k === '1' || k === '2' || k === '3')) {
      e.preventDefault();
      const m = k === '1' ? 'chat' : k === '2' ? 'create' : 'code';
      document.querySelector<HTMLButtonElement>(`#side .modes button[data-m="${m}"]`)?.click();
      return;
    }
    if (e.key === 'Escape') {
      if (P().cmdOpen) { e.stopPropagation(); P().set({ cmdOpen: false }); }
      else if (P().deckOpen) { e.stopPropagation(); P().set({ deckOpen: false }); }
      else if (P().islandOpen || P().islandVisible) { P().set({ islandOpen: false, islandVisible: false }); }
    }
  }, true);
}
