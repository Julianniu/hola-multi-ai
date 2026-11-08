// Hola 5.0 · 编程模式的终端。两种：
// - 完整终端（pty）：桌面版外壳带的 node-pty（和 VS Code 同款），能跑 vim 这类占满窗口的程序。外壳启动时用 setBackend 交进来
// - 简化终端（line）：没有外壳（网页版 / 压缩包版）或者旧外壳时用。一行一条命令，普通命令（npm、git、python、跑测试、开网页服务）都行
// 输出用事件推给页面（type: term），页面用 xterm.js 显示；最近的输出留一份，页面刷新后接着显示
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import core from '../core.js';
import members from '../members.js';
import tools from '../tools.js';

const { IS_WIN, broadcast, T } = core;
const { killTree, decodeOut } = members;

export type PtyHandle = { onData(cb: (d: string) => void): void; onExit(cb: (code: number) => void): void; write(d: string): void; resize(c: number, r: number): void; kill(): void };
export type PtyBackend = { v: number; spawn(o: { file: string; args: string[]; cwd: string; cols: number; rows: number; env: Record<string, string> }): PtyHandle };

let backend: PtyBackend | null = null;
export function setBackend(b: PtyBackend | null) { backend = b && b.v === 1 ? b : null; }
export function mode(): 'pty' | 'line' { return backend ? 'pty' : 'line'; }

type Term = { id: string; project: string; title: string; mode: 'pty' | 'line'; cwd: string; buf: string; pty?: PtyHandle; child?: any; alive: boolean; at: number };
const terms = new Map<string, Term>();
let seq = 0;
const MAX_BUF = 256 * 1024;

function emit(t: Term, data: string) {
  t.buf = (t.buf + data).slice(-MAX_BUF);
  broadcast({ type: 'term', id: t.id, data });
}

const shellOf = () => (IS_WIN ? { file: 'powershell.exe', args: ['-NoLogo', ...(tools.psShims() ? ['-NoExit', '-Command', tools.psShims()] : [])] } : { file: process.env.SHELL || '/bin/bash', args: ['-l'] });
const prompt = (t: Term) => (IS_WIN ? `PS ${t.cwd}> ` : `${path.basename(t.cwd)} $ `);

export function open(project: string, cwd: string, cols = 100, rows = 24, title = '') {
  const id = 't' + (++seq) + '-' + Date.now().toString(36);
  const t: Term = { id, project, title: title || (IS_WIN ? 'PowerShell' : 'bash'), mode: mode(), cwd, buf: '', alive: true, at: Date.now() };
  terms.set(id, t);
  if (backend) {
    const sh = shellOf();
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string' && k !== 'ANTHROPIC_API_KEY') env[k] = v;
    try {
      t.pty = backend.spawn({ file: sh.file, args: sh.args, cwd, cols, rows, env });
      t.pty.onData((d) => emit(t, d));
      t.pty.onExit((code) => { t.alive = false; broadcast({ type: 'termExit', id, code }); });
      return info(t);
    } catch (e: any) { t.mode = 'line'; emit(t, T(`\r\n（完整终端没开起来：${e.message}，换成简化终端）\r\n`, `\r\n(The full terminal didn't start: ${e.message}; using the simple terminal)\r\n`)); }
  }
  // 跟着界面语言走（以前按是不是 Windows 选，英文界面的 Windows 上也是中文）
  emit(t, T('简化终端：一行一条命令（npm、git、python 都行）。按 Ctrl+C 结束正在跑的命令。\r\n', 'Simple terminal: one command per line (npm, git, python all work). Ctrl+C stops the running command.\r\n') + prompt(t));
  return info(t);
}

const info = (t: Term) => ({ id: t.id, project: t.project, title: t.title, mode: t.mode, alive: t.alive, cwd: t.cwd });
export function list(project: string) { return [...terms.values()].filter((t) => t.project === project).map(info); }
export function buffer(id: string) { const t = terms.get(id); return t ? t.buf : ''; }

// 简化终端：页面把整行发过来（页面自己负责回显和退格）
function runLine(t: Term, line: string) {
  const cmd = line.trim();
  if (!cmd) { emit(t, prompt(t)); return; }
  const cd = cmd.match(/^(cd|chdir|Set-Location)\s*(.*)$/i);
  if (cd) {
    const target = cd[2].trim().replace(/^["']|["']$/g, '');
    const next = !target ? t.cwd : path.resolve(t.cwd, target);
    try { if (fs.statSync(next).isDirectory()) t.cwd = next; else emit(t, '不是文件夹\r\n'); } catch (_) { emit(t, '找不到这个文件夹\r\n'); }
    emit(t, prompt(t));
    return;
  }
  if (/^(cls|clear)$/i.test(cmd)) { emit(t, '\x1b[2J\x1b[H' + prompt(t)); return; }
  const env = { ...process.env, FORCE_COLOR: '1' } as Record<string, string | undefined>;
  delete env.ANTHROPIC_API_KEY;
  const args = IS_WIN ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; ' + tools.psShims() + cmd] : ['-lc', cmd];
  const child = spawn(IS_WIN ? 'powershell.exe' : '/bin/bash', args, { cwd: t.cwd, env, windowsHide: true });
  t.child = child;
  const out = (d: Buffer) => emit(t, decodeOut(d).replace(/\r?\n/g, '\r\n'));
  child.stdout.on('data', out);
  child.stderr.on('data', out);
  child.on('error', (e: any) => emit(t, e.message + '\r\n'));
  child.on('close', (code: number) => { t.child = null; emit(t, (code ? `\x1b[90m（退出码 ${code}）\x1b[0m\r\n` : '') + prompt(t)); });
}

export function write(id: string, data: string) {
  const t = terms.get(id);
  if (!t || !t.alive) return false;
  if (t.pty) { t.pty.write(data); return true; }
  if (data === '\x03') { if (t.child) { killTree(t.child); emit(t, '^C\r\n'); } else emit(t, '^C\r\n' + prompt(t)); return true; }
  // 有命令在跑：输入交给它（比如回答 y/n）；没在跑：当成新的一行命令
  if (t.child) { try { t.child.stdin.write(data.replace(/\r?$/, '\n')); } catch (_) {} return true; }
  runLine(t, data.replace(/[\r\n]+$/, ''));
  return true;
}
export function resize(id: string, cols: number, rows: number) { const t = terms.get(id); if (t && t.pty) try { t.pty.resize(Math.max(10, cols | 0), Math.max(4, rows | 0)); } catch (_) {} }
export function kill(id: string) {
  const t = terms.get(id);
  if (!t) return;
  t.alive = false;
  if (t.pty) try { t.pty.kill(); } catch (_) {}
  if (t.child) killTree(t.child);
  terms.delete(id);
}
export function killProject(project: string) { for (const t of [...terms.values()]) if (t.project === project) kill(t.id); }
export function killAll() { for (const id of [...terms.keys()]) kill(id); }
