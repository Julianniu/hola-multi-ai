// Hola · 干活引擎：图片说明、一位队友的一轮（agentTurn）、叫停（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import m201 from '../core.js';
const { ATTACH_DIR, EN, MEMORY_NAME, T, broadcast, settings, wick } = m201;
import m202 from '../members.js';
const { cloneMember, enabledIds, findBase, isHelper, killTree, members } = m202;
import recall from '../recall.js';
import m203 from '../convs.js';
const { TEXT_DIR, activeIds, addProc, childrenOf, clearDraft, broadcastConvList, broadcastState, clip, convDir, convSummary, convertOffice, convs, createConv, ensureAllGroup, ensureHub, fileInfo, listFiles, memTemplate, nameOf, newMsg, readMemory, rt, saveConv, sys, update, imageNoteRel, textVersionRel } = m203;
import m204 from '../library.js';
const { attachFromLibrary } = m204;
import officeCli from '../office-cli.js';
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
import { extractTags } from './memory.ts';

// ---------------------------------------------------------------- 图片说明（给看不到图片的队友）
// 能不能看图：三家命令行都能看；API 队友要在设置里打开"能看图片"
export const canSeeImages = (m) => (m.type === 'api' ? !!(m.api || {}).vision : ['claude-stream', 'codex-json', 'agy-json', 'codebuddy-stream'].includes(m.parser));
// 谁来看图写说明：优先 Gemini，其次 Claude、Codex，再其次任何能看图、在线的队友
export function imageDescribers() {
  const ok = (id) => members[id] && members[id].enabled && members[id].online && canSeeImages(members[id]);
  return [...new Set([...['gemini', 'claude', 'codex'].filter(ok), ...enabledIds().filter(ok)])];
}
export const imageDescriber = () => imageDescribers()[0] || null;
// 同一张图只写一次：好几个看不到图的队友同时要，就等同一份
export async function ensureImageNotes(c, rels, myGen) {
  const r = rt(c);
  if (!r.describing) r.describing = new Map();
  for (const rel of rels.slice(0, 4)) {
    if (textVersionRel(c, rel)) continue;
    if (!r.describing.has(rel)) r.describing.set(rel, describeImage(c, rel, myGen).finally(() => r.describing.delete(rel)));
    await r.describing.get(rel);
    if (myGen !== r.gen) return;
  }
}
// 第一位没看成就换下一位（2026-11-08：Gemini 因为地区限制失败，以前就不再找 Claude，看不到图的 DeepSeek 只能说"看不到"），最多试三位
export async function describeImage(c, rel, myGen) {
  const r = rt(c);
  for (const id of imageDescribers().slice(0, 3)) {
    if (await describeOnce(c, rel, myGen, members[id])) return;
    if (myGen !== r.gen) return;
  }
  // 没有能看图的队友在线，或者都没看成：就照旧告诉 API 队友"看不到"
}
async function describeOnce(c, rel, myGen, m): Promise<boolean> {
  const r = rt(c);
  const msg = newMsg(c, m.id, '', { status: 'running', startedAt: Date.now(), reason: 'describe', file: rel });
  r.working.add(m.id);
  broadcastState(c);
  const res = await runMember(c, m, describePrompt(rel), msg, [path.join(convDir(c), rel)]);
  if (myGen !== r.gen) return false;
  r.working.delete(m.id);
  msg.endedAt = Date.now();
  const text = String(res.text || '').trim();
  const ok = res.code === 0 && text.length > 10;
  if (ok) {
    fs.mkdirSync(path.join(convDir(c), TEXT_DIR), { recursive: true });
    fs.writeFileSync(path.join(convDir(c), imageNoteRel(rel)), `# 图片说明：${path.basename(rel)}\n\n（${m.name} 看图后写的，给看不到图片的队友参考）\n\n${text}\n`);
    msg.text = path.basename(rel);
    msg.status = 'done';
  } else {
    msg.text = T('没能写出图片说明', "Couldn't describe the image") + (res.err ? '\n' + clip(res.err, 300) : '');
    msg.status = 'error';
  }
  update(c, msg);
  broadcastState(c);
  return ok;
}

