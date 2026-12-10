// Hola · 干活引擎：聊天模式（主脑私聊、队友私聊、群、会、事项）和任务板上的操作（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import fs from 'node:fs';
import taskContext from '../memory/task-context.js';
import path from 'node:path';
import core from '../core.js';
const { EN, T, broadcast, settings, wick } = core;
import roster from '../members.js';
const { cloneMember, findBase, killTree, members } = roster;
import convStore from '../convs.js';
const { hubMeetings, hasForegroundWork, activeIds, childrenOf, broadcastConvList, broadcastState, clip, convSummary, convs, createConv, ensureAllGroup, ensureHub, nameOf, newMsg, rt, saveConv, sys, update } = convStore;
import library from '../library.js';
const { attachFromLibrary } = library;
import taskBoard from '../wick-board.js';
const { boardReset, boardItem, boardSet, openItems } = taskBoard;
import { doMode, enqueue, mainBrain, mentionsIn, supplement, onBossMessage, pendingPlan, planApproved, setPlan } from './dispatch.ts';
import { escalate, pendingDecision, pump } from './flow.ts';
import { stopConv } from './turn.ts';

// ---------------------------------------------------------------- 聊天模式（4.0）：主脑私聊、队友私聊、群、每场会、事项
// 每个"地方"还是一个对话，只是多一个 kind：hub 主脑私聊 / dm 队友私聊 / group 群 / meeting 群里的一场会 / task 事项。
// 没有 kind 的旧对话一行不改。开会的提示词一个字不动：群只决定谁参会（c.active），助手被拉进群就按大脑对待（c.helpersTalk）。

export const MEETING_PHASES = ['initial', 'discuss', 'conclusion'];
export const lastBossBefore = (c, msg) => { const i = msg ? c.messages.indexOf(msg) : c.messages.length; return [...c.messages.slice(0, i < 0 ? c.messages.length : i)].reverse().find(convStore.localInstruction) || null; };
// 把老板的附件复制进另一个对话（对话文件夹各自独立）
export function copyAtts(from, to, atts) {
  return (atts || []).map((a) => attachFromLibrary(to, `conv:${from.id}:${a.path}`)).filter((x) => x && !x.error);
}

// 队友私聊：直接发 = 这位队友回答（老板点名的那种回合，不验收、不接力）
export function dmMessage(c, text, attachments, extra?) {
  const r = rt(c);
  if (hasForegroundWork(c)) { supplement(c, text, attachments, extra, c.peer); return; }
  newMsg(c, 'boss', text, { attachments, ...(extra || {}) });
  broadcastConvList();
  const peer = c.peer;
  if (!activeIds(c).includes(peer)) { sys(c, T(`${nameOf(peer)} 现在不在线，或者没有启用。`, `${nameOf(peer)} is offline or disabled.`)); return; }
  if (!openItems(c).length) boardReset(c, text);
  enqueue(c, { type: 'turn', member: peer, reason: 'mention' });
  r.hops = 0;
  if (!r.running) pump(c); else broadcastState(c);
}

