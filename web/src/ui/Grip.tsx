// 5.1.12 编程、创作里每一块都能拖大小（老板 2026-11-07："至少各个部分的大小要让用户自己拖动"）。
// 拖分隔条改一个 CSS 变量（侧栏宽、右边面板宽、终端高），记在本机（localStorage），双击恢复默认。
import { useEffect, useRef } from 'react';
import { useT } from '../store.ts';

type GripProps = {
  name: string;            // 记在 localStorage 里的名字，比如 code.side
  cssVar: string;          // 改哪个 CSS 变量，比如 --side-w
  axis?: 'x' | 'y';
  dir?: 1 | -1;            // 往右（往下）拖是变大（1）还是变小（-1）
  min: number;
  max: () => number;
  target: () => HTMLElement | null; // 量当前大小用的那一块
};

const KEY = (n: string) => 'hola5.size.' + n;
function load(name: string, cssVar: string, min: number, max: number) {
  try { const v = Number(localStorage.getItem(KEY(name))); if (v >= min && v <= max) document.documentElement.style.setProperty(cssVar, v + 'px'); } catch (_) {}
}

export function Grip({ name, cssVar, axis = 'x', dir = 1, min, max, target }: GripProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { load(name, cssVar, min, max()); return () => { document.documentElement.style.removeProperty(cssVar); }; }, [name, cssVar]);
  const down = (e: React.PointerEvent) => {
    const el = target();
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const start = axis === 'x' ? e.clientX : e.clientY, size0 = axis === 'x' ? r.width : r.height;
    const g = ref.current!;
    g.setPointerCapture(e.pointerId);
    g.classList.add('drag');
    document.body.classList.add(axis === 'x' ? 'dragging-x' : 'dragging-y');
    let last = size0;
    const move = (ev: PointerEvent) => {
      const d = ((axis === 'x' ? ev.clientX : ev.clientY) - start) * dir;
      last = Math.round(Math.max(min, Math.min(max(), size0 + d)));
      document.documentElement.style.setProperty(cssVar, last + 'px');
      g.dataset.size = String(last);
    };
    const up = () => {
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      g.classList.remove('drag'); delete g.dataset.size;
      document.body.classList.remove('dragging-x', 'dragging-y');
      try { localStorage.setItem(KEY(name), String(last)); } catch (_) {}
      window.dispatchEvent(new Event('resize'));
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  };
  const reset = () => {
    document.documentElement.style.removeProperty(cssVar);
    try { localStorage.removeItem(KEY(name)); } catch (_) {}
    window.dispatchEvent(new Event('resize'));
  };
  const tip = t('拖动调整大小，双击恢复', 'Drag to resize, double-click to reset');
  return <div ref={ref} className={'grip' + (axis === 'y' ? ' hgrip' : '')} role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} title={tip} aria-label={tip} onPointerDown={down} onDoubleClick={reset} />;
}
