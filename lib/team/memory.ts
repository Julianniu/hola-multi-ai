// Hola · 干活引擎：自动记忆、规矩候选、存为技能、标签（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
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
const { leanList, TAG_NEED, TAG_STANCE, TAG_REVIEW, agentPrompt, extractOptions, fullPromptMeta, loginHint, msgLine, promptParts, sessionPrompt, transcript, describePrompt } = m214;
import wickSession from '../wick-session.js';
import m215 from '../wick-trace.js';
const { traceStart, traceEnd } = m215;
import m216 from '../wick-verify.js';
const { checkDelivery } = m216;
import m217 from '../tools.js';
const { canAct } = m217;
import m218 from '../wick-api.js';
const { overBudget } = m218;


// ---------------------------------------------------------------- 自动记忆

export function seqOf(m) { return Number(String(m.id).split('-')[1]) || 0; }

export function newSinceMemory(c) {
  const mark = c.memMark || 0;
  const all = c.messages.filter((m) => seqOf(m) > mark && m.reason !== 'memory' && m.reason !== 'skill' && m.reason !== 'describe' && m.status !== 'running' &&
    (m.from === 'boss' || (members[m.from] && m.status === 'done')));
  // 按需读上下文：寒暄、"好的 / 收到"和对它们的简短回复不拿去整理记忆（聊天模式）
  return (c.kind && wick('leanContext') ? leanList(all) : all).slice(-60);
}

export function needsMemory(c) {
  const fresh = newSinceMemory(c);
  return fresh.some((m) => m.from !== 'boss') && activeIds(c).length > 0;
}
export function memoryOn(c) { return settings.autoMemory !== false && c.kind !== 'task' && c.kind !== 'meeting' && c.kind !== 'canvas'; }

// 无感记忆（wick memQuiet）：以前每轮结束都等整理完记忆才接着干，老板的下一句话要排在它后面（长对话一次几十秒）。
// 现在整理放到后台，不挡任何人；而且只在用得着的时候整理——每轮提示词里本来就有最近 50 条原话，
// 记忆只管更早的部分：没整理过的消息快要挤出这 50 条（MEM_WINDOW 条以上）时马上整理，否则等对话停下来 MEM_IDLE 再整理。
export const MEM_WINDOW = 40;
export const MEM_IDLE = Number(process.env.HOLA_MEMORY_IDLE_MS || 180000);
export function memoryDueNow(c) {
  const mark = c.memMark || 0;
  const lean = !!(c.kind && wick('leanContext'));
  const all = c.messages.filter((m) => (m.text || (m.attachments || []).length) && m.status !== 'running' && !['memory', 'skill', 'describe'].includes(m.reason));
  const vis = lean ? leanList(all) : all;
  const i = vis.findIndex((m) => seqOf(m) > mark);
  // 按需读上下文时提示词里只有最近 10 条：没整理的攒到 20 条就整理，别让中间那段只能靠翻记录
  return i >= 0 && vis.length - i > (lean ? 20 : MEM_WINDOW);
}
export function scheduleMemory(c) {
  const r = rt(c);
  clearTimeout(r.memTimer);
  if (!wick('memQuiet') || !memoryOn(c) || !needsMemory(c)) return;
  if (MEM_IDLE <= 0 || memoryDueNow(c)) { bgMemory(c); return; }
  r.memTimer = setTimeout(() => { if (!rt(c).running && convs.has(c.id)) bgMemory(c); }, MEM_IDLE);
  if (r.memTimer.unref) r.memTimer.unref();
}
export function bgMemory(c) {
  const r = rt(c);
  if (r.memBusy || !needsMemory(c)) return;
  r.memBusy = true;
  broadcastState(c);
  const mark = c.memMark;
  updateMemory(c, r.gen, true)
    .catch((e) => console.error('[memory]', e && e.message || e))
    .finally(() => {
      r.memBusy = false;
      broadcastState(c);
      // 整理期间又聊了几句：按同样的规矩再排一次（这次没整理成功就等下一轮，免得一直重试）
      if (c.memMark !== mark && !r.running && convs.has(c.id)) scheduleMemory(c);
    });
}
// 谁来整理：有 API 队友时优先交给它（不用每次启动命令行、按量付费也便宜，帮手优先），否则主脑，再否则第一位在场的队友
export function keeperOf(c) {
  const act = activeIds(c).filter((id) => members[id]);
  if (wick('memCheap')) {
    const api = act.filter((id) => members[id].type === 'api');
    const pick = api.find((id) => isHelper(id)) || api[0];
    if (pick) return pick;
  }
  const pref = settings.conclusionBy;
  return (act.includes(pref) && pref) || act[0];
}

