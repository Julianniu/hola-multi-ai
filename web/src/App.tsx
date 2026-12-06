// 整个窗口：左边侧栏（模式切换 + 这个模式的列表），中间主区，右边分屏（编程 = AI 搭子，创作 = 节点设置）
import { leaveSettings } from './leaveSettings.ts';
import { beforeSwap } from './glass/look.ts';
import { P, usePrism, toggleIsland } from './prism.ts';
import { useStore, useT } from './store.ts';
import { Icon } from './ui/merc.tsx';
import { Sprite } from './ui/Sprite.tsx';
import { WinCtl } from './ui/WinCtl.tsx';
import { ChatSide, ChatMain } from './chat/Chat.tsx';
import { SetPageHost, SplitHost } from './chat/islands.tsx';
import { startChatPanels } from './chat/events.ts';
import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { WORD_BOX } from './ui/wordmark.ts';
import { Grip } from './ui/Grip.tsx';
import { UpdatePill } from './ui/UpdatePill.tsx';
import { MacTraffic, hasCustomMacTraffic } from './ui/MacTraffic.tsx';
import { DecisionDeck } from './ui/DecisionDeck.tsx';
import { PrismIsland } from './ui/PrismIsland.tsx';
import { CommandPalette } from './ui/CommandPalette.tsx';

// 5.2.3 编程（Monaco 编辑器、终端）和创作（画布）用到时才下载：聊天页要下的脚本从 5 MB 降到一小块，打开更快
const codeMod = () => import('./code/Code.tsx');
const createMod = () => import('./create/Create.tsx');
const named = <M,>(load: () => Promise<M>, name: keyof M) => lazy(() => load().then((m) => ({ default: m[name] as unknown as ComponentType })));
const CodeSide = named(codeMod, 'CodeSide'), CodeMain = named(codeMod, 'CodeMain'), AiPanel = named(codeMod, 'AiPanel');
const CreateSide = named(createMod, 'CreateSide'), CreateMain = named(createMod, 'CreateMain'), Inspector = named(createMod, 'Inspector');
const newCanvas = () => { import('./create/state.ts').then((m) => m.newCanvas()); };
// 等下载时的占位：几条灰条（不是一片空白）
const SideSkel = () => <div className="side-body skel" aria-hidden="true"><i /><i /><i /><i /></div>;
const MainSkel = () => <main className="skel-main" aria-busy="true"><div className="skel"><i /><i /><i /></div></main>;


export function ModeSwitch() {
  const mode = useStore((s) => s.mode);
  const set = useStore((s) => s.set);
  const t = useT();
  // 聊天和编程 / 创作之间切换：整页重开（聊天里搬来的老代码只在打开页面时装一次）；编程、创作之间直接切
  const go = (m: 'chat' | 'code' | 'create') => {
    // 重开页面：浏览器在新页面画出来之前一直留着旧画面，index.html 里又先给了底色，所以不闪白；新页面的面板再淡入
    if (m === 'chat' || mode === 'chat') { if (m === mode) { leaveSettings(); return; } beforeSwap(m); location.hash = m; location.reload(); return; }
    set({ mode: m }); history.replaceState(null, '', '#' + m);
  };
  // 5.1.12 搬到左下角头像旁边，只留图标（三个页面一样）
  const b = (m: 'chat' | 'code' | 'create', icon: string, label: string) => <button type="button" data-m={m} className={mode === m ? 'on' : ''} title={label} aria-label={label} onClick={() => go(m)}><Icon id={icon} /></button>;
  return (
    <nav className="modes" aria-label={t('模式', 'Mode')}>
      {b('chat', 'p-chat', t('聊天', 'Chat'))}{b('create', 'p-spark', t('创作', 'Create'))}{b('code', 'p-code', t('编程', 'Code'))}
    </nav>
  );
}

