// Hola · 干活引擎：自动顶替、干活队列（pump）、开会讨论、拍板、交付、验收、交接（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import m201 from '../core.js';
const { ATTACH_DIR, EN, MEMORY_NAME, T, broadcast, settings, wick } = m201;
import m202 from '../members.js';
const { cloneMember, enabledIds, findBase, isHelper, killTree, members } = m202;
import m203 from '../convs.js';
const { TEXT_DIR, activeIds, addProc, childrenOf, clearDraft, broadcastConvList, broadcastState, clip, convDir, convSummary, convertOffice, convs, createConv, ensureAllGroup, ensureHub, fileInfo, listFiles, memTemplate, nameOf, newMsg, readMemory, rt, saveConv, sys, update, imageNoteRel, textVersionRel } = m203;
import m204 from '../library.js';
const { attachFromLibrary } = m204;
import m205 from '../browser.js';
const { revokeConv, setPlanAllow } = m205;
import m206 from '../mcp.js';
const { revokeMcpConv } = m206;
import m207 from '../wick-cards.js';
const { recordTurn, recordKind, recordReview, recordCheck } = m207;
import m208 from '../wick-env.js';
const { learnFromTurn } = m208;
import m209 from '../wick-team.js';
const { setTeamHandler, revokeTeamConv } = m209;
import m210 from '../wick-cards.js';
const { cardLine } = m210;
import m211 from '../wick-board.js';
const { board, boardReset, boardAdd, boardItem, boardSet, boardLog, openItems } = m211;
import m212 from '../run.js';
const { runMember } = m212;
import m213 from '../skills.js';
const { broadcastSkills, listSkills, noteSkillUse, parseSkill, syncSkillsTo, writeSkill } = m213;
import m214 from '../prompts.js';
const { TAG_NEED, TAG_STANCE, TAG_REVIEW, agentPrompt, extractOptions, fullPromptMeta, loginHint, msgLine, promptParts, sessionPrompt, transcript, describePrompt } = m214;
import wickSession from '../wick-session.js';
import m215 from '../wick-trace.js';
const { traceStart, traceEnd } = m215;
import m216 from '../wick-verify.js';
const { checkDelivery } = m216;
import m217 from '../tools.js';
const { canAct } = m217;
import m218 from '../wick-api.js';
const { overBudget } = m218;
import { brainIds, doMode, enqueue, mainBrain, mentionsIn, planApproved, planOf, setPlan, taskFor } from './dispatch.ts';
import { afterConclusion, afterHubMain, dispatch, hubRunning, lastBossBefore, meetFromHub, reportTask, syncDecided, turnHooks } from './hub.ts';
import { distillSkill, memoryOn, needsMemory, noteBot, scheduleMemory, updateMemory } from './memory.ts';
import { agentTurn } from './turn.ts';

// ---------------------------------------------------------------- 自动顶替（wick substitute）
// 额度用完、登录失效、掉线：这一项换一位同角色（大脑换大脑、帮手换帮手）在线的队友顶上，每项最多换一次，群里说一声。
// 老板点名的活也会顶替，但会写明"原本点的是谁"。内容出错（答错、工具报错）不顶替。
export const OUT_OF_SERVICE = /usage limit|rate.?limit(ed)?\b|quota|insufficient (balance|credit|funds|quota)|余额不足|额度(用完|不足|已用尽)|credit balance|billing|limit (reached|exceeded)|\b(401|402|403|429)\b|unauthori[sz]ed|not logged in|please (run )?\/?log ?in|login required|log in again|登录(已)?(过期|失效)|请(重新)?登录|token (has )?expired|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|没找到 .* 命令|Can't find the .* command/i;
export function substitute(c, m, job, why) {
  if (!wick('substitute') || job.subFor || job.type !== 'turn' || ['initial', 'discuss', 'conclusion'].includes(job.reason)) return null;
  const tried = [m.id, ...(job.tried || [])];
  const ok = activeIds(c).filter((id) => !tried.includes(id) && members[id] && members[id].online && (members[id].type !== 'api' || canAct(members[id]) || !['handoff', 'fix'].includes(job.reason)));
  const same = ok.filter((id) => isHelper(id) === isHelper(m.id));
  const pick = (same.length ? same : ok)[0];
  if (!pick) return null;
  sys(c, T(`${m.name} ${why === 'offline' ? '现在不在线' : '额度用完或登录失效了'}，${job.reason === 'mention' ? '老板点名给 Ta 的' : '这一项'}活改由 ${nameOf(pick)} 顶上。`,
    `${m.name} ${why === 'offline' ? 'is offline' : 'is out of quota or logged out'}; ${nameOf(pick)} takes over ${job.reason === 'mention' ? 'the work you assigned to them' : 'this step'}.`));
  const { id: _id, ...rest } = job;
  return { ...rest, member: pick, subFor: m.id, tried };
}

