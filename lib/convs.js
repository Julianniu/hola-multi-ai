// @ts-nocheck  老代码，类型检查还没覆盖（只是写法检查器看不懂，不是错误）
// Hola · 对话：对话的存取、项目、文件列表、Office 转文字、收取 AI 生成的媒体
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const office = require('../office');
const { DATA_DIR, EN, MEMORY_NAME, T, WORKSPACE, atExit, broadcast, cfg, fileExists, settings, wick } = require('./core');
const { enabledIds, members } = require('./members');

// ---------------------------------------------------------------- 对话

const db = require('./db');
const recall = require('./recall');
const memoryRepository = require('./memory/repository');
const chatRecord = require('./memory/chat-record');
// 删除就是删除：对话从这张表里拿掉的同时，搜索索引和记忆索引里它的内容也擦掉（不管是从哪里删的）
class ConvMap extends Map { delete(id) { recall.forget(id); db.dropConv(id); return super.delete(id); } }
const convs = new ConvMap(); // id -> conv

// 对话的工作文件夹：默认是 Hola 工作区里的一个子文件夹；老板也可以给这个对话选自己电脑上的任意文件夹（c.folder，3.2），
// 队友就在那里读写。对话的登记（chat.json、聊天记录）始终留在 Hola 工作区里（homeDir），启动时靠它找回对话
function homeDir(c) { return path.join(WORKSPACE, c.id); }
function convDir(c) { return c.folder || homeDir(c); }
function metaFile(c) { return path.join(homeDir(c), '.hola', 'chat.json'); }
// Hola 自己要长期留着的东西（续接会话、过程记录、API 历史）：编程任务（5.0，kind = code）的工作文件夹是用户自己的代码项目，
// 这些放回 Hola 工作区，不往项目里塞；其他对话照旧放在对话文件夹的 .hola 里
function holaDir(c) { return path.join(c.kind === 'code' || c.kind === 'canvas' ? homeDir(c) : convDir(c), '.hola'); }

function newId() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
}

let inventoryComplete = false;
function loadConvs() {
  inventoryComplete = false;
  let entries, complete = true;
  try { entries = fs.readdirSync(WORKSPACE, { withFileTypes: true }); }
  catch (err) { throw new Error('无法列出对话目录 (' + chatRecord.errorCode(err) + ')'); }
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('.') || !(entry.isDirectory() || entry.isSymbolicLink())) continue;
    const folder = path.join(WORKSPACE, name, '.hola');
    const known = chatRecord.discardOrphans(folder, name);
    try {
      const data = chatRecord.read(path.join(folder, 'chat.json'));
      const c = { ...data, id: name, rt: null };
      for (const m of c.messages) if (m.status === 'running') { m.status = 'stopped'; if (!m.text) m.text = '（Hola 重启，中断了）'; }
      c.seq = c.messages.reduce((n, m) => Math.max(n, Number(String(m.id).split('-')[1]) || 0), 0);
      convs.set(name, c);
    } catch (err) {
      if (!['ENOENT','ENOTDIR'].includes(err.code) || known || chatRecord.generatedId.test(name)) {
        complete = false;
        chatRecord.report('读取对话记录失败', name, err);
      }
    }
  }
  inventoryComplete = complete;
  memoryRepository.migrateFolderMemories(convs, homeDir, rt, complete);
}

// 已经从主脑转进其他工作的话仍显示在主脑聊天中，但不替代本地任务或待确认方案的要求。
const localInstruction = (m) => m.from === 'boss' && !m.forwardedTo;

// 一项工作的原指令与执行中的补充，保持每条原消息（含引用和附件）的顺序。
function instructionMessages(c, last) {
  const end = last || c.messages.findLast(localInstruction);
  if (!end) return [];
  if (!end.supplementOf) return [end];
  const group = [];
  for (const m of c.messages) {
    if (m.from === 'boss' && (m.id === end.supplementOf || m.supplementOf === end.supplementOf)) group.push(m);
    if (m === end) break;
  }
  return group;
}
function instructionAttachments(c) {
  return [...new Map(instructionMessages(c).flatMap((m) => m.attachments || []).map((a) => [a.path, a])).values()];
}

const backgroundWork = (phase) => ['memory', 'skill', 'routine', 'inbox'].includes(phase);
function hasForegroundWork(c) {
  const r = c.rt;
  return !!(r && ((r.running && !backgroundWork(r.phase)) || r.jobs.some((q) => q.type !== 'skill' && !backgroundWork(q.reason))));
}

function rt(c) {
  if (!c.rt) c.rt = { jobs: [], running: false, children: new Set(), gen: 0, hops: 0, working: new Set(), phase: '' };
  return c.rt;
}

const MEMORY_TEMPLATE = `# 对话记忆

## 目标与背景

## 老板的偏好与要求

## 已经定下的结论

## 进度与待办

## 重要文件
`;

const MEMORY_TEMPLATE_EN = `# Conversation memory

## Goal and background

## Boss's preferences and requirements

## Decisions made

## Progress and to-dos

## Key files
`;
const memTemplate = () => (EN() ? MEMORY_TEMPLATE_EN : MEMORY_TEMPLATE);

