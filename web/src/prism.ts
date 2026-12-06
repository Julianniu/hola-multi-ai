// Hola 6.0.0 · PRISM Interactive Optical Layer
// Pointer-tracked 1px caustic rim luminescence + zero-lag glass tooltips + global ⌘K / ⌘1-3 / ⌘, / ⌘\ bus
import { create } from 'zustand';

export const usePrism = create<{
  cmdOpen: boolean;
  deckOpen: boolean;
  islandVisible: boolean;
  islandOpen: boolean;
  teamSub: 'members' | 'connect';
  set: (patch: Partial<{ cmdOpen: boolean; deckOpen: boolean; islandVisible: boolean; islandOpen: boolean; teamSub: 'members' | 'connect' }>) => void;
}>((set) => ({
  cmdOpen: false,
  deckOpen: false,
  islandVisible: false,
  islandOpen: false,
  teamSub: 'members',
  set: (patch) => set(patch),
}));

export const P = () => usePrism.getState();

const RIM_SEL = 'aside#side, main#main > header, .composer, .split, .setpage, .hcard, .att, .remcard, .askcard, .prism-deck-box, .prism-cmd-box, .prism-island, .prism-decision-pill';

let started = false;
export function startPrism() {
  if (started) return;
  started = true;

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