export async function pump(c) {
  const r = rt(c);
  if (r.running) return;
  const myGen = r.gen;
  r.running = true;
  broadcastState(c);
  broadcastConvList();
  while (myGen === r.gen) {
    while (r.jobs.length && myGen === r.gen) {
      const job = r.jobs.shift();
      const item = job.id ? boardItem(c, job.id) : null;
      if (item && item.status === 'cancelled') continue;
      if (job.type === 'discuss') {
        boardSet(c, job.id, { status: 'running', start: Date.now() });
        await runDiscussion(c, myGen, job);
        boardSet(c, job.id, { status: myGen === r.gen ? 'done' : 'stopped', end: Date.now() });
        continue;
      }
      if (job.type === 'skill') { await distillSkill(c, myGen, job); continue; }
      const m = members[job.member];
      if (!m || !m.online) {
        const sub = m && substitute(c, m, job, 'offline');
        boardSet(c, job.id, { status: 'skipped', end: Date.now(), note: sub ? T(`换 ${nameOf(sub.member)} 顶上`, `${nameOf(sub.member)} takes over`) : '' });
        if (sub) { enqueue(c, sub, true); continue; }
        sys(c, T(`${m ? m.name : job.member} 不在线，跳过。`, `${m ? m.name : job.member} is offline, skipped.`));
        continue;
      }
      r.phase = job.reason;
      if (c.kind === 'hub' && job.reason === 'main') {
        job.hubTasks = hubRunning(c).map((t) => t.id);
        // 老板这条消息引用了一件事项（哪怕已经交付，5.7.4）：也列进去，他要改就能转回那件事里
        const qb = lastBossBefore(c, null), qt = qb && qb.quote && qb.quote.task;
        if (qt && m203.convs.get(qt)) { job.quotedTask = qt; if (!job.hubTasks.includes(qt)) job.hubTasks.push(qt); }
      }
      boardSet(c, job.id, { status: 'running', start: Date.now() });
      const before = listFiles(c);
      const msg = await agentTurn(c, m, job, myGen);
      if (myGen !== r.gen) return;
      if (!msg) { boardSet(c, job.id, { status: 'stopped', end: Date.now() }); continue; }
      const cancelled = item && boardItem(c, job.id).status === 'cancelled';
      if (cancelled) { msg.status = 'stopped'; if (!msg.text) msg.text = T('（老板取消了这一项）', '(You cancelled this step)'); update(c, msg); }
      else boardSet(c, job.id, { status: msg.status === 'done' ? 'done' : 'error', msg: msg.id, end: Date.now() });
      attachFiles(c, before, [msg]);
      if (cancelled) continue;
      if (WORK_TURNS.has(job.reason)) recordKind(m, msg);
      // 额度用完 / 登录失效：换人顶上，这一项重新做
      if (msg.status === 'error' && OUT_OF_SERVICE.test(msg.errRaw || '')) {
        const sub = substitute(c, m, job, 'quota');
        if (sub) { boardSet(c, job.id, { note: T(`换 ${nameOf(sub.member)} 顶上`, `${nameOf(sub.member)} takes over`) }); enqueue(c, sub, true); continue; }
      }
      noteBot(c, m, msg, job);
      for (const f of turnHooks) { try { f(c, msg, job); } catch (_) {} }
      if (c.kind === 'hub' && (job.reason === 'main' || job.reason === 'inbox')) afterHubMain(c, msg, job);
      const fix = verifyTurn(c, m, msg, job);
      afterReview(c, msg);
      queueHandoffs(c, m, msg);
      // 交的文件有硬伤：先让本人返工一次，返工完再交给主脑验收（验收时两条都算交付）
      if (fix) { enqueue(c, fix, true); continue; }
      noteDelivery(c, m, msg, job.orig || job, job.orig ? job.of : null);
    }
    if (myGen !== r.gen) return;
    if (!wick('memQuiet') && memoryOn(c) && needsMemory(c)) await updateMemory(c, myGen);
    if (!r.jobs.length) break;
  }
  if (myGen !== r.gen) return;
  r.running = false;
  r.phase = '';
  if (c.kind === 'task') reportTask(c);
  scheduleMemory(c);
  broadcastState(c);
  broadcastConvList();
}

