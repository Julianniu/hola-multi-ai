// Hola 5.0 · 创作模式：画布的存取。全部放在用户电脑上的工作区里：
//   工作区/创作/<画布编号>/canvas.json  —— 节点、连线、视角、标题
//   工作区/创作/<画布编号>/素材/         —— 用户放上来的图片、视频
//   工作区/创作/<画布编号>/结果/         —— 模型生成的图片、视频（下载回本机，不靠各家的临时链接）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import core from '../core.js';
import convsMod from '../convs.js';

const { WORKSPACE, T, broadcast } = core;
const { safeJoin } = convsMod;

export const CREATE_DIR = path.join(WORKSPACE, '创作');
export const ASSET_DIR = '素材';
export const RESULT_DIR = '结果';

export type Run = { id: string; at: number; status: 'queued' | 'running' | 'done' | 'error' | 'stopped'; files: string[]; error?: string; model: string; prompt: string; ms?: number; task?: string };
export type Node = { id: string; type: 'asset' | 'note' | 'gen' | 'frame'; position: { x: number; y: number }; width?: number; height?: number; data: any };
export type Edge = { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; label?: string; data?: any };
export type Canvas = { id: string; title: string; created: number; updated: number; nodes: Node[]; edges: Edge[]; viewport?: { x: number; y: number; zoom: number }; v: number };

const dirOf = (id: string) => (/^cv-[\w-]+$/.test(id) ? path.join(CREATE_DIR, id) : '');
const fileOf = (id: string) => path.join(dirOf(id), 'canvas.json');

export function list() {
  let names: string[] = [];
  try { names = fs.readdirSync(CREATE_DIR); } catch (_) {}
  const out: any[] = [];
  for (const n of names) {
    if (!/^cv-/.test(n)) continue;
    try {
      const c: Canvas = JSON.parse(fs.readFileSync(path.join(CREATE_DIR, n, 'canvas.json'), 'utf8'));
      // 缩略图：最近一次生成的第一张图，没有就用第一个素材
      let thumb = '';
      for (const nd of [...c.nodes].reverse()) {
        if (nd.type === 'gen') { const r = (nd.data.runs || []).find((x: Run) => x.status === 'done' && x.files.length && /\.(png|jpe?g|webp)$/i.test(x.files[0])); if (r) { thumb = r.files[0]; break; } }
        if (nd.type === 'asset' && /\.(png|jpe?g|webp|gif)$/i.test(nd.data.file || '') && !thumb) thumb = nd.data.file;
      }
      out.push({ id: c.id, title: c.title, updated: c.updated, created: c.created, nodes: c.nodes.length, thumb });
    } catch (_) {}
  }
  return out.sort((a, b) => b.updated - a.updated);
}

export function load(id: string): Canvas | null {
  if (!dirOf(id)) return null;
  try { return JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch (_) { return null; }
}

// 原子写：先写临时文件再改名；坏了的旧文件留一份 .prev
export function save(c: Canvas) {
  const f = fileOf(c.id);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  c.updated = Date.now();
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(c));
  try { if (fs.existsSync(f)) fs.copyFileSync(f, f + '.prev'); } catch (_) {}
  fs.renameSync(tmp, f);
}

export function create(title?: string): Canvas {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const id = `cv-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${crypto.randomBytes(2).toString('hex')}`;
  const c: Canvas = { id, title: title || T('新画布', 'New canvas'), created: Date.now(), updated: Date.now(), nodes: [], edges: [], v: 1 };
  fs.mkdirSync(path.join(dirOf(id), ASSET_DIR), { recursive: true });
  fs.mkdirSync(path.join(dirOf(id), RESULT_DIR), { recursive: true });
  save(c);
  broadcast({ type: 'createList', canvases: list() });
  return c;
}

// 5.1 Hola 在后台删掉的节点 / 连线：2 分钟内页面再存进来也不复活（页面那份可能还是删之前的）
const removed = new Map<string, Map<string, number>>();
export function markRemoved(canvasId: string, ids: string[]) {
  const m = removed.get(canvasId) || new Map<string, number>();
  for (const x of ids) m.set(x, Date.now());
  removed.set(canvasId, m);
}
function removedBy(canvasId: string) {
  const m = removed.get(canvasId);
  const out = new Set<string>();
  if (!m) return out;
  for (const [k, t] of m) { if (Date.now() - t < 120000) out.add(k); else m.delete(k); }
  return out;
}

