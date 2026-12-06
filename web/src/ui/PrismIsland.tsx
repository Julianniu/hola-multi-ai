// Hola 6.0.0 · PRISM 同源光学伴生灵动岛（遵循素白 / 曜石主题，默认收起不碰顶栏）
import { P, usePrism } from '../prism.ts';
import { useChat } from '../chat/cstore.ts';
import { useStore, useT } from '../store.ts';

export function PrismIsland() {
  // 外壳 10 起使用脱离主窗口的独立原生桌面灵动岛，主窗口内不再叠放重复假灵动岛
  if (typeof window !== 'undefined' && (window as any).holaDesktop?.island) return null;
  const visible = usePrism((s) => s.islandVisible);
  const open = usePrism((s) => s.islandOpen);
  const convs = useChat((s) => s.convs);
  const busy = useChat((s) => s.busy);
  useChat((s) => s.ver);
  const members = useStore((s) => s.members);
  const settings = useStore((s) => s.settings);
  const t = useT();

  const mainName = String((settings || {}).mainName || 'Hola');
  const pendingConvs = (convs || []).filter((c) => c && c.kind && (c.waiting || 0) > 0);
  const waitTotal = pendingConvs.reduce((n, c) => n + (Number(c.waiting) || 0), 0);

  const busyIds = new Set<string>();
  busy.forEach((arr) => { for (const id of arr || []) busyIds.add(id); });

  const onlineMates = (members || []).filter((m) => m && m.enabled && m.online);
  const busyMates = onlineMates.filter((m) => busyIds.has(m.id));

  const topPending = pendingConvs[0];
  const topTitle = topPending
    ? (topPending.kind === 'hub' && topPending.channel === 'feishu' ? t('飞书助手', 'Feishu assistant')
      : topPending.kind === 'hub' && topPending.channel === 'dingtalk' ? t('钉钉助手', 'DingTalk assistant')
      : topPending.kind === 'hub' ? mainName
      : topPending.title || mainName)
    : '';

  const barLabel = waitTotal > 0
    ? topTitle
    : busyMates.length > 0
      ? `${busyMates[0].name} · ${t('工作中', 'Working')}`
      : `${mainName} · ${t('全员就绪', 'All ready')}`;

  const dotColor = waitTotal > 0 || busyMates.length > 0 ? 'var(--warn)' : 'var(--ok)';

  return (
    <div className="prism-island-anchor" aria-live="polite">
      <div
        id="prismIsland"
        className={
          'prism-island prism-rim'
          + (visible ? ' visible' : '')
          + (open ? ' open' : '')
          + (waitTotal > 0 ? ' pending' : '')
          + (open && waitTotal > 0 ? ' prism-edge' : '')
        }
        aria-hidden={!visible}
      >
        <div
          className="prism-isl-bar"
          role="button"
          tabIndex={visible ? 0 : -1}
          aria-label={t('展开伴生灵动岛', 'Expand island')}
          onClick={() => P().set({ islandOpen: true })}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); P().set({ islandOpen: true }); } }}
        >
          <span style={{ width: 7, height: 7, borderRadius: '50%', background: dotColor, flexShrink: 0 }} />
          <span className="prism-isl-txt" data-raw={waitTotal > 0 ? '' : undefined}>{barLabel}</span>
          <span className={'prism-isl-cnt' + (waitTotal > 0 ? '' : ' ok')}>
            {waitTotal > 0 ? waitTotal : '✓'}
          </span>
        </div>

        <div className="prism-isl-body">
          <div className="prism-isl-head">
            <div className="prism-isl-head-l">
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: dotColor }} />
              <span data-raw>{mainName}</span>
            </div>
            <div className="prism-isl-head-r">
              <button
                type="button"
                className="prism-isl-ibtn"
                data-tip={t('折叠为紧凑胶囊', 'Collapse island')}
                aria-label={t('折叠为紧凑胶囊', 'Collapse island')}
                onClick={() => P().set({ islandOpen: false })}
              >
                <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
              </button>
              <button
                type="button"
                className="prism-isl-ibtn"
                data-tip={t('隐藏灵动岛', 'Hide island')}
                aria-label={t('隐藏灵动岛', 'Hide island')}
                onClick={() => P().set({ islandVisible: false, islandOpen: false })}
              >
                <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </div>
          </div>

          {waitTotal > 0 ? (
            <div
              className="prism-isl-card"
              role="button"
              tabIndex={0}
              onClick={() => P().set({ deckOpen: true, islandOpen: false })}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); P().set({ deckOpen: true, islandOpen: false }); } }}
            >
              <span className="prism-isl-card-t" data-raw>{topTitle}</span>
              <span className="prism-isl-cnt">{waitTotal}</span>
            </div>
          ) : null}

          <div className="prism-isl-mates">
            {onlineMates.slice(0, 4).map((m) => (
              <span key={m.id} className={'prism-isl-mate' + (busyIds.has(m.id) ? ' busy' : '')} data-raw>
                <i />
                <span>{m.name}</span>
              </span>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
            <button type="button" className="btn small" onClick={() => P().set({ cmdOpen: true, islandOpen: false })}>
              ⌘ K
            </button>
            <button type="button" className="btn pri small" onClick={() => P().set({ deckOpen: true, islandOpen: false })}>
              {waitTotal > 0 ? `${t('待你拍板', 'Pending decisions')} · ${waitTotal}` : t('打开决策坞', 'Open decision deck')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