export async function agentTurn(c, m, turn, myGen) {
  const r = rt(c);
  // 看不到图片的 API 队友：先请能看图的队友把老板这次发的图片写成说明
  if (m.type === 'api' && !canSeeImages(m)) {
    const lb = [...c.messages].reverse().find((x) => x.from === 'boss');
    const rels = ((lb && lb.attachments) || []).filter((a) => a.image).map((a) => a.path);
    if (rels.length) { await ensureImageNotes(c, rels, myGen); if (myGen !== r.gen) return null; }
  }
  // 长期记忆（本机小模型）：先按老板这次说的话找出这个对话较早的相关记录，附在这一轮的说明后面（不存进任务板）
  if (recall.ready()) {
    const text = await recall.forTurn(c, turn, nameOf).catch(() => '');
    Object.defineProperty(turn, 'recallText', { value: text, writable: true, configurable: true, enumerable: false });
    if (myGen !== r.gen) return null;
  }
  const msg = newMsg(c, m.id, '', { status: 'running', startedAt: Date.now(), reason: turn.reason, by: turn.by || null, round: turn.round, flow: turn.flow || null, consensus: turn.consensus, ...(turn.escalated ? { escalated: true } : {}) });
  if (turn.id) boardSet(c, turn.id, { msg: msg.id });
  r.working.add(m.id);
  broadcastState(c);
  const lastBoss = [...c.messages].reverse().find((x) => x.from === 'boss');
  const images = (lastBoss && lastBoss.attachments || []).filter((a) => a.image).map((a) => path.join(convDir(c), a.path));
  if (m.type !== 'api') syncSkillsTo(c);
  // 长会话（wick sessions）：能续接就只送新消息；不能就送完整提示词并开一个新会话。
  // 开会的三个阶段（独立作答、内部讨论、团队结论）不用长会话，照旧每次送完整提示词：
  // A/B（2026-10-23，全 API 团队）里开会用长会话讨论轮数变多、评审分下降，老板定过讨论质量不能拿来换速度。
  // 没送过的讨论消息，下一次干活续接时会作为"新消息"补上。
  const discussing = ['initial', 'discuss', 'conclusion'].includes(turn.reason);
  let sess = discussing ? null : wickSession.current(c, m);
  let pr: any = sess ? sessionPrompt(c, m, turn, sess) : null;
  if (!pr) { sess = discussing ? null : wickSession.fresh(c, m); pr = sess ? { text: agentPrompt(c, m, turn), ...fullPromptMeta(c, m, turn) } : { text: agentPrompt(c, m, turn) }; }
  msg.promptChars = pr.text.length; // 记下提示词有多长（评测和排查用）
  if (sess) msg.resumed = !sess.fresh;
  traceStart(c, msg, m, { resumed: !!msg.resumed, promptChars: pr.text.length, prompt: pr.text, images: images.map((p) => path.basename(p)) });
  // 最后一个参数：API 队友的接口不支持工具时，用它重新拼一份"只动脑"的提示词
  // API 队友干活时：固定说明单独作为系统消息发（开会的三个阶段照旧，一个字不动）
  const sysHead = m.type === 'api' && !discussing && wick('apiSystem') ? promptParts(c, m, turn).header : '';
  let res = await runMember(c, m, pr.text, msg, images, () => agentPrompt(c, m, turn), sess, sysHead);
  // 续接失败（会话丢了、命令行不认）：丢掉这个会话，送完整提示词重来一次
  if (sess && !sess.fresh && !res.text && myGen === r.gen) {
    addProc(c, msg, 'log', T('接着上次的会话没成功，换成完整的提示词重来一次。', "Couldn't resume the previous session; starting over with the full prompt."));
    wickSession.drop(c, m);
    sess = wickSession.fresh(c, m);
    pr = { text: agentPrompt(c, m, turn), ...fullPromptMeta(c, m, turn) };
    msg.promptChars = pr.text.length;
    msg.resumed = false;
    res = await runMember(c, m, pr.text, msg, images, () => agentPrompt(c, m, turn), sess, sysHead);
  }
  clearDraft(msg);
  if (myGen !== r.gen) { if (sess && wickSession.current(c, m) === sess) wickSession.drop(c, m); return null; }
  r.working.delete(m.id);
  if (sess) { if (res.text) wickSession.commit(c, m, sess, { sid: res.sessionId, sent: [...(pr.sent || []), msg.id], hashes: pr.hashes, ctx: msg.ctx }); else wickSession.drop(c, m); }
  msg.endedAt = Date.now();
  if (res.text) {
    const tags = extractTags(res.text);
    let text = noteSkillUse(tags.text, msg);
    // 漏写了该写的标签：只记下来（评测统计用），处理方式不变
    const missing = (tag) => { msg.tagMissing = tag; };
    if (turn.reason === 'initial') { msg.needDiscuss = tags.need === true; if (tags.need === null) missing('need'); }
    if (turn.reason === 'discuss') { msg.stance = tags.stance || 'agree'; if (!tags.stance) missing('stance'); }
    if (turn.reason === 'review') {
      const rv = text.match(TAG_REVIEW);
      msg.review = rv ? { 通过: 'pass', 已修改: 'fixed', 退回: 'redo' }[rv[1]] : 'pass';
      msg.reviewOf = turn.of || [];
      if (rv) text = text.replace(TAG_REVIEW, '').replace(/^[\s，,。:：]+/, '') || text;
      else missing('review');
    }
    if (turn.reason === 'conclusion' && !turn.consensus) { const o = extractOptions(text); text = o.text || text; msg.options = o.options; if (o.options.length < 2) missing('options'); }
    if (m.readOnly) {
      const mem = text.match(/(^|\n)\s*记忆[:：]\s*(.+)\s*$/);
      if (mem) {
        try { fs.appendFileSync(path.join(convDir(c), MEMORY_NAME), `- ${mem[2].trim()}（${m.name}）\n`); } catch (_) {}
        addProc(c, msg, 'tool', '记入对话记忆：' + mem[2].trim());
        text = text.slice(0, mem.index).trim() || text;
      }
    }
    msg.text = text;
    msg.status = res.code === 0 ? 'done' : 'error';
  } else {
    msg.status = 'error';
    msg.text = T('没能完成，出错了。', "Couldn't finish, something went wrong.") + (res.err ? T('\n\n错误信息：\n', '\n\nError:\n') + clip(res.err, 800) : '') +
      loginHint(m);
  }
  // 程序自己报的原始错误（自动顶替只看这个：给老板的说明里有"登录过期、额度用完"这类提示，不能拿来判断）
  if (msg.status === 'error') msg.errRaw = clip(res.err || '', 600);
  recordTurn(m, msg);
  learnFromTurn(msg);
  traceEnd(c, msg, { text: msg.text, err: res.err || '', sessionId: res.sessionId || '', ms: msg.endedAt - msg.startedAt });
  update(c, msg);
  broadcastState(c);
  return msg;
}

