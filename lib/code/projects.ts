// Hola 5.0 · 编程模式：项目（用户电脑上的代码文件夹）的登记、文件树、读写文件、文件变化提醒
// 所有路径都限定在项目文件夹里面（safeJoin），读写之外的东西（.git 内部）不碰
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import core from '../core.js';
import convs from '../convs.js';

const { DATA_DIR, T, broadcast } = core;
const { folderProblem, safeJoin } = convs;

export type Project = { id: string; path: string; name: string; created: number; opened: number; free: boolean; mate: string; git?: boolean };

export const CODE_DIR = path.join(DATA_DIR, 'code');
const FILE = path.join(CODE_DIR, 'projects.json');
export let projects: Project[] = [];
try { projects = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { projects = []; }
export function saveProjects() { fs.mkdirSync(CODE_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(projects, null, 2)); }
export function getProject(id: string): Project | undefined { return projects.find((p) => p.id === id); }
export function publicProject(p: Project) { return { ...p, git: isGitRepo(p.path), exists: fs.existsSync(p.path) }; }

export function isGitRepo(dir: string): boolean {
  try { return fs.statSync(path.join(dir, '.git')).isDirectory() || fs.statSync(path.join(dir, '.git')).isFile(); } catch (_) { return false; }
}

// 打开一个文件夹当项目：同一个文件夹只登记一次（再打开就是回到它）
export function openProject(raw: string): { project?: Project; error?: string } {
  const why = folderProblem(raw);
  if (why) return { error: T(why[0], why[1]) };
  const abs = path.resolve(String(raw).trim().replace(/^["']|["']$/g, ''));
  for (const c of convs.convs.values()) if (c.kind !== 'code' && c.folder && path.resolve(c.folder).toLowerCase() === abs.toLowerCase()) return { error: T(`这个文件夹已经是对话"${c.title}"的工作文件夹，换一个，或者先在那个对话里改回默认位置`, `This folder is already the working folder of "${c.title}"`) };
  let p = projects.find((x) => path.resolve(x.path).toLowerCase() === abs.toLowerCase());
  if (!p) {
    p = { id: 'p' + crypto.randomBytes(4).toString('hex'), path: abs, name: path.basename(abs), created: Date.now(), opened: Date.now(), free: true, mate: '' };
    projects.push(p);
  }
  p.opened = Date.now();
  saveProjects();
  ignoreHola(p);
  broadcast({ type: 'codeProjects', projects: projects.map(publicProject) });
  return { project: p };
}

// Hola 运行时要在项目里放几个临时文件（.hola/，用完就删）：git 项目把它写进本机的 .git/info/exclude，不出现在 git status 里，也不改项目的 .gitignore
export function ignoreHola(p: Project) {
  try {
    if (!fs.statSync(path.join(p.path, '.git')).isDirectory()) return;
    const f = path.join(p.path, '.git', 'info', 'exclude');
    const t = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
    if (!/^\/?\.hola\/?$/m.test(t)) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, (t && !t.endsWith('\n') ? '\n' : '') + '.hola/\n'); }
  } catch (_) {}
}

export function removeProject(id: string) {
  const i = projects.findIndex((p) => p.id === id);
  if (i >= 0) projects.splice(i, 1);
  saveProjects();
  unwatch(id);
  broadcast({ type: 'codeProjects', projects: projects.map(publicProject) });
}

// ---------------------------------------------------------------- 文件树

// 太大、不该看的文件夹：照样列出来，但标成 heavy（界面上灰掉，点开才去读）
export const HEAVY = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', 'target', 'venv', '.venv', '__pycache__', '.cache', 'coverage', '.turbo', '.gradle', '.idea', 'bin', 'obj']);
const HIDE = new Set(['.hola', '.git']);

export function resolveIn(p: Project, rel: string): string | null {
  const r = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (r.split('/').some((x) => x === '..')) return null;
  const abs = r ? safeJoin(p.path, r) : p.path;
  if (!abs) return null;
  if (r.split('/')[0] === '.hola') return null;
  return abs;
}

export function listDir(p: Project, rel: string) {
  const abs = resolveIn(p, rel);
  if (!abs) return { error: 'bad path' };
  let ents: fs.Dirent[] = [];
  try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e: any) { return { error: e.message }; }
  const items = ents.filter((e) => !(rel === '' && HIDE.has(e.name))).map((e) => {
    const full = path.join(abs, e.name);
    let size = 0, mtime = 0;
    try { const st = fs.statSync(full); size = st.size; mtime = st.mtimeMs; } catch (_) {}
    const dir = e.isDirectory();
    return { name: e.name, path: (rel ? rel + '/' : '') + e.name, dir, size, mtime, heavy: dir && HEAVY.has(e.name) };
  });
  items.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'en') : a.dir ? -1 : 1));
  return { items };
}

// 项目里的全部文件（快速打开、@ 引用用）：git 项目用 git 自己的清单（自动跳过 .gitignore 里的），否则自己走一遍
export function allFiles(p: Project, max = 20000): string[] {
  if (isGitRepo(p.path)) {
    try {
      const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: p.path, maxBuffer: 64 << 20, windowsHide: true, timeout: 15000 });
      return out.toString('utf8').split('\0').filter(Boolean).filter((f) => !f.startsWith('.hola/')).slice(0, max);
    } catch (_) {}
  }
  const out: string[] = [];
  const walk = (rel: string) => {
    if (out.length >= max) return;
    let ents: fs.Dirent[] = [];
    try { ents = fs.readdirSync(rel ? path.join(p.path, rel) : p.path, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (out.length >= max) return;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!HEAVY.has(e.name) && !HIDE.has(e.name)) walk(r); }
      else out.push(r);
    }
  };
  walk('');
  return out;
}

