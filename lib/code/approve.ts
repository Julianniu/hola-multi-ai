// Hola 5.0 · 编程模式：关掉"放手干"时，搭子要运行命令先问用户；搭子也可以问用户一句（ask_user）。
// 问题在编程界面右边弹成一张卡片（同意 / 不同意 / 这个任务里都同意；问题就直接打字回答），10 分钟没人理当作不同意
import crypto from 'node:crypto';
import core from '../core.js';
import convsMod from '../convs.js';
import tools from '../tools.js';
import wickTeam from '../wick-team.js';

const { T, broadcast } = core;
const { convs, addProc, rt } = convsMod;

export type Ask = { id: string; task: string; msg: string; kind: 'command' | 'question' | 'tool'; detail: string; cwd?: string; tool?: string; at: number };
const pending = new Map<string, { ask: Ask; resolve: (r: { ok: boolean; text?: string }) => void; timer: any }>();
const WAIT_MS = Number(process.env.HOLA_CODE_ASK_MS) || 10 * 60 * 1000;

export function request(c: any, msg: any, a: { kind: Ask['kind']; detail: string; cwd?: string; tool?: string }): Promise<{ ok: boolean; text?: string }> {
  const r: any = rt(c);
  if (a.kind !== 'question' && r.allowAll) return Promise.resolve({ ok: true });
  const ask: Ask = { id: crypto.randomBytes(8).toString('hex'), task: c.id, msg: msg ? msg.id : '', kind: a.kind, detail: String(a.detail || '').slice(0, 4000), cwd: a.cwd, tool: a.tool, at: Date.now() };
  if (msg) addProc(c, msg, 'tool', a.kind === 'question' ? T('问你：', 'Asks you: ') + ask.detail : T('等你同意：', 'Waiting for your OK: ') + ask.detail);
  broadcast({ type: 'codeAsk', task: c.id, ask });
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(ask.id, false, T('10 分钟没人回应', 'No answer within 10 minutes')), WAIT_MS);
    pending.set(ask.id, { ask, resolve, timer });
  });
}

function finish(id: string, ok: boolean, text?: string) {
  const p = pending.get(id);
  if (!p) return false;
  clearTimeout(p.timer);
  pending.delete(id);
  broadcast({ type: 'codeAskDone', task: p.ask.task, id, ok });
  p.resolve({ ok, text });
  return true;
}

// always = 这个任务这一轮之后都不再问（叫停或换任务前一直有效）
export function answer(id: string, ok: boolean, text?: string, always?: boolean) {
  const p = pending.get(id);
  if (p && always && ok) { const c: any = convs.get(p.ask.task); if (c) rt(c).allowAll = true; }
  return finish(id, ok, text);
}
export function pendingOf(task: string): Ask[] { return [...pending.values()].filter((p) => p.ask.task === task).map((p) => p.ask); }
export function dropTask(task: string) { for (const p of [...pending.values()]) if (p.ask.task === task) finish(p.ask.id, false, T('叫停了', 'Stopped')); }

// API 队友（Wick）：在 Hola 里直接问
tools.setAskHook((c: any, msg: any, a: any) => request(c, msg, a));

// Claude / CodeBuddy：--permission-prompt-tool mcp__hola-team__approve，问完按它要的格式回话
wickTeam.setApproveHandler(async (pass: any, args: any) => {
  const c = convs.get(pass.conv);
  if (!c) return { behavior: 'deny', message: 'task gone' };
  const msg = c.messages.find((x: any) => x.id === pass.msg);
  const name = String(args.tool_name || '');
  const input = args.input || {};
  const detail = /^(Bash|PowerShell|bash)$/i.test(name) && input.command ? String(input.command) : `${name} ${JSON.stringify(input).slice(0, 400)}`;
  const r = await request(c, msg, { kind: /^(Bash|PowerShell)$/i.test(name) ? 'command' : 'tool', detail, tool: name });
  return r.ok ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: T('用户没同意', 'The user said no') + (r.text ? '：' + r.text : '') };
});
