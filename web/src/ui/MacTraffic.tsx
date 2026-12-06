// Hola 6.0.0 · PRISM macOS 集成红黄绿窗口控制（仅 Mac 显示，Windows 保持原样不动）
import { useEffect, useState } from 'react';
import { P } from '../prism.ts';
import { useT } from '../store.ts';

export function isMacUI(): boolean {
  const D = (window as any).holaDesktop;
  if (D) return D.platform === 'darwin';
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
}

export function MacTraffic({ className = '' }: { className?: string }) {
  const t = useT();
  const [blurred, setBlurred] = useState(() => typeof document !== 'undefined' && !document.hasFocus());

  useEffect(() => {
    const onBlur = () => setBlurred(true);
    const onFocus = () => setBlurred(false);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (!isMacUI()) return null;

  const mw = (window as any).holaDesktop?.macWin;

  const onClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (mw) mw.close();
    else window.close();
  };

  const onMin = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (mw) mw.minimize();
    else P().set({ islandVisible: true, islandOpen: false });
  };

  const onFull = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (mw) {
      if (e.altKey) mw.toggleMaximize();
      else mw.fullscreen();
      return;
    }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  };

  return (
    <div
      className={'prism-traffic' + (blurred ? ' blur' : '') + (className ? ' ' + className : '')}
      role="toolbar"
      aria-label={t('窗口', 'Window')}
    >
      <button type="button" className="prism-tl r" title={t('关闭', 'Close')} aria-label={t('关闭', 'Close')} onClick={onClose}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.6 2.6l4.8 4.8M7.4 2.6L2.6 7.4" /></svg>
      </button>
      <button type="button" className="prism-tl y" title={t('最小化', 'Minimize')} aria-label={t('最小化', 'Minimize')} onClick={onMin}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.2 5h5.6" /></svg>
      </button>
      <button type="button" className="prism-tl g" title={t('全屏', 'Full Screen')} aria-label={t('全屏', 'Full Screen')} onClick={onFull}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.6 5.6V2.6h3M7.4 4.4v3h-3" /></svg>
      </button>
    </div>
  );
}
