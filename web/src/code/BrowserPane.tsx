// 编程模式里的浏览器格子。
// - 本机网址（localhost…）：页面里的预览框（内置浏览器为了安全不碰本机地址，所以自己项目的开发服务器走这里）
// - 外面的网页：桌面版外壳里真正的网页窗口，摆在这一格的位置上（和聊天里的内置浏览器是同一个，登录共用）
// - 搭子的浏览器（pane.room）：搭子用浏览器工具时用的那一间，一个任务一间（外壳 9 起）
// 以前编程模式里根本没有地方放内置浏览器：搭子说"已经在右边的内置浏览器里打开了"，其实页面开在一个看不见的窗口里。
import { useEffect, useRef, useState } from 'react';
import { S, useStore, useT } from '../store.ts';
import { Icon } from '../ui/merc.tsx';
import { localUrl } from './actions.ts';
import { create } from 'zustand';
import { onEvent, type Json } from '../api.ts';
import { dock, apply, openLocalPreview, openBrowser, revealRoom, ROOM, type Pane } from './dock.ts';
import * as L from './layout.ts';

type WebState = { url: string; title: string; loading: boolean; canBack: boolean; canForward: boolean; room?: string; reveal?: boolean; id?: string; error?: string };
const NONE: WebState = { url: '', title: '', loading: false, canBack: false, canForward: false };
const BR = (): any => (window.holaDesktop && window.holaDesktop.browser) || null;
const TAB = (): any => { const b = BR(); return (b && b.tab) || null; };
const hasRooms = () => { const b = BR(); return !!b && typeof b.room === 'function'; };
export const nativeBrowser = () => !!BR();

// 外壳推来的状态只能登记一次（没有取消的办法），所以在这里统一收，再分给各格
const roomSubs = new Set<(s: WebState) => void>(), tabSubs = new Set<(s: WebState) => void>();
let wired = false;
function wire() {
  if (wired) return;
  const b = BR();
  if (!b) return;
  wired = true;
  try { b.onState((s: WebState) => { for (const f of roomSubs) f(s || NONE); }); } catch (_) {}
  try { if (b.tab) b.tab.onState((s: WebState) => { for (const f of tabSubs) f(s || NONE); }); } catch (_) {}
}
// 这条状态是不是当前任务那一间的（老外壳只有一间，都算）
const mine = (s: WebState) => !hasRooms() || (s.room || '') === S().taskId;

// 编程模式一打开就开始听：搭子打开网页（reveal）→ 浏览器那一格自己出现
let started = false;
export function startCodeBrowser() {
  if (started) return;
  started = true;
  wire();
  if (!BR()) return;
  roomSubs.add((s) => {
    if (!mine(s)) return;
    const tk = S().task;
    // 老外壳的浏览器是全应用共用的：只在这个任务的搭子正干活时才认，别的对话里的队友打开网页不算
    if (!hasRooms() && !(tk && tk.running)) return;
    if (s.reveal || (s.url && tk && tk.running && !dock().panes[ROOM])) revealRoom();
  });
  // 换模式 = 重新加载页面：网页窗口先收起来，不然会留在屏幕上
  addEventListener('pagehide', () => {
    try { BR().setBounds(null); } catch (_) {}
    const tab = TAB();
    if (tab) for (const p of Object.values(dock().panes)) if (p.tab) { try { tab.setBounds(p.tab, null); } catch (_) {} }
  });
}

// 搭子要在网页里点、输入时先问老板（设置里可以关）。这些卡片以前只画在聊天页里，编程模式里看不到，搭子就干等三分钟
export const useBrowserAsks = create<{ asks: Json[] }>(() => ({ asks: [] }));
onEvent((ev: Json) => { if ((ev.type === 'browser' || ev.type === 'init') && ev.browser) useBrowserAsks.setState({ asks: ev.browser.asks || [] }); });

// 真正的网页窗口盖在页面上面：弹窗、菜单打开时，或者正在拖分隔条时，先把它收起来
const covered = () => !!document.querySelector('dialog[open], .popmenu:not([hidden])') || document.body.classList.contains('dragging-x') || document.body.classList.contains('dragging-y');