export async function parallelRound(c, ids, turnFor, myGen) {
  const before = listFiles(c);
  const msgs = (await Promise.all(ids.map((id) => agentTurn(c, members[id], turnFor(id), myGen)))).filter(Boolean);
  if (myGen === rt(c).gen) attachFiles(c, before, msgs);
  return msgs;
}

export async function runDiscussion(c, myGen, job: any = {}) {
  const r = rt(c);
  let ids = brainIds(c);
  const base = job.escalate ? c.messages.find((m) => m.id === job.escalate && m.status === 'done') : null;
  if (base) ids = ids.filter((id) => id !== base.from);
  if (!ids.length || ids.length + (base ? 1 : 0) < 2) {
    sys(c, T(`这次只有 ${(base ? [base.from] : ids).map(nameOf).join('、') || '0'} 位大脑在线，开不成会。在输入框下方的"参与"里多选几位大脑，或者到"队友"里把帮手改成大脑。`,
      `Only ${(base ? [base.from] : ids).map(nameOf).join(', ') || 'no'} brain is available, so there's no meeting. Pick more brains under "Working" below the input box, or turn a helper into a brain under Teammates.`));
    return;
  }
  const flow = crypto.randomBytes(3).toString('hex');

  r.phase = 'initial';
  broadcastState(c);
  const first = await parallelRound(c, ids, () => ({ reason: 'initial', flow, round: 0, hide: base ? [base.id] : [], ...(job.interrupted ? { interrupted: true } : {}) }), myGen);
  if (myGen !== r.gen) return;
  const ok = (base ? [base] : []).concat(first.filter((m) => m.status === 'done'));
  if (ok.length < 2) return; // 只有一个人能答，就不讨论了

  ids = ok.map((m) => m.from);
  // 老板发起的会，至少讨论一轮（不再由队友自己决定开不开）
  const maxRounds = Math.max(1, Math.min(6, Number(settings.maxDiscussRounds) || 3));
  let consensus = false;
  let rounds = 0;
  for (let k = 1; k <= maxRounds; k++) {
    sys(c, k === 1 ? T('有值得讨论的地方，进入内部讨论 · 第 1 轮', 'Worth discussing: internal discussion · round 1') : T(`还有分歧，继续讨论 · 第 ${k} 轮`, `Still disagreeing: discussion · round ${k}`), { divider: true });
    r.phase = 'discuss';
    broadcastState(c);
    const msgs = await parallelRound(c, ids, () => ({ reason: 'discuss', flow, round: k }), myGen);
    if (myGen !== r.gen) return;
    rounds = k;
    const done = msgs.filter((m) => m.status === 'done');
    if (!done.length) return;
    if (done.every((m) => m.stance !== 'object')) { consensus = true; break; }
  }

  const pref = settings.conclusionBy;
  const writer = (ids.includes(pref) && pref) || ids[0];
  sys(c, consensus ? T(`达成共识，由 ${nameOf(writer)} 整理团队结论`, `Consensus reached, ${nameOf(writer)} writes the team conclusion`) : T(`讨论 ${rounds} 轮仍有分歧，由 ${nameOf(writer)} 整理结论并写明分歧`, `Still split after ${rounds} rounds, ${nameOf(writer)} writes the conclusion and notes the disagreement`), { divider: true });
  r.phase = 'conclusion';
  broadcastState(c);
  const before = listFiles(c);
  const msg = await agentTurn(c, members[writer], { reason: 'conclusion', flow, consensus, rounds }, myGen);
  if (!msg || myGen !== r.gen) return;
  attachFiles(c, before, [msg]);
  if (consensus) { queueHandoffs(c, members[writer], msg); afterConclusion(c, msg); return; }
  // 没谈拢：先停下等老板拍板，哪怕结论里 @ 了人也不派活
  if (msg.status !== 'done') return;
  msg.awaitDecision = true;
  update(c, msg);
  afterConclusion(c, msg);
}