// 群里的各场会议独立记录。普通补充留在原会；明确点击开会则可以同时发起另一场。
function liveMeetings(g) {
  return childrenOf(g).filter((x) => x.kind === 'meeting' && (hasForegroundWork(x) || pendingDecision(x) || pendingPlan(x)))
    .sort((a, b) => b.created - a.created);
}
export function liveMeeting(g) { return liveMeetings(g)[0] || null; }
export function groupMessage(g, text, attachments, mode?, extra?) {
  const { all } = mentionsIn(text, null);
  if (mode === 'discuss' || all) return startMeeting(g, { text, attachments, from: g, extra });
  const open = liveMeetings(g);
  if (!open.length) return startMeeting(g, { text, attachments, from: g, extra });
  const ref = extra?.quote?.conv || extra?.quote?.meeting;
  const live = open.length === 1 ? open[0] : ref ? open.find((x) => x.id === ref) : null;
  if (!live) {
    newMsg(g, 'boss', text, { ...(extra || {}), attachments, reason: 'insert' });
    sys(g, T('这条消息还没有送进会议。请引用要补充的那场会议里的消息，再发送这条要求。',
      'This addition has not been forwarded. Quote a message in the relevant meeting and send the requirement there.'));
    broadcastConvList();
    return null;
  }
  onBossMessage(live, text, copyAtts(g, live, attachments), '', extra);
  return live;
}
// 新开一场会：每场会单独一个对话（上一场的记录和记忆不会串进来）
export function startMeeting(g, o) {
  const title = clip(String(o.text || o.title || '').replace(/@\S+/g, '').replace(/\s+/g, ' ').trim(), EN() ? 40 : 20) || T('讨论', 'Meeting');
  const custom = !!(g.members && g.members.length);
  const m = createConv(title, null, { kind: 'meeting', parent: g.id, active: custom ? g.members.filter((id) => members[id] && members[id].enabled) : null, helpersTalk: custom, origin: o.origin || null });
  const atts = o.from ? copyAtts(o.from, m, o.attachments) : [];
  if (o.base) {
    // 从主脑私聊转过来：老板的问题和主脑那一版一起带过来，主脑那一版第一轮照旧对别人隐藏
    newMsg(m, 'boss', o.text, { attachments: atts });
    const copy = newMsg(m, o.base.from, o.base.text, { reason: 'main', copiedFrom: { conv: o.origin.conv, msg: o.base.id } });
    const err = escalate(m, copy.id);
    if (err) sys(m, err);
  } else {
    onBossMessage(m, o.text, atts, 'discuss', o.extra);
  }
  broadcast({ type: 'child', parent: g.id, conv: convSummary(m) });
  return m;
}
// 主脑私聊里点"开会讨论" / "让大家讨论一下"：拿到全员讨论组里开，主脑私聊留一张"已拉群"的卡
export function meetFromHub(hub, o) {
  const g = (o.group && convs.get(o.group)) || ensureAllGroup();
  const m = startMeeting(g, { ...o, from: hub, origin: { conv: hub.id, ...(o.base ? { msg: o.base.id } : {}) } });
  newMsg(hub, 'system', T(`已拉群讨论 · ${g.title}`, `Taken to a meeting · ${g.title}`), { meetingRef: { conv: m.id, group: g.id, title: m.title } });
  broadcastConvList();
  return m;
}
// 会开完：从主脑私聊转过去的会，结论贴回主脑私聊；群里自己开的会，有分歧要拍板时也贴过去（老板只盯一个地方）
export function afterConclusion(c, msg) {
  if (c.kind !== 'meeting' || !msg || msg.status !== 'done') return;
  const fromHub = c.origin && c.origin.conv;
  if (!fromHub && !msg.awaitDecision) return;
  const hub = (fromHub && convs.get(c.origin.conv)) || ensureHub();
  if (hub.messages.some((x) => x.mirror && x.mirror.msg === msg.id && x.mirror.conv === c.id)) return;
  newMsg(hub, msg.from, msg.text, { reason: 'conclusion', consensus: msg.consensus, options: msg.options, awaitDecision: !!msg.awaitDecision, mirror: { conv: c.id, msg: msg.id }, meetingRef: { conv: c.id, group: c.parent, title: c.title } });
  broadcastConvList();
}
// 结论在两边都有：哪边拍了板，另一边跟着标上
export function syncDecided(c, concl, key) {
  if (concl.mirror) return;
  for (const x of convs.values()) for (const m of x.messages) if (m.mirror && m.mirror.conv === c.id && m.mirror.msg === concl.id && !m.decided) { m.decided = key || 'custom'; update(x, m); }
}

