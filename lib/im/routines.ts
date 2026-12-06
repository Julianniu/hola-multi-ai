// Hola 5.1.4 · 定时任务和监控 + "动态"面板（老板 2026-11-07："我安排的任务，是不是有一个地方能看见才对"）。
// 起因：主脑为了"盯着群里的 Brief"，自己在 Windows 任务计划程序里建了一个每 10 分钟跑的脚本，HolaBot 看不到、关不掉。
// 现在：队友在回复里写一行，Hola 出一张卡片，老板点"开启"才开始；所有任务都在"动态"面板里，随时能停、能删。
//   【定时】名字｜每天 09:00（工作日 18:00 / 每周一 10:00 / 每 2 小时 / 2026-11-16 09:00）｜到点要做的事｜截止日期
//     → 到点由主脑在原来的对话里做一轮（最短 1 小时一次，免得烧钱）
//   【监控】名字｜每 10 分钟｜一条命令｜截止日期
//     → Hola 自己跑这条命令（不叫 AI，不花钱）；命令有输出、而且和上次不一样，才在原来的对话里告诉老板并弹通知
// 另外列出系统任务计划里队友建的任务（名字以 Hola 开头，或者跑的是 Hola 工作区里的文件），老板能停用、删除。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import core from '../core.js';
import convsMod from '../convs.js';
import engine from '../engine.js';
import prompts from '../prompts.js';
import * as remind from './remind.ts';
import members from '../members.js';

const { DATA_DIR, WORKSPACE, IS_WIN, DEMO, T, broadcast, wick } = core;
const { convs, ensureHub, newMsg, update, clip, rt, broadcastState, convDir } = convsMod;
const { cleanEnv } = members;

const FILE = path.join(DATA_DIR, 'routines.json');
export type Routine = {
  id: string; kind: 'task' | 'watch'; name: string; when: string; what: string; until: number;
  every: number; at: string; days: string; once: number;
  status: 'proposed' | 'on' | 'off' | 'ended' | 'dropped'; next: number; conv: string; msg: string; created: number;
  last?: { at: number; ok: boolean; out: string }; fails?: number; runs?: number;
};
let list: Routine[] = [];
try { list = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (!Array.isArray(list)) list = []; } catch (_) { list = []; }
function save() { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(list, null, 1)); fs.renameSync(FILE + '.tmp', FILE); } catch (_) {} }

// ---------------------------------------------------------------- 时间
const pad = (n: number) => String(n).padStart(2, '0');
const WEEK: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
// 返回 { every 分钟 } 或 { at "HH:mm", days daily|weekdays|w<0-6> } 或 { once 时间 }
export function parseWhen(s: string): { every?: number; at?: string; days?: string; once?: number } | null {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  let m = /^每\s*(\d+)\s*(分钟|分|小时|个小时|h|min)$/i.exec(t) || /^每(小时|半小时)$/.exec(t);
  if (m) {
    if (m[1] === '小时') return { every: 60 };
    if (m[1] === '半小时') return { every: 30 };
    const n = Number(m[1]);
    return { every: /小时|h/i.test(m[2]) ? n * 60 : n };
  }
  m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*(\d{1,2})[:：点](\d{2})?分?$/.exec(t);
  if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +(m[5] || 0)); return isNaN(d.getTime()) ? null : { once: d.getTime() }; }
  m = /^(每天|每日|工作日|每个工作日|每周([日天一二三四五六]))\s*(早上|上午|中午|下午|晚上)?\s*(\d{1,2})[:：点](\d{2})?分?$/.exec(t);
  if (m) {
    let h = +m[4];
    if (/下午|晚上/.test(m[3] || '') && h < 12) h += 12;
    const at = `${pad(h)}:${pad(+(m[5] || 0))}`;
    if (h > 23 || +(m[5] || 0) > 59) return null;
    return { at, days: m[2] ? 'w' + WEEK[m[2]] : /工作日/.test(m[1]) ? 'weekdays' : 'daily' };
  }
  return null;
}
function parseUntil(s: string) {
  const m = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(String(s || ''));
  if (!m) return 0;
  const d = new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}
