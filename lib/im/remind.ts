// Hola · 主动提醒：老板在主脑私聊里说"明天 9 点提醒我交周报"，主脑在回复里单独写一行
//   【提醒】2026-11-08 09:00｜交周报｜每个工作日
// Hola 把这一行收起来，换成回复下面的"已设提醒"卡片（可以取消），到点在主脑私聊里由主脑发一条提醒，
// 同时推给页面弹系统通知（type: notify），绑了飞书的再发到老板的飞书（飞书桥旁听 reason: 'remind' 的消息）。
// 存在 data/reminders.json；Hola 没开着时错过的，下次启动时补上并说明原定时间（超过 1 天的只记一笔，不再弹）。
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
import convsMod from '../convs.js';
import engine from '../engine.js';
import prompts from '../prompts.js';

const { DATA_DIR, T, EN, broadcast } = core;
const { convs, ensureHub, newMsg, update } = convsMod;

const FILE = path.join(DATA_DIR, 'reminders.json');
export type Reminder = { id: string; at: number; text: string; repeat: string; conv: string; msg: string; created: number; done?: boolean; fired?: number; cancelled?: boolean };
let list: Reminder[] = [];
try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (!Array.isArray(list)) list = []; } catch (_) { list = []; }
function save() { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(list, null, 1)); fs.renameSync(FILE + '.tmp', FILE); } catch (_) {} }
const pub = (r: Reminder) => ({ id: r.id, at: r.at, text: r.text, repeat: r.repeat, done: !!r.done, cancelled: !!r.cancelled });
export const active = () => list.filter((r) => !r.done && !r.cancelled).sort((a, b) => a.at - b.at).map(pub);
const pushList = () => broadcast({ type: 'reminders', reminders: active() });

// ---------------------------------------------------------------- 解析
export const REPEATS: Record<string, string> = { '': '', 不重复: '', 一次: '', 每天: 'daily', 每日: 'daily', daily: 'daily', 每个工作日: 'weekdays', 工作日: 'weekdays', 每工作日: 'weekdays', weekdays: 'weekdays', 每周: 'weekly', 每星期: 'weekly', weekly: 'weekly', 每月: 'monthly', 每个月: 'monthly', monthly: 'monthly' };
// 本地时间 "YYYY-MM-DD HH:mm"（也认 / 和 T，秒可有可无）
export function parseTime(s: string): number | null {
  const m = String(s || '').trim().match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?[\sT]+(\d{1,2})[:：点](\d{2})?(?::\d{2})?分?$/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +(m[5] || 0), 0, 0);
  return isNaN(d.getTime()) || d.getMonth() !== +m[2] - 1 ? null : d.getTime();
}
export function nextAt(at: number, repeat: string, after: number) {
  if (!repeat) return null;
  const d = new Date(at);
  let guard = 0;
  while (d.getTime() <= after && guard++ < 4000) {
    if (repeat === 'daily') d.setDate(d.getDate() + 1);
    else if (repeat === 'weekdays') { do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6); }
    else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (repeat === 'monthly') d.setMonth(d.getMonth() + 1);
    else return null;
  }
  return d.getTime();
}
export const TAG_REMIND = /^[ \t>*_-]*【\s*提醒\s*】([^\n]*)\n?/gm;
export function fmt(at: number) {
  const d = new Date(at), p = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const day = d.toDateString() === now.toDateString() ? T('今天', 'today') : (d.toDateString() === new Date(now.getTime() + 864e5).toDateString() ? T('明天', 'tomorrow') : (EN() ? `${d.getMonth() + 1}/${d.getDate()}` : `${d.getMonth() + 1}月${d.getDate()}日`));
  return `${day} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const repeatName = (r: string) => (({ daily: T('每天', 'daily'), weekdays: T('每个工作日', 'weekdays'), weekly: T('每周', 'weekly'), monthly: T('每月', 'monthly') } as any)[r] || '');

// 两句话说的是不是同一件事：连着的两个字有一半以上对得上
function alike(a: string, b: string) {
  const grams = (s: string) => { const t = String(s).replace(/[^\p{L}\p{N}]/gu, ''); const g = new Set<string>(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
  const x = grams(a), y = grams(b);
  if (!x.size || !y.size) return a.trim() === b.trim();
  let hit = 0;
  for (const g of x) if (y.has(g)) hit++;
  return hit / Math.min(x.size, y.size) >= 0.5;
}
// 主脑看得到已经设了哪些提醒：同一件事不再设第二条
prompts.addTailHook((c: any, _m: any, turn: any) => {
  if (c.kind !== 'hub' || turn.reason !== 'main') return '';
  const open = list.filter((r) => !r.done && !r.cancelled && r.at > Date.now()).sort((a, b) => a.at - b.at).slice(0, 10);
  if (!open.length) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  const when = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  return `

【已经设好的提醒】
${open.map((r) => `- ${when(r.at)}${r.repeat ? '（' + repeatName(r.repeat) + '）' : ''}：${r.text}`).join('\n')}
上面已经有的事，不要再写一行【提醒】（到点会提醒两次）。老板要改时间或者不要了：新的照常设，并告诉他在原来那张"已设提醒"卡片上点取消。`;
});

// 主脑回复写完后（team/hub.ts 的 hubHooks）：收起【提醒】行，建提醒，挂在这条回复上
export function takeReminders(hub: any, msg: any) {
  if (!msg || msg.status !== 'done' || !TAG_REMIND.test(msg.text || '')) { TAG_REMIND.lastIndex = 0; return; }
  TAG_REMIND.lastIndex = 0;
  const made: any[] = [], bad: string[] = [];
  msg.text = String(msg.text).replace(TAG_REMIND, (_x: string, body: string) => {
    const [when, text, rep] = body.split(/[｜|]/).map((s) => s.trim());
    const at = parseTime(when);
    const repeat = REPEATS[(rep || '').replace(/\s+/g, '').toLowerCase()] ?? REPEATS[(rep || '').replace(/\s+/g, '')] ?? '';
    if (!at || !text) { bad.push(when || '?'); return ''; }
    const first = at > Date.now() - 60000 ? at : nextAt(at, repeat, Date.now());
    if (!first) { bad.push(when); return ''; }
    // 同一分钟、说的是同一件事：就是那一条，换成新的说法，不再多设一条（2026-11-09 16:00 老板被同一件事连着提醒了两次）
    const dup = list.find((r) => !r.done && !r.cancelled && r.repeat === repeat && Math.abs(r.at - first) < 60000 && alike(r.text, text));
    if (dup) { dup.text = text.slice(0, 200); save(); pushList(); made.push(pub(dup)); return ''; }
    const r = add({ at: first, text: text.slice(0, 200), repeat, conv: hub.id, msg: msg.id });
    made.push(pub(r));
    return '';
  }).trim() || msg.text;
  if (made.length) msg.reminders = made;
  update(hub, msg);
  if (bad.length) newMsg(hub, 'system', T(`有 ${bad.length} 条提醒的时间没看懂（${bad.join('、')}），没设上，可以再说一遍具体几点。`, `${bad.length} reminder time(s) weren't understood (${bad.join(', ')}); say the exact time again.`));
}

