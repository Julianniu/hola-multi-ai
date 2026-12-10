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
import taskContext from '../memory/task-context.js';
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

function fullPrompt(c: any, m: any, p: Project, text: string, free: boolean, userEdits: string[], context = '') {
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
    context,
    '',
    replyLangRule(),
    '',
    `【用户这次说的】\n${text}`,
  ].filter((x) => x !== '').join('\n');
}
function deltaPrompt(text: string, userEdits: string[], context = '') {
  return [
    userEdits.length ? `【用户自己刚改过的文件】${userEdits.slice(0, 30).join('、')}（以磁盘上现在的内容为准）\n` : '',
    context,
    `【用户这次说的】\n${text}`,
  ].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- 一轮

const afterOf = new Map<string, Manifest>(); // 每个任务上一轮结束时的快照：下一轮开始时比一比，就知道用户自己改了什么
// 当前进程处理完本轮再起下一轮；这段时间收到的补充按发送顺序一起处理，每条都单独留在聊天记录里。
type CodeInput = { id: string; text: string; mate?: string };
type CodeTurn = { goal: string; notes: string[]; pending: CodeInput[]; result?: any; review?: { target: string; reviewer: string }; stopped?: boolean };

function userInputs(messages: any[], ids: string[]) {
  const selected = new Set(ids);
  return messages.filter((m) => m.from === 'boss' && selected.has(m.id));
}

function supplementContext(c: any, active: CodeTurn) {
  const original = c.messages.find((m: any) => m.id === active.goal);
  const previous = userInputs(c.messages, active.notes);
  const last = active.result;
  return [
    '【同一项工作的补充】继续原任务，保留不受补充影响的要求。核对上一轮进展和磁盘现状，只做还需要调整的部分。',
    original && '原任务：' + original.text,
    ...previous.map((m: any) => '此前补充：' + m.text),
    last && '上一步结果：' + clip(last.text || '', 1600),
    last?.changes?.length && '上一步改动文件：' + last.changes.slice(0, 30).map((ch: Change) => ch.path).join('、'),
  ].filter(Boolean).join('\n');
}

function finishTurn(c: any, active: CodeTurn) {
  const r = rt(c);
  r.running = false;
  delete r.codeTurn;
  const pending = active.pending;
  if (!pending.length) {
    broadcastState(c);
    broadcast({ type: 'codeTasks', project: c.codeProject, tasks: tasksOf(c.codeProject) });
    return;
  }
  const text = pending.map((x) => x.text).join('\n');
  const goal = active.stopped ? pending[0].id : active.goal;
  const notes = active.stopped ? pending.slice(1).map((x) => x.id) : [...active.notes, ...pending.map((x) => x.id)];
  if (active.review && !active.stopped) {
    const { target, reviewer } = active.review;
    startWork(c, review(c, target, reviewer, notes, active.result?.text));
  } else {
    startWork(c, runCode(c, text, goal, pending[pending.length - 1].mate, active.stopped || core.wick('taskContext') ? '' : supplementContext(c, active), notes));
  }
}

function startWork(c: any, work: Promise<{ error?: string } | { ok: boolean; msg: string }>) {
  const report = (error: string) => {
    if (!convs.has(c.id)) return;
    convsMod.sys(c, T('未能开始或完成这一步：', 'Could not start or finish this step: ') + error);
    broadcastState(c);
    broadcast({ type: 'codeTasks', project: c.codeProject, tasks: tasksOf(c.codeProject) });
  };
  void work.then((result) => { if ('error' in result && result.error) report(result.error); }).catch((e) => report(String(e?.message || e)));
}

export function send(c: any, text: string, opts: { mate?: string } = {}) {
  const p = getProject(c.codeProject);
  if (!p || !fs.existsSync(p.path)) return { error: T('项目文件夹不在了', 'The project folder is gone'), status: 404 };
  if (!members[opts.mate || c.mate] && !defaultMate(p)) return { error: T('还没有能干活的搭子', 'No teammate can work yet'), status: 400 };
  const r = rt(c);
  const active: CodeTurn | undefined = r.codeTurn;
  if (active) {
    const goal = active.stopped ? active.pending[0]?.id : active.goal;
    const msg = newMsg(c, 'boss', text, goal ? {
      reason: 'supplement', supplementOf: goal,
      ...(!active.stopped && active.review ? { reviewOf: active.review.target } : {}),
    } : {});
    active.pending.push({ id: msg.id, text, mate: opts.mate });
    return { ok: true, queued: true };
  }
  startWork(c, runCode(c, text, '', opts.mate));
  return { ok: true };
}

async function runCode(c: any, text: string, goal: string, mate?: string, context = '', notes: string[] = []) {
  const r = rt(c);
  const p = getProject(c.codeProject);
  if (!p || !fs.existsSync(p.path)) return { error: T('项目文件夹不在了', 'The project folder is gone'), status: 404 };
  if (mate && members[mate]) { c.mate = mate; p.mate = mate; }
  const m0 = members[c.mate] || members[defaultMate(p)];
  if (!m0) return { error: T('还没有能干活的搭子：登录一个命令行工具（Claude Code、Codex…），或者在设置 → 队友里加一个 API 模型', 'No teammate can work yet'), status: 400 };
  c.mate = m0.id;
  if (c.title === T('新任务', 'New task') || c.title === '新任务' || c.title === 'New task') c.title = clip(text.replace(/\s+/g, ' '), 24);
  const active: CodeTurn = { goal: goal || newMsg(c, 'boss', text).id, notes, pending: [] };
  r.codeTurn = active;
  r.running = true;
  const myGen = ++r.gen;
  try {
    watch(p);
    broadcastState(c);
    const before = snapshot(p);
    const prev = afterOf.get(c.id);
    const userEdits = prev ? changesBetween(prev, before).map((x) => x.path) : [];
    const free = p.free !== false;
    const msg: any = newMsg(c, m0.id, '', { status: 'running', startedAt: Date.now(), reason: 'code', codeInputs: [active.goal, ...notes] });
    active.result = msg;
    const useTaskContext = core.wick('taskContext');
    let taskId: string | null = active.goal;
    const inputSources = new Set<string>([active.goal, ...notes]);
    if (useTaskContext) context = taskContext.buildTask(c, { goalId: active.goal, through: msg.id, reason: 'code', collect: (receipt) => {
      taskId = receipt.taskId || active.goal;
      for (const id of receipt.sources) inputSources.add(id);
    } });
    // Bind the fingerprint to what was used to construct the request, before awaiting any provider.
    const inputEvidence = wickSession.contextReceipt(c, [...inputSources]);
    const ap = free ? { m: variant(m0, true), done() {} } : withApproval(c, variant(m0, false), msg);
    const m = ap.m;
    r.working.add(m.id);
    broadcastState(c);
    let res: any, sess: any;
    try {
      sess = wickSession.current(c, m);
      // A prior provider session can contain a different assignment, or original wording since corrected locally.
      if (sess && (sess.hashes?.taskId !== taskId || sess.hashes?.useTaskContext !== useTaskContext ||
        !wickSession.contextValid(c, sess.hashes?.codeEvidence))) { wickSession.drop(c, m); sess = null; }
      if (sess && !wickSession.begin(c, m, sess)) sess = null;
      let prompt = sess ? deltaPrompt(text, userEdits, context) : '';
      if (!sess) { sess = wickSession.fresh(c, m); prompt = fullPrompt(c, m, p, text, p.free !== false, userEdits, context); }
      msg.promptChars = prompt.length;
      if (sess) msg.resumed = !sess.fresh;
      res = await runMember(c, m, prompt, msg, [], () => fullPrompt(c, m, p, text, p.free !== false, userEdits, context), sess, '');
      if (sess && !sess.fresh && !res.text && res.restartSafe && myGen === r.gen) {
        addProc(c, msg, 'log', T('接着上次的会话没成功，换成完整的说明重来一次。', "Couldn't resume; starting over with the full prompt."));
        wickSession.drop(c, m);
        sess = wickSession.fresh(c, m);
        msg.resumed = false;
        res = await runMember(c, m, fullPrompt(c, m, p, text, p.free !== false, userEdits, context), msg, [], null, sess, '');
      }
    } catch (e: any) { res = { code: -1, text: '', err: e.message }; }
    ap.done();
    // 叫停了也照样记下改动：做到一半改了的文件也要能撤销
    const after = snapshot(p);
    afterOf.set(c.id, after);
    const changes = changesBetween(before, after);
    msg.changes = changes;
    if (after.partial) msg.changesPartial = true;
    r.working.delete(m.id);
    clearDraft(msg);
    msg.endedAt = Date.now();
    if (myGen !== r.gen) {
      msg.status = 'stopped';
      if (!msg.text) msg.text = T('（被叫停了）', '(Stopped)');
    } else if (res.text) { msg.text = res.text; msg.status = res.code === 0 ? 'done' : 'error'; }
    else { msg.status = 'error'; msg.text = T('没能完成，出错了。', "Couldn't finish, something went wrong.") + (res.err ? T('\n\n错误信息：\n', '\n\nError:\n') + clip(res.err, 800) : '') + loginHint(m); msg.errRaw = clip(res.err || '', 600); }
    if (sess && myGen === r.gen) {
      if (msg.status === 'done' && res.sessionId) {
        // The owner's input fingerprints must reflect request time; the worker's
        // result and its changes are known only after the turn has finished.
        const codeEvidence = { ...sess.hashes?.codeEvidence, ...inputEvidence, ...wickSession.contextReceipt(c, [msg.id]) };
        if (!wickSession.commit(c, m, sess, { sid: res.sessionId, hashes: { taskId, useTaskContext, codeEvidence }, ctx: msg.ctx }))
          addProc(c, msg, 'log', T('续接记录未能保存，下次会重新组装上下文。', 'Could not save the session receipt. The next turn will rebuild context.'));
      } else wickSession.drop(c, m);
    }
    update(c, msg);
    saveConv(c);
    return { ok: true, msg: msg.id };
  } finally {
    finishTurn(c, active);
  }
}

export function stop(c: any) {
  const r = rt(c);
  for (const id of r.working) if (members[id]) wickSession.drop(c, members[id]);
  if (r.codeTurn) { r.codeTurn.pending.length = 0; r.codeTurn.stopped = true; }
  r.gen++;
  dropTask(c.id);
  for (const ch of r.children) { if ((ch as any).abort) (ch as any).abort(); else killTree(ch); }
  r.children.clear();
  // 这一轮的收尾（拍快照、记改动、把"正在干活"改掉）由 send / review 在搭子停下后自己做
  broadcastState(c);
}

// ---------------------------------------------------------------- 审一下：找另一位队友看这一轮的改动（只看不改）

function inputsForReview(c: any, target: any) {
  const before = c.messages.slice(0, c.messages.indexOf(target));
  if (Array.isArray(target.codeInputs)) return userInputs(before, target.codeInputs);
  // 旧版本没有保存回合的输入编号。只在当时已有的用户消息里寻找这项任务。
  const latest = [...before].reverse().find((m: any) => m.from === 'boss' && !m.reviewOf);
  if (!latest) return [];
  if (!latest.supplementOf) return [latest];
  return before.filter((m: any) => m.from === 'boss' && !m.reviewOf && (m.id === latest.supplementOf || m.supplementOf === latest.supplementOf));
}

export async function review(c: any, msgId: string, reviewerId: string, notes: string[] = [], previousReview?: string) {
  const r = rt(c);
  if (r.running) return { error: T('正在干活，等这一轮做完再审', 'Busy; review after this turn'), status: 409 };
  const target = c.messages.find((x: any) => x.id === msgId);
  const p = getProject(c.codeProject);
  const m0 = members[reviewerId];
  if (!target || !p || !m0) return { error: 'not found', status: 404 };
  const changes: Change[] = target.changes || [];
  if (!changes.length) return { error: T('这一轮没有改文件，没什么可审的', 'Nothing changed in this turn'), status: 400 };
  const inputs = inputsForReview(c, target);
  const reviewNotes = userInputs(c.messages, notes);
  let diff = changes.map(changeUnified).join('\n\n');
  if (diff.length > 60000) diff = diff.slice(0, 60000) + '\n…（太长，后面省略）';
  const prompt = [
    `你是 ${m0.name}，在 HolaBot 的「编程」模式里帮用户审一下 ${members[target.from] ? members[target.from].name : '另一位搭子'} 刚做的改动。项目路径 ${p.path}（当前目录），需要时可以读项目里的文件，但这次只看不改：不要改任何文件，也不要运行会改动东西的命令。`,
    '',
    core.wick('taskContext') ? taskContext.buildTask(c, { goalId: inputs[0]?.id, through: target.id, reason: 'code-review' }) : '',
    `【用户当时的要求】\n${inputs[0]?.text ?? '（没找到）'}`,
    ...inputs.slice(1).map((m: any) => '当时的补充：' + m.text),
    previousReview ? '【上一轮审核意见】\n' + clip(previousReview, 1600) : '',
    reviewNotes.length ? '【审核期间的补充】\n' + reviewNotes.map((m: any) => m.text).join('\n') : '',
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
  const active: CodeTurn = { goal: inputs[0]?.id || msgId, notes, pending: [], review: { target: msgId, reviewer: reviewerId } };
  r.codeTurn = active;
  r.running = true;
  const myGen = ++r.gen;
  try {
    const m = variant(m0, false);
    const msg: any = newMsg(c, m.id, '', { status: 'running', startedAt: Date.now(), reason: 'code-review', reviewOf: msgId, reviewInputs: notes });
    active.result = msg;
    r.working.add(m.id);
    broadcastState(c);
    let res: any;
    try { res = await runMember(c, m, prompt, msg, [], null, null, ''); } catch (e: any) { res = { code: -1, text: '', err: e.message }; }
    r.working.delete(m.id);
    clearDraft(msg);
    msg.endedAt = Date.now();
    if (myGen !== r.gen) {
      msg.status = 'stopped';
      if (!msg.text) msg.text = T('（被叫停了）', '(Stopped)');
    } else if (res.text) {
      const v = res.text.match(/【结论】\s*(通过|要改)/);
      msg.verdict = v ? (v[1] === '通过' ? 'pass' : 'fix') : /【要改】/.test(res.text) ? 'fix' : 'pass';
      msg.text = res.text.replace(/\n?【结论】\s*(通过|要改)\s*$/, '').trim() || res.text;
      msg.status = 'done';
    } else { msg.status = 'error'; msg.text = T('没审成，出错了。', "Review failed.") + (res.err ? '\n\n' + clip(res.err, 600) : '') + loginHint(m); }
    update(c, msg);
    broadcastState(c);
    return { ok: true, msg: msg.id };
  } finally {
    finishTurn(c, active);
  }
}