function nextOf(r: Routine, after: number): number {
  if (r.once) return r.once > after ? r.once : 0;
  if (r.every) return after + r.every * 60000;
  const [h, mi] = r.at.split(':').map(Number);
  const d = new Date(after);
  d.setHours(h, mi, 0, 0);
  for (let i = 0; i < 9; i++) {
    const ok = d.getTime() > after && (r.days === 'daily' || (r.days === 'weekdays' && d.getDay() > 0 && d.getDay() < 6) || r.days === 'w' + d.getDay());
    if (ok) return d.getTime();
    d.setDate(d.getDate() + 1);
  }
  return 0;
}
export function whenText(r: Routine) {
  if (r.once) { const d = new Date(r.once); return `${d.getMonth() + 1}${T('月', '/')}${d.getDate()}${T('日', '')} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  if (r.every) { const h = r.every / 60; return r.every % 60 === 0 ? (h === 1 ? T('每小时', 'hourly') : T(`每 ${h} 小时`, `every ${h} hours`)) : T(`每 ${r.every} 分钟`, `every ${r.every} min`); }
  const days = r.days === 'daily' ? T('每天', 'daily') : r.days === 'weekdays' ? T('工作日', 'weekdays') : T('每周' + '日一二三四五六'[+r.days.slice(1)], 'weekly');
  return `${days} ${r.at}`;
}
const pub = (r: Routine) => ({ id: r.id, kind: r.kind, name: r.name, when: whenText(r), what: r.what, until: r.until, status: r.status, next: r.status === 'on' ? r.next : 0, last: r.last || null, runs: r.runs || 0, conv: r.conv });
export const all = () => list.filter((r) => r.status !== 'dropped').map(pub);
const push = () => broadcast({ type: 'routines', routines: all() });

// ---------------------------------------------------------------- 回复里的【定时】【监控】
const TAG = /^[ \t>*_-]*【\s*(定时|监控)\s*】([^\n]*)\n?/gm;
const MEETING = ['initial', 'discuss', 'conclusion', 'decided', 'memory', 'skill', 'describe'];
function take(c: any, msg: any, job: any) {
  if (job && job.reason === 'routine' && msg && msg.status === 'done') {
    const body = clip(String(msg.text || '').replace(/\s+/g, ' ').trim(), 160);
    if (body && !/(没有新情况|nothing new)\s*[。.]?$/i.test(body)) {
      remind.pushAlert({ id: 'rtm:' + msg.id, kind: 'routine', title: T('定时任务完成', 'Scheduled task done'), body, conv: c.id, at: Date.now() });
    }
  }
  if (!c || !c.kind || !wick('routines') || !msg || msg.status !== 'done' || MEETING.includes((job || {}).reason || msg.reason)) return;
  if (!TAG.test(msg.text || '')) { TAG.lastIndex = 0; return; }
  TAG.lastIndex = 0;
  const made: string[] = [], bad: string[] = [];
  msg.text = String(msg.text).replace(TAG, (_x: string, tag: string, body: string) => {
    const [name, when, what, until] = body.split(/[｜|]/).map((s) => (s || '').trim());
    const w = parseWhen(when);
    const kind = tag === '监控' ? 'watch' : 'task';
    if (!name || !what || !w) { bad.push(name || when || '?'); return ''; }
    if (kind === 'watch' && !w.every) { bad.push(name); return ''; }
    const every = w.every ? Math.max(kind === 'watch' ? 5 : 60, Math.min(24 * 60, w.every)) : 0;
    // 同一个对话里已经有同名、或者做同一件事的（没删、没到期），就改那一个，不再建第二个
    // （2026-11-07 老板问了两次，Grace 提了两次一样的钉钉监控，老板两张卡都点了开启，同一条消息提醒两遍）
    const nm = clip(name, 30), body2 = clip(what, kind === 'watch' ? 2000 : 600);
    const same = list.find((x) => x.conv === c.id && x.kind === kind && !['dropped', 'ended'].includes(x.status) && (x.name === nm || x.what === body2));
    if (same) {
      Object.assign(same, { name: nm, when, what: body2, until: parseUntil(until), every, at: w.at || '', days: w.days || '', once: w.once || 0, msg: msg.id });
      if (same.status === 'on') { same.next = nextOf(same, Date.now()); if (!same.next) same.status = 'ended'; }
      made.push(same.id);
      return '';
    }
    const r: Routine = { id: 'rt' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, name: clip(name, 30), when, what: clip(what, kind === 'watch' ? 2000 : 600),
      until: parseUntil(until), every, at: w.at || '', days: w.days || '', once: w.once || 0, status: 'proposed', next: 0, conv: c.id, msg: msg.id, created: Date.now() };
    list.push(r);
    made.push(r.id);
    return '';
  }).trim() || msg.text;
  if (made.length) { msg.routines = [...(msg.routines || []), ...made]; msg.routineCards = list.filter((r) => made.includes(r.id)).map(pub); save(); push(); arm(); }
  update(c, msg);
  if (bad.length) newMsg(c, 'system', T(`有 ${bad.length} 个定时任务没看懂（${bad.join('、')}），没建。时间要写成"每天 09:00""工作日 18:00""每 10 分钟"这样。`, `${bad.length} scheduled task(s) weren't understood (${bad.join(', ')}).`));
}
// 回复下面的卡片跟着变
function markCard(r: Routine) {
  const c = convs.get(r.conv);
  const m = c && c.messages.find((x: any) => x.id === r.msg);
  if (!m || !m.routineCards) return;
  const i = m.routineCards.findIndex((x: any) => x.id === r.id);
  if (i < 0) return;
  m.routineCards[i] = pub(r);
  update(c, m);
}

// ---------------------------------------------------------------- 老板点的
export function act(id: string, what: string): string | null {
  const r = list.find((x) => x.id === id);
  if (!r || r.status === 'dropped') return T('这个任务不在了', 'This task is gone');
  if (what === 'on') { if (r.status === 'ended') return T('这个任务已经到期了', 'This task has ended'); r.status = 'on'; r.fails = 0; r.next = nextOf(r, Date.now()); if (!r.next) r.status = 'ended'; }
  else if (what === 'off') { if (r.status === 'proposed') r.status = 'dropped'; else r.status = 'off'; }
  else if (what === 'delete') r.status = 'dropped';
  else if (what === 'run') { if (r.status !== 'on' && r.status !== 'off') return T('先开启', 'Turn it on first'); fire(r, true); return null; }
  else return T('不认识的操作', 'Unknown action');
  save(); markCard(r); push(); arm();
  return null;
}

// ---------------------------------------------------------------- 到点
function runCmd(cmd: string, cwd: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, [], { cwd, shell: true, windowsHide: true, env: { ...cleanEnv(), PYTHONIOENCODING: 'utf-8' } });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 120000);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: '', err: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out: Buffer.concat(out).toString('utf8').trim(), err: Buffer.concat(err).toString('utf8').trim() }); });
  });
}
async function fire(r: Routine, manual = false) {
  const c = convs.get(r.conv) || ensureHub();
  r.runs = (r.runs || 0) + 1;
  if (r.kind === 'task') {
    const who = engine.mainBrain(c);
    r.last = { at: Date.now(), ok: !!who, out: who ? '' : T('没有在线的队友', 'No teammate online') };
    if (who) {
      engine.enqueue(c, { type: 'turn', member: who, reason: 'routine', guide: `到点了，老板设的定时任务「${r.name}」（${whenText(r)}）：${r.what}\n现在就做。做完用一两句话告诉老板结果；没有需要老板知道的新情况，就只说一句"${r.name}：没有新情况"。` });
      const x = rt(c);
      if (!x.running) engine.pump(c); else broadcastState(c);
    }
  } else {
    const res = await runCmd(r.what, convDir(c));
    const ok = res.code === 0;
    const out = clip(res.out, 1500);
    const changed = ok && out && (!r.last || r.last.out !== out);
    r.last = { at: Date.now(), ok, out: ok ? out : clip(res.err || res.out || `exit ${res.code}`, 400) };
    if (ok) r.fails = 0; else r.fails = (r.fails || 0) + 1;
    const main = engine.mainBrain(c);
    if (changed) {
      newMsg(c, main || 'system', T(`🔔 「${r.name}」有新情况：\n${out}`, `🔔 "${r.name}" found something:\n${out}`), { reason: 'routine', routine: r.id });
      remind.pushAlert({ id: 'rt:' + r.id + ':' + Date.now(), kind: 'routine', title: T(`监控 · ${r.name}`, `Watch · ${r.name}`), body: clip(out, 160), conv: c.id, at: Date.now() });
      broadcast({ type: 'notify', conv: c.id, title: T(`HolaBot · ${r.name}`, `HolaBot · ${r.name}`), body: clip(out, 120) });
      convsMod.broadcastConvList();
    } else if (manual && ok) newMsg(c, 'system', T(`「${r.name}」跑了一次：没有新情况。`, `"${r.name}" ran: nothing new.`));
    if (r.fails === 3) newMsg(c, 'system', T(`「${r.name}」连续 3 次没跑成功：${r.last.out}。在"动态"里可以停掉它。`, `"${r.name}" failed 3 times in a row: ${r.last.out}. You can stop it under Activity.`));
  }
  if (r.status === 'on') {
    r.next = nextOf(r, Date.now());
    if (!r.next || (r.until && r.next > r.until)) { r.status = 'ended'; r.next = 0; }
  }
  save(); markCard(r); push(); arm();
}
let timer: any = null;
export function tick() {
  const now = Date.now();
  for (const r of list) {
    if (r.status !== 'on' || !r.next || r.next > now) continue;
    if (r.until && now > r.until) { r.status = 'ended'; r.next = 0; save(); markCard(r); push(); continue; }
    // 电脑睡着错过了：重复的接着按点来，一次性的超过 1 天就不补了
    if (now - r.next > 24 * 3600e3 && r.once) { r.status = 'ended'; r.next = 0; save(); markCard(r); push(); continue; }
    r.next = now + 1e9; // 跑完再算下一次，免得同时进两次
    fire(r).catch(() => {});
  }
  arm();
}
function arm() {
  clearTimeout(timer);
  const next = list.filter((r) => r.status === 'on' && r.next).reduce((a, r) => Math.min(a, r.next), Infinity);
  if (next === Infinity) return;
  timer = setTimeout(tick, Math.max(200, Math.min(30000, next - Date.now())));
  if (timer.unref) timer.unref();
}

