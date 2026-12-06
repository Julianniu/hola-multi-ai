// Hola 6.0.1 · macOS 窗口按钮兜底组件：
// 5.9.x 与 6.0.1+ 全部使用 macOS 原生红黄绿（trafficLightPosition 24,24），绝不叠画第二套按钮；
// 仅当用户装着 6.0.0 旧壳（隐藏了原生红黄绿并暴露 holaDesktop.macWin）热更新上来时兜底显示一套按钮。
import { useEffect, useState } from 'react';
import { useT } from '../store.ts';

export function hasCustomMacTraffic(): boolean {
  return !!(typeof window !== 'undefined' && (window as any).holaDesktop?.macWin);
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

  const mw = (window as any).holaDesktop?.macWin;
  if (!mw) return null;

  const onClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    mw.close();
  };

  const onMin = (e: React.MouseEvent) => {
    e.stopPropagation();
    mw.minimize();
  };

  const onZoom = (e: React.MouseEvent) => {
    e.stopPropagation();
    // 6.0.0 旧壳兜底：默认缩放窗口（最大化 / 还原），不进系统全屏黑边，确保最小化和还原始终可用；按住 Option 点击才切换全屏
    if (e.altKey) mw.fullscreen();
    else mw.toggleMaximize();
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
      <button type="button" className="prism-tl g" title={t('最大化 / 还原', 'Zoom')} aria-label={t('最大化 / 还原', 'Zoom')} onClick={onZoom}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.6 5.6V2.6h3M7.4 4.4v3h-3" /></svg>
      </button>
    </div>
  );
}
