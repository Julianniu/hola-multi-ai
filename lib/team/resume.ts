// Hola · 干活引擎：崩溃续做、有没有活在跑（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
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
import { pump } from './flow.ts';

// ---------------------------------------------------------------- 崩溃续做（wick resume）
// Hola 或电脑重启后：任务板上排着队的活接着排；做到一半被打断的那一项重新做（提示词里说明被打断过，先看看已经做了什么）。
// 开会被打断不续（讨论要几位同时作答，接不上），在群里说一声。要等队友在线检查做完再调用（http 启动时）。
export function resumeWork(c) {
  if (!wick('resume') || !c.board) return false;
  const r = rt(c);
  if (r.running || r.jobs.length) return false;
  const todo = c.board.items.filter((x) => x.status === 'queued' || x.status === 'running');
  if (!todo.length) return false;
  let n = 0;
  for (const it of todo) {
    if (it.reason === 'discuss' || !it.job || it.job.type !== 'turn') {
      boardSet(c, it.id, { status: 'stopped', note: T('重启打断', 'Interrupted by a restart') });
      if (it.reason === 'discuss') sys(c, T('Hola 重启打断了开会。需要的话，点"开会讨论"重新开。', 'A restart interrupted the meeting. Start it again with "Meeting" if you still need it.'));
      continue;
    }
    const job = { ...it.job, id: it.id, ...(it.status === 'running' ? { resumed: true } : {}) };
    boardSet(c, it.id, { status: 'queued', note: it.status === 'running' ? T('重启后接着做', 'Resumed after a restart') : '' });
    r.jobs.push(job);
    n++;
  }
  if (!n) return false;
  sys(c, T(`Hola 重启前还有 ${n} 项活没做完，接着做。`, `${n} unfinished step(s) from before the restart: carrying on.`));
  pump(c);
  return true;
}

export function anyRunning() { return [...convs.values()].some((c) => c.rt && c.rt.running); }