// ---------------------------------------------------------------- 系统任务计划里队友建的任务（只看 Windows）
let sysCache: { at: number; list: any[] } = { at: 0, list: [] };
const PS = `$ErrorActionPreference='SilentlyContinue'; $ws=$env:HOLA_WS; Get-ScheduledTask | Where-Object { $_.TaskPath -notlike '\\Microsoft\\*' } | ForEach-Object { $a = ($_.Actions | ForEach-Object { ($_.Execute + ' ' + $_.Arguments).Trim() }) -join ' ; '; if ($_.TaskName -like 'Hola*' -or ($ws -and $a -like ('*' + $ws + '*'))) { $i = $_ | Get-ScheduledTaskInfo; [pscustomobject]@{ name=$_.TaskName; path=$_.TaskPath; state=[string]$_.State; action=$a; next=$(if ($i.NextRunTime) { $i.NextRunTime.ToString('o') } else { '' }); last=$(if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToString('o') } else { '' }); result=$i.LastTaskResult } } } | ConvertTo-Json -Compress`;
function ps(script: string, env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + script], { windowsHide: true, env: { ...process.env, ...env } });
    const out: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    const t = setTimeout(() => { try { child.kill(); } catch (_) {} }, 30000);
    child.on('error', () => { clearTimeout(t); resolve(''); });
    child.on('close', () => { clearTimeout(t); resolve(Buffer.concat(out).toString('utf8').trim()); });
  });
}
export async function systemTasks(fresh?: boolean) {
  // 演示 / 测试不碰这台电脑真的任务计划（老板电脑上就有一个真的）
  if (!IS_WIN || process.env.HOLA_NO_SYSTASKS || DEMO) return [];
  if (!fresh && Date.now() - sysCache.at < 30000) return sysCache.list;
  const raw = await ps(PS, { HOLA_WS: WORKSPACE });
  let j: any = [];
  try { j = raw ? JSON.parse(raw) : []; } catch (_) { j = []; }
  const arr = (Array.isArray(j) ? j : [j]).filter((x: any) => x && x.name).map((x: any) => ({ name: String(x.name), path: String(x.path || '\\'), state: String(x.state || ''), on: !/Disabled/i.test(String(x.state)), action: clip(String(x.action || ''), 300), next: x.next ? Date.parse(x.next) || 0 : 0, last: x.last ? Date.parse(x.last) || 0 : 0 }));
  sysCache = { at: Date.now(), list: arr };
  return arr;
}
export async function systemAct(name: string, tpath: string, what: string): Promise<string | null> {
  if (!IS_WIN || DEMO) return T('只有 Windows 上有', 'Windows only');
  const known = (await systemTasks(true)).find((x: any) => x.name === name && x.path === tpath);
  if (!known) return T('这个系统任务不在了，或者不是 Hola 的', 'Not found, or not one of Hola\'s');
  const cmd = what === 'on' ? 'Enable-ScheduledTask' : what === 'off' ? 'Disable-ScheduledTask' : what === 'delete' ? 'Unregister-ScheduledTask -Confirm:$false' : '';
  if (!cmd) return T('不认识的操作', 'Unknown action');
  // 名字从环境变量里给，不拼进命令里
  await ps(`${cmd} -TaskName $env:HOLA_TN -TaskPath $env:HOLA_TP | Out-Null`, { HOLA_TN: name, HOLA_TP: tpath });
  const after = (await systemTasks(true)).find((x: any) => x.name === name && x.path === tpath);
  if (what === 'delete' ? !!after : !after || after.on !== (what === 'on')) return T('没改成功（可能要管理员权限）', 'Did not change (may need admin rights)');
  push();
  return null;
}

