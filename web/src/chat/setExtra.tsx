// 6.0 PRISM 设置扩展：接入 AI（挂在「队友与接入」下）、主脑名字实时保存、以及「我的队友 / 接入模型」分段切换（彻底移除用量面板）
import { createRoot } from 'react-dom/client';
import { post } from '../api.ts';
import { useStore, S } from '../store.ts';
import { ConnectPanel } from './ConnectAI.tsx';
import { toast } from './util.ts';

let teamSubBound = false;

export function startSetExtra() {
  // 5.2 / 6.0 设置 → 队友与接入 → 接入模型
  const ai = document.getElementById('aiField');
  if (ai && !ai.dataset.on) { ai.dataset.on = '1'; createRoot(ai).render(<ConnectPanel />); }
  if (!teamSubBound) {
    teamSubBound = true;
    document.addEventListener('click', (e) => {
      const b = (e.target as Element)?.closest?.<HTMLElement>('[data-teamsub]');
      if (!b || !b.dataset.teamsub) return;
      const go = (window as any).goSet;
      if (typeof go === 'function') go(b.dataset.teamsub);
    });
  }
  const inp = document.getElementById('sMainName') as HTMLInputElement | null;
  if (inp && !inp.dataset.on) {
    inp.dataset.on = '1';
    const fill = () => { if (document.activeElement !== inp) inp.value = String((S().settings || {}).mainName || ''); };
    fill();
    useStore.subscribe((s, p) => { if (s.settings !== p.settings) fill(); });
    inp.addEventListener('change', async () => { const j = await post('settings', { mainName: inp.value.trim() }); if (j && j.error) toast(j.error); });
  }
}
