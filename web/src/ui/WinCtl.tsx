// 桌面版外壳 3.0 起（Windows）：系统不画窗口按钮了，右上角自己画一个玻璃胶囊（和聊天页一样）
import { useEffect, useState } from 'react';
import { useT } from '../store.ts';
import { Icon } from './merc.tsx';

export function WinCtl() {
  const D = window.holaDesktop;
  const [max, setMax] = useState(false);
  const t = useT();
  useEffect(() => {
    if (!D || !D.win) return;
    const f = (s: any) => { const m = !!(s && s.max); setMax(m); document.body.classList.toggle('maxed', m); };
    D.win.onState(f);
    D.win.state().then(f).catch(() => {});
  }, []);
  if (!D || !D.win) return null;
  return (
    <div className="winctl" role="toolbar" aria-label={t('窗口', 'Window')}>
      <button type="button" data-w="min" title={t('最小化', 'Minimize')} aria-label={t('最小化', 'Minimize')} onClick={() => D.win.minimize()}><Icon id="i-wmin" /></button>
      <button type="button" data-w="max" title={max ? t('还原', 'Restore') : t('最大化', 'Maximize')} aria-label={max ? t('还原', 'Restore') : t('最大化', 'Maximize')} onClick={() => D.win.toggleMaximize()}><Icon id={max ? 'i-wrestore' : 'i-wmax'} /></button>
      <button type="button" data-w="close" title={t('关闭', 'Close')} aria-label={t('关闭', 'Close')} onClick={() => D.win.close()}><Icon id="i-x" /></button>
    </div>
  );
}