// ---------------------------------------------------------------- 提示词：别自己建系统任务，写一行给 Hola
function guide(c: any, _m: any, turn: any) {
  if (!c.kind || !wick('routines') || MEETING.includes(turn.reason) || ['review', 'canvas', 'routine'].includes(turn.reason)) return '';
  return `

【定时 / 监控】老板要你到点做事、或者一直盯着某件事（"每天早上给我一份简报""群里出现 Brief 就告诉我"）时，不要自己在电脑上建计划任务、开后台脚本循环（schtasks、任务计划程序、cron 都不行：老板看不到也关不掉），单独起一行写，Hola 来跑：
【定时】名字｜每天 09:00（或 工作日 18:00、每周一 10:00、每 2 小时、2026-11-16 09:00）｜到点要你做的事｜截止日期（可不写，写成 2026-11-20）
【监控】名字｜每 10 分钟｜一条命令（没有新情况时什么都不输出，有新情况只输出新的那部分；脚本放在对话文件夹里）｜截止日期
Hola 会出一张卡片，老板点"开启"才开始；所有任务都在 Hola 的"动态"面板里，老板随时能停。定时最短 1 小时一次，监控最短 5 分钟一次。`;
}

let started = false;
export function startRoutines() {
  if (started) return;
  started = true;
  engine.turnHooks.push(take);
  prompts.addTailHook(guide);
  setTimeout(tick, 2000).unref();
}