// 把网页窗口摆到占位的那一块上，位置一变就跟着变
function useNative(ref: React.RefObject<HTMLDivElement | null>, on: boolean, send: (r: { x: number; y: number; width: number; height: number } | null) => void, again: unknown) {
  useEffect(() => {
    if (!on) return;
    let last = '', raf = 0, dead = false;
    const tick = () => {
      if (dead) return;
      const el = ref.current;
      let rect = null;
      if (el && el.offsetParent !== null && !covered()) { const r = el.getBoundingClientRect(); if (r.width > 8 && r.height > 8) rect = { x: r.left, y: r.top, width: r.width, height: r.height }; }
      const k = rect ? [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',') : '';
      if (k !== last) { last = k; try { send(rect); } catch (_) {} }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { dead = true; cancelAnimationFrame(raf); if (last) { try { send(null); } catch (_) {} } };
  }, [on, again]);
}

function Bar({ st, addr, setAddr, go, back, fwd, reload, note }: { st: WebState; addr: string; setAddr: (v: string) => void; go: () => void; back?: () => void; fwd?: () => void; reload: () => void; note?: string }) {
  const t = useT();
  return (
    <form className="wbar" onSubmit={(e) => { e.preventDefault(); go(); }}>
      {back ? <button type="button" className="ibtn" disabled={!st.canBack} title={t('后退', 'Back')} aria-label={t('后退', 'Back')} onClick={back}><Icon id="i-back" /></button> : null}
      {fwd ? <button type="button" className="ibtn" disabled={!st.canForward} title={t('前进', 'Forward')} aria-label={t('前进', 'Forward')} onClick={fwd}><Icon id="i-fwd" /></button> : null}
      <button type="button" className={'ibtn' + (st.loading ? ' spin' : '')} title={t('刷新', 'Reload')} aria-label={t('刷新', 'Reload')} onClick={reload}><Icon id="p-refresh" /></button>
      <input value={addr} onChange={(e) => setAddr(e.target.value)} onFocus={(e) => e.target.select()} spellCheck={false} placeholder={t('输入网址，或本机地址（比如 localhost:5173）', 'Type an address, or a local one like localhost:5173')} aria-label={t('网址', 'Address')} />
      {note ? <span className="wwho">{note}</span> : null}
    </form>
  );
}

function Blank({ room }: { room?: boolean }) {
  const t = useT();
  return (
    <div className="pempty">
      <Icon id="p-globe" className="i big" />
      <b>{room ? t('搭子的浏览器', "Your teammate's browser") : t('浏览器', 'Browser')}</b>
      <p>{room ? t('搭子打开网页时会显示在这里；你也可以在上面输入网址自己看。', 'Pages your teammate opens show up here. You can also type an address above.') : t('在上面输入网址。本机地址（localhost）用来预览自己的项目。', 'Type an address above. Local addresses preview your own project.')}</p>
    </div>
  );
}

export function BrowserPane({ pane, visible }: { pane: Pane; visible: boolean }) {
  const t = useT();
  const taskId = useStore((s) => s.taskId);
  const task = useStore((s) => s.task);
  const members = useStore((s) => s.members);
  const mates = useStore((s) => s.mates);
  const [st, setSt] = useState<WebState>(NONE);
  const [addr, setAddr] = useState(pane.url || '');
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  const slot = useRef<HTMLDivElement>(null);
  const local = !pane.room && !!pane.url && !!localUrl(pane.url);
  const native = !local && (pane.room ? !!BR() : !!TAB() && !!pane.tab);
  const setPane = (p: Partial<Pane>) => apply((l) => L.patch(l, pane.key, p));
  useEffect(() => { if (local) setAddr(pane.url || ''); }, [local, pane.url]);
  const got = (s: WebState | null) => {
    if (!s) return;
    setSt(s);
    setErr(s.error && s.error !== 'blocked' ? s.error : s.error === 'blocked' ? t('这个地址内置浏览器不能打开', "The built-in browser can't open that address") : '');
    if (document.activeElement !== (slot.current && slot.current.parentElement ? slot.current.parentElement.querySelector('input') : null)) setAddr(s.url || '');
    // 网页窗口还空着（重开过 Hola、或这个任务还没开过网页）：记下的网址先留着
    if (!s.url) return;
    setPane({ url: s.url, title: (s.title || s.url.replace(/^https?:\/\//, '').replace(/\/$/, '')).slice(0, 60) });
  };

  // 搭子的浏览器：告诉外壳现在看的是这个任务的那一间
  useEffect(() => {
    if (!pane.room || !BR()) return;
    wire();
    let alive = true;
    setSt(NONE);
    const f = (s: WebState) => { if (alive && mine(s)) got(s); };
    roomSubs.add(f);
    const b = BR();
    Promise.resolve(hasRooms() ? b.room(taskId) : b.state()).then((s: WebState) => { if (alive) got(s || NONE); }).catch(() => {});
    return () => { alive = false; roomSubs.delete(f); };
  }, [pane.room, taskId]);
  // 自己开的一格：接上原来那个网页窗口；它已经不在了（重开过 Hola）就按记下的网址重新打开
  useEffect(() => {
    if (pane.room || !native || !visible) return;
    wire();
    let alive = true;
    const tab = TAB(), id = pane.tab!;
    const f = (s: WebState) => { if (alive && s.id === id) got(s); };
    tabSubs.add(f);
    Promise.resolve(tab.state(id)).then((s: WebState) => {
      if (!alive) return;
      if (s && s.url) got(s);
      else if (pane.url) return Promise.resolve(tab.open(id, pane.url)).then((r: WebState) => { if (alive) got(r); });
    }).catch(() => {});
    return () => { alive = false; tabSubs.delete(f); };
  }, [native, pane.tab, visible]);
  useNative(slot, native && visible && !!st.url, (r) => (pane.room ? BR().setBounds(r) : TAB().setBounds(pane.tab, r)), (st.url ? 1 : 0) + ':' + taskId);

  const go = async () => {
    const v = addr.trim();
    if (!v) return;
    const loc = localUrl(v);
    // 本机地址：搭子的浏览器不开它，另开一个预览；自己开的一格就地换成预览框
    if (loc || /^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(v) || /^\d{2,5}$/.test(v)) {
      if (!loc) { setErr(t('这个本机地址打不开（HolaBot 自己的端口不预览）', "Can't preview that local address")); return; }
      if (pane.room || pane.key === 'web') openLocalPreview(loc);
      else setPane({ url: loc, title: loc.replace(/^https?:\/\//, '').replace(/\/$/, '') });
      setErr('');
      return;
    }
    if (pane.room) { if (BR()) got(await BR().open(v)); return; }
    if (TAB() && pane.tab) { got(await TAB().open(pane.tab, v)); return; }
    // 这一格是本机预览，输的却是外面的网址：桌面版里另开一格内置浏览器
    if (TAB()) { openBrowser(v); return; }
    // 没有桌面版外壳（网页版 / 压缩包版）：外面的网页在这里开不了，交给电脑的浏览器
    window.open(/^https?:\/\//i.test(v) ? v : 'https://' + v, '_blank', 'noreferrer');
  };

  if (local) {
    const url = localUrl(pane.url!);
    return (
      <div className="webprev" hidden={!visible}>
        <Bar st={NONE} addr={addr} setAddr={setAddr} go={() => (localUrl(addr) === url ? setN((x) => x + 1) : go())} reload={() => setN((x) => x + 1)} />
        <iframe key={url + '#' + n} src={url} title={t('网页预览', 'Web preview')} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" />
      </div>
    );
  }
  const who = pane.room && task ? members.find((x) => x.id === task.mate) || mates.find((x) => x.id === task.mate) : null;
  return (
    <div className="webprev" hidden={!visible}>
      <Bar st={st} addr={addr} setAddr={setAddr} go={go}
        back={native ? () => (pane.room ? BR().back() : TAB().back(pane.tab)) : undefined}
        fwd={native ? () => (pane.room ? BR().forward() : TAB().forward(pane.tab)) : undefined}
        reload={() => { if (native) { if (pane.room) BR().reload(); else TAB().reload(pane.tab); } }}
        note={pane.room && who && task && task.running ? t(`${who.name} 可能正在用`, `${who.name} may be using it`) : ''} />
      {err ? <p className="wnote">{err}</p> : null}
      <div className="wslot" ref={slot}>
        {!native ? (
          <div className="pempty">
            <Icon id="p-globe" className="i big" />
            <b>{pane.room ? t('搭子的浏览器', "Your teammate's browser") : t('浏览器', 'Browser')}</b>
            <p>{BR() && !pane.room ? t('这个版本的桌面版只能开一个内置浏览器。本机地址（localhost）可以在这里预览；外面的网页输入后会用电脑的浏览器打开。', 'This desktop version has one built-in browser. Local addresses preview here; other pages open in your system browser.') : t('内置浏览器只在 HolaBot 桌面版里有。本机地址（localhost）可以在这里预览；外面的网页输入后会用电脑的浏览器打开。', 'The built-in browser needs the HolaBot desktop app. Local addresses preview here; other pages open in your system browser.')}</p>
          </div>
        ) : !st.url ? <Blank room={pane.room} /> : null}
      </div>
    </div>
  );
}