// 编程、创作的左下角：上方全宽模式切换（与聊天页一致），下方实用图标底栏
function SideBottom() {
  const t = useT();
  const pic = useStore((s) => s.avatar);
  const islOn = usePrism((s) => s.nativeIsland || s.islandVisible);
  const flipTheme = () => {
    const de = document.documentElement;
    const dark = de.dataset.theme === 'dark' || (!de.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const next = dark ? 'light' : 'dark';
    de.dataset.theme = next;
    try { localStorage.setItem('hola.theme', next); } catch (_) {}
  };
  return (<>
    <UpdatePill />
    <div className="side-mode-row"><ModeSwitch /></div>
    <div className="sbot">
      <div className="sbot-group">
        <a className="mebtn" href="/" title={t('回到聊天', 'Back to chat')} aria-label={t('回到聊天', 'Back to chat')}><span className={'ava' + (pic ? ' pic' : '')} style={pic ? { backgroundImage: `url('${pic}')` } : undefined} /></a>
      </div>
      <div className="sbot-group">
        <button type="button" className={'prism-uicon' + (islOn ? ' on' : '')} data-tip={islOn ? t('关闭桌面灵动岛', 'Turn off desktop island') : t('开启桌面灵动岛', 'Turn on desktop island')} aria-label={islOn ? t('关闭桌面灵动岛', 'Turn off desktop island') : t('开启桌面灵动岛', 'Turn on desktop island')} aria-pressed={islOn} onClick={toggleIsland}>
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="8" width="16" height="8" rx="4" /><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" /><path d="M13 12h3.5" /></svg>
        </button>
        <button type="button" className="prism-uicon" data-tip={t('切换素白 / 曜石', 'Switch Porcelain / Obsidian')} aria-label={t('切换深浅色', 'Switch theme')} onClick={flipTheme}>
          <Icon id="p-moon" />
        </button>
      </div>
    </div>
  </>);
}

// 聊天模式第一次出现时：放上弹窗，启动搬来的老代码（设置页、预览、资料库……）
// 出了错也只记下来，不让整个页面跟着空掉
function PanelsStarter() { useEffect(() => { try { startChatPanels(); } catch (e) { console.error('聊天的设置页、弹窗没装好：', e); } }, []); return null; }

export function App() {
  const mode = useStore((s) => s.mode);
  const ready = useStore((s) => s.ready);
  const showAi = useStore((s) => s.showAi);
  const t = useT();
  if (mode === 'chat') {
    return (
      <>
        <Sprite />
        <aside id="side"><ChatSide modes={<ModeSwitch />} /></aside>
        <div className="grip" id="sideGrip" title={t('拖动调整侧栏宽度，双击恢复', 'Drag to resize the sidebar; double-click to reset')} />
        <SetPageHost />
        <ChatMain />
        <div className="grip" id="splitGrip" hidden title={t('拖动调整预览宽度，双击恢复', 'Drag to resize the preview; double-click to reset')} />
        {/* 5.6 多开分屏：右边这一块最多四格，第一格是原来的预览 / 浏览器，多出来的格子由 chat/panes.ts 往里加 */}
        <div className="splitdock" id="splitDock" hidden><SplitHost /></div>
        <WinCtl />
        <PrismIsland />
        <DecisionDeck />
        <CommandPalette />
        <PanelsStarter />
      </>
    );
  }
  return (
    <>
      <Sprite />
      <aside id="side">
        <div className="brand">{hasCustomMacTraffic() ? <MacTraffic /> : <svg className="word" viewBox={WORD_BOX} role="img" aria-label="HolaBot"><use href="#hola-word" /></svg>}<span className="sp" />
          {mode === 'create' ? <button className="ibtn" id="newCanvas" title={t('新画布', 'New canvas')} aria-label={t('新画布', 'New canvas')} onClick={() => newCanvas()}><Icon id="i-plus" /></button> : null}
        </div>
        <Suspense fallback={<SideSkel />}>{mode === 'code' ? <CodeSide /> : <CreateSide />}</Suspense>
        <SideBottom />
      </aside>
      <Grip name={mode + '.side'} cssVar="--side-w" min={200} max={() => Math.min(480, innerWidth * 0.4)} target={() => document.getElementById('side')} />
      {!ready ? <main><div className="empty-big">{t('正在连接 HolaBot…', 'Connecting to HolaBot…')}</div></main> : mode === 'code' ? (
        <Suspense fallback={<MainSkel />}>
          <CodeMain />
          {showAi ? <><Grip name="code.right" cssVar="--right-w" dir={-1} min={300} max={() => innerWidth * 0.6} target={() => document.querySelector('.split.side2')} /><AiPanel /></> : null}
        </Suspense>
      ) : (
        <Suspense fallback={<MainSkel />}>
          <CreateMain />
          <Grip name="create.right" cssVar="--right-w" dir={-1} min={300} max={() => innerWidth * 0.6} target={() => document.querySelector('.split.cvside')} />
          <Inspector />
        </Suspense>
      )}
      <WinCtl />
      <PrismIsland />
      <DecisionDeck />
      <CommandPalette />
    </>
  );
}