// 等老板拍板的那条结论（之后老板还没说过话）
export function pendingDecision(c) {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.from === 'boss') return null;
    if (m.reason === 'conclusion') return m.awaitDecision && !m.decided ? m : null;
  }
  return null;
}

// 老板拍板：记下决定，交给写结论的那位按决定分工
export function decide(c, concl, key?) {
  concl.decided = key || 'custom';
  update(c, concl);
  broadcastState(c);
  if (concl.mirror) {
    const src = convs.get(concl.mirror.conv);
    const sm = src && src.messages.find((x) => x.id === concl.mirror.msg);
    if (!src || !sm || sm !== pendingDecision(src)) return;
    const boss = [...c.messages].reverse().find((x) => x.from === 'boss');
    newMsg(src, 'boss', boss ? boss.text : '', { reason: 'decision' });
    decide(src, sm, key);
    return;
  }
  syncDecided(c, concl, key);
  const writer = members[concl.from] && members[concl.from].online && activeIds(c).includes(concl.from) ? concl.from : activeIds(c)[0];
  if (!writer) { sys(c, T('现在没有在线的队友可以执行。', 'No teammate is online to carry this out.')); return; }
  const r = rt(c);
  setPlan(c, { status: 'approved', msg: concl.id, at: Date.now(), decided: true }); // 老板拍板 = 确认了方案
  enqueue(c, { type: 'turn', member: writer, reason: 'decided' });
  r.hops = 0;
  if (!r.running) pump(c); else broadcastState(c);
}

// 老板在主脑的回答下面点"让大家讨论一下"：其他大脑先独立作答（看不到主脑那一版），再一起讨论
export function escalate(c, msgId) {
  const r = rt(c);
  const base = c.messages.find((m) => m.id === msgId);
  if (!base || base.reason !== 'main' || base.status !== 'done') return T('只能把主脑的回答拿去讨论', "Only the main brain's answer can be taken to a meeting");
  // 正在开会时不再开第二个；只是在整理记忆、干活、验收时，排在后面，做完自动开始
  if (r.running && ['initial', 'discuss', 'conclusion'].includes(r.phase)) return T('等这一轮讨论结束再开会', 'Wait until the current discussion ends');
  if (r.jobs.some((q) => q.type === 'discuss')) return T('已经排好队，马上开会', 'A meeting is already queued');
  if (base.escalated) return T('这条回答已经讨论过了', 'This answer has already been discussed');
  if (c.kind === 'hub') {
    base.escalated = true;
    if (base.plan && base.plan.status === 'proposed') { base.plan.status = 'dropped'; if (planOf(c) && planOf(c).msg === base.id) setPlan(c, null); }
    update(c, base);
    const boss = lastBossBefore(c, base);
    meetFromHub(c, { text: boss ? boss.text : base.text, attachments: boss ? boss.attachments : [], base });
    return null;
  }
  base.escalated = true;
  // 这条回答下面还挂着没开工的分工方案：改成开会了，方案作废
  if (base.plan && base.plan.status === 'proposed') { base.plan.status = 'dropped'; if (planOf(c) && planOf(c).msg === base.id) setPlan(c, null); }
  update(c, base);
  sys(c, T(`老板请大家讨论一下 ${nameOf(base.from)} 的回答`, `You asked the team to discuss ${nameOf(base.from)}'s answer`), { divider: true });
  enqueue(c, { type: 'discuss', escalate: base.id });
  r.hops = 0;
  r.redos = 0;
  pump(c);
  return null;
}