export function memoryPrompt(c, fresh) {
  const lines = fresh.map((m) => {
    const files = [...(m.attachments || []), ...(m.files || [])].map((f) => f.path);
    return msgLine(m) + (files.length && !msgLine(m).includes('（') ? `\n（文件：${files.join('，')}）` : '');
  }).join('\n\n');
  return `你是 Hola 团队的"记忆整理员"。Hola 里每个对话都有一份独立的记忆，队友每次发言前都会先读它；聊天记录太长时，较早的内容只能靠这份记忆延续。
你的任务：把下面"新增对话"里值得长期记住的内容，合并进"当前记忆"，输出更新后的完整记忆。

只记长期有用的东西：
- 目标与背景：这个对话在做什么项目、给谁、为什么。
- 老板的偏好与要求：老板明确说过的要求、口味、禁忌、格式偏好（只记老板说过的，不要替他推断）。
- 已经定下的结论：团队结论、老板拍板的决定（写结论本身，不写讨论过程）。
- 进度与待办：做到哪一步、还有什么没做、谁负责。
- 重要文件：交付文件和关键附件的文件名，以及一句话说明是什么。

规则：
- 合并、去重、压缩：新信息推翻旧信息时，直接改成新的，不要留着矛盾的两条。总长度尽量控制在 3000 字以内。
- 寒暄、过程性讨论、没有结论的发散，都不要记。
- 老板的个人资料和长期偏好另有地方保存，不用重复记；只记跟这个对话有关的。
- 不要修改任何文件、不要运行命令，只输出文字。
- 如果新增对话里没有任何值得记的内容，只输出一行：【无需更新】
- ${EN() ? '记忆内容和【本次变化】那句话都用英文写，五个小标题沿用当前记忆里的英文标题。' : '记忆内容用中文写。'}

输出格式（严格遵守）：
第一行：【本次变化】用一句话说明这次记了什么
然后输出完整记忆，放在 <<<记忆 和 记忆>>> 之间，使用这个结构：
<<<记忆
# 对话记忆

## 目标与背景
……
## 老板的偏好与要求
……
## 已经定下的结论
……
## 进度与待办
……
## 重要文件
……
记忆>>>
${wick('ruleHints') ? `
如果新增对话里老板明确定下了以后都要照做的规矩（比如"以后价格都写成 ¥ 加数字""表格一律做成 Excel"），在 记忆>>> 后面另起一段：
【规矩候选】
- 一条一行，尽量用老板的原话
没有就不写这一段。只写老板明确要求以后都这样做的；一次性的要求、你自己的推断都不要写。
` : ''}
【当前记忆】
${readMemory(c) || memTemplate()}

【新增对话】
${lines}`;
}

