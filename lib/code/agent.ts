// Hola 5.0 · 编程模式：让搭子在用户的代码项目里干活。
// 搭子 = 电脑上已登录的命令行工具（Claude Code / Codex / Gemini / CodeBuddy，用它们自己的本事），
// 或者用户配的 API 模型（由 Hola 自己的 Wick 引擎带着干活，工具在 lib/tools.js）。
// 每一轮：先拍快照 → 搭子干活（同一个任务接着上一轮的会话聊，不从头讲）→ 再拍快照 → 记下改了哪些文件（看对比、撤销）。
// 编程模式不走开会、验收、记忆那一套（老板定的：代码太多，不自动验收，想审就点"审一下"）。
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
import convsMod from '../convs.js';
import membersMod from '../members.js';
import run from '../run.js';
import wickSession from '../wick-session.js';
import wickTeam from '../wick-team.js';
import prompts from '../prompts.js';
import { getProject, watch, isGitRepo, type Project } from './projects.ts';
import { snapshot, changesBetween, changeUnified, type Change, type Manifest } from './snap.ts';
import { dropTask } from './approve.ts';

const { T, broadcast, PORT, ROOT } = core;
const { convs, createConv, newMsg, update, rt, addProc, clearDraft, broadcastState, saveConv, holaDir, convDir, clip } = convsMod;
const { members, withAccess, FULL_FLAG, killTree, claudeLike, addMcpConfig } = membersMod;
const { runMember } = run;
const { replyLangRule, loginHint } = prompts;

// ---------------------------------------------------------------- 搭子

const CLI_ORDER = ['claude-stream', 'codex-json', 'agy-json', 'codebuddy-stream'];
export function mates() {
  const out: any[] = [];
  for (const m of Object.values<any>(members)) {
    if (!m.enabled) continue;
    const cli = m.type !== 'api';
    out.push({ id: m.id, name: m.name, kind: cli ? 'cli' : 'api', parser: m.type === 'api' ? 'api' : m.parser, online: !!m.online, login: m.login || null, model: m.model || (m.api || {}).model || '', canAsk: cli ? m.parser === 'claude-stream' || m.parser === 'codebuddy-stream' : true });
  }
  const rank = (x: any) => (CLI_ORDER.includes(x.parser) ? CLI_ORDER.indexOf(x.parser) : CLI_ORDER.length);
  out.sort((a, b) => (a.kind === b.kind ? (a.kind === 'cli' ? rank(a) - rank(b) : 0) : a.kind === 'cli' ? -1 : 1));
  return out;
}
// 默认搭子：项目上次用的；没有就按 Claude Code → Codex → Gemini → CodeBuddy 选第一个已登录的；都没有就用第一个 API 模型
export function defaultMate(p?: Project): string {
  const list = mates().filter((m) => m.online);
  if (p && p.mate && list.some((m) => m.id === p.mate)) return p.mate;
  return (list.find((m) => m.kind === 'cli' && m.login === 'yes') || list.find((m) => m.kind === 'cli' && m.login !== 'no') || list.find((m) => m.kind === 'api') || { id: '' }).id;
}

// 放手干 = 完全权限（项目文件夹里直接改、直接跑命令，每轮都能撤销）；关掉 = 各家自己的安全模式
function variant(m: any, free: boolean) {
  if (m.type === 'api') return { ...m, api: { ...(m.api || {}), full: free } };
  if (!FULL_FLAG[m.parser]) return m;
  return { ...m, ...withAccess({ parser: m.parser, args: m.args, readOnly: m.readOnly }, free ? 'full' : 'safe') };
}

