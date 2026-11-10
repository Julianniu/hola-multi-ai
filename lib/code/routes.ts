// Hola 5.0 · 编程模式的接口（/api/code/…）。http.js 先核对来源（只认本机）和这次启动的口令，再交给这里
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import core from '../core.js';
import convsMod from '../convs.js';
import membersMod from '../members.js';
import * as P from './projects.ts';
import * as S from './snap.ts';
import * as A from './agent.ts';
import * as Term from './term.ts';
import * as Ap from './approve.ts';

const { T, IS_WIN, broadcast } = core;
const { convs, homeDir, saveConv, update } = convsMod;
const { resolveCmd } = membersMod;

type Ctx = { req: any; res: any; url: URL; json: (o: any, code?: number) => void; body: () => Promise<any>; sendFile: (res: any, f: string, dl: boolean, trusted: boolean, req: any) => void; openPath: (p: string) => void };

const proj = (id: any) => P.getProject(String(id || ''));
const task = (id: any) => { const c: any = convs.get(String(id || '')); return c && c.kind === 'code' ? c : null; };
const taskView = (c: any) => ({ ...A.taskSummary(c), messages: c.messages, asks: Ap.pendingOf(c.id) });

export function state() {
  return { projects: P.projects.map(P.publicProject), mates: A.mates(), termMode: Term.mode() };
}