// 规矩候选（wick ruleHints，第 4 阶段·自动沉淀）：记忆整理员发现老板定下了长期规矩，先放进候选，老板点"加入"才进规矩墙
export const normRule = (s) => String(s || '').replace(/[\s，。,.！!"“”'‘’]/g, '').toLowerCase();
export function noteRuleHints(c, out) {
  if (!wick('ruleHints')) return;
  const sec = String(out || '').match(/【规矩候选】\s*\n((?:[ \t]*[-•*][^\n]*\n?)+)/);
  if (!sec) return;
  const have = new Set([...(c.rules || []), ...(c.ruleHints || []), ...(c.ruleNo || [])].map((r) => normRule(r.text || r)));
  const add = sec[1].split('\n').map((l) => l.replace(/^[ \t]*[-•*]\s*/, '').trim()).filter((t) => t.length >= 4 && t.length <= 200 && !have.has(normRule(t)));
  if (!add.length) return;
  c.ruleHints = [...(c.ruleHints || []), ...add.map((text) => ({ text, at: Date.now() }))].slice(-8);
  saveConv(c);
  broadcast({ type: 'hints', conv: c.id, hints: c.ruleHints });
}
// 老板对一条候选的回答：add = 加进规矩墙，否则 = 不用（记下来，以后不再提）
export function answerRuleHint(c, text, add) {
  const i = (c.ruleHints || []).findIndex((h) => h.text === text);
  if (i < 0) return T('这条建议已经处理过了', 'This suggestion has already been handled');
  const [h] = c.ruleHints.splice(i, 1);
  if (add) c.rules = [...(c.rules || []), { text: h.text }].slice(0, 50);
  else c.ruleNo = [...(c.ruleNo || []), { text: h.text }].slice(-30);
  saveConv(c);
  broadcast({ type: 'hints', conv: c.id, hints: c.ruleHints });
  return null;
}

// quiet：在后台整理（不占对话的队列、不显示"正在整理"，没变化或失败时群里什么都不显示，下次再试）
export async function updateMemory(c, myGen, quiet?) {
  const r = rt(c);
  const fresh = newSinceMemory(c);
  const lastSeq = Math.max(...c.messages.map(seqOf));
  const keeperId = quiet ? keeperOf(c) : (() => { const pref = settings.conclusionBy, act = activeIds(c); return (act.includes(pref) && pref) || act[0]; })();
  if (!keeperId) return;
  const m = members[keeperId];
  if (!quiet) r.phase = 'memory';
  const msg = newMsg(c, m.id, '', { status: 'running', startedAt: Date.now(), reason: 'memory', ...(quiet ? { quiet: true } : {}) });
  if (!quiet) r.working.add(m.id);
  broadcastState(c);
  const res = await runMember(c, m, memoryPrompt(c, fresh), msg, []);
  if (myGen !== r.gen) return;
  if (!quiet) r.working.delete(m.id);
  msg.endedAt = Date.now();
  const out = res.text || '';
  const body = out.match(/<<<\s*记忆\s*\n([\s\S]*?)\n?\s*记忆\s*>>>/);
  const change = (out.match(/【本次变化】\s*(.+)/) || [])[1];
  if (/【无需更新】/.test(out) && !body) {
    msg.text = T('这一轮没有需要长期记住的新内容。', 'Nothing new worth remembering this round.');
    msg.status = 'done';
    msg.memoryChanged = false;
  } else if (body && body[1].trim().length > 20) {
    const file = path.join(convDir(c), MEMORY_NAME);
    try {
      const hist = path.join(convDir(c), '.hola', 'memory-history');
      fs.mkdirSync(hist, { recursive: true });
      const old = readMemory(c);
      if (old) fs.writeFileSync(path.join(hist, `${new Date().toISOString().replace(/[:.]/g, '-')}.md`), old);
      fs.writeFileSync(file, body[1].trim() + '\n');
      msg.text = change ? change.trim() : T('已更新对话记忆。', 'Conversation memory updated.');
      msg.status = 'done';
      msg.memoryChanged = true;
    } catch (e) {
      msg.text = T('写入对话记忆失败：', 'Failed to write memory: ') + e.message;
      msg.status = 'error';
    }
  } else {
    msg.text = T('整理记忆没成功，下一轮会再试。', "Couldn't update memory, will retry next round.") + (res.err ? '\n' + clip(res.err, 300) : '');
    msg.status = 'error';
  }
  if (msg.status !== 'error') c.memMark = lastSeq;
  noteRuleHints(c, out);
  update(c, msg);
  if (msg.memoryChanged) broadcast({ type: 'memory', conv: c.id, memory: readMemory(c) });
  broadcastState(c);
}

export function distillPrompt(c, fromMsg) {
  const existing = listSkills().map((s) => `- ${s.name}：${s.description}`).join('\n') || '（还没有）';
  const focus = fromMsg ? `\n【老板想沉淀的这条结论】\n[${nameOf(fromMsg.from)}] ${clip(fromMsg.text, 6000)}\n` : '';
  return `你是 Hola 团队的"技能整理员"。Hola 有一个所有对话、所有队友共用的技能库：每个技能是一份可以反复使用的做事方法，下次遇到同类任务，队友会先读它再动手。
老板希望把这个对话里的做法沉淀成一个技能。请从下面的对话记忆和群聊记录里提炼：

- 这是哪一类任务（写清楚什么时候该用这个技能，方便队友判断）；
- 做这类任务的步骤和分工（谁擅长哪一步）；
- 质量标准、老板明确提过的偏好和禁忌；
- 这次踩过的坑、讨论中得出的关键判断；
- 需要的话，给出输出模板或检查清单。

规则：
- 写成通用的方法，不要写成这一次的流水账；这次特有的具体数字、名字只作为例子出现。
- 只写老板说过的偏好，不要替他推断。
- 如果技能库里已经有同一类技能，就用完全相同的名称，把新经验合并进去，输出合并后的完整版本。
- 不要修改任何文件、不要运行命令，只输出文字。${EN() ? '\n- 技能内容用英文写。' : '\n- 技能内容用中文写。'}

输出格式（严格遵守）：
第一行：【本次变化】用一句话说明这个技能是什么
然后：
<<<技能
name: 技能名称（简短，10 个字以内）
description: 一句话说明什么时候用它
---
# 技能名称
（具体做法，Markdown）
技能>>>

【技能库里已有的技能】
${existing}
${focus}
【本对话记忆】
${clip(readMemory(c), 6000) || '（空）'}

【群聊记录】
${transcript(c)}`;
}

export async function distillSkill(c, myGen, job) {
  const r = rt(c);
  const act = activeIds(c);
  const pref = settings.conclusionBy;
  const keeperId = (act.includes(pref) && pref) || act[0];
  if (!keeperId) { sys(c, T('没有在线的队友，没法整理技能。', 'No teammate is online to write the skill.')); return; }
  const m = members[keeperId];
  const fromMsg = job.fromMsg ? c.messages.find((x) => x.id === job.fromMsg) : null;
  r.phase = 'skill';
  const msg = newMsg(c, m.id, '', { status: 'running', startedAt: Date.now(), reason: 'skill' });
  r.working.add(m.id);
  broadcastState(c);
  const res = await runMember(c, m, distillPrompt(c, fromMsg), msg, []);
  if (myGen !== r.gen) return;
  r.working.delete(m.id);
  msg.endedAt = Date.now();
  const out = res.text || '';
  const block = out.match(/<<<\s*技能\s*\n([\s\S]*?)\n?\s*技能\s*>>>/);
  const change = (out.match(/【本次变化】\s*(.+)/) || [])[1];
  if (block) {
    const raw = block[1].trim();
    const sk = parseSkill(raw.startsWith('---') ? raw : '---\n' + raw.replace(/\n---\n/, '\n---\n'));
    try {
      const existed = listSkills().find((x) => x.name.toLowerCase() === (sk.name || '').toLowerCase());
      const id = writeSkill(sk, { source: 'conversation', fromConv: c.title });
      msg.skillId = id;
      msg.skillName = sk.name;
      msg.skillUpdated = !!existed;
      msg.text = change ? change.trim() : sk.description;
      msg.status = 'done';
      broadcastSkills();
    } catch (e) { msg.text = T('保存技能失败：', 'Failed to save the skill: ') + e.message; msg.status = 'error'; }
  } else {
    msg.text = T('整理技能没成功，可以再试一次。', "Couldn't write the skill, please try again.") + (res.err ? '\n' + clip(res.err, 300) : '');
    msg.status = 'error';
  }
  update(c, msg);
  broadcastState(c);
}

export function extractTags(text) {
  let need = null, stance = null;
  const n = text.match(TAG_NEED);
  if (n) { need = n[1] === '是'; text = text.replace(TAG_NEED, ''); }
  const st = text.match(TAG_STANCE);
  if (st) { stance = st[1] === '同意' ? 'agree' : 'object'; text = text.replace(TAG_STANCE, ''); }
  return { text: text.trim(), need, stance };
}


// ---------------------------------------------------------------- 5.1 每个 Bot 自己的记忆
// 干活的回合写完后：回复里的"【记住】…"收起来记进这位队友自己的记忆（data/bots/<id>.md）；
// 聊天模式里做完一件事（交了文件、或被点名 / 接力 / 派活）记一行带日期的工作记录。开会的几个阶段不记
const TAG_MEMO = /^[ \t>*_-]*【\s*记住\s*】\s*[:：]?\s*([^\n]+)\n?/gm;
const NO_BOT_MEMO = new Set(['initial', 'discuss', 'conclusion', 'memory', 'skill', 'describe']);
export function noteBot(c, m, msg, job) {
  if (!c.kind || !msg || msg.status !== 'done' || NO_BOT_MEMO.has(job.reason)) return;
  let changed = false;
  if (TAG_MEMO.test(msg.text || '')) {
    TAG_MEMO.lastIndex = 0;
    const got = [];
    msg.text = String(msg.text).replace(TAG_MEMO, (_x, t) => { got.push(String(t).replace(/[*_`]+/g, '').trim()); return ''; }).trim() || msg.text;
    for (const t of got) { try { m202.addBotRule(m.id, t); } catch (_) {} }
    if (got.length) { msg.memos = got; changed = true; }
  }
  TAG_MEMO.lastIndex = 0;
  if (['main', 'mention', 'handoff', 'route', 'decided', 'fix', 'replan'].includes(job.reason) && (job.reason !== 'main' || (msg.files || []).length) && c.kind !== 'meeting') {
    const what = clip(String(job.title || job.task || c.title || '').replace(/\s+/g, ' ').trim(), 40);
    const files = (msg.files || []).slice(0, 3).map((f) => path.basename(f.path)).join('、');
    if (what || files) { try { m202.addBotLog(m.id, `「${what || T('一件事', 'a task')}」${files ? T('，交了 ', ', delivered ') + files : ''}`); } catch (_) {} }
  }
  if (changed) update(c, msg);
}
