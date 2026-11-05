// 整个窗口：左边侧栏（模式切换 + 这个模式的列表），中间主区，右边分屏（编程 = AI 搭子，创作 = 节点设置）
import { useStore, useT } from './store.ts';
import { Icon } from './ui/merc.tsx';
import { Sprite } from './ui/Sprite.tsx';
import { WinCtl } from './ui/WinCtl.tsx';
import { CodeSide, CodeMain, AiPanel } from './code/Code.tsx';
import { CreateSide, CreateMain, Inspector } from './create/Create.tsx';
import { ChatSide, ChatMain } from './chat/Chat.tsx';
import { SetPageHost, SplitHost } from './chat/islands.tsx';
import { startChatPanels } from './chat/events.ts';
import { useEffect } from 'react';


export function ModeSwitch() {
  const mode = useStore((s) => s.mode);
  const set = useStore((s) => s.set);
  const t = useT();
  // 聊天和编程 / 创作之间切换：整页重开（聊天里搬来的老代码只在打开页面时装一次）；编程、创作之间直接切
  const go = (m: 'chat' | 'code' | 'create') => {
    if (m === 'chat' || mode === 'chat') { location.hash = m; location.reload(); return; }
    set({ mode: m }); history.replaceState(null, '', '#' + m);
  };
  return (
    <nav className="modes" aria-label={t('模式', 'Mode')}>
      <button type="button" data-m="chat" className={mode === 'chat' ? 'on' : ''} onClick={() => go('chat')}><Icon id="p-chat" />{t('聊天', 'Chat')}</button>
      <button type="button" data-m="create" className={mode === 'create' ? 'on' : ''} onClick={() => go('create')}><Icon id="p-spark" />{t('创作', 'Create')}</button>
      <button type="button" data-m="code" className={mode === 'code' ? 'on' : ''} onClick={() => go('code')}><Icon id="p-code" />{t('编程', 'Code')}</button>
    </nav>
  );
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
        <SplitHost />
        <WinCtl />
        <PanelsStarter />
      </>
    );
  }
  return (
    <>
      <Sprite />
      <aside id="side">
        <div className="brand"><svg className="logo" viewBox="0 0 24 24" aria-hidden="true" style={{ width: 24, height: 24 }}><use href="#hola-logo" /></svg><b>HolaBot</b><span className="sp" /></div>
        <ModeSwitch />
        {mode === 'code' ? <CodeSide /> : <CreateSide />}
        <div className="sbot">
          <a className="connpill" href="/" style={{ textDecoration: 'none' }}><span>{t('回到聊天', 'Back to chat')}</span></a>
        </div>
      </aside>
      <div className="grip" aria-hidden="true" />
      {!ready ? <main><div className="empty-big">{t('正在连接 HolaBot…', 'Connecting to HolaBot…')}</div></main> : mode === 'code' ? (
        <>
          <CodeMain />
          {showAi ? <><div className="grip" aria-hidden="true" /><AiPanel /></> : null}
        </>
      ) : (
        <>
          <CreateMain />
          <div className="grip" aria-hidden="true" />
          <Inspector />
        </>
      )}
      <WinCtl />
    </>
  );
}