export async function handle(x: Ctx): Promise<boolean> {
  const { url, json } = x;
  const q = url.searchParams;
  const p = url.pathname;
  if (x.req.method === 'GET') {
    switch (p) {
      case '/api/code/state': json(state()); return true;
      case '/api/code/tree': { const pr = proj(q.get('project')); if (!pr) { json({ error: 'no project' }, 404); return true; } P.watch(pr); json(P.listDir(pr, q.get('dir') || '')); return true; }
      case '/api/code/files': { const pr = proj(q.get('project')); if (!pr) { json({ error: 'no project' }, 404); return true; } json({ files: P.allFiles(pr) }); return true; }
      case '/api/code/file': { const pr = proj(q.get('project')); if (!pr) { json({ error: 'no project' }, 404); return true; } json(P.readFile(pr, q.get('path') || '')); return true; }
      case '/api/code/raw': {
        const pr = proj(q.get('project')); const abs = pr && P.resolveIn(pr, q.get('path') || '');
        if (!abs) { x.res.writeHead(404); x.res.end(); return true; }
        x.sendFile(x.res, abs, false, false, x.req); return true;
      }
      case '/api/code/tasks': json({ tasks: A.tasksOf(String(q.get('project') || '')) }); return true;
      case '/api/code/task': { const c = task(q.get('id')); if (!c) { json({ error: 'not found' }, 404); return true; } json(taskView(c)); return true; }
      case '/api/code/diff': {
        const c = task(q.get('task')); const m = c && c.messages.find((y: any) => y.id === q.get('msg'));
        const ch = m && (m.changes || []).find((y: any) => y.path === q.get('path'));
        if (!ch) { json({ error: 'not found' }, 404); return true; }
        json({ ...S.changeDiff(ch), status: ch.status, path: ch.path }); return true;
      }
      // 这一轮改之前 / 改之后的全文（编辑器里左右对比用）
      case '/api/code/blob': {
        const c = task(q.get('task')); const m = c && c.messages.find((y: any) => y.id === q.get('msg'));
        const ch = m && (m.changes || []).find((y: any) => y.path === q.get('path'));
        if (!ch) { json({ error: 'not found' }, 404); return true; }
        const b = S.readBlob(q.get('side') === 'after' ? ch.after : ch.before);
        json({ text: b ? b.toString('utf8').replace(/^﻿/, '') : '', binary: !!(b && b.includes(0)), status: ch.status, untracked: !!ch.untracked }); return true;
      }
      case '/api/code/term/list': json({ terms: Term.list(String(q.get('project') || '')), mode: Term.mode() }); return true;
      case '/api/code/term/buffer': json({ data: Term.buffer(String(q.get('id') || '')) }); return true;
    }
    return false;
  }
  if (x.req.method !== 'POST') return false;
  const b = await x.body();
  switch (p) {
    case '/api/code/open': { const r = P.openProject(b.path); if (r.error) { json({ error: r.error }, 400); return true; } P.watch(r.project!); json({ project: P.publicProject(r.project!), tasks: A.tasksOf(r.project!.id) }); return true; }
    case '/api/code/forget': { const pr = proj(b.project); if (pr) { Term.killProject(pr.id); P.removeProject(pr.id); } json({ ok: true }); return true; }
    case '/api/code/project/set': {
      const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; }
      if (typeof b.free === 'boolean') pr.free = b.free;
      if (typeof b.mate === 'string') pr.mate = b.mate;
      P.saveProjects(); broadcast({ type: 'codeProjects', projects: P.projects.map(P.publicProject) }); json({ ok: true, project: P.publicProject(pr) }); return true;
    }
    case '/api/code/file/save': { const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; } const r = P.writeFile(pr, b.path, String(b.text ?? ''), b.base, { force: !!b.force, bom: !!b.bom, eol: b.eol }); json(r, r.error ? 400 : r.conflict ? 409 : 200); return true; }
    case '/api/code/file/new': { const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; } const r = P.makeEntry(pr, String(b.path || ''), !!b.dir); json(r, r.error ? 400 : 200); return true; }
    case '/api/code/file/rename': { const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; } const r = P.renameEntry(pr, String(b.from || ''), String(b.to || '')); json(r, r.error ? 400 : 200); return true; }
    case '/api/code/file/delete': { const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; } const r = P.deleteEntry(pr, String(b.path || '')); json(r, r.error ? 400 : 200); return true; }
    case '/api/code/reveal': { const pr = proj(b.project); const abs = pr && P.resolveIn(pr, b.path || ''); if (abs) x.openPath(fs.existsSync(abs) && fs.statSync(abs).isFile() ? path.dirname(abs) : abs); json({ ok: !!abs }); return true; }
    case '/api/code/vscode': {
      const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; }
      const r = await resolveCmd('code');
      if (!r) { json({ error: T('这台电脑上没找到 VS Code（命令 code）。装了的话，在 VS Code 里按 Ctrl+Shift+P 运行“Shell Command: Install code command”。', "VS Code (the 'code' command) isn't installed") }, 404); return true; }
      try {
        const args = [pr.path, ...(b.path ? ['-g', path.join(pr.path, String(b.path))] : [])];
        // code 在 Windows 上是 code.cmd，要经过系统的命令解释器：整条命令自己拼好，路径加引号（文件夹名里有空格时以前会被拆成两段）
        if (r.shell || /\.(cmd|bat)$/i.test(r.file)) spawn(['"' + r.file + '"', ...args.map((a) => (a === '-g' ? a : '"' + a.replace(/"/g, '') + '"'))].join(' '), [], { detached: true, stdio: 'ignore', shell: true, windowsHide: true }).unref();
        else spawn(r.file, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } catch (e: any) { json({ error: e.message }, 500); return true; }
      json({ ok: true }); return true;
    }
    case '/api/code/task/new': { const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; } const c = A.newTask(pr, String(b.mate || ''), b.title); json(taskView(c)); return true; }
    case '/api/code/task/rename': { const c = task(b.task); if (c) { c.title = String(b.title || '').slice(0, 60) || c.title; saveConv(c); broadcast({ type: 'codeTasks', project: c.codeProject, tasks: A.tasksOf(c.codeProject) }); } json({ ok: !!c }); return true; }
    case '/api/code/task/delete': {
      const c = task(b.task); if (!c) { json({ ok: true }); return true; }
      A.stop(c);
      fs.rmSync(homeDir(c), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      convs.delete(c.id);
      broadcast({ type: 'codeTasks', project: c.codeProject, tasks: A.tasksOf(c.codeProject) });
      json({ ok: true }); return true;
    }
    case '/api/code/send': {
      const c = task(b.task); if (!c) { json({ error: 'no task' }, 404); return true; }
      const text = String(b.text || '').trim(); if (!text) { json({ error: 'empty' }, 400); return true; }
      if (c.rt && c.rt.running) { json({ error: T('搭子还在干活，等这一轮做完，或者先点叫停', 'Still working') }, 409); return true; }
      A.send(c, text, { mate: b.mate }).catch(() => {});
      json({ ok: true }); return true;
    }
    case '/api/code/stop': { const c = task(b.task); if (c) A.stop(c); json({ ok: true }); return true; }
    case '/api/code/answer': json({ ok: Ap.answer(String(b.id || ''), !!b.ok, b.text ? String(b.text).slice(0, 4000) : undefined, !!b.always) }); return true;
    case '/api/code/review': {
      const c = task(b.task); if (!c) { json({ error: 'no task' }, 404); return true; }
      if (c.rt && c.rt.running) { json({ error: T('正在干活，等这一轮做完再审', 'Busy') }, 409); return true; }
      A.review(c, String(b.msg || ''), String(b.reviewer || '')).catch(() => {});
      json({ ok: true }); return true;
    }
    case '/api/code/undo': {
      // 撤销（redo=true 是恢复）这一轮的一个文件，或者不给 path 就是整轮
      const c = task(b.task); const m = c && c.messages.find((y: any) => y.id === b.msg); const pr = c && proj(c.codeProject);
      if (!m || !pr) { json({ error: 'not found' }, 404); return true; }
      if (c.rt && c.rt.running) { json({ error: T('搭子正在干活，等这一轮做完再撤销', 'Busy') }, 409); return true; }
      const list = (m.changes || []).filter((y: any) => !b.path || y.path === b.path);
      const results: any = {};
      m.undone = m.undone || {};
      for (const ch of list) {
        const r = S.revert(pr, ch, !!b.redo, !!b.force);
        results[ch.path] = r;
        if (r.ok) { if (b.redo) delete m.undone[ch.path]; else m.undone[ch.path] = true; }
      }
      update(c, m);
      json({ results }); return true;
    }
    case '/api/code/term/open': { const pr = proj(b.project); if (!pr) { json({ error: 'no project' }, 404); return true; } json(Term.open(pr.id, pr.path, b.cols, b.rows)); return true; }
    case '/api/code/term/write': json({ ok: Term.write(String(b.id || ''), String(b.data ?? '')) }); return true;
    case '/api/code/term/resize': Term.resize(String(b.id || ''), b.cols, b.rows); json({ ok: true }); return true;
    case '/api/code/term/kill': Term.kill(String(b.id || '')); json({ ok: true }); return true;
  }
  return false;
}

export function shutdown() { Term.killAll(); P.unwatchAll(); }
