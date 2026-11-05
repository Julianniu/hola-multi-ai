// 老页面 app.js 搬过来的那部分（设置页、各种弹窗、右侧预览、资料库、登录……）用的"老名字"：
// S（数据）、$、api、ask、toast、t 等。它们背后接的是新页面的数据（store / cstore）和新页面的组件，
// 这样搬来的代码几乎不用改；以后一块块改写成 React 时，再从这里拿掉对应的名字
import { post, type Json } from '../../api.ts';
import { S as main, useStore } from '../../store.ts';
import { C, bump } from '../cstore.ts';
import { tz, translateIn } from '../i18n.ts';
import { ask as askNew } from '../../ui/ask.ts';
import * as A from '../actions.ts';
import { renderFeed } from '../feed.ts';
import * as U from '../util.ts';

export const $ = (s: string): any => document.querySelector(s);
export const store = { get(k: string) { try { return localStorage.getItem(k); } catch (_) { return null; } }, set(k: string, v: string) { try { localStorage.setItem(k, v); } catch (_) {} } };

// S.xxx：读的时候从新页面的数据里拿；写的时候写回去并让界面重画（侧栏头像、连接图标……）
const MAIN_KEYS = new Set(['settings', 'members', 'account']);
const CHAT_KEYS = new Set(['convs', 'profile', 'skills', 'projects', 'cur', 'conv', 'kids', 'busy', 'pending', 'cards', 'hub', 'group', 'mcp', 'browser', 'build']);
const bag: Json = {};
export const S: any = new Proxy({}, {
  get(_, k: string) { if (MAIN_KEYS.has(k)) return (main() as any)[k]; if (CHAT_KEYS.has(k)) return (C() as any)[k]; return bag[k]; },
  set(_, k: string, v) {
    if (MAIN_KEYS.has(k)) useStore.setState({ [k]: v } as any);
    else if (CHAT_KEYS.has(k)) C().set({ [k]: v } as any);
    else bag[k] = v;
    bump();
    return true;
  },
});

// api：和老页面一样，返回后台的回答；没登录时弹登录页
export async function api(p: string, body?: Json): Promise<Json> {
  const j = await post(p, body || {});
  if (j.status >= 400 && !j.error && !j.login) throw new Error('请求失败 ' + j.status);
  if (j.login && (window as any).__holaLogin) (window as any).__holaLogin();
  return j;
}
// ask：老页面的说法（第一段是标题；tone 有 update / danger / warn / info），画在新页面自己的弹窗里
export function ask(msg: string, o: { ok?: string; cancel?: string | null; tone?: string; input?: string } = {}) {
  const tone = o.tone === 'danger' ? 'danger' : 'info';
  return askNew(tz(String(msg)), { ok: o.ok ? tz(o.ok) : undefined, cancel: o.cancel === null ? null : o.cancel ? tz(o.cancel) : undefined, tone, input: o.input }) as Promise<any>;
}
export const toast = (s: string) => U.toast(s);
export const t = (s: string) => tz(s);
export const EN_UI = () => U.EN();
export { translateIn };

// 老页面里由别的部分负责的事：现在交给 React 那边
export const openConv = (id: string | null) => A.openConv(id);
export const renderConv = () => { renderFeed(); bump(); };
export const renderEmpty = renderConv;
export const renderConvs = bump, renderLights = bump, renderUnder = bump, renderRun = bump, renderMe = bump, renderBoard = bump, renderFolderTag = bump, threadChrome = bump;
export const renderTray = () => C().set({ pending: [...C().pending] });
export const updateSend = () => {};
export const input = { focus: () => (document.getElementById('input') as HTMLTextAreaElement | null)?.focus() };
// 图片库 / 文件库：主区换成资料库（标题也跟着换）
export function setView(v: string) {
  document.body.classList.toggle('view-lib', v !== 'chat');
  C().set({ lib: v === 'chat' ? null : v } as any);
  $('#openImages')?.classList.toggle('on', v === 'images'); $('#openFiles')?.classList.toggle('on', v === 'files');
}

export const { esc, member, vendorOf, orbHTML, vendorSVG, nameOf, mainId, mainName, fmtTime, fmtTok, usageTip, dur, size, fileUrl, isMain, modelOf, stillImg, enabledMembers, colorOf, gmem } = U;