// 关掉"放手干"时：Claude / CodeBuddy 要运行命令，先通过 Hola 的审批工具问用户（--permission-prompt-tool）
function withApproval(c: any, m: any, msg: any) {
  if (m.type === 'api' || !claudeLike(m.parser)) return { m, done() {} };
  const token = wickTeam.issueTeamPass(c, m, msg);
  const file = path.join(convDir(c), '.hola', `approve-${m.id}-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { 'hola-team': { command: process.execPath, args: [path.join(ROOT, 'tools', 'hola-team-mcp.js')], env: { ELECTRON_RUN_AS_NODE: '1', HOLA_URL: `http://127.0.0.1:${PORT}`, HOLA_TEAM_TOKEN: token, HOLA_TEAM_TOOLS: 'approve' } } } }));
  const args = addMcpConfig(m.args, convDir(c), file, m.parser);
  const i = args.findIndex((x: string) => x === '--allowedTools' || x === '--allowed-tools');
  if (i >= 0 && args[i + 1] && !/mcp__hola-team/.test(args[i + 1])) args[i + 1] += ',mcp__hola-team';
  args.push('--permission-prompt-tool', 'mcp__hola-team__approve');
  return { m: { ...m, args, extraEnv: { ...(m.extraEnv || {}), MCP_TOOL_TIMEOUT: String(11 * 60 * 1000) } }, done() { wickTeam.revokeTeamPass(token); try { fs.unlinkSync(file); } catch (_) {} } };
}

// ---------------------------------------------------------------- 任务（一个项目里可以有好几个任务，各聊各的）

export function tasksOf(projectId: string) {
  return [...convs.values()].filter((c: any) => c.kind === 'code' && c.codeProject === projectId).sort((a: any, b: any) => b.updated - a.updated).map(taskSummary);
}
export function taskSummary(c: any) {
  const r = c.rt;
  const lastText = [...c.messages].reverse().find((m: any) => m.text && m.from !== 'system');
  return { id: c.id, title: c.title, project: c.codeProject, mate: c.mate, updated: c.updated, created: c.created, running: !!(r && r.running), last: lastText ? clip(String(lastText.text).replace(/\s+/g, ' '), 60) : '' };
}
export function newTask(p: Project, mate: string, title?: string) {
  const c = createConv(title || T('新任务', 'New task'), null, { kind: 'code', folder: p.path, codeProject: p.id, mate: mate || defaultMate(p) });
  broadcast({ type: 'codeTasks', project: p.id, tasks: tasksOf(p.id) });
  return c;
}

// ---------------------------------------------------------------- 提示词

const INSTR = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'CODEBUDDY.md', '.github/copilot-instructions.md'];
// 项目自带的说明（AGENTS.md / CLAUDE.md…）：Hola 读出来放进提示词，不让命令行自己去加载项目设置（那样会顺带执行项目里的钩子）
export function projectInstructions(p: Project, cap = 12000) {
  const parts: string[] = [];
  let left = cap;
  for (const f of INSTR) {
    try {
      const t = fs.readFileSync(path.join(p.path, f), 'utf8').trim();
      if (!t || left <= 0) continue;
      parts.push(`--- ${f} ---\n${t.slice(0, left)}`);
      left -= t.length;
    } catch (_) {}
  }
  return parts.join('\n\n');
}