// 队友交给别人的活做完了：记下来，这一批都做完后由主脑统一验收
export function noteDelivery(c, m, msg, job, prev) {
  const r = rt(c);
  if (job.reason !== 'handoff' || msg.status !== 'done') return;
  if (doMode(c)) return; // 5.1：谁做谁负责，不再统一验收
  const main = mainBrain(c);
  if (!main || m.id === main) return;
  // 交付的人顺手 @ 了主脑（"请验收"）：不当普通接力，统一走下面的验收
  const folded = r.jobs.filter((q) => q.type === 'turn' && q.reason === 'handoff' && q.member === main && q.by === m.id);
  r.jobs = r.jobs.filter((q) => !folded.includes(q));
  // 任务板上也去掉这一项（并进下面的验收了）
  if (folded.length && c.board) { c.board.items = c.board.items.filter((x) => !folded.some((q) => q.id === x.id)); saveConv(c); broadcast({ type: 'board', conv: c.id, board: c.board }); }
  // 老板中途插话、主脑正要按新要求调整：这份交付由主脑调整时一起看，不再单独验收
  if (r.jobs.some((q) => q.reason === 'replan')) { r.toReview = []; return; }
  (r.toReview = r.toReview || []).push(...(prev ? [prev] : []), msg.id);
  if (r.jobs.some((q) => q.type === 'turn' && q.reason === 'handoff')) return;
  const of = r.toReview.splice(0);
  if (settings.conclusionBy !== main) sys(c, T(`主脑 ${nameOf(settings.conclusionBy)} 这次不在，由 ${nameOf(main)} 代为验收。`, `The main brain ${nameOf(settings.conclusionBy)} isn't available, so ${nameOf(main)} reviews this time.`));
  enqueue(c, { type: 'turn', member: main, reason: 'review', of });
}
// 验收结果：退回超过 2 次就先停下，请老板看一眼（免得来回返工没完没了）
export const MAX_REDOS = 2;
export function afterReview(c, msg) {
  const r = rt(c);
  if (msg.reason !== 'review') return;
  const delivered = c.messages.filter((x) => (msg.reviewOf || []).includes(x.id));
  recordReview(msg, delivered);
  // 技能候选（第 4 阶段·自动沉淀）：做出了文件、验收通过的活，在验收消息下面给一个"存为技能"
  if (wick('skillHints') && ['pass', 'fixed'].includes(msg.review) && delivered.some((d) => (d.files || []).length)) { msg.skillHint = true; update(c, msg); }
  if (msg.review !== 'redo') { r.redos = 0; return; }
  r.redos = (r.redos || 0) + 1;
  if (r.redos > MAX_REDOS) {
    msg.reviewStop = true;
    update(c, msg);
    sys(c, T(`已经退回重做 ${MAX_REDOS} 次了，先停一下，请老板看看怎么处理。`, `Work has been sent back ${MAX_REDOS} times. Pausing so you can decide what to do.`));
  }
}

// 交付前检查（wick verify）：干活的回合交了文件，Hola 先打开看一遍（lib/wick-verify.js）。
// 结果记在 msg.check（主脑验收时能看到）；有硬伤（打不开、没写完、PPT 溢出、说做好了却没有文件……）就让本人马上返工一次。
// 返工和验收退回共用一个次数上限，花费超了预算就不返工。
export const WORK_TURNS = new Set(['main', 'mention', 'handoff', 'decided', 'review', 'fix', 'replan', 'route']);
export function verifyTurn(c, m, msg, job) {
  if (!wick('verify') || msg.status !== 'done' || !WORK_TURNS.has(job.reason)) return null;
  let problems;
  const boss = [...c.messages].reverse().find((x) => x.from === 'boss');
  try { problems = checkDelivery(convDir(c), (msg.files || []).map((f) => f.path), msg.text, [...listFiles(c).keys()], boss ? boss.text : ''); } catch (_) { return null; }
  if (!problems.length) return null;
  msg.check = problems;
  update(c, msg);
  const errors = problems.filter((p) => p.level === 'error');
  recordCheck(m, errors.length > 0);
  // API 队友的 readOnly 另有用处（记忆行），能不能写文件看 canAct
  if (!errors.length || job.reason === 'fix' || (m.type === 'api' ? !canAct(m) : m.readOnly) || overBudget(c)) return null;
  const r = rt(c);
  if ((r.redos || 0) >= MAX_REDOS) return null;
  r.redos = (r.redos || 0) + 1;
  addProc(c, msg, 'log', T(`交付前检查发现问题，请 ${m.name} 返工一次：`, `The delivery check found problems; ${m.name} will fix them once: `) + errors.map((p) => p.msg).join('；'));
  return { type: 'turn', member: m.id, reason: 'fix', problems: errors, of: msg.id, orig: job, by: job.by };
}

