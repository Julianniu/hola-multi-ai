// 老板在不在 HolaBot 前面：飞书"不在电脑前时推送"靠它（lib/im/bridge.ts away()：5 分钟没报 = 不在）。
// 2026-11-09 老板："我在 hola 窗口啊，我现在和队友聊天，不在主脑你都要让飞书给我发消息"。
// 以前只认"页面有键盘焦点"：点进内置浏览器、看着窗口回钉钉、在编程 / 创作页（以前不报）都算不在。
// 现在：窗口没最小化、没藏到托盘，而且 30 分钟内在 HolaBot 里动过鼠标或键盘（或者现在就有焦点）= 在。聊天、编程、创作三个页面都报。
import { post } from './api.ts';

const RECENT = 30 * 60000;
let lastInput = Date.now(), lastPing = 0;
const here = () => document.visibilityState === 'visible' && (document.hasFocus() || Date.now() - lastInput < RECENT);
function ping(force?: boolean) {
  if (!here() || (!force && Date.now() - lastPing < 20000)) return;
  lastPing = Date.now();
  post('presence', { active: true }).catch(() => {});
}
let started = false;
export function startPresence() {
  if (started) return;
  started = true;
  const touch = () => { lastInput = Date.now(); ping(); };
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel']) window.addEventListener(ev, touch, { passive: true, capture: true });
  window.addEventListener('focus', () => { lastInput = Date.now(); ping(true); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lastInput = Date.now(); ping(true); });
  setInterval(() => ping(), 60000);
  ping(true);
}