function gitBranch(p: Project) {
  try { const h = fs.readFileSync(path.join(p.path, '.git', 'HEAD'), 'utf8').trim(); return h.startsWith('ref:') ? h.replace(/^ref:\s*refs\/heads\//, '') : h.slice(0, 8); } catch (_) { return ''; }
}

function fullPrompt(c: any, m: any, p: Project, text: string, free: boolean, userEdits: string[], interrupted = false) {
  const instr = projectInstructions(p);
  const git = isGitRepo(p.path);
  return [
    `你是 ${m.name}，在 HolaBot 的「编程」模式里给用户干活。用户就坐在 HolaBot 的内置 IDE 前面：左边文件树，中间编辑器和终端，右边是你们俩的对话。`,
    '',
    `【项目】${p.name}，路径 ${p.path}（当前目录就是它）。这是用户自己的代码项目。${git ? `是 git 仓库，当前分支 ${gitBranch(p) || '（未知）'}。` : '不是 git 仓库。'}`,
    instr ? `\n【项目自带的说明】（照着做）\n${instr}\n` : '',
    '【做事的方式】',
    '- 直接动手：读代码、改文件、跑命令（测试、构建、启动服务）。改完自己跑一下能跑的检查，没法检查的说明原因。',
    '- 只改和这次要求有关的地方；不要删除、挪动、重新整理和这次无关的文件；不要 git commit / push / 改分支，除非用户明确要求。',
    '- 需要长时间运行的服务（比如开发服务器）让它在后台跑，别卡住这一轮；告诉用户网址，用户可以在内置浏览器里打开。',
    '- HolaBot 会自动记下你这一轮改了哪些文件，用户能看对比、一键撤销，不用你再贴整段 diff。',
    '- 最后用简短的大白话说清楚：做了什么、结果怎样（测试过没过）、还有什么需要用户决定的。',
    free ? '' : '- 这个项目关掉了“放手干”：要运行命令时，会先请用户在界面上点同意；用户不同意就换个办法或说明原因。',
    userEdits.length ? `\n【用户自己刚改过的文件】${userEdits.slice(0, 30).join('、')}（以磁盘上现在的内容为准）` : '',
    interrupted ? '\n【注意】你上一条还在思考或修改到一半时，用户插嘴发了新指令；请以磁盘上现在的文件为准，不要继续旧指令，直接按下面用户最新这条指令处理。' : '',
    '',
    replyLangRule(),
    '',
    `【用户这次说的】\n${text}`,
  ].filter((x) => x !== '').join('\n');
}
function deltaPrompt(text: string, userEdits: string[], interrupted = false) {
  return [
    userEdits.length ? `【用户自己刚改过的文件】${userEdits.slice(0, 30).join('、')}（以磁盘上现在的内容为准）\n` : '',
    interrupted ? '【注意】你上一条还在思考或修改到一半时，用户插嘴发了新指令；不要继续旧指令，直接按下面用户最新这条指令处理。\n' : '',
    `【用户这次说的】\n${text}`,
  ].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- 一轮

const afterOf = new Map<string, Manifest>(); // 每个任务上一轮结束时的快照：下一轮开始时比一比，就知道用户自己改了什么
const activeDone = new Map<string, Promise<void>>();
const pendingSeq = new Map<string, number>();

export async function send(c: any, text: string, opts: { mate?: string; interrupted?: boolean } = {}) {
  const r = rt(c);
  const ticket = (pendingSeq.get(c.id) || 0) + 1;
  pendingSeq.set(c.id, ticket);
  let interrupted = !!opts.interrupted;
  if (r.running) {
    stop(c, true);
    interrupted = true;
    const prev = activeDone.get(c.id);
    if (prev) await prev.catch(() => {});
    if (pendingSeq.get(c.id) !== ticket) return { ok: true, superseded: true };
  }
  const p = getProject(c.codeProject);
  if (!p || !fs.existsSync(p.path)) return { error: T('项目文件夹不在了', 'The project folder is gone'), status: 404 };
  if (opts.mate && members[opts.mate]) { c.mate = opts.mate; p.mate = opts.mate; }
  const m0 = members[c.mate] || members[defaultMate(p)];
  if (!m0) return { error: T('还没有能干活的搭子：登录一个命令行工具（Claude Code、Codex…），或者在设置 → 队友里加一个 API 模型', 'No teammate can work yet'), status: 400 };
  c.mate = m0.id;
  if (c.title === T('新任务', 'New task') || c.title === '新任务' || c.title === 'New task') c.title = clip(text.replace(/\s+/g, ' '), 24);
  r.running = true;
  r.stoppedByInterrupt = false;
  const myGen = ++r.gen;
  let releaseDone: () => void = () => {};
  const doneP = new Promise<void>((res) => { releaseDone = res; });
  activeDone.set(c.id, doneP);
  try {
    watch(p);
    broadcastState(c);
    const before = snapshot(p);
    const prev = afterOf.get(c.id);
    const userEdits = prev ? changesBetween(prev, before).map((x) => x.path) : [];
    newMsg(c, 'boss', text);
    const free = p.free !== false;
    const msg: any = newMsg(c, m0.id, '', { status: 'running', startedAt: Date.now(), reason: 'code' });
    const ap = free ? { m: variant(m0, true), done() {} } : withApproval(c, variant(m0, false), msg);
    const m = ap.m;
    r.working.add(m.id);
    broadcastState(c);
    let res: any;
    try {
      let sess = wickSession.current(c, m);
      let prompt = sess ? deltaPrompt(text, userEdits, interrupted) : '';
      if (!sess) { sess = wickSession.fresh(c, m); prompt = fullPrompt(c, m, p, text, p.free !== false, userEdits, interrupted); }
      msg.promptChars = prompt.length;
      if (sess) msg.resumed = !sess.fresh;
      res = await runMember(c, m, prompt, msg, [], () => fullPrompt(c, m, p, text, p.free !== false, userEdits, interrupted), sess, '');
      if (sess && !sess.fresh && !res.text && myGen === r.gen) {
        addProc(c, msg, 'log', T('接着上次的会话没成功，换成完整的说明重来一次。', "Couldn't resume; starting over with the full prompt."));
        wickSession.drop(c, m);
        sess = wickSession.fresh(c, m);
        msg.resumed = false;
        res = await runMember(c, m, fullPrompt(c, m, p, text, p.free !== false, userEdits, interrupted), msg, [], null, sess, '');
      }
      if (sess) { if (res.text && myGen === r.gen) wickSession.commit(c, m, sess, { sid: res.sessionId, sent: [msg.id], hashes: {}, ctx: msg.ctx }); else if (wickSession.current(c, m) === sess) wickSession.drop(c, m); }
    } catch (e: any) { res = { code: -1, text: '', err: e.message }; }
    ap.done();
    // 叫停了也照样记下改动：做到一半改了的文件也要能撤销
    const after = snapshot(p);
    afterOf.set(c.id, after);
    const changes = changesBetween(before, after);
    msg.changes = changes;
    if (after.partial) msg.changesPartial = true;
    const partial = String(msg.draft || '').trim();
    r.working.delete(m.id);
    clearDraft(msg);
    msg.endedAt = Date.now();
    if (myGen !== r.gen) {
      msg.status = 'stopped';
      if (r.stoppedByInterrupt) {
        msg.interrupted = true;
        if (!msg.text) msg.text = partial ? partial + '\n\n' + T('（已按你的新指令停下）', '(Stopped for your new instruction)') : T('（已按你的新指令停下）', '(Stopped for your new instruction)');
      } else if (!msg.text) {
        msg.text = T('（被叫停了）', '(Stopped)');
      }
    } else if (res.text) { msg.text = res.text; msg.status = res.code === 0 ? 'done' : 'error'; }
    else { msg.status = 'error'; msg.text = T('没能完成，出错了。', "Couldn't finish, something went wrong.") + (res.err ? T('\n\n错误信息：\n', '\n\nError:\n') + clip(res.err, 800) : '') + loginHint(m); msg.errRaw = clip(res.err || '', 600); }
    update(c, msg);
    r.running = false;
    saveConv(c);
    broadcastState(c);
    broadcast({ type: 'codeTasks', project: p.id, tasks: tasksOf(p.id) });
    return { ok: true, msg: msg.id };
  } finally {
    if (activeDone.get(c.id) === doneP) activeDone.delete(c.id);
    releaseDone();
  }
}

export function stop(c: any, interrupted = false) {
  const r = rt(c);
  for (const id of r.working) if (members[id]) wickSession.drop(c, members[id]);
  r.stoppedByInterrupt = !!interrupted;
  r.gen++;
  dropTask(c.id);
  for (const ch of r.children) { if ((ch as any).abort) (ch as any).abort(); else killTree(ch); }
  r.children.clear();
  // 这一轮的收尾（拍快照、记改动、把"正在干活"改掉）由 send / review 在搭子停下后自己做
  broadcastState(c);
}

// ---------------------------------------------------------------- 审一下：找另一位队友看这一轮的改动（只看不改）

export async function review(c: any, msgId: string, reviewerId: string) {
  const r = rt(c);
  if (r.running) return { error: T('正在干活，等这一轮做完再审', 'Busy; review after this turn'), status: 409 };
  const target = c.messages.find((x: any) => x.id === msgId);
  const p = getProject(c.codeProject);
  const m0 = members[reviewerId];
  if (!target || !p || !m0) return { error: 'not found', status: 404 };
  const changes: Change[] = target.changes || [];
  if (!changes.length) return { error: T('这一轮没有改文件，没什么可审的', 'Nothing changed in this turn'), status: 400 };
  const ask = [...c.messages].slice(0, c.messages.indexOf(target)).reverse().find((x: any) => x.from === 'boss');
  let diff = changes.map(changeUnified).join('\n\n');
  if (diff.length > 60000) diff = diff.slice(0, 60000) + '\n…（太长，后面省略）';
  const prompt = [
    `你是 ${m0.name}，在 HolaBot 的「编程」模式里帮用户审一下 ${members[target.from] ? members[target.from].name : '另一位搭子'} 刚做的改动。项目路径 ${p.path}（当前目录），需要时可以读项目里的文件，但这次只看不改：不要改任何文件，也不要运行会改动东西的命令。`,
    '',
    `【用户当时的要求】\n${ask ? ask.text : '（没找到）'}`,
    '',
    `【搭子的回答】\n${clip(target.text || '', 3000)}`,
    '',
    `【这一轮的改动】\n${diff}`,
    '',
    '请检查：有没有改错、漏改、会出问题的地方（边界情况、报错处理、和项目原有写法不一致、测试没覆盖到的）。',
    '每条意见一行，开头标【要改】或【可选】，写清楚哪个文件第几行、为什么、建议怎么改。没问题就直接说没问题。',
    '最后单独一行写结论：【结论】通过 或 【结论】要改',
    replyLangRule(),
  ].join('\n');
  r.running = true;
  r.stoppedByInterrupt = false;
  const myGen = ++r.gen;
  let releaseDone: () => void = () => {};
  const doneP = new Promise<void>((res) => { releaseDone = res; });
  activeDone.set(c.id, doneP);
  try {
    const m = variant(m0, false);
    const msg: any = newMsg(c, m.id, '', { status: 'running', startedAt: Date.now(), reason: 'code-review', reviewOf: msgId });
    r.working.add(m.id);
    broadcastState(c);
    let res: any;
    try { res = await runMember(c, m, prompt, msg, [], null, null, ''); } catch (e: any) { res = { code: -1, text: '', err: e.message }; }
    const partial = String(msg.draft || '').trim();
    r.working.delete(m.id);
    clearDraft(msg);
    msg.endedAt = Date.now();
    if (myGen !== r.gen) {
      msg.status = 'stopped';
      if (r.stoppedByInterrupt) {
        msg.interrupted = true;
        if (!msg.text) msg.text = partial ? partial + '\n\n' + T('（已按你的新指令停下）', '(Stopped for your new instruction)') : T('（已按你的新指令停下）', '(Stopped for your new instruction)');
      } else if (!msg.text) {
        msg.text = T('（被叫停了）', '(Stopped)');
      }
    } else if (res.text) {
      const v = res.text.match(/【结论】\s*(通过|要改)/);
      msg.verdict = v ? (v[1] === '通过' ? 'pass' : 'fix') : /【要改】/.test(res.text) ? 'fix' : 'pass';
      msg.text = res.text.replace(/\n?【结论】\s*(通过|要改)\s*$/, '').trim() || res.text;
      msg.status = 'done';
    } else { msg.status = 'error'; msg.text = T('没审成，出错了。', "Review failed.") + (res.err ? '\n\n' + clip(res.err, 600) : '') + loginHint(m); }
    update(c, msg);
    r.running = false;
    broadcastState(c);
    return { ok: true, msg: msg.id };
  } finally {
    if (activeDone.get(c.id) === doneP) activeDone.delete(c.id);
    releaseDone();
  }
}