export function attachFiles(c, before, msgs) {
  const changed = [...listFiles(c).entries()]
    .filter(([f, sig]) => before.get(f) !== sig && f !== MEMORY_NAME && !f.startsWith(ATTACH_DIR + '/') && !f.startsWith(TEXT_DIR + '/'))
    .map(([f]) => f);
  for (const f of changed) convertOffice(c, f);
  if (!changed.length || !msgs.length) return;
  const left = new Set(changed);
  for (const msg of msgs) {
    const mine = msgs.length === 1 ? changed : changed.filter((f) => (msg.captured || []).includes(f) || (msg.text || '').includes(path.basename(f)));
    if (!mine.length) continue;
    msg.files = mine.map((f) => fileInfo(c, f)).slice(0, 30);
    mine.forEach((f) => left.delete(f));
    update(c, msg);
  }
  if (left.size) sys(c, T(`这一轮新增或修改了：${[...left].slice(0, 12).join('、')}`, `Added or changed this round: ${[...left].slice(0, 12).join(', ')}`));
}

export function queueHandoffs(c, m, msg) {
  const r = rt(c);
  if (msg.status !== 'done' || msg.reviewStop || c.kind === 'dm') return;
  const { ids: said } = mentionsIn(msg.text, m.id);
  // 回复里的 @，加上用团队工具交出去的活（msg.assign）
  const assigned = (msg.assign || []).filter((a) => a.member !== m.id);
  const ids = [...new Set([...said, ...assigned.map((a) => a.member)])];
  const taskOf = (id) => ((assigned.find((a) => a.member === id) || {}).task) || taskFor(msg.text, id);
  const act = activeIds(c);
  const go = [];
  for (const id of ids) {
    if (r.jobs.some((q) => q.type === 'turn' && q.member === id)) continue;
    if (!act.includes(id)) { sys(c, T(`${nameOf(id)} 这次没有参与（或不在线），${nameOf(m.id)} 交给 Ta 的活没有派出去。需要的话，老板可以直接 @ Ta。`, `${nameOf(id)} isn't working on this (or is offline), so ${nameOf(m.id)}'s hand-off wasn't sent. @ them directly if you want them in.`)); continue; }
    go.push(id);
  }
  if (!go.length) return;
  // 聊天模式：主脑私聊、会议里派活 → 开事项；事项里调整后的新分工 → 开工卡放到主脑私聊
  if (c.kind === 'hub' || c.kind === 'meeting' || (c.kind === 'task' && !doMode(c) && settings.planConfirm !== false && !planApproved(c))) return dispatch(c, m, msg, go, taskOf);
  // 还没确认过方案：先出开工确认卡，老板点开工再派（answerPlan）
  if (!doMode(c) && settings.planConfirm !== false && !planApproved(c)) {
    msg.plan = { status: 'proposed', steps: go.map((id) => ({ member: id, task: taskOf(id) })) };
    update(c, msg);
    setPlan(c, { status: 'proposed', msg: msg.id, at: Date.now() });
    return;
  }
  for (const id of go) {
    if (r.hops >= settings.maxAutoTurns) {
      sys(c, T(`队友之间已经自动接力 ${settings.maxAutoTurns} 次了，先停一下，等老板看一眼再继续。`, `Teammates have handed off ${settings.maxAutoTurns} times in a row. Pausing here so you can take a look.`));
      for (const q of r.jobs.filter((q) => q.reason === 'handoff')) boardSet(c, q.id, { status: 'cancelled', note: T('接力次数到上限', 'Hand-off limit reached') });
      r.jobs = r.jobs.filter((q) => q.reason !== 'handoff');
      break;
    }
    r.hops++;
    enqueue(c, { type: 'turn', member: id, reason: 'handoff', by: m.id, task: taskOf(id) });
  }
}

