// Hola 6.0.0 · PRISM Raycast-Grade ⌘K Global Command Palette
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { P, usePrism, toggleIsland } from '../prism.ts';
import { useChat } from '../chat/cstore.ts';
import { useStore, useT } from '../store.ts';

type CmdItem = {
  id: string;
  label: string;
  raw?: boolean;
  kbd?: string;
  icon: 'deck' | 'theme' | 'island' | 'chat' | 'create' | 'code' | 'gear' | 'team' | 'send';
  run: () => void;
};

function CmdIcon({ kind }: { kind: CmdItem['icon'] }) {
  switch (kind) {
    case 'deck': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="6" width="16" height="12" rx="3" /><path d="M9 12l2 2 4-4" /></svg>;
    case 'theme': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" /></svg>;
    case 'island': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="8" width="16" height="8" rx="4" /><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" /><path d="M13 12h3.5" /></svg>;
    case 'create': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.2 6.2L20.5 11l-6.3 1.8L12 19l-2.2-6.2L3.5 11l6.3-1.8Z" /></svg>;
    case 'code': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 8 4 12l4.5 4M15.5 8 20 12l-4.5 4M13.5 5.5 10.5 18.5" /></svg>;
    case 'gear': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M4.2 7.5l2.2 1.3M17.6 15.2l2.2 1.3M4.2 16.5l2.2-1.3M17.6 8.8l2.2-1.3" /></svg>;
    case 'team': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="9" r="3" /><circle cx="16.5" cy="10" r="2.5" /><path d="M3.5 19c.6-3.1 2.7-4.8 5.5-4.8s4.9 1.7 5.5 4.8M15 14.8c2.2.2 3.8 1.5 4.4 4.2" /></svg>;
    case 'send': return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
    default: return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H9.5L5 20.5V8A1.5 1.5 0 0 1 6.5 6.5Z" /></svg>;
  }
}