// 页面存进来的：节点和连线整份换掉，但生成记录（runs）以后台为准（页面上可能是旧的）
export function update(id: string, patch: Partial<Canvas>) {
  const c = load(id);
  if (!c) return null;
  if (typeof patch.title === 'string') c.title = patch.title.slice(0, 60) || c.title;
  if (patch.viewport) c.viewport = patch.viewport;
  // 5.1 Hola 刚在后台改过的节点 / 连线（data.byHola = 时间）：页面那份可能还是旧的，15 秒内以后台为准、不被页面覆盖或删掉
  const fresh = (x: any) => x && x.data && x.data.byHola && Date.now() - x.data.byHola < 15000;
  const gone = removedBy(id);
  if (Array.isArray(patch.nodes)) {
    const old = new Map(c.nodes.map((n) => [n.id, n]));
    const next = patch.nodes.slice(0, 2000).filter((n: any) => !gone.has(String(n.id))).map((n: any) => {
      const o = old.get(n.id);
      let data = { ...(n.data || {}) };
      if (o && fresh(o) && (n.data || {}).byHola !== o.data.byHola) data = { ...data, ...o.data };
      if (o && o.type === 'gen') { data.runs = o.data.runs || []; }
      return { id: String(n.id), type: n.type, position: n.position, width: n.width, height: n.height, data };
    });
    const ids = new Set(next.map((n: any) => n.id));
    c.nodes = [...next, ...c.nodes.filter((n) => fresh(n) && !ids.has(n.id))];
  }
  if (Array.isArray(patch.edges)) {
    const next = patch.edges.slice(0, 5000).filter((e: any) => !gone.has(String(e.id)) && !gone.has(String(e.source)) && !gone.has(String(e.target))).map((e: any) => ({ id: String(e.id), source: String(e.source), target: String(e.target), sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null, label: e.label || undefined, data: e.data || undefined }));
    const ids = new Set(next.map((e: any) => e.id));
    c.edges = [...next, ...c.edges.filter((e) => fresh(e) && !ids.has(e.id))];
  }
  save(c);
  return c;
}

export function remove(id: string) {
  const d = dirOf(id);
  if (!d) return;
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  broadcast({ type: 'createList', canvases: list() });
}

export function filePath(id: string, rel: string): string | null {
  const d = dirOf(id);
  if (!d) return null;
  const r = String(rel || '').replace(/\\/g, '/');
  if (!r.startsWith(ASSET_DIR + '/') && !r.startsWith(RESULT_DIR + '/')) return null;
  return safeJoin(d, r);
}

const MEDIA = /\.(png|jpe?g|webp|gif|bmp|mp4|webm|mov|m4v|mp3|wav|m4a)$/i;
export function saveUpload(id: string, name: string, buf: Buffer): { file?: string; error?: string } {
  const d = dirOf(id);
  if (!d || !fs.existsSync(d)) return { error: 'no canvas' };
  const base = path.basename(String(name || 'file')).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'file';
  if (!MEDIA.test(base)) return { error: T('只能放图片、视频、音频', 'Images, videos and audio only') };
  const dir = path.join(d, ASSET_DIR);
  fs.mkdirSync(dir, { recursive: true });
  let out = base, i = 1;
  while (fs.existsSync(path.join(dir, out))) { const e = path.extname(base); out = path.basename(base, e) + '-' + (++i) + e; }
  fs.writeFileSync(path.join(dir, out), buf);
  return { file: ASSET_DIR + '/' + out };
}

// 生成结果存回本机：结果/时间-节点-序号.扩展名
export function resultPath(id: string, nodeId: string, idx: number, ext: string) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const name = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${nodeId.slice(-6)}-${idx + 1}${ext}`;
  return { rel: RESULT_DIR + '/' + name, abs: path.join(dirOf(id), RESULT_DIR, name) };
}
export const canvasDir = dirOf;
