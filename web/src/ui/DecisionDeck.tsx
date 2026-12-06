// Hola 6.0.0 · PRISM Boss Decision Deck (3D Layered Glass Card Stack)
import { useEffect, useMemo, useState } from 'react';
import { P, usePrism } from '../prism.ts';
import { useChat } from '../chat/cstore.ts';
import { useStore, useT } from '../store.ts';

type DeckItem = {
  id: string;
  title: string;
  waiting: number;
  preview: string;
  isHub: boolean;
};

function labelOf(c: any, members: any[], mainName: string, t: (zh: string, en: string) => string): string {
  if (c.kind === 'hub' && c.channel) {
    if (c.channel === 'feishu') return t('飞书助手', 'Feishu assistant');
    if (c.channel === 'dingtalk') return t('钉钉助手', 'DingTalk assistant');
    return c.title || c.channel;
  }
  if (c.kind === 'hub') return mainName || 'Hola';
  if (c.kind === 'dm') {
    const m = members.find((x) => x.id === c.peer);
    return (m && m.name) || c.title || c.peer || 'Hola';
  }
  return c.title || t('未命名对话', 'Untitled chat');
}

export function DecisionDeck() {
  const open = usePrism((s) => s.deckOpen);
  const convs = useChat((s) => s.convs);
  useChat((s) => s.ver);
  const members = useStore((s) => s.members);
  const settings = useStore((s) => s.settings);
  const mode = useStore((s) => s.mode);
  const t = useT();

  const [skipped, setSkipped] = useState<string[]>([]);
  const [peeling, setPeeling] = useState(false);

  useEffect(() => {
    if (open) {
      setSkipped([]);
      setPeeling(false);
    }
  }, [open]);

  const mainName = String((settings || {}).mainName || 'Hola');

  const items = useMemo<DeckItem[]>(() => {
    const all = (convs || [])
      .filter((c) => c && c.kind && (c.waiting || 0) > 0)
      .map((c) => ({
        id: String(c.id),
        title: labelOf(c, members, mainName, t),
        waiting: Number(c.waiting) || 1,
        preview: String(c.lastText || c.summary || '').replace(/\s+/g, ' ').trim().slice(0, 220),
        isHub: c.kind === 'hub' && !c.channel,
      }));
    const active = all.filter((x) => !skipped.includes(x.id));
    return active.length ? active : all;
  }, [convs, members, mainName, skipped, t]);

  const close = () => P().set({ deckOpen: false });

  const handleOpen = (item: DeckItem) => {
    if (peeling) return;
    setPeeling(true);
    setTimeout(async () => {
      close();
      setPeeling(false);
      if (mode !== 'chat') {
        try { localStorage.setItem('hola.cur', item.id); } catch (_) {}
        document.querySelector<HTMLButtonElement>('#side .modes button[data-m="chat"]')?.click();
        return;
      }
      const A = await import('../chat/actions.ts');
      if (item.isHub) A.openHub();
      else A.openConv(item.id);
    }, 180);
  };

  const handleSkip = (item: DeckItem) => {
    if (peeling || items.length <= 1) return;
    setPeeling(true);
    setTimeout(() => {
      setSkipped((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
      setPeeling(false);
    }, 190);
  };

  const cur = items[0] || null;
  const totalWaiting = items.reduce((n, x) => n + x.waiting, 0);

  return (
    <div
      id="prismDeck"
      className={'prism-scrim' + (open ? ' open' : '')}
      role="dialog"
      aria-modal="true"
      aria-label={t('老板待办决策坞', 'Decision deck')}
      aria-hidden={!open}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="prism-deck-stage">
        {items.length > 2 ? (
          <div className="prism-deck-ghost" style={{ transform: 'translateY(18px) scale(0.92)', opacity: 0.42 }} aria-hidden="true" />
        ) : null}
        {items.length > 1 ? (
          <div className="prism-deck-ghost" style={{ transform: 'translateY(9px) scale(0.96)', opacity: 0.72 }} aria-hidden="true" />
        ) : null}

        <div className={'prism-deck-box prism-rim' + (cur ? ' prism-edge' : '') + (peeling ? ' peel' : '')}>
          {cur ? (
            <>
              <div className="prism-deck-top">
                <div className="prism-deck-badge">
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--warn)', boxShadow: '0 0 0 3px var(--prism-amber-soft)' }} />
                  <span>{t('待你拍板', 'Pending decisions')}</span>
                  <span style={{ color: 'var(--ink3)', fontVariantNumeric: 'tabular-nums' }}>
                    1 / {items.length} · {totalWaiting}
                  </span>
                </div>
                <button type="button" className="prism-isl-ibtn" aria-label={t('关闭', 'Close')} onClick={close}>
                  <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
              </div>
              <h3 className="prism-deck-title" data-raw>{cur.title}</h3>
              {cur.preview ? <div className="prism-deck-preview" data-raw>{cur.preview}</div> : null}
              <div className="prism-deck-acts">
                {items.length > 1 ? (
                  <button type="button" className="btn" onClick={() => handleSkip(cur)}>{t('跳过', 'Skip')}</button>
                ) : null}
                <button type="button" className="btn pri" onClick={() => handleOpen(cur)}>{t('去处理', 'Handle now')}</button>
              </div>
            </>
          ) : (
            <div className="prism-deck-empty">
              <div className="prism-deck-check" aria-hidden="true">
                <svg className="i" viewBox="0 0 24 24" style={{ width: 20, height: 20 }}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </div>
              <div className="prism-deck-empty-title">{t('已全部清零', 'All clear')}</div>
              <button type="button" className="btn" style={{ marginTop: 6 }} onClick={close}>{t('关闭', 'Close')}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