export function add(o: { at: number; text: string; repeat?: string; conv?: string; msg?: string }) {
  const r: Reminder = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: o.at, text: o.text, repeat: o.repeat || '', conv: o.conv || ensureHub().id, msg: o.msg || '', created: Date.now() };
  list.push(r);
  save();
  pushList();
  arm();
  return r;
}
export function cancel(id: string) {
  const r = list.find((x) => x.id === id);
  if (!r || r.done || r.cancelled) return T('这条提醒已经结束或取消了', 'This reminder already finished or was cancelled');
  r.cancelled = true;
  save();
  markCard(r);
  pushList();
  return null;
}
// 回复下面的卡片跟着变（已取消 / 已提醒 / 下次时间）
function markCard(r: Reminder) {
  const c = convs.get(r.conv);
  const m = c && c.messages.find((x: any) => x.id === r.msg);
  if (!m || !m.reminders) return;
  const k = m.reminders.find((x: any) => x.id === r.id);
  if (!k) return;
  Object.assign(k, pub(r));
  update(c, m);
}

// ---------------------------------------------------------------- 到点
function fire(r: Reminder, late: boolean) {
  const hub = convs.get(r.conv) || ensureHub();
  const main = engine.mainBrain(hub);
  const lateNote = late ? T(`（原定 ${fmt(r.at)}，HolaBot 当时没开着）`, ` (was due ${fmt(r.at)}; HolaBot wasn't running)`) : '';
  newMsg(hub, main || 'system', T(`⏰ 提醒：${r.text}`, `⏰ Reminder: ${r.text}`) + lateNote, { reason: 'remind', remind: { id: r.id, at: r.at, repeat: r.repeat } });
  broadcast({ type: 'notify', conv: hub.id, title: T('HolaBot 提醒', 'HolaBot reminder'), body: r.text });
  convsMod.broadcastConvList();
  r.fired = Date.now();
  const next = nextAt(r.at, r.repeat, Date.now());
  if (next) r.at = next; else r.done = true;
  save();
  markCard(r);
  pushList();
}
let timer: any = null;
const LATE_MAX = 24 * 3600e3;
export function tick() {
  const now = Date.now();
  let changed = false;
  for (const r of list) {
    if (r.done || r.cancelled || r.at > now) continue;
    const late = now - r.at > 2 * 60000;
    if (now - r.at > LATE_MAX) {
      // 错过太久：不再弹，重复的跳到下一次，一次性的记成结束
      const next = nextAt(r.at, r.repeat, now);
      if (next) r.at = next; else r.done = true;
      changed = true;
      continue;
    }
    fire(r, late);
  }
  if (changed) { save(); pushList(); }
  arm();
}
// 到下一条的时间再醒（最多 30 秒醒一次，电脑睡眠 / 改时间后也能跟上）
function arm() {
  clearTimeout(timer);
  const next = list.filter((r) => !r.done && !r.cancelled).reduce((a, r) => Math.min(a, r.at), Infinity);
  if (next === Infinity) return;
  timer = setTimeout(tick, Math.max(200, Math.min(30000, next - Date.now())));
  if (timer.unref) timer.unref();
}

let started = false;
export function startReminders() {
  if (started) return;
  started = true;
  engine.hubHooks.push(takeReminders);
  setTimeout(tick, 1500).unref();
}
