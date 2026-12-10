// 后台推来的实时消息（/api/events）里和聊天有关的：对话列表、谁在干活、新消息、过程步骤、边写边显示……
import { startOpenWith } from './openwith.ts';
import { startVault } from './vault.ts';
import { startPanes } from './panes.ts';
import { startImgGallery } from './imgGallery.ts';
import { onEvent, post, type Json } from '../api.ts';
import { S } from '../store.ts';
import { C, bump, store } from './cstore.ts';
import { putMsg, addStep, convMsgs, refreshTaskCards, foldsSoon, ensureMeetBlock, renderFeed } from './feed.ts';
import { openConv } from './actions.ts';
import { markSeen } from './util.ts';
import { L, startLegacy } from './legacy/port.ts';
import { mountOverlays } from './islands.tsx';
import { startFeishu } from './feishu.ts';
import { startRecall } from './recall.ts';
import { startSetExtra } from './setExtra.tsx';
import { startInteract } from './interact.ts';
import { startGuide } from './Guide.tsx';

// 搬来的老代码（设置页、弹窗、预览……）：聊天模式第一次出现时放上弹窗、启动；后台已经连上的话补做一遍连上时的事
let lastInit: Json | null = null, panels = false;
export function startChatPanels() {
  if (panels) return;
  panels = true;
  mountOverlays();
  if (lastInit) document.getElementById('splash')?.remove();
  startLegacy();
  if (lastInit) L.onInit(lastInit);
  startFeishu();
  startRecall();
  startSetExtra();
  startInteract();
  startOpenWith();
  startGuide();
  startVault();
  startPanes();
  startImgGallery();
}

let started = false;
let lastProc: boolean | null = null;
export function startChat() {
  if (started) return;
  started = true;
  onEvent((ev: Json) => {
    const st = C();
    if (ev.type === 'init' || ev.type === 'inboxItems') st.set({ dingArrivals: Array.isArray(ev.dingArrivals) ? ev.dingArrivals : [] });
    if (ev.type === 'init') lastInit = ev;
    if (ev.type === 'browser') st.set({ browser: ev.browser });
    // 老代码那几块在这一条处理完之后再看（比如规矩建议要先写进对话里）
    if (panels) queueMicrotask(() => { try { if (ev.type === 'init') L.onInit(ev); else L.onEvent(ev); } catch (e) { console.error(e); } });
    switch (ev.type) {
      case 'init': {
        st.set({ convs: ev.convs || [], tasks: ev.tasks || [], profile: ev.profile || {}, skills: ev.skills || [], projects: ev.projects || [], build: ev.build || null, browser: ev.browser || null });
        const pick = () => { const want = C().cur || store.get('hola.cur'); const cs = C().convs; openConv(cs.some((c) => c.id === want) ? want : (C().hub || (cs[0] && cs[0].id) || null), true); };
        post('hub').then((j) => { C().set({ hub: j.hub, group: j.group }); pick(); }).catch(pick);
        fetch('/api/mcp').then((r) => r.json()).then((j) => C().set({ mcp: j })).catch(() => {});
        lastProc = !!S().settings.showProcess;
        document.body.dataset.ready = '1';
        break;
      }
      case 'convs': {
        st.set({ convs: ev.convs || [], ...(ev.tasks ? { tasks: ev.tasks } : {}) });
        if (st.conv) { const c = (ev.convs || []).find((x: Json) => x.id === st.cur); if (c) Object.assign(st.conv, { title: c.title, members: c.members }); }
        bump();
        break;
      }
      case 'state': {
        const convs = [...st.convs]; const i = convs.findIndex((c) => c.id === ev.conv.id); if (i >= 0) convs[i] = ev.conv;
        st.busy.set(ev.conv.id, ev.conv.working || []); st.busyPhase.set(ev.conv.id, ev.conv.phase || '');
        st.set({ convs });
        const k = st.kids.get(ev.conv.id);
        if (k) { Object.assign(k, ev.conv); if (st.conv && st.conv.kind === 'hub') refreshTaskCards(); }
        else if (i < 0) foldsSoon();
        bump();
        break;
      }
      case 'msg': {
        if (st.dingArrivals.length && ev.msg?.inbox?.length) {
          const ids = new Set(ev.msg.inbox.map((x:Json) => x.id));
          st.set({dingArrivals: st.dingArrivals.filter(x => x.conv !== ev.conv || !ids.has(x.id))});
        }
        if (ev.conv === st.cur) { putMsg(ev.msg, ev.msg.from === 'boss'); markSeen(st.cur); bump(); }
        else if (st.kids.has(ev.conv) && st.conv && st.conv.kind === 'group') putMsg(ev.msg, ev.msg.from === 'boss', ev.conv);
        else if (!st.convs.some((c) => c.id === ev.conv)) foldsSoon();
        break;
      }
      case 'hints': if (ev.conv === st.cur && st.conv) { st.conv.ruleHints = ev.hints; bump(); } break;
      case 'board': {
        if (ev.conv === st.cur && st.conv) { st.conv.board = ev.board; bump(); }
        else if (st.kids.has(ev.conv)) { st.kids.get(ev.conv)!.board = ev.board; if (st.conv && st.conv.kind === 'hub') { refreshTaskCards(); bump(); } }
        else foldsSoon();
        break;
      }
      case 'child': {
        if (ev.parent === st.cur && st.conv) {
          st.kids.set(ev.conv.id, { ...ev.conv, messages: [], board: null });
          if (st.conv.kind === 'group') ensureMeetBlock(ev.conv.id);
          bump();
        }
        break;
      }
      case 'mcp': st.set({ mcp: ev.mcp }); break;
      case 'browser': st.set({ browser: ev.browser }); break;
      case 'proc': if (ev.conv === st.cur || st.kids.has(ev.conv)) addStep(ev.id, ev.item, ev.conv); break;
      case 'draft': {
        if ((ev.conv === st.cur || st.kids.has(ev.conv)) && st.conv) { const m = (convMsgs(ev.conv) || []).find((x) => x.id === ev.id); if (m && m.status === 'running') { m.draft = ev.text; putMsg(m, false, ev.conv); } }
        break;
      }
      case 'projects': st.set({ projects: ev.projects || [] }); break;
      case 'skills': st.set({ skills: ev.skills || [] }); break;
      case 'profile': st.set({ profile: ev.profile || {} }); if (st.conv) renderFeed(); break;
      case 'members': case 'settings': {
        // 主 store 已经先收到了（main.tsx）：这里只管聊天区要不要重画（换了"显示后台过程"、空对话里的队友介绍）
        const pv = !!S().settings.showProcess;
        if (C().conv && (pv !== lastProc || document.querySelector('#feed .empty'))) renderFeed();
        lastProc = pv;
        bump();
        break;
      }
    }
  });
}
