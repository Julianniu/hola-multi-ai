// Hola · 干活引擎：点名、排活、开工确认、团队工具（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import core from '../core.js';
const { EN, T, broadcast, settings } = core;
import roster from '../members.js';
const { enabledIds, isHelper, members } = roster;
import convStore from '../convs.js';
const { hasForegroundWork, activeIds, broadcastConvList, broadcastState, clip, convs, nameOf, newMsg, rt, saveConv, sys, update } = convStore;
import browser from '../browser.js';
const { setPlanAllow } = browser;
import teamTools from '../wick-team.js';
const { setTeamHandler } = teamTools;
import memberCards from '../wick-cards.js';
const { cardLine } = memberCards;
import taskBoard from '../wick-board.js';
const { board, boardReset, boardAdd, boardLog, openItems } = taskBoard;
import { decide, pendingDecision, pump } from './flow.ts';
import { dmMessage, groupMessage, hubPlanGo, liveMeeting, meetFromHub, forwardToActiveWork } from './hub.ts';

// ---------------------------------------------------------------- 点名与调度

export const ALL_WORDS = ['全员', '所有人', '大家', 'all'];
export function mentionsIn(text, selfId) {
  const found = [];
  let all = false;
  const re = /@\s*([A-Za-z0-9\u4e00-\u9fa5._-]+)/g;
  let mt;
  while ((mt = re.exec(text || ''))) {
    const w = mt[1].toLowerCase();
    if (ALL_WORDS.some((a) => w.startsWith(a))) { all = true; continue; }
    const id = enabledIds().sort((a, b) => members[b].name.length - members[a].name.length)
      .find((k) => w.startsWith(members[k].name.toLowerCase().replace(/\s+/g, '')) || w === k);
    if (id && id !== selfId && !found.includes(id)) found.push(id);
  }
  return { ids: found, all };
}

// 5.1 帮你干活（老板 2026-11-07："向 Grok Bot 靠近，用户要的是分工干活，不是多人聊天器"）：
// 聊天模式（有 kind 的对话）默认 workMode = 'do'：派活不出开工确认卡、交付不由主脑验收，谁做谁负责；
// 只有发消息、改外部数据、浏览器点击这类动作逐个问老板（不再被"方案已确认"一并放行）。
// workMode = 'confirm' 回到 4.x 的做法（开工卡 + 验收）。没有 kind 的「经典」对话一律照旧。
export const doMode = (c) => !!(c && c.kind) && settings.workMode !== 'confirm';
// 群里直接发（不 @、不开会）由谁来派活：Hola（主脑）在线就是它，哪怕它不在这个群里
export function dispatcherOf(c) {
  const pref = settings.conclusionBy;
  return (pref && members[pref] && members[pref].enabled && members[pref].online && pref) || mainBrain(c);
}

// 参与这次对话、在线的大脑（帮手不开会）
export function brainIds(c) { return activeIds(c).filter((id) => c.helpersTalk || !isHelper(id)); }
export function mainBrain(c) {
  const pref = settings.conclusionBy;
  const brains = brainIds(c);
  return (brains.includes(pref) && pref) || brains[0] || activeIds(c)[0] || null;
}

// ---------------------------------------------------------------- 排活（wick board：每一项都上任务板）