export function CommandPalette() {
  const open = usePrism((s) => s.cmdOpen);
  const convs = useChat((s) => s.convs);
  useChat((s) => s.ver);
  const members = useStore((s) => s.members);
  const settings = useStore((s) => s.settings);
  const mode = useStore((s) => s.mode);
  const t = useT();

  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hlRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const close = () => P().set({ cmdOpen: false });
  const waitTotal = (convs || []).reduce((n, c) => n + (c && c.kind ? Number(c.waiting) || 0 : 0), 0);
  const mainName = String((settings || {}).mainName || 'Hola');

  const flipTheme = () => {
    const de = document.documentElement;
    const dark = de.dataset.theme === 'dark' || (!de.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const next = dark ? 'light' : 'dark';
    de.dataset.theme = next;
    try { localStorage.setItem('hola.theme', next); } catch (_) {}
  };

  const switchMode = (m: 'chat' | 'create' | 'code') => {
    document.querySelector<HTMLButtonElement>(`#side .modes button[data-m="${m}"]`)?.click();
  };

  const openConvById = async (id: string, isHub = false) => {
    if (mode !== 'chat') {
      try { localStorage.setItem('hola.cur', id); } catch (_) {}
      switchMode('chat');
      return;
    }
    const A = await import('../chat/actions.ts');
    if (isHub) A.openHub();
    else A.openConv(id);
  };

  const items = useMemo<CmdItem[]>(() => {
    const query = q.trim();
    const ql = query.toLowerCase();

    const base: CmdItem[] = [
      {
        id: 'deck',
        label: waitTotal > 0 ? `${t('待你拍板', 'Pending decisions')} · ${waitTotal}` : t('老板待办决策坞', 'Decision deck'),
        kbd: waitTotal > 0 ? String(waitTotal) : undefined,
        icon: 'deck',
        run: () => P().set({ cmdOpen: false, deckOpen: true }),
      },
      {
        id: 'theme',
        label: t('切换素白 / 曜石', 'Switch Porcelain / Obsidian'),
        icon: 'theme',
        run: () => { close(); flipTheme(); },
      },
      {
        id: 'island',
        label: t('伴生灵动岛', 'Companion island'),
        kbd: (window as any).holaDesktop?.island ? ((window as any).holaDesktop?.platform === 'darwin' ? '⌥⇧Space' : 'Alt+Shift+Space') : undefined,
        icon: 'island',
        run: () => { P().set({ cmdOpen: false }); toggleIsland(); },
      },
      {
        id: 'm-chat',
        label: t('聊天', 'Chat'),
        kbd: '⌘1',
        icon: 'chat',
        run: () => { close(); switchMode('chat'); },
      },
      {
        id: 'm-create',
        label: t('创作', 'Create'),
        kbd: '⌘2',
        icon: 'create',
        run: () => { close(); switchMode('create'); },
      },
      {
        id: 'm-code',
        label: t('编程', 'Code'),
        kbd: '⌘3',
        icon: 'code',
        run: () => { close(); switchMode('code'); },
      },
      {
        id: 'settings',
        label: t('打开设置', 'Open settings'),
        kbd: '⌘,',
        icon: 'gear',
        run: () => {
          close();
          if (mode === 'chat') document.getElementById('openSettings')?.click();
          else switchMode('chat');
        },
      },
      {
        id: 'team',
        label: t('打开团队与接入', 'Open team & models'),
        icon: 'team',
        run: () => {
          close();
          const go = (window as any).goSet;
          if (mode === 'chat' && typeof go === 'function') go('team');
          else switchMode('chat');
        },
      },
    ];

    const convItems: CmdItem[] = (convs || [])
      .filter((c) => c && c.id)
      .map((c) => {
        const title = c.kind === 'hub' && c.channel === 'feishu' ? t('飞书助手', 'Feishu assistant')
          : c.kind === 'hub' && c.channel === 'dingtalk' ? t('钉钉助手', 'DingTalk assistant')
          : c.kind === 'hub' ? mainName
          : c.kind === 'dm' ? ((members.find((m) => m.id === c.peer) || {}).name || c.title || c.peer)
          : (c.title || '');
        return {
          id: 'c:' + c.id,
          label: String(title),
          raw: true,
          kbd: c.waiting ? String(c.waiting) : undefined,
          icon: 'chat' as const,
          run: () => { close(); openConvById(String(c.id), c.kind === 'hub' && !c.channel); },
        };
      })
      .filter((x) => x.label);

    const matched = [...base, ...convItems].filter((x) => !ql || x.label.toLowerCase().includes(ql)).slice(0, 9);

    if (query) {
      matched.push({
        id: 'dispatch',
        label: `${t('直接派活', 'Dispatch to Hola')}: ${query}`,
        raw: true,
        kbd: '↵',
        icon: 'send',
        run: async () => {
          close();
          if (mode !== 'chat') { switchMode('chat'); return; }
          const A = await import('../chat/actions.ts');
          await A.openHub();
          await A.send(query);
        },
      });
    }
    return matched;
  }, [q, convs, members, mainName, waitTotal, mode, t]);

  useEffect(() => {
    setIdx((i) => Math.min(i, Math.max(0, items.length - 1)));
  }, [items.length]);

  useLayoutEffect(() => {
    const list = listRef.current, hl = hlRef.current;
    if (!list || !hl || !open) return;
    const row = list.querySelector<HTMLElement>(`.prism-cmd-row[data-idx="${idx}"]`);
    if (!row) { hl.style.opacity = '0'; return; }
    hl.style.opacity = '1';
    hl.style.height = row.offsetHeight + 'px';
    hl.style.transform = `translateY(${row.offsetTop}px)`;
  }, [idx, items, open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIdx((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const hit = items[idx];
      if (hit) hit.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  return (
    <div
      id="prismCmd"
      className={'prism-scrim' + (open ? ' open' : '')}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      aria-hidden={!open}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div className="prism-cmd-box prism-rim" onKeyDown={onKeyDown}>
        <div className="prism-cmd-head">
          <svg className="i" viewBox="0 0 24 24" style={{ width: 16, height: 16, color: 'var(--ink3)' }} aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" /><path d="M16 16l4 4" />
          </svg>
          <input
            ref={inputRef}
            className="prism-cmd-in"
            value={q}
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            placeholder={t('搜索或输入指令…', 'Search or run a command…')}
            autoComplete="off"
            spellCheck={false}
          />
          <span className="prism-kbd">ESC</span>
        </div>
        <div className="prism-cmd-list" ref={listRef}>
          <div className="prism-cmd-hl" ref={hlRef} aria-hidden="true" />
          {items.map((item, i) => (
            <div
              key={item.id}
              data-idx={i}
              role="option"
              aria-selected={i === idx}
              className={'prism-cmd-row' + (i === idx ? ' on' : '')}
              onMouseEnter={() => setIdx(i)}
              onClick={() => item.run()}
            >
              <span className="prism-cmd-left">
                <CmdIcon kind={item.icon} />
                <span className="prism-cmd-label" data-raw={item.raw ? '' : undefined}>{item.label}</span>
              </span>
              {item.kbd ? <span className="prism-kbd">{item.kbd}</span> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
