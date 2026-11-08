// 5.1.12 设置页里新加的几项怎么用：用量图表放进 #usageField；主脑的名字（#sMainName）改了就存
import { createRoot } from 'react-dom/client';
import { post } from '../api.ts';
import { useStore, S } from '../store.ts';
import { UsagePanel } from './Usage.tsx';
import { ConnectPanel } from './ConnectAI.tsx';
import { toast } from './util.ts';

export function startSetExtra() {
  const host = document.getElementById('usageField');
  if (host && !host.dataset.on) { host.dataset.on = '1'; createRoot(host).render(<UsagePanel />); }
  // 5.2 设置 → 接入 AI
  const ai = document.getElementById('aiField');
  if (ai && !ai.dataset.on) { ai.dataset.on = '1'; createRoot(ai).render(<ConnectPanel />); }
  const inp = document.getElementById('sMainName') as HTMLInputElement | null;
  if (inp && !inp.dataset.on) {
    inp.dataset.on = '1';
    const fill = () => { if (document.activeElement !== inp) inp.value = String((S().settings || {}).mainName || ''); };
    fill();
    useStore.subscribe((s, p) => { if (s.settings !== p.settings) fill(); });
    inp.addEventListener('change', async () => { const j = await post('settings', { mainName: inp.value.trim() }); if (j && j.error) toast(j.error); });
  }
}