// ---------------------------------------------------------------- 项目（把相关的对话 / 任务归到一起）

const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
let projects = [];
try { projects = JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf8')); } catch (_) {}
function saveProjects() { fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects.filter((p) => !p.fixed), null, 2)); }
function broadcastProjects() { broadcast({ type: 'projects', projects }); }
// 任务都归在项目下面（5.8，老板 2026-11-16："任务对话开启的时候必须选项目，没有取名的就叫新建，总之就是要放在项目中做管理"）。
// 任务 = 老板自己开的对话（以前叫"经典对话"，没有 kind）和主脑派出去的事项（kind task）。
// 没归到别的项目的，都算在固定的「新建」项目里：数据上 c.project 仍是 null（这样它们不会互相读对方的结论，提示词也和以前一样），
// 只是列表里显示在「新建」下面。「新建」这个项目不存进 projects.json、不能删、不能改名。
const DEFAULT_PROJECT = 'pnew';
if (!projects.some((p) => p.id === DEFAULT_PROJECT)) projects.push({ id: DEFAULT_PROJECT, name: '新建', brief: '', createdAt: 0, fixed: true });
const isTaskConv = (c) => !!c && (!c.kind || c.kind === 'task');
const projectOf = (c) => (c && c.project && c.project !== DEFAULT_PROJECT ? projects.find((p) => p.id === c.project) : null);
// 列表里显示在哪个项目下面（不是任务的对话没有项目）
const projectIdOf = (c) => (isTaskConv(c) ? (projectOf(c) ? c.project : DEFAULT_PROJECT) : null);
// 按名字找项目；create = 没有就新建。空名字、"新建" = 固定的那个
function projectByName(name, create) {
  name = String(name || '').replace(/[「」『』"“”]/g, '').trim().slice(0, 40);
  if (!name || name === '新建' || /^new$/i.test(name)) return projects.find((p) => p.id === DEFAULT_PROJECT);
  let p = projects.find((x) => x.name === name) || projects.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!p && create) { p = { id: 'p' + crypto.randomBytes(4).toString('hex'), name, brief: '', createdAt: Date.now() }; projects.push(p); saveProjects(); broadcastProjects(); }
  return p || null;
}
// 把一个任务放进某个项目（id 或 null / 「新建」）
function setProject(c, id) {
  if (!isTaskConv(c)) return false;
  c.project = id && id !== DEFAULT_PROJECT && projects.some((p) => p.id === id) ? id : null;
  saveConv(c); broadcastConvList();
  return true;
}

// 同一项目里的其他任务各自定下了什么，节选它们对话记忆里的"已定结论"和"进度"
function memSection(text, names) {
  const parts = String(text || '').split(/\n(?=## )/);
  return parts.filter((x) => names.some((n) => x.startsWith('## ' + n))).map((x) => x.replace(/^## [^\n]*\n/, '').trim()).filter((x) => x && !/^…+$/.test(x)).join('\n');
}
function projectText(c) {
  const p = projectOf(c);
  if (!p) return '';
  const sibs = [...convs.values()].filter((x) => x.project === p.id && x.id !== c.id).sort((a, b) => b.updated - a.updated).slice(0, 12);
  const lines = sibs.map((x) => {
    const got = memSection(readMemory(x), ['已经定下的结论', '进度与待办', 'Decisions made', 'Progress and to-dos']);
    return `- 「${x.title}」（${x.status === 'done' ? '已完成' : '进行中'}，文件夹 ../${x.id}/）${got ? '：' + clip(got.replace(/\n+/g, '；'), 400) : ''}`;
  });
  return `【所属项目：${p.name}】这个对话是项目里的一个任务。做事要服务于项目目标，和同项目其他任务的结论保持一致；需要时可以读它们文件夹里的文件。
项目说明：${p.brief || '（老板还没写）'}${p.folder ? `\n项目本地文件夹：${p.folder}` : ''}
${lines.length ? '同项目的其他任务：\n' + lines.join('\n') : '这是项目里的第一个任务。'}

`;
}

// o（聊天模式，4.0）：kind = hub 主脑私聊 / dm 队友私聊（peer）/ group 群（members，standing = 全员讨论组）/
// meeting 群里的一场会 / task 主脑派活时建的事项（parent = 所属的群或主脑私聊）。没有 kind 的是以前的对话，行为不变
// code（5.0）：编程模式的一个任务，folder = 用户的代码项目，codeProject = 项目编号，mate = 选的搭子
// channel（5.7.2）：kind = hub 再带 channel = feishu / dingtalk，就是"飞书助手 / 钉钉助手"——和主脑私聊同一种对话（主脑来回答，派活、提醒、草稿卡都照旧），
// 只是钉钉、飞书来的消息放在这里，不挤在主脑私聊里
const KIND_KEYS = ['kind', 'peer', 'members', 'parent', 'active', 'folder', 'origin', 'helpersTalk', 'standing', 'codeProject', 'mate', 'canvas', 'channel'];
function createConv(title, project, o = {}) {
  const c = { id: newId(), title: title || T('新对话', 'New chat'), created: Date.now(), updated: Date.now(), messages: [], seq: 0, rt: null, project: project && project !== DEFAULT_PROJECT && projects.some((p) => p.id === project) ? project : null, status: 'doing' };
  for (const k of KIND_KEYS) if (o[k] != null) c[k] = o[k];
  c.memoryStorage = 1;
  fs.mkdirSync(path.join(homeDir(c), '.hola'), { recursive: true });
  fs.mkdirSync(holaDir(c), { recursive: true });
  if (c.kind !== 'code' && c.kind !== 'canvas') writeMemory(c, memTemplate(), { actor: 'init' });
  convs.set(c.id, c);
  saveConv(c, true);
  broadcastConvList();
  return c;
}

const saveTimers = new Map();
function saveConv(c, now) {
  // 搜索索引用的是内存里的对话：一有改动就记下（不等存盘），搜索时没进索引的会先补进去
  if (convs.has(c.id)) { db.noteConv(c); recall.noteConv(c); }
  const doSave = () => {
    saveTimers.delete(c.id);
    // 已经删掉的对话不再存：5.9.2 以前，队友还在干活时把对话删了，队友停下来那一下又存了一次，
    // 刚删掉的文件夹（连同聊天记录）就又冒出来，下次打开 Hola 这个对话还会回到列表里
    if (!convs.has(c.id)) return;
    try {
      const { rt: _rt, seq: _seq, ...data } = c;
      chatRecord.write(metaFile(c), data, c.id);
    } catch (err) { chatRecord.report('保存对话记录失败', c.id, err); return; }
    try { fs.writeFileSync(path.join(homeDir(c), '.hola', '聊天记录.md'), transcriptMd(c)); }
    catch (err) { chatRecord.report('导出聊天记录失败', c.id, err); }
  };
  // 合并 0.4 秒内的多次修改一起存；但一直有修改（队友干活时任务板、进度不停在变）也最多拖 1.5 秒，
  // 免得一直没存盘——Hola 被强制关掉时，重启后要靠存下来的任务板接着做
  const t = saveTimers.get(c.id);
  if (now) { clearTimeout(t); doSave(); return; }
  if (t && Date.now() - t.first > 1500) return;
  clearTimeout(t);
  const timer = setTimeout(doSave, 400);
  timer.first = t ? t.first : Date.now();
  timer.run = doSave;
  saveTimers.set(c.id, timer);
}
// 还在等着存的对话马上都存掉（正常退出前）
function flushSaves() { for (const [id, t] of [...saveTimers]) { clearTimeout(t); if (convs.has(id) && t.run) t.run(); else saveTimers.delete(id); } }
atExit(flushSaves);

// ---------------------------------------------------------------- 聊天模式：主脑私聊、队友私聊、群（4.0）

const HIDDEN_KINDS = new Set(['meeting', 'task', 'code', 'canvas']);
const childrenOf = (c) => [...convs.values()].filter((x) => x.parent === c.id);
// 同一次会议归群所有；主脑发起的会议另用 origin.conv 关联，群自己发起的会议不算在任何主脑名下。
function hubMeetings(hub) {
  return [...convs.values()].filter((c) => c.kind === 'meeting' && c.origin?.conv === hub.id && hasForegroundWork(c));
}
const findKind = (kind, pred) => [...convs.values()].find((x) => x.kind === kind && (!pred || pred(x)));
// 主脑私聊、全员讨论组：新界面第一次打开时才建（不在启动时建，以前的用法里不会多出对话）
function ensureHub() { return findKind('hub', (x) => !x.channel) || createConv(T('主脑', 'Main brain'), null, { kind: 'hub' }); }
// 飞书助手 / 钉钉助手（老板 2026-11-12："连了钉钉、飞书后，对话全部挤在主脑那个对话里，太乱了……单独多各自的对话，消息就别往主脑里面放了"）
const CHANNELS = ['feishu', 'dingtalk'];
const assistTitle = (ch) => (ch === 'feishu' ? T('飞书助手', 'Feishu assistant') : T('钉钉助手', 'DingTalk assistant'));
function findAssist(ch) { return findKind('hub', (x) => x.channel === ch) || null; }
function ensureAssist(ch) { if (!CHANNELS.includes(ch)) return ensureHub(); return findAssist(ch) || createConv(assistTitle(ch), null, { kind: 'hub', channel: ch }); }
// 5.8.1 起一接上就有助手；关掉了、里面又什么都没有的就拿掉（助手不让老板删，别留一个删不掉的空对话）。有过消息的照旧留着
function dropEmptyAssist(ch) {
  const c = findAssist(ch);
  if (!c || c.messages.length || c.folder || childrenOf(c).length || (c.rt && c.rt.running)) return false;
  clearTimeout(saveTimers.get(c.id));
  saveTimers.delete(c.id);
  fs.rmSync(homeDir(c), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  convs.delete(c.id);
  broadcastConvList();
  return true;
}
// 全员讨论组：建的时候记下当时的大脑，之后新来的队友不会自己进群（群里有谁只由老板定，老板可以随时改）
const brainsNow = () => enabledIds().filter((id) => (settings.memberPrefs[id] || {}).role !== 'helper');
function ensureAllGroup() {
  const g = findKind('group', (x) => x.standing);
  if (g) { if (!(g.members && g.members.length)) { g.members = brainsNow(); saveConv(g); } return g; }
  return createConv(T('全员讨论组', 'Everyone'), null, { kind: 'group', standing: true, members: brainsNow() });
}
function ensureDm(id) { return findKind('dm', (x) => x.peer === id) || createConv(nameOf(id), null, { kind: 'dm', peer: id, active: [id] }); }

// 侧栏上显示的最后一句话（群把它的每一场会都算上）
function lastLine(c) {
  let best = null;
  for (const x of c.kind === 'group' ? [c, ...childrenOf(c)] : [c]) {
    for (let i = x.messages.length - 1; i >= 0; i--) {
      const m = x.messages[i];
      if (m.from === 'system' || !m.text || m.status === 'running' || m.reason === 'memory' || m.reason === 'skill' || m.reason === 'describe') continue;
      if (!best || m.ts > best.ts) best = m;
      break;
    }
  }
  return best ? { from: best.from, text: clip(String(best.text).replace(/\s+/g, ' ').trim(), 80), ts: best.ts } : null;
}
// 等老板处理的：当前最新且之后老板还没说过话的未开工方案 / 待拍板结论（与 pendingPlan / pendingDecision 保持完全一致）
function waitingOf(c) {
  let n = 0;
  for (const x of c.kind === 'group' ? [c, ...childrenOf(c)] : [c]) {
    let sawPlan = false, sawDec = false;
    for (let i = x.messages.length - 1; i >= 0; i--) {
      const m = x.messages[i];
      if (m.forwardedTo) continue;
      if (m.from === 'boss') break;
      if (!sawPlan && m.plan) { sawPlan = true; if (m.plan.status === 'proposed') n++; }
      if (!sawDec && (m.reason === 'conclusion' || m.awaitDecision)) { sawDec = true; if (m.awaitDecision && !m.decided) n++; }
      if (sawPlan && sawDec) break;
    }
  }
  return n;
}

function convSummary(c) {
  const r = c.rt;
  return {
    id: c.id, title: c.title, updated: c.updated, created: c.created, project: projectIdOf(c), status: c.status || 'doing',
    running: !!(r && r.running), memBusy: !!(r && r.memBusy), working: r ? [...r.working] : [], phase: r ? r.phase : '', active: c.active || null, folder: c.folder || '',
    last: lastLine(c), waiting: waitingOf(c), ...(c.kind === 'hub' ? { activeMeetings: hubMeetings(c).length } : {}),
    ...(c.kind ? { kind: c.kind, peer: c.peer || null, members: c.members || null, parent: c.parent || null, standing: !!c.standing, ...(c.channel ? { channel: c.channel } : {}) } : {}),
  };
}

function convList() {
  return [...convs.values()].filter((c) => !HIDDEN_KINDS.has(c.kind)).sort((a, b) => b.updated - a.updated).map(convSummary);
}
// 主脑派出去的事项（kind task）：侧栏的"任务"里也要看得到。正在办的，加上最近两周动过的，最多 40 件
function taskList() {
  const recent = Date.now() - 14 * 86400e3;
  const open = (c) => ((c.board && c.board.items) || []).some((x) => x.status === 'queued' || x.status === 'running');
  return [...convs.values()].filter((c) => c.kind === 'task' && convs.get(c.parent || '')).map((c) => ({ c, open: !!(c.rt && c.rt.running) || open(c) }))
    .filter((x) => x.open || x.c.updated > recent).sort((a, b) => b.c.updated - a.c.updated).slice(0, 40)
    .map(({ c, open }) => ({ id: c.id, title: c.title, parent: c.parent, project: projectIdOf(c), updated: c.updated, created: c.created, open, last: lastLine(c) }));
}
function broadcastConvList() { broadcast({ type: 'convs', convs: convList(), tasks: taskList() }); }
function broadcastState(c) {
  broadcast({ type: 'state', conv: convSummary(c) });
  if (c.kind === 'meeting' && c.origin?.conv) {
    const hub = convs.get(c.origin.conv);
    if (hub) broadcast({ type: 'state', conv: convSummary(hub) });
  }
}

function nameOf(from) {
  if (from === 'boss') return '老板';
  if (from === 'system') return '系统';
  return (members[from] || cfg.members[from] || { name: from }).name;
}

/** @returns {import('./types').Msg} */
function newMsg(c, from, text, extra = {}) {
  const msg = { id: `m-${++c.seq}`, from, text: text || '', ts: Date.now(), status: 'done', process: [], ...extra };
  c.messages.push(msg);
  c.updated = Date.now();
  broadcast({ type: 'msg', conv: c.id, msg });
  saveConv(c);
  return msg;
}
function update(c, msg) { broadcast({ type: 'msg', conv: c.id, msg }); saveConv(c); }

// 边写边显示（wick streamDraft）：队友正在写的字，每 0.25 秒推一次给页面（不写盘；写完由正式回复替换）。
// 同时记下第一个字出现的时间（msg.firstAt），评测里算"老板多久看到第一个字"
const DRAFT_MS = 250;
const drafts = new WeakMap(); // msg → { at, timer }（不放在 msg 上，免得存进聊天记录）
function setDraft(c, msg, text) {
  if (!msg || msg.status !== 'running' || !c || !wick('streamDraft')) return;
  text = String(text || '');
  if (!msg.firstAt && text.trim()) msg.firstAt = Date.now();
  // 不可枚举：存聊天记录、推送整条消息时都不会带上它（草稿只走 draft 推送）
  if (!Object.getOwnPropertyDescriptor(msg, 'draft')) Object.defineProperty(msg, 'draft', { value: '', writable: true, enumerable: false, configurable: true });
  msg.draft = text;
  const d = drafts.get(msg) || { at: 0, timer: null };
  drafts.set(msg, d);
  const send = () => { d.at = Date.now(); d.timer = null; if (msg.status === 'running') broadcast({ type: 'draft', conv: c.id, id: msg.id, text: msg.draft }); };
  if (Date.now() - d.at >= DRAFT_MS) send();
  else if (!d.timer) d.timer = setTimeout(send, DRAFT_MS);
}
function clearDraft(msg) {
  const d = drafts.get(msg);
  if (d && d.timer) clearTimeout(d.timer);
  drafts.delete(msg);
  delete msg.draft;
}
function sys(c, text, extra) { return newMsg(c, 'system', text, extra); }

function clip(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n) + `…（后面还有 ${s.length - n} 字，已省略）` : s;
}

// 步骤日志（wick-trace）在这里挂一个钩子：每一步也写进流水账（它在更上层，不能直接 require）
let procHook = null;
function setProcHook(fn) { procHook = fn; }
function addProc(c, msg, kind, text) {
  text = String(text || '').trim();
  if (!text) return;
  const item = { k: kind, t: clip(text, 3000), ts: Date.now() };
  if (procHook) { try { procHook(c, msg, { k: kind, t: text.slice(0, 20000) }); } catch (_) {} }
  msg.process.push(item);
  if (msg.process.length > 500) msg.process.splice(0, msg.process.length - 500);
  broadcast({ type: 'proc', conv: c.id, id: msg.id, item });
}

// ---------------------------------------------------------------- 文件

function listFiles(c) {
  const out = new Map();
  const base = convDir(c);
  const walk = (dir, depth) => {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const it of items) {
      if (it.name.startsWith('.') || it.name === 'node_modules' || it.name === '__pycache__') continue;
      const full = path.join(dir, it.name);
      if (it.isDirectory()) { if (depth < 4) walk(full, depth + 1); continue; }
      if (out.size > 2000) return;
      try { const st = fs.statSync(full); out.set(path.relative(base, full).split(path.sep).join('/'), st.mtimeMs + ':' + st.size); } catch (_) {}
    }
  };
  walk(base, 0);
  return out;
}

const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|aac|flac)$/i;
const MEDIA_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|aac|flac|pdf)$/i;
function fileInfo(c, rel) {
  let size = 0, mtimeMs;
  try { const stat = fs.statSync(path.join(convDir(c), rel)); size = stat.size; mtimeMs = stat.mtimeMs; } catch (_) {}
  const tv = textVersionRel(c, rel);
  return { path: rel, name: path.basename(rel), size, ...(mtimeMs != null ? { mtimeMs } : {}), image: IMG_EXT.test(rel), video: VIDEO_EXT.test(rel), audio: AUDIO_EXT.test(rel),
    preview: PREVIEW_EXT.test(rel), textVersion: tv || undefined };
}

// ---------------------------------------------------------------- Word / Excel / PPT 转文字
// 队友里不是每个都能直接读 Office 文件，所以 Hola 自己转一份文字版放在"文字版"文件夹里，大家都读这个。
const TEXT_DIR = '文字版';
const PREVIEW_EXT = /\.(docx|xlsx|pptx|pdf|csv|tsv|md|txt|json)$/i;
// 图片的"文字版"是能看图的队友写的图片说明（给看不到图片的队友读）
function imageNoteRel(rel) { return `${TEXT_DIR}/${rel.replace(/[\\/]/g, '__')}.说明.md`; }
function textVersionRel(c, rel) {
  if (IMG_EXT.test(rel)) return fileExists(path.join(convDir(c), imageNoteRel(rel))) ? imageNoteRel(rel) : '';
  if (!office.OFFICE_EXT.test(rel)) return '';
  const tv = `${TEXT_DIR}/${rel.replace(/[\\/]/g, '__')}.md`;
  return fileExists(path.join(convDir(c), tv)) ? tv : '';
}
function convertOffice(c, rel) {
  if (!office.OFFICE_EXT.test(rel)) return '';
  try {
    const doc = office.readOffice(path.join(convDir(c), rel));
    const tv = `${TEXT_DIR}/${rel.replace(/[\\/]/g, '__')}.md`;
    fs.mkdirSync(path.join(convDir(c), TEXT_DIR), { recursive: true });
    fs.writeFileSync(path.join(convDir(c), tv), office.toMarkdown(doc, path.basename(rel)));
    return tv;
  } catch (e) { console.error('转换失败', rel, e.message); return ''; }
}

// 新附件进了对话文件夹之后的收尾：Office 转文字版，返回附件信息。上传和"从资料库发给队友"都走这里
function finishAttachment(c, rel) {
  convertOffice(c, rel);
  return fileInfo(c, rel);
}

// ---------------------------------------------------------------- 收取 AI 生成的媒体
// 有些 AI 把生成的图片放在事件数据里（base64），或者存到对话文件夹以外的地方。
// 这里把它们都收进本对话的"产出"文件夹，群里才能直接看到、下载。
const OUT_DIR = '产出';
const MAGIC = [['iVBORw0KGgo', 'png'], ['/9j/', 'jpg'], ['UklGR', 'webp'], ['R0lGOD', 'gif']];

function sameFileExists(c, buf) {
  const base = convDir(c);
  for (const [rel] of listFiles(c)) {
    try {
      const f = path.join(base, rel);
      if (fs.statSync(f).size === buf.length && crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex') === crypto.createHash('md5').update(buf).digest('hex')) return true;
    } catch (_) {}
  }
  return false;
}

function stamp() { return new Date().toTimeString().slice(0, 8).replace(/:/g, ''); }

function saveCaptured(c, m, msg, buf, ext) {
  if (!buf || buf.length < 200 || sameFileExists(c, buf)) return;
  const dir = path.join(convDir(c), OUT_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const name = uniqueName(dir, `${m.name}-生成-${stamp()}.${ext}`);
  fs.writeFileSync(path.join(dir, name), buf);
  const rel = `${OUT_DIR}/${name}`;
  (msg.captured = msg.captured || []).push(rel);
  addProc(c, msg, 'tool', '收到生成的文件，已放进对话文件夹：' + rel);
}

function importPath(c, m, msg, p) {
  try {
    p = String(p).trim().replace(/^file:\/\/\/?/, '').replace(/^["'`(（]+|["'`)）,，。.]+$/g, '');
    if (!MEDIA_EXT.test(p) || !path.isAbsolute(p)) return;
    const full = path.resolve(p);
    if (full.startsWith(convDir(c) + path.sep)) return; // 已经在对话文件夹里
    const st = fs.statSync(full);
    if (!st.isFile() || st.size > 300e6) return;
    if (msg.startedAt && st.mtimeMs < msg.startedAt - 5 * 60 * 1000) return; // 只收这次新生成的
    const buf = fs.readFileSync(full);
    if (sameFileExists(c, buf)) return;
    const dir = path.join(convDir(c), OUT_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const name = uniqueName(dir, path.basename(full));
    fs.writeFileSync(path.join(dir, name), buf);
    (msg.captured = msg.captured || []).push(`${OUT_DIR}/${name}`);
    addProc(c, msg, 'tool', `把 ${full} 复制进对话文件夹：${OUT_DIR}/${name}`);
  } catch (_) {}
}

function captureFromJson(c, m, msg, o, depth = 0) {
  if (!o || depth > 8) return;
  if (typeof o === 'string') {
    if (o.length > 1500) {
      const d = o.match(/^data:(image|video|audio)\/([a-z0-9.+-]+);base64,/i);
      if (d) return saveCaptured(c, m, msg, Buffer.from(o.slice(d[0].length), 'base64'), d[2].replace('jpeg', 'jpg').replace('mpeg', 'mp3'));
      const hit = MAGIC.find(([sig]) => o.startsWith(sig));
      if (hit && /^[A-Za-z0-9+/=\s]+$/.test(o.slice(0, 4000))) return saveCaptured(c, m, msg, Buffer.from(o, 'base64'), hit[1]);
    } else if (o.length < 600 && MEDIA_EXT.test(o) && (/^[A-Za-z]:[\\/]/.test(o) || o.startsWith('/') || o.startsWith('file:'))) {
      importPath(c, m, msg, o);
    }
    return;
  }
  if (Array.isArray(o)) { for (const x of o) captureFromJson(c, m, msg, x, depth + 1); return; }
  if (typeof o === 'object') for (const [k, v] of Object.entries(o)) {
    if (k === 'aggregated_output' || k === 'command') continue; // 命令输出里的路径不算
    captureFromJson(c, m, msg, v, depth + 1);
  }
}

function captureFromText(c, m, msg, text) {
  const re = /(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp|mnt)\/|file:\/\/\/?)[^\s"'`<>|*?\n]+?\.(?:png|jpe?g|gif|webp|bmp|svg|mp4|webm|mov|m4v|mp3|wav|m4a|ogg|aac|flac|pdf)/gi;
  for (const mt of String(text || '').match(re) || []) importPath(c, m, msg, mt);
}

function snapshotDirs(dirs) {
  const out = new Map();
  for (const d of dirs) {
    const walk = (dir, depth) => {
      let items = [];
      try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const it of items) {
        const f = path.join(dir, it.name);
        if (it.isDirectory()) { if (depth < 3) walk(f, depth + 1); }
        else if (MEDIA_EXT.test(it.name)) { try { out.set(f, fs.statSync(f).mtimeMs); } catch (_) {} }
      }
    };
    walk(d, 0);
  }
  return out;
}

function mediaWatchDirs(m) {
  const dirs = (m.mediaDirs || []).map((d) => d.replace(/^~(?=$|[\\/])/, os.homedir()));
  if (m.cmd === 'codex') dirs.push(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images'));
  return dirs;
}

function listingText(c) {
  const files = [...listFiles(c).keys()].filter((f) => f !== MEMORY_NAME && !f.startsWith(TEXT_DIR + '/'));
  const line = (f) => { const tv = textVersionRel(c, f); return '- ' + f + (tv ? `（文字版：${tv}）` : ''); };
  return files.length ? files.slice(0, 80).map(line).join('\n') + (files.length > 80 ? `\n…（共 ${files.length} 个文件）` : '') : '（还没有文件）';
}

function memorySnapshot(c) {
  if (c.rt?.memoryImport === 'unavailable') throw new Error(T('旧记忆文件夹暂时不可用，请检查工作目录后重启。', 'The old memory folder is unavailable. Check the folder and restart.'));
  return memoryRepository.snapshot(homeDir(c));
}
function memoryView(c) {
  const importStatus = c.rt && c.rt.memoryImport;
  try { return { ...memorySnapshot(c), ...(importStatus ? { memoryImport: importStatus } : {}) }; }
  catch (_) { return { memory: '', memoryRevision: null, memoryUnavailable: true }; }
}
function readMemory(c) { return memoryView(c).memory; }
function writeMemory(c, text, options) {
  if (c.rt?.memoryImport === 'unavailable') memorySnapshot(c);
  return memoryRepository.write(homeDir(c), text, options);
}
function cleanupLegacyMemory(c) { return inventoryComplete && memoryRepository.cleanupLegacy(c, convs, homeDir); }

function transcriptMd(c) {
  return `# ${c.title}\n\n` + c.messages.filter((m) => m.text || (m.attachments || []).length).map((m) =>
    `### ${nameOf(m.from)} · ${new Date(m.ts).toLocaleString('zh-CN', { hour12: false })}\n\n${m.quote && m.quote.text ? `> 引用 ${m.quote.label || ''}：${clip(String(m.quote.text).replace(/\s+/g, ' '), 300)}\n\n` : ''}${m.text}\n` +
    (m.options || []).map((o) => `- **方案${o.key}**${m.decided === o.key ? '（老板选了这个）' : ''}：${o.text}\n`).join('') +
    [...(m.attachments || []), ...(m.files || [])].map((f) => `- 📎 ${f.path}`).join('\n')).join('\n');
}

// 用户选的文件夹能不能用（对话的工作文件夹 3.2、编程模式的项目 5.0 共用）：返回 [中文, 英文] 的原因，能用返回 null
function folderProblem(raw) {
  raw = String(raw || '').trim().replace(/^["']|["']$/g, '');
  const abs = path.resolve(raw);
  if (!raw || !path.isAbsolute(raw)) return ['请填完整的文件夹路径，比如 D:\\双十一活动资料', 'Please enter a full folder path, e.g. D:\\Campaign'];
  let st = null;
  try { st = fs.statSync(abs); } catch (_) {}
  if (!st || !st.isDirectory()) return ['找不到这个文件夹', 'Folder not found'];
  if (path.parse(abs).root === abs || abs === path.resolve(os.homedir())) return ['不能直接用整个磁盘或整个用户文件夹，请选一个具体的文件夹', 'Pick a specific folder, not a whole drive or your home folder'];
  const lower = abs.toLowerCase();
  const sysDirs = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData, DATA_DIR, path.join(__dirname, '..')].filter(Boolean).map((x) => path.resolve(x).toLowerCase());
  if (sysDirs.some((d) => lower === d || lower.startsWith(d + path.sep))) return ['这是系统或 Hola 程序的文件夹，不能用', 'That is a system or Hola program folder'];
  const ws = path.resolve(WORKSPACE).toLowerCase();
  if (lower === ws || lower.startsWith(ws + path.sep)) return ['这是 Hola 自己的工作区，不用选，默认就在这里', "That is Hola's own workspace; it is already the default"];
  return null;
}

function safeJoin(base, rel) {
  const p = path.resolve(base, rel);
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

function uniqueName(dir, name) {
  name = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(-120) || 'file';
  let n = name, i = 1;
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  while (fs.existsSync(path.join(dir, n))) n = `${stem} (${i++})${ext}`;
  return n;
}

// 群（5.1 起群里也直接干活）：只有老板拉进群的人参与
function activeIds(c) { const lim = c.active || (c.kind === 'group' && c.members && c.members.length ? c.members : null); return enabledIds().filter((id) => members[id].online && (!lim || lim.includes(id))); }

// ------------------------------------------------------------------ 引用（5.7.4）
// 老板 2026-11-12："主脑里的对话，消息是很繁复的……我要回复的内容可能需要指定一下我是对哪一句进行的回答，类似微信的引用"。
// 老板在页面上点"引用"（或者在飞书里回复 Hola 的某条消息）再说话：这条老板消息上带着 quote，
// 提示词里原样告诉队友老板说的是哪一条（见 prompts.js msgLine），页面上气泡上方画一小块引用，点了跳回原消息。
// q = { msg, conv?, row?, card? }：msg 是被引用的消息编号；conv 是它所在的对话（群里看到的会议消息在会议那个对话里）；
// row = 外部消息的编号（#13 那种，一条汇总里的某一行）；card = 那条消息上第几张卡片。找不到就不引用（返回 null）。
function quoteOf(c, q) {
  if (!c || !q || !q.msg) return null;
  let src = c;
  if (q.conv && String(q.conv) !== c.id) { const k = convs.get(String(q.conv)); if (!k || k.parent !== c.id) return null; src = k; }
  const m = src.messages.find((x) => x.id === String(q.msg));
  if (!m) return null;
  const base = { id: m.id, ...(src !== c ? { conv: src.id } : {}), from: m.from };
  const CH = { feishu: T('飞书', 'Feishu'), dingtalk: T('钉钉', 'DingTalk'), mail: T('邮件', 'Mail') };
  if (q.row != null && q.row !== '') {
    const x = (m.inbox || []).find((r) => Number(r.n) === Number(q.row));
    if (!x) return null;
    const where = x.kind === 'ding' ? '（DING）' : x.kind === 'dm' ? T('（私聊）', ' (direct)') : x.chat ? `（${x.chat}）` : '';
    return { ...base, n: x.n, label: `${CH[x.src] || ''} · ${x.fromName || ''}${where}`, text: clip(String(x.text || ''), 1500), ...(x.draft && (x.status === 'draft' || x.status === 'failed') ? { draft: clip(x.draft, 600) } : {}) };
  }
  if (q.card != null && q.card !== '') {
    const k = (m.cards || [])[Number(q.card)];
    if (!k) return null;
    if (k.type === 'draft') return { ...base, card: Number(q.card), label: T(`草稿 · ${k.channelName || CH[k.channel] || '消息'} · 发到 ${k.to || ''}`, `Draft · ${k.channelName || CH[k.channel] || 'message'} · to ${k.to || ''}`), text: clip(String(k.text || ''), 1500) };
    const t = String(k.title || k.text || '').trim();
    return t ? { ...base, card: Number(q.card), label: T('卡片', 'Card'), text: clip(t, 600) } : null;
  }
  const files = (m.files || []).concat(m.attachments || []).map((f) => f.name || path.basename(f.path || '')).filter(Boolean);
  const title = (m.taskRef && m.taskRef.title) || '';
  const text = clip(String(m.text || '').trim(), 1500) || (files.length ? T('[文件] ', '[Files] ') + files.slice(0, 5).join('、') : title);
  if (!text) return null;
  const label = m.taskRef ? T(`事项「${title}」${m.reason === 'report' ? '的结果' : ''}`, `Task "${title}"${m.reason === 'report' ? ': result' : ''}`)
    : m.from === 'boss' ? T('你自己说的', 'Your own message') : m.from === 'system' ? T('系统提示', 'System note') : T(`${nameOf(m.from)} 的回答`, `${nameOf(m.from)}'s reply`);
  return { ...base, label, text, ...(m.taskRef?.conv ? { task: m.taskRef.conv } : {}), ...(m.meetingRef?.conv ? { meeting: m.meetingRef.conv } : {}) };
}

module.exports = { cleanupLegacyMemory, memorySnapshot, memoryView, writeMemory, localInstruction, hasForegroundWork, hubMeetings, instructionMessages, instructionAttachments, DEFAULT_PROJECT, projectIdOf, projectByName, setProject, taskList, isTaskConv, quoteOf, folderProblem, holaDir, childrenOf, findKind, ensureHub, ensureAssist, findAssist, dropEmptyAssist, CHANNELS, ensureAllGroup, ensureDm, HIDDEN_KINDS, setDraft, clearDraft, setProcHook, imageNoteRel, finishAttachment, convs, convDir, homeDir, metaFile, newId, loadConvs, rt, MEMORY_TEMPLATE, MEMORY_TEMPLATE_EN, memTemplate, PROJECTS_FILE, projects, saveProjects, broadcastProjects, projectOf, memSection, projectText, createConv, saveTimers, saveConv, convSummary, convList, broadcastConvList, broadcastState, nameOf, newMsg, update, sys, clip, addProc, listFiles, IMG_EXT, VIDEO_EXT, AUDIO_EXT, MEDIA_EXT, fileInfo, TEXT_DIR, PREVIEW_EXT, textVersionRel, convertOffice, OUT_DIR, MAGIC, sameFileExists, stamp, saveCaptured, importPath, captureFromJson, captureFromText, snapshotDirs, mediaWatchDirs, listingText, readMemory, transcriptMd, safeJoin, uniqueName, activeIds };