// 派活：主脑私聊、会议、事项里要 @ 队友干活时，不在原地接力，而是开一个事项（一次确认的计划 = 一个事项）
export function dispatch(c, m, msg, go, taskOf) {
  const steps = go.map((id) => ({ member: id, task: taskOf(id) }));
  const hub = c.kind === 'hub' ? c : (c.kind === 'task' ? convs.get(c.parent) : null) || ensureHub();
  const approved = doMode(c) || settings.planConfirm === false || planApproved(c);
  if (approved) {
    if (c.kind === 'task') { for (const s of steps) enqueue(c, { type: 'turn', member: s.member, reason: 'handoff', by: m.id, task: s.task }); rt(c).hops += steps.length; return; }
    spawnTask(hub, c, msg, steps);
    if (c.kind === 'hub') setPlan(c, null);
    return;
  }
  if (c.kind === 'hub') {
    msg.plan = { status: 'proposed', steps };
    update(c, msg);
    setPlan(c, { status: 'proposed', msg: msg.id, at: Date.now() });
    return;
  }
  // 会议、事项里的新分工：开工确认卡放到主脑私聊（老板只在一个地方确认）
  const copy = newMsg(hub, m.id, msg.text, { reason: c.kind === 'meeting' ? 'conclusion' : 'replan', consensus: true, mirror: { conv: c.id, msg: msg.id }, plan: { status: 'proposed', steps }, ...(c.kind === 'task' ? { taskRef: { conv: c.id, title: c.title } } : { meetingRef: { conv: c.id, group: c.parent, title: c.title } }) });
  setPlan(hub, { status: 'proposed', msg: copy.id, at: Date.now() });
  broadcastConvList();
}
// 开一个事项：复制老板的原话和派活的那条消息（接手的人靠聊天记录知道要做什么），方案算已确认，交接 → 交付 → 验收全照旧
export function spawnTask(hub, src, srcMsg, steps) {
  // 会议里拍板后派的活：带上会议一开始老板的问题和老板的拍板，标题用议题
  const meet = src.kind === 'meeting';
  // 5.1 外部消息（钉钉 / 飞书里有人要东西）派出去的活：没有老板的原话，标题用交给队友的那件事
  const fromInbox = srcMsg.reason === 'inbox';
  const prior = fromInbox ? null : meet ? src.messages.find((x) => x.from === 'boss') : lastBossBefore(src, srcMsg);
  const evidence = prior && wick('taskContext') ? taskContext.inspectTask(src, { goalId: prior.id }) : null;
  const sourceGoal = evidence?.goal && src.messages.find((x) => x.id === evidence.goal.source);
  const boss = sourceGoal || (prior?.supplementOf ? src.messages.find((x) => x.id === prior.supplementOf) || prior : prior);
  const linked = new Set([...(evidence?.instructions || []), ...(evidence?.decisions || [])].map((e) => e.source));
  const additions = boss ? src.messages.filter((x) => x.from === 'boss' && x !== boss && (x.supplementOf === boss.id || linked.has(x.id))) : [];
  const decision = meet ? lastBossBefore(src, srcMsg) : null;
  const ask = String((boss && boss.text) || srcMsg.text || '').replace(/@\S+/g, '').replace(/\s+/g, ' ').trim();
  const n = EN() ? 40 : 20;
  const first = fromInbox ? String((steps.find((x) => x.task) || {}).task || '').replace(/[（(]\s*#?\s*\d+\s*[)）]\s*$/, '').trim() : '';
  const title = first ? (first.length > n ? first.slice(0, n) + '…' : first) : (meet && src.title) || (ask.length > n ? ask.slice(0, n) + '…' : ask) || T('事项', 'Task');
  const ids = [...new Set([mainBrain(hub), srcMsg.from, ...steps.map((s) => s.member)].filter((id) => id && members[id]))];
  let folder;
  if (hub.folder) {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const parent = path.join(hub.folder, T('Hola 事项', 'Hola tasks'));
    const base = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())} ${title.replace(/[\\/:*?"<>|]+/g, ' ').trim()}`.slice(0, 80);
    fs.mkdirSync(parent, { recursive: true });
    // Only the parent is shared. Reserve the leaf with one filesystem operation, including across processes.
    for (let n = 1; ; n++) {
      const target = path.join(parent, n === 1 ? base : `${base} (${n})`);
      try { fs.mkdirSync(target); folder = target; break; }
      catch (err) { if (err.code !== 'EEXIST') throw err; }
    }
  }
  // 5.8 派出去的活归到哪个项目：主脑写了【项目】就按它写的（没有就新建），没写放进「新建」
  const pj = srcMsg.projectPick ? convStore.projectByName(srcMsg.projectPick, true) : null;
  const t = createConv(title, pj ? pj.id : null, { kind: 'task', parent: hub.id, active: ids, ...(folder ? { folder } : {}), origin: { conv: src.id, msg: srcMsg.id } });
  if (boss) {
    const root = newMsg(t, 'boss', boss.text, { copiedFrom: { conv: src.id, msg: boss.id }, ...(boss.quote ? { quote: boss.quote } : {}), attachments: copyAtts(src, t, boss.attachments) });
    for (const a of additions) newMsg(t, 'boss', a.text, { reason: a.reason === 'decision' ? 'decision' : 'insert', supplementOf: root.id, copiedFrom: { conv: src.id, msg: a.id }, ...(a.quote ? { quote: a.quote } : {}), attachments: copyAtts(src, t, a.attachments) });
    if (decision && decision !== boss && !additions.includes(decision)) {
      newMsg(t, 'boss', decision.text, { reason: 'decision', supplementOf: root.id, copiedFrom: { conv: src.id, msg: decision.id }, ...(decision.quote ? { quote: decision.quote } : {}), attachments: copyAtts(src, t, decision.attachments) });
    }
  }
  // Copy only scoped previous work. A child never reads the parent's whole memory or workspace.
  // Remaining source files stay at their origin; do not present them as child-local deliverables.
  let budget = 16 * 1024 * 1024;
  const received = new Map<string, any[]>();
  for (const f of evidence?.files || []) {
    if (f.role !== 'output' || f.status !== 'available' || !Number.isFinite(f.size) || f.size > budget) continue;
    if (f.source !== srcMsg.id && !evidence.progress.some((p) => p.source === f.source)) continue;
    try {
      const [local] = copyAtts(src, t, [f]);
      if (local) { const list = received.get(f.source) || []; list.push(local); received.set(f.source, list); budget -= f.size; }
    } catch (_) { /* The source can be removed after inspection. */ }
  }
  const handoffEvidence = (evidence?.progress || []).filter(p => p.source !== srcMsg.id)
    .map(p => ({ member: p.member, text: p.text, origin: p.origin || { conv: src.id, msg: p.source }, files: received.get(p.source) || [] }));
  const copiedFiles = [...received.values()].reduce((n, list) => n + list.length, 0);
  const handoffOmitted = { progress: evidence?.omitted.progress || 0,
    files: (evidence?.omitted.files || 0) + (evidence?.files.filter(f => f.role === 'output').length || 0) - copiedFiles };
  const confirmedPlan = srcMsg.plan?.at && ['approved','cancelled'].includes(srcMsg.plan.status) ? srcMsg.plan : null;
  const lead = newMsg(t, srcMsg.from, srcMsg.text, { ...(confirmedPlan ? { confirmedPlan } : {}),
    ...(handoffOmitted.files || handoffOmitted.progress ? { handoffOmitted } : {}), ...(handoffEvidence.length ? { handoffEvidence } : {}), ...(received.has(srcMsg.id) ? { files: received.get(srcMsg.id) } : {}), reason: srcMsg.reason === 'conclusion' ? 'decided' : (srcMsg.reason || 'main'), copiedFrom: { conv: src.id, msg: srcMsg.id } });
  setPlan(t, { status: 'approved', msg: lead.id, at: Date.now() });
  const r = rt(t);
  for (const s of steps) enqueue(t, { type: 'turn', member: s.member, reason: 'handoff', by: srcMsg.from, task: s.task });
  r.hops = steps.length;
  newMsg(hub, 'system', T(`已开工：${title}`, `Started: ${title}`), { taskRef: { conv: t.id, title, steps } });
  broadcast({ type: 'child', parent: hub.id, conv: convSummary(t) });
  pump(t);
  return t;
}
// 事项有结果后，别的模块（外部消息：替老板起草回给要东西的人）要接着做：在这里登记
export const reportHooks: Array<(hub: any, t: any, msg: any) => void> = [];
// 事项告一段落（验收完、停下等老板、出错）：在主脑私聊贴一条结果，文件不复制，卡片直接指向事项里的原件
export function reportTask(t) {
  const hub = convs.get(t.parent);
  if (!hub) return;
  const last = [...t.messages].reverse().find((x) => x.status !== 'running' && x.from !== 'boss' && !(x.from === 'system' && !x.text));
  if (!last || t.reported === last.id) return;
  t.reported = last.id;
  saveConv(t);
  const seen = new Set();
  const files = t.messages.filter((x) => x.from !== 'boss' && !x.copiedFrom).flatMap((x) => x.files || []).filter((f) => !seen.has(f.path) && seen.add(f.path)).slice(-12).map((f) => ({ ...f, conv: t.id }));
  const rep = newMsg(hub, last.from === 'system' ? 'system' : last.from, last.text, { reason: 'report', taskRef: { conv: t.id, title: t.title }, ...(last.review ? { review: last.review } : {}), files });
  broadcastConvList();
  for (const f of reportHooks) { try { f(hub, t, rep); } catch (_) {} }
}
// 主脑判断老板在主脑私聊里说的话是要改哪个事项（回复第一行【改计划】#编号）：把老板的话转进那个事项，主脑在那边重新安排
export const TAG_REPLAN = /^[ \t>*_]*【\s*改计划\s*】\s*#?\s*(\d+)[^\n]*\n?/;
export function hubRunning(hub) {
  return childrenOf(hub).filter((t) => t.kind === 'task' && (hasForegroundWork(t) || openItems(t).some((it) => !['skill', 'routine', 'inbox'].includes(it.reason)))).sort((a, b) => a.created - b.created);
}
// 主脑回复里的"【新队友】名字｜底座｜角色设定"：照底座建一位新队友，回复里换成一张卡片（去私聊）。新队友不进任何群。
export const TAG_MATE = /^[ \t>*_-]*【\s*新队友\s*】([^\n]*)\n?/gm;
export function makeMates(hub, msg) {
  if (msg.status !== 'done' || !TAG_MATE.test(msg.text || '')) return;
  TAG_MATE.lastIndex = 0;
  const made = [], miss = [];
  msg.text = msg.text.replace(TAG_MATE, (x, body) => {
    const [name, base, ...rest] = body.split(/[｜|]/).map((s) => s.trim());
    const baseId = findBase(base);
    if (!baseId) { miss.push(base || '?'); return ''; }
    try { const m = cloneMember(baseId, name, rest.join('｜')); made.push({ id: m.id, name: m.name, base: members[baseId].name, model: m.model || '' }); } catch (_) { miss.push(base); }
    return '';
  }).trim() || msg.text;
  if (made.length) msg.newMates = made;
  update(hub, msg);
  if (miss.length) sys(hub, T(`没找到底座「${miss.join('、')}」：先在"添加队友"里把它接上，再让主脑新建。`, `No base called "${miss.join(', ')}": connect it under "Add teammate" first, then ask again.`));
}
// 别的模块（提醒）也要看主脑私聊里主脑的回复：在这里登记，回复写完后按顺序调用（出错不影响别的）
export const hubHooks: Array<(hub: any, msg: any, job?: any) => void> = [];
// 任何对话里一个回合写完后（创作画布的对话框：收起【出图】行、改画布）：在这里登记
export const turnHooks: Array<(c: any, msg: any, job: any) => void> = [];
// 5.8 任务归项目：主脑回复里的【项目】行（这次派出去的活放进哪个项目，spawnTask 时用）和【归项目】行（把已有的任务挪到别的项目）。
// 两种行都从给老板看的正文里收起来
const TAG_PROJ = /^[ \t>*_-]*【\s*项目\s*】[ \t]*([^\n｜|]+?)[ \t]*$\n?/gm;
const TAG_FILE = /^[ \t>*_-]*【\s*归项目\s*】[ \t]*([^\n｜|]+?)[ \t]*[｜|][ \t]*([^\n]+?)[ \t]*$\n?/gm;
function filing(hub, msg) {
  if (!msg || msg.status !== 'done' || !/【\s*(归)?项目\s*】/.test(msg.text || '')) return;
  const moves: Array<[string, string]> = [];
  let pick = '';
  let text = String(msg.text).replace(TAG_FILE, (_x, a, b) => { moves.push([String(a).trim(), String(b).trim()]); return ''; });
  text = text.replace(TAG_PROJ, (_x, a) => { pick = String(a).trim(); return ''; });
  if (pick) msg.projectPick = pick;
  msg.text = text.trim() || msg.text;
  update(hub, msg);
  const bare = (s) => String(s || '').replace(/[「」『』"“”《》\s]/g, '');
  const tasks = [...convs.values()].filter((x) => convStore.isTaskConv(x)).sort((a, b) => b.updated - a.updated);
  for (const [name, proj] of moves.slice(0, 20)) {
    const want = bare(name);
    const t = want && (tasks.find((x) => bare(x.title) === want) || tasks.find((x) => bare(x.title).includes(want)) || tasks.find((x) => want.includes(bare(x.title)) && bare(x.title).length >= 2));
    if (!t) { sys(hub, T(`没找到叫「${name}」的任务，没有挪动。`, `No task called "${name}"; nothing was moved.`)); continue; }
    const p = convStore.projectByName(proj, true);
    convStore.setProject(t, p.id);
    sys(hub, T(`已把任务「${t.title}」放进项目「${p.name}」。`, `Moved the task "${t.title}" into the project "${p.name}".`));
  }
}
export function afterHubMain(hub, msg, job) {
  makeMates(hub, msg);
  try { filing(hub, msg); } catch (_) {}
  for (const f of hubHooks) { try { f(hub, msg, job); } catch (_) {} }
  const mt = msg.status === 'done' && (msg.text || '').match(TAG_REPLAN);
  if (!mt) return;
  const t = convs.get((job.hubTasks || [])[Number(mt[1]) - 1]);
  msg.text = msg.text.replace(TAG_REPLAN, '').trim() || msg.text;
  if (!t) { update(hub, msg); return; }
  msg.replanned = { conv: t.id, title: t.title };
  update(hub, msg);
  const boss = lastBossBefore(hub, msg);
  supplement(t, boss ? boss.text : '', boss ? copyAtts(hub, t, boss.attachments) : []);
}

// 主脑页面可能看似空闲，工作却在它派出的事项或拉起的会议里。只自动转给唯一的工作或老板明确引用的目标。
export function forwardToActiveWork(hub, text, attachments, extra?) {
  const running = [...hubRunning(hub), ...hubMeetings(hub)];
  const ref = extra?.quote;
  const target = ref ? running.find((x) => x.id === (ref.meeting || ref.task)) : running.length === 1 ? running[0] : null;
  if (!target) {
    if (ref || running.length < 2) return false;
    newMsg(hub, 'boss', text, { ...(extra || {}), attachments, reason: 'insert' });
    sys(hub, T('同时有多项工作在进行，这条补充还没有转给队友。请引用要补充的事项或会议卡片，再发送这条要求。',
      'Several tasks or meetings are active. This addition has not been forwarded. Quote the relevant task or meeting card and send the requirement there.'));
    broadcastConvList();
    return true;
  }
  const link = target.kind === 'meeting'
    ? { meetingRef: { conv: target.id, group: target.parent, title: target.title } }
    : { replanned: { conv: target.id, title: target.title } };
  newMsg(hub, 'boss', text, { ...(extra || {}), attachments, reason: 'insert', forwardedTo: target.id, ...link });
  supplement(target, text, copyAtts(hub, target, attachments), extra);
  return true;
}
// 老板在主脑私聊点"开工"：这张卡来自主脑私聊自己 → 开一个事项；来自会议 → 按会议结论开事项；来自事项（调整后的新分工）→ 在那个事项里接着派
export function hubPlanGo(hub, card) {
  const src = card.mirror ? convs.get(card.mirror.conv) : hub;
  const srcMsg = src && (card.mirror ? src.messages.find((x) => x.id === card.mirror.msg) : card);
  if (!src || !srcMsg) { sys(hub, T('找不到这份分工原来的地方了。', "Can't find where this plan came from.")); return; }
  if (src.kind === 'task') {
    setPlan(src, { status: 'approved', msg: srcMsg.id, at: Date.now() });
    const r = rt(src);
    for (const s of card.plan.steps) enqueue(src, { type: 'turn', member: s.member, reason: 'handoff', by: srcMsg.from, task: s.task });
    r.hops += card.plan.steps.length;
    if (!r.running) pump(src); else broadcastState(src);
    return;
  }
  spawnTask(hub, src, srcMsg, card.plan.steps);
}

// ---------------------------------------------------------------- 任务板上的操作：改派、取消（老板点的）

// 还没开始的一项换人做
export function reassign(c, itemId, to) {
  const r = rt(c);
  const job = r.jobs.find((q) => q.id === itemId);
  if (!job || job.type !== 'turn') return T('只能改派还没开始的活', 'Only steps that haven\'t started can be reassigned');
  if (!activeIds(c).includes(to) || !members[to] || !members[to].online) return T('这位队友这次没有参与或者不在线', 'That teammate isn\'t working on this or is offline');
  if (to === job.member) return null;
  sys(c, T(`老板把"${clip(job.title || '', 30)}"从 ${nameOf(job.member)} 改派给 ${nameOf(to)}`, `You reassigned "${clip(job.title || '', 30)}" from ${nameOf(job.member)} to ${nameOf(to)}`));
  job.reassigned = job.member;
  job.member = to;
  boardSet(c, itemId, { member: to, note: T(`原本是 ${nameOf(job.reassigned)}`, `Was ${nameOf(job.reassigned)}`) });
  return null;
}
// 取消一项：没开始的直接撤下；正在做的，结束这位队友的这次运行（其他人照常）
export function cancelItem(c, itemId) {
  const r = rt(c);
  const it = boardItem(c, itemId);
  if (!it || !['queued', 'running'].includes(it.status)) return T('这一项已经结束了', 'This step has already finished');
  const wasRunning = it.status === 'running';
  if (wasRunning && it.reason === 'discuss') { stopConv(c, T('老板取消了这次开会。', 'You cancelled the meeting.'), true); return null; }
  boardSet(c, itemId, { status: 'cancelled', end: Date.now() });
  r.jobs = r.jobs.filter((q) => q.id !== itemId);
  if (wasRunning) for (const ch of r.children) if (ch.holaMember === it.member) { if (ch.abort) ch.abort(); else killTree(ch); }
  return null;
}