// ---------------------------------------------------------------- 读写文件（编辑器用）

export const MAX_EDIT = 4 << 20; // 4 MB 以上的文件不在编辑器里打开
export const sha = (b: Buffer | string) => crypto.createHash('sha1').update(b).digest('hex');
export function isBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export function readFile(p: Project, rel: string) {
  const abs = resolveIn(p, rel);
  if (!abs) return { error: 'bad path' };
  let st: fs.Stats;
  try { st = fs.statSync(abs); } catch (_) { return { error: T('文件不在了', 'File not found'), gone: true }; }
  if (!st.isFile()) return { error: 'not a file' };
  if (st.size > MAX_EDIT) return { tooBig: true, size: st.size, mtime: st.mtimeMs };
  const buf = fs.readFileSync(abs);
  if (isBinary(buf)) return { binary: true, size: st.size, mtime: st.mtimeMs, hash: sha(buf) };
  let text = buf.toString('utf8');
  const bom = text.charCodeAt(0) === 0xfeff;
  if (bom) text = text.slice(1);
  return { text, size: st.size, mtime: st.mtimeMs, hash: sha(buf), eol: /\r\n/.test(text) ? 'crlf' : 'lf', bom };
}

// 保存：base = 打开时的指纹。磁盘上的文件在这之后被别人（AI、终端里的命令）改过，就不覆盖，告诉页面有冲突
export function writeFile(p: Project, rel: string, text: string, base?: string, opts: { force?: boolean; bom?: boolean; eol?: string } = {}) {
  const abs = resolveIn(p, rel);
  if (!abs) return { error: 'bad path' };
  let cur: Buffer | null = null;
  try { cur = fs.readFileSync(abs); } catch (_) {}
  if (cur && base && sha(cur) !== base && !opts.force) return { conflict: true, hash: sha(cur) };
  let out = String(text);
  if (opts.eol === 'crlf') out = out.replace(/\r?\n/g, '\r\n');
  const buf = Buffer.from((opts.bom ? '﻿' : '') + out, 'utf8');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return { ok: true, hash: sha(buf), mtime: fs.statSync(abs).mtimeMs };
}

export function makeEntry(p: Project, rel: string, dir: boolean) {
  const abs = resolveIn(p, rel);
  if (!abs || !rel) return { error: 'bad path' };
  if (fs.existsSync(abs)) return { error: T('已经有同名的了', 'Something with that name already exists') };
  if (dir) fs.mkdirSync(abs, { recursive: true });
  else { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, ''); }
  return { ok: true };
}

export function renameEntry(p: Project, from: string, to: string) {
  const a = resolveIn(p, from), b = resolveIn(p, to);
  if (!a || !b || !from || !to) return { error: 'bad path' };
  if (fs.existsSync(b)) return { error: T('已经有同名的了', 'Something with that name already exists') };
  fs.mkdirSync(path.dirname(b), { recursive: true });
  fs.renameSync(a, b);
  return { ok: true };
}

// 删除：先挪进 Hola 的回收站（数据文件夹里，按时间分开），删错了还能找回来
export function deleteEntry(p: Project, rel: string) {
  const abs = resolveIn(p, rel);
  if (!abs || !rel) return { error: 'bad path' };
  if (!fs.existsSync(abs)) return { ok: true };
  const dest = path.join(CODE_DIR, 'trash', p.id, new Date().toISOString().replace(/[:.]/g, '-'), rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(abs, dest); } catch (_) { fs.cpSync(abs, dest, { recursive: true }); fs.rmSync(abs, { recursive: true, force: true }); }
  return { ok: true, trash: dest };
}

// ---------------------------------------------------------------- 文件变化：AI、终端、别的编辑器改了文件，编辑器里打开的标签页要跟着刷新

const watchers = new Map<string, { w: fs.FSWatcher; t: any; paths: Set<string> }>();
export function watch(p: Project) {
  if (watchers.has(p.id)) return;
  let w: fs.FSWatcher;
  try { w = fs.watch(p.path, { recursive: true }); } catch (_) { return; }
  const rec = { w, t: null as any, paths: new Set<string>() };
  w.on('change', (_ev, name) => {
    const rel = String(name || '').replace(/\\/g, '/');
    if (!rel || /(^|\/)(\.git|node_modules|\.hola)(\/|$)/.test(rel)) return;
    rec.paths.add(rel);
    clearTimeout(rec.t);
    rec.t = setTimeout(() => { broadcast({ type: 'codefs', project: p.id, paths: [...rec.paths].slice(0, 500) }); rec.paths.clear(); }, 180);
  });
  w.on('error', () => unwatch(p.id));
  watchers.set(p.id, rec);
}
export function unwatch(id: string) { const r = watchers.get(id); if (r) { try { r.w.close(); } catch (_) {} clearTimeout(r.t); watchers.delete(id); } }
export function unwatchAll() { for (const id of [...watchers.keys()]) unwatch(id); }