// 一项活排进队列：先记到任务板上（干什么、谁来做），front = 插到最前面（返工、顶替）
export function enqueue(c, job, front?) {
  const r = rt(c);
  if (job.type !== 'skill') { if (!job.title) job.title = titleOf(c, job); boardAdd(c, job); }
  if (front) r.jobs.unshift(job); else r.jobs.push(job);
  return job;
}
// 交活那条消息里写给这位队友的那一行（"@Codex 把三条要点做成表格" → "把三条要点做成表格"）
export function taskFor(text, id) {
  const name = members[id] ? members[id].name : id;
  const line = String(text || '').split('\n').find((l) => new RegExp('@\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(l));
  return line ? clip(line.replace(/[*#>`]/g, '').replace(/@\s*[A-Za-z0-9一-龥._-]+/g, '').replace(/^[\s\-、，,：:]+/, '').replace(/\s+/g, ' ').trim(), 60) : '';
}
export function titleOf(c, job) {
  const boss = [...c.messages].reverse().find((x) => x.from === 'boss');
  const ask = boss ? clip(String(boss.text || '').replace(/@\S+/g, '').replace(/\s+/g, ' ').trim(), 40) : '';
  switch (job.type === 'discuss' ? 'discuss' : job.reason) {
    case 'discuss': return T('开会讨论', 'Team meeting');
    case 'main': case 'mention': case 'route': return ask;
    case 'inbox': return T('整理钉钉 / 飞书里找你的消息', 'Sort messages for you from DingTalk / Feishu');
    case 'handoff': return job.task || taskFor((c.messages.filter((x) => x.from === job.by).pop() || {}).text, job.member) || T('接手队友交的活', 'Take over the handed-off work');
    case 'review': return T('验收交付', 'Review the delivery');
    case 'fix': return T('按检查结果返工', 'Fix what the check found');
    case 'decided': return T('按老板的拍板分工执行', 'Carry out your decision');
    case 'replan': return T('按老板的新要求调整', 'Adjust to your new request');
  }
  return '';
}

function recordSupplement(c, text, attachments, extra?) {
  const last = c.messages.findLast(convStore.localInstruction);
  return newMsg(c, 'boss', text, { ...(extra || {}), attachments, reason: 'insert', supplementOf: last && (last.supplementOf || last.id) });
}

// 执行中的补充作为老板消息保存，直接交给下一项排好的工作；没有下一项才安排负责人跟进。
export function supplement(c, text, attachments, extra?, target?) {
  const r = rt(c);
  const msg = recordSupplement(c, text, attachments, extra);
  broadcastConvList();
  if (r.running && ['initial', 'discuss', 'conclusion'].includes(r.phase)) return msg;
  const pending = r.jobs.some((q) => q.type === 'discuss' || (q.type === 'turn' && !['routine', 'inbox'].includes(q.reason)));
  if (!pending) {
    const active = openItems(c).find((it) => it.status === 'running');
    const delegated = c.kind === 'task' || ['review', 'fix', 'handoff'].includes(active?.reason);
    const member = target || (delegated && !doMode(c) ? mainBrain(c) : active?.member) || c.peer || mainBrain(c);
    const reason = delegated ? 'replan' : c.kind === 'dm' || active?.reason === 'mention' ? 'mention' : c.kind === 'group' ? 'route' : 'main';
    if (member) enqueue(c, { type: 'turn', member, reason, supplementFollowup: true });
  }
  if (!r.running) pump(c); else broadcastState(c);
  return msg;
}

export function onBossMessage(c, text, attachments, mode, extra?) {
  if (c.kind === 'dm') return dmMessage(c, text, attachments, extra);
  // 先找正在进行的会议：补充进同一场会，和原议题使用同一份记录。
  if (c.kind === 'group' && (liveMeeting(c) || !doMode(c) || mode === 'discuss' || mentionsIn(text, null).all)) return groupMessage(c, text, attachments, mode, extra);
  const pending = pendingDecision(c);
  const plan = pendingPlan(c);
  const { ids, all } = mentionsIn(text, null);
  const isDecision = !!(pending && text && !ids.length && !all && mode !== 'discuss');
  const isPlanChange = !!(!isDecision && plan && text && !ids.length && !all && mode !== 'discuss');
  const r = rt(c);
  const busy = hasForegroundWork(c);
  const plain = !pending && !plan && mode !== 'discuss' && !all && !ids.length;
  const quotedWork = extra?.quote?.task || extra?.quote?.meeting;
  if (c.kind === 'hub' && ((plain && !busy) || (quotedWork && mode !== 'discuss' && !all && !ids.length)) &&
      forwardToActiveWork(c, text, attachments, extra)) return;
  if (plain && busy) { supplement(c, text, attachments, extra); return; }
  if (busy && !pending && !plan) recordSupplement(c, text, attachments, extra);
  else newMsg(c, 'boss', text, { attachments, ...(extra || {}), ...(isDecision ? { reason: 'decision' } : isPlanChange ? { reason: 'planchange' } : {}) });
  if (['新对话', 'New chat', '新建', 'New'].includes(c.title) && !c.kind && text) {
    c.title = text.replace(/@\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, EN() ? 40 : 20) || T('新对话', 'New chat');
    saveConv(c);
  }
  broadcastConvList();
  if (isDecision) { decide(c, pending); return; }
  if (c.kind === 'hub' && (all || mode === 'discuss') && !ids.length) {
    if (pending) { pending.decided = 'other'; update(c, pending); }
    if (plan) { plan.plan.status = 'dropped'; update(c, plan); setPlan(c, null); }
    meetFromHub(c, { text, attachments });
    return;
  }
  if (pending) { pending.decided = 'other'; update(c, pending); }
  if (plan) { plan.plan.status = isPlanChange ? 'changed' : 'dropped'; update(c, plan); setPlan(c, null); }
  if (!ids.length && !activeIds(c).length) { sys(c, T('这次没有可以干活的队友：要么都没勾选参与，要么不在线。在输入框下方的"参与"里选几位，或者点右上角的光点看原因。', 'No teammate can take this: none are selected, or none are online. Pick some under "Working" below the input box, or click the lights at the top right to see why.')); return; }

  if (!busy) r.redos = 0;
  if (isPlanChange) {
    // 方案还没开工，老板说要改：写方案的那位按老板的意见改（改完要再派活，会再出一张开工确认）
    const writer = activeIds(c).includes(plan.from) && members[plan.from] && members[plan.from].online ? plan.from : mainBrain(c);
    if (writer) enqueue(c, { type: 'turn', member: writer, reason: 'replan', of: plan.id });
  } else if (ids.length && !all) {
    // 点了名：按 @ 的先后顺序依次来
    if (!openItems(c).length) boardReset(c, text);
    ids.forEach((id, i) => {
      if (!busy || !r.jobs.some((q) => q.type === 'turn' && q.member === id && !q.supplementFollowup))
        enqueue(c, { type: 'turn', member: id, reason: 'mention', after: ids.slice(0, i) });
    });
    if (!busy) r.hops = 0;
  } else if (all || mode === 'discuss') {
    // 老板明确发起开会
    if (!openItems(c).length) boardReset(c, text);
    enqueue(c, { type: 'discuss' });
    if (!busy) r.hops = 0;
  } else if (c.kind === 'group' && doMode(c)) {
    // 群里直接发：Hola 判断这件事归谁，交给一个负责人（自己几句话能答完就自己答）
    if (!openItems(c).length) boardReset(c, text);
    const who = dispatcherOf(c);
    if (who) enqueue(c, { type: 'turn', member: who, reason: 'route' });
    if (!busy) r.hops = 0;
  } else {
    if (!openItems(c).length) boardReset(c, text);
    enqueue(c, { type: 'turn', member: mainBrain(c), reason: 'main' });
    if (!busy) r.hops = 0;
  }
  if (!r.running) pump(c); else broadcastState(c);
}

// ---------------------------------------------------------------- 开工确认（甩手掌柜：老板只在开工前确认一次方案）
// 主脑或团队结论要 @ 队友分头干活时，先停下来出一张"分工方案 + 开工"卡（msg.plan）；老板点开工，之后全自动：
// 接力、验收退回、返工、浏览器点击都不再问。老板拍板（选了方案）就等于确认过；老板自己按顺序 @ 的是老板自己的安排。
// 方案到老板下一次开新的事为止；老板插话改了要求、或者调整后又要派新的活，算方案变了，再确认一次。
// settings.planConfirm === false：全自动，不出卡。
export function planOf(c) { return (c.board && c.board.plan) || null; }
export function setPlan(c, plan) { board(c).plan = plan; saveConv(c); broadcast({ type: 'board', conv: c.id, board: c.board }); }
export const planApproved = (c) => { const p = planOf(c); return !!(p && p.status === 'approved'); };
// 在等老板开工的那条方案（之后老板还没说过话）
export function pendingPlan(c) {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.forwardedTo) continue;
    if (m.from === 'boss') return null;
    if (m.plan) return m.plan.status === 'proposed' ? m : null;
  }
  return null;
}
// 老板点了开工 / 不做了
export function answerPlan(c, msgId, go) {
  const m = c.messages.find((x) => x.id === msgId);
  if (!m || !m.plan || m !== pendingPlan(c)) return T('这份方案已经处理过了', 'This plan has already been handled');
  m.plan.status = go ? 'approved' : 'cancelled';
  m.plan.at = Date.now();
  update(c, m);
  if (!go) { setPlan(c, null); sys(c, T('老板没有开工，这份分工先放着。', "You didn't start this plan; it's on hold.")); broadcastState(c); return null; }
  if (c.kind === 'hub') { setPlan(c, null); broadcastState(c); hubPlanGo(c, m); return null; }
  setPlan(c, { status: 'approved', msg: m.id, at: Date.now() });
  const r = rt(c);
  for (const s of m.plan.steps) enqueue(c, { type: 'turn', member: s.member, reason: 'handoff', by: m.from, task: s.task });
  r.hops = m.plan.steps.length;
  if (!r.running) pump(c); else broadcastState(c);
  return null;
}
// 方案确认之后：这个对话里队友的浏览器点击、输入不再逐个问老板（每一次都记在任务板上）
setPlanAllow((convId, who, detail) => {
  const c = convs.get(convId);
  if (!c || doMode(c) || !planApproved(c) || !rt(c).running) return false;
  boardLog(c, T(`方案已确认，自动允许：${who.name} ${detail || ''}`, `Plan approved, allowed automatically: ${who.name} ${detail || ''}`).trim());
  return true;
});

// ---------------------------------------------------------------- Hola 团队工具（wick teamMcp）：看任务板、看队友、交活
// 交活不马上派：记在这条消息上（msg.assign），这一回合结束时和回复里的 @ 一起走 queueHandoffs（开工确认、接力上限都照旧）
setTeamHandler(async (p, tool, args) => {
  const c = convs.get(p.conv);
  if (!c) return T('找不到这个对话。', 'Conversation not found.');
  if (tool === 'board') {
    const b = c.board || { items: [] };
    if (!b.items.length) return T('任务板是空的。', 'The task board is empty.');
    const st = { queued: '排队', running: '进行中', done: '完成', error: '出错', cancelled: '已取消', skipped: '跳过', stopped: '中断' };
    return `${T('这件事', 'Task')}：${b.task || ''}\n${T('方案', 'Plan')}：${b.plan ? ({ proposed: '等老板开工', approved: '已确认' }[b.plan.status] || b.plan.status) : '—'}\n` +
      b.items.map((x) => `- ${x.reason === 'discuss' ? '大家' : nameOf(x.member)}｜${x.title || x.reason}｜${st[x.status] || x.status}${x.note ? '（' + x.note + '）' : ''}`).join('\n');
  }
  if (tool === 'members') {
    return activeIds(c).map((id) => { const mm = members[id]; const card = cardLine(id); return `- ${mm.name}：${isHelper(id) ? '帮手' : '大脑'}${id === mainBrain(c) ? '（主脑）' : ''}，${mm.online ? '在线' : '不在线'}。擅长：${mm.strengths || ''}${card ? '。实际表现：' + card : ''}`; }).join('\n');
  }
  if (tool === 'assign') {
    const msg = c.messages.find((x) => x.id === p.msg);
    const { ids } = mentionsIn('@' + String(args.member || '').replace(/^@/, ''), p.member);
    const to = ids[0];
    if (!to) return T(`找不到队友"${args.member}"，用 members 看看有谁。`, `No teammate called "${args.member}". Use members to see who's here.`);
    if (!activeIds(c).includes(to)) return T(`${nameOf(to)} 这次没有参与或者不在线。`, `${nameOf(to)} isn't working on this or is offline.`);
    if (!msg || msg.status !== 'running') return T('这一回合已经结束了。', 'This turn has already ended.');
    msg.assign = [...(msg.assign || []).filter((x) => x.member !== to), { member: to, task: clip(String(args.task || '').trim(), 300) }];
    return T(`记下了：你这一回合结束后交给 ${nameOf(to)}${planApproved(c) || doMode(c) ? '' : '（还没确认方案，会先请老板开工）'}。`, `Noted: this goes to ${nameOf(to)} when your turn ends${planApproved(c) || doMode(c) ? '' : ' (after the boss approves the plan)'}.`);
  }
  return T('不认识这个工具。', 'Unknown tool.');
});