// boss = 老板自己叫停：任务板上排着的、做到一半的都标成"已停"，重启后不再接着做（退出 Hola 时不算，那种重启后要续做）
export function stopConv(c, note?, boss?) {
  if (c.kind === 'hub' || c.kind === 'group') for (const x of childrenOf(c)) if (x.rt && (x.rt.running || x.rt.jobs.length)) stopConv(x, note, boss);
  const r = rt(c);
  for (const id of r.working) if (members[id]) wickSession.drop(c, members[id]);
  r.gen++;
  r.jobs = [];
  r.toReview = [];
  for (const ch of r.children) { if (ch.abort) ch.abort(); else killTree(ch); }
  r.children.clear();
  revokeConv(c.id);
  revokeMcpConv(c.id);
  officeCli.revokeCliConv(c.id);
  revokeTeamConv(c.id);
  r.working.clear();
  r.running = false;
  r.phase = '';
  for (const m of c.messages) if (m.status === 'running') { m.status = 'stopped'; m.endedAt = Date.now(); if (m.reason !== 'memory' && !m.text) m.text = '（被老板叫停）'; clearDraft(m); update(c, m); }
  if (boss && c.board) for (const it of c.board.items) if (it.status === 'queued' || it.status === 'running') boardSet(c, it.id, { status: 'stopped', note: T('老板叫停', 'Stopped by you') });
  if (note) sys(c, note);
  broadcastState(c);
  broadcastConvList();
}

// 6.0 老板插嘴打断当前思考/回答：立即停掉本对话正在跑的 AI 回合（不牵连 hub 里无关的在办事项），马上切到老板的新指令
export function interruptConv(c) {
  const r = rt(c);
  const wasPhase = r.phase || '';
  const hadForeground = c.messages.some((m) => m.status === 'running' && m.reason !== 'memory') || r.jobs.length > 0 || (r.running && r.phase !== 'memory');
  if (!hadForeground && !r.running) return { interrupted: false, wasPhase: '' };
  for (const id of r.working) if (members[id]) wickSession.drop(c, members[id]);
  r.gen++;
  r.jobs = [];
  r.toReview = [];
  for (const ch of r.children) { if (ch.abort) ch.abort(); else killTree(ch); }
  r.children.clear();
  revokeConv(c.id);
  revokeMcpConv(c.id);
  officeCli.revokeCliConv(c.id);
  revokeTeamConv(c.id);
  r.working.clear();
  r.running = false;
  r.phase = '';
  for (const m of c.messages) {
    if (m.status !== 'running') continue;
    m.status = 'stopped';
    m.endedAt = Date.now();
    if (m.reason !== 'memory') {
      m.interrupted = true;
      const partial = String(m.draft || '').trim();
      if (!m.text) {
        m.text = partial
          ? partial + '\n\n' + T('（已按你的新指令停下）', '(Stopped for your new instruction)')
          : T('（已按你的新指令停下）', '(Stopped for your new instruction)');
      }
    }
    clearDraft(m);
    update(c, m);
  }
  if (c.board) {
    for (const it of c.board.items) {
      if (it.status === 'queued' || it.status === 'running') {
        boardSet(c, it.id, { status: 'stopped', end: Date.now(), note: T('老板插嘴转向新指令', 'Interrupted by your new instruction') });
      }
    }
  }
  broadcastState(c);
  broadcastConvList();
  return { interrupted: hadForeground, wasPhase };
}

