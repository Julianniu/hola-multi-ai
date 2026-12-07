// Hola 5.0 · 创作模式：跑一个"生成"节点。连进来的东西决定这次怎么生成：
//   图片（素材、上游生成节点当前那次的结果）→ 参考图 / 视频的首帧、尾帧
//   文字（便签、文字节点）→ 接在提示词后面
// 用的是用户自己在 设置 → 创作模型 里填的 Key（钱扣在他自己那边），结果下载回本机的"结果"文件夹
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import core from '../core.js';
import * as Store from './store.ts';
import * as Prov from './providers.ts';

const { T, broadcast } = core;

type ActiveMeta = { ac: AbortController; canvas: string; canvasTitle: string; node: string; nodeName: string; kind: 'image' | 'video'; modelName: string; runId: string; at: number };
const running = new Map<string, ActiveMeta>(); // 画布:节点 → 叫停 + 灵动岛状态同步用

const IMG = /\.(png|jpe?g|webp|gif|bmp)$/i;
const mimeOf = (f: string) => ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' } as any)[path.extname(f).toLowerCase()] || 'application/octet-stream';

// 连进来的东西：按连线的先后排好，图片编号"图片1、图片2…"，文字接在提示词后面
export function inputsOf(c: Store.Canvas, nodeId: string) {
  const ins = c.edges.filter((e) => e.target === nodeId).map((e) => c.nodes.find((n) => n.id === e.source)).filter(Boolean) as Store.Node[];
  const images: { rel: string; abs: string; from: string }[] = [];
  const texts: string[] = [];
  for (const n of ins) {
    if (n.type === 'asset' && n.data.file) {
      const abs = Store.filePath(c.id, n.data.file);
      if (abs && IMG.test(abs) && fs.existsSync(abs)) images.push({ rel: n.data.file, abs, from: n.id });
    } else if (n.type === 'gen') {
      const runs: Store.Run[] = n.data.runs || [];
      const r = runs[Math.min(runs.length - 1, n.data.cur ?? runs.length - 1)];
      const pick = r && r.files[Math.min(r.files.length - 1, n.data.pick || 0)];
      const abs = pick && Store.filePath(c.id, pick);
      if (abs && IMG.test(abs) && fs.existsSync(abs)) images.push({ rel: pick, abs, from: n.id });
    } else if (n.type === 'note' && String(n.data.text || '').trim()) texts.push(String(n.data.text).trim());
  }
  return { images, texts };
}

async function download(url: string, signal: AbortSignal): Promise<{ buf: Buffer; mime: string }> {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(T('下载结果失败：HTTP ', 'Download failed: HTTP ') + r.status);
  return { buf: Buffer.from(await r.arrayBuffer()), mime: r.headers.get('content-type') || '' };
}
const extOf = (mime: string, fallback: string) => (/png/.test(mime) ? '.png' : /jpe?g/.test(mime) ? '.jpg' : /webp/.test(mime) ? '.webp' : /mp4/.test(mime) ? '.mp4' : /webm/.test(mime) ? '.webm' : fallback);

function patchRun(canvasId: string, nodeId: string, runId: string, patch: Partial<Store.Run>) {
  const c = Store.load(canvasId);
  if (!c) return;
  const n = c.nodes.find((x) => x.id === nodeId);
  if (!n) return;
  const r = (n.data.runs || []).find((x: Store.Run) => x.id === runId);
  if (!r) return;
  Object.assign(r, patch);
  if (patch.status === 'done') n.data.cur = n.data.runs.indexOf(r);
  Store.save(c);
  const meta = running.get(canvasId + ':' + nodeId);
  const [pid, mid] = String(n.data.model || '').split(':');
  const prov = Prov.get(pid);
  const m = prov && prov.models.find((x) => x.id === mid);
  broadcast({
    type: 'createRun',
    canvas: canvasId,
    canvasTitle: c.title || '',
    node: nodeId,
    nodeName: String(n.data.name || ''),
    kind: (meta && meta.kind) || (n.data.kind === 'video' ? 'video' : 'image'),
    modelName: (meta && meta.modelName) || (m && m.name) || '',
    run: r,
    cur: n.data.cur,
  });
}

export async function run(canvasId: string, nodeId: string): Promise<{ ok?: boolean; error?: string }> {
  const c = Store.load(canvasId);
  if (!c) return { error: 'no canvas' };
  const n = c.nodes.find((x) => x.id === nodeId);
  if (!n || n.type !== 'gen') return { error: 'no node' };
  const key = canvasId + ':' + nodeId;
  if (running.has(key)) return { error: T('这个节点正在生成', 'Already generating') };
  const d = n.data || {};
  const [pid, mid] = String(d.model || '').split(':');
  const prov = Prov.get(pid);
  const model = prov && prov.models.find((m) => m.id === mid);
  if (!prov || !model) return { error: T('先选一个模型', 'Pick a model first') };
  const cfg = Prov.config(pid);
  if (!cfg) return { error: T(`还没填 ${prov.name} 的 Key：设置 → 创作模型`, `No key for ${prov.name} yet: Settings → Create models`) };
  const { images, texts } = inputsOf(c, nodeId);
  const style = String(d.style || '').trim();
  const negativePrompt = String(d.negativePrompt || '').trim();
  const basePrompt = [String(d.prompt || '').trim(), ...texts].filter(Boolean).join('\n\n');
  if (!basePrompt && !images.length) return { error: T('写一句提示词，或者连一张图进来', 'Write a prompt or connect an image') };
  const prompt = [
    basePrompt,
    style ? `Style: ${style}` : '',
    negativePrompt ? `Avoid: ${negativePrompt}` : '',
  ].filter(Boolean).join('\n');
  const seedNum = d.seed !== '' && d.seed != null && Number.isFinite(Number(d.seed)) ? Math.floor(Number(d.seed)) : undefined;
  const runRec: Store.Run = { id: 'r' + crypto.randomBytes(4).toString('hex'), at: Date.now(), status: 'running', files: [], model: d.model, prompt: basePrompt || prompt };
  n.data.runs = [...(n.data.runs || []), runRec].slice(-20);
  Store.save(c);
  const ac = new AbortController();
  running.set(key, {
    ac,
    canvas: canvasId,
    canvasTitle: c.title || '',
    node: nodeId,
    nodeName: String(n.data.name || ''),
    kind: model.kind,
    modelName: model.name,
    runId: runRec.id,
    at: runRec.at,
  });
  broadcast({
    type: 'createRun',
    canvas: canvasId,
    canvasTitle: c.title || '',
    node: nodeId,
    nodeName: String(n.data.name || ''),
    kind: model.kind,
    modelName: model.name,
    run: runRec,
    cur: n.data.cur,
  });
  const t0 = Date.now();
  (async () => {
    try {
      const refs = images.slice(0, model.refs ?? 4).map((x) => ({ mime: mimeOf(x.abs), b64: fs.readFileSync(x.abs).toString('base64'), name: path.basename(x.abs) }));
      const req = {
        model: model.id,
        prompt,
        ratio: d.ratio || '1:1',
        n: Math.max(1, Math.min(model.maxN ?? 4, Number(d.n) || 1)),
        refs,
        duration: Number(d.duration) || undefined,
        resolution: d.resolution || undefined,
        quality: d.quality || undefined,
        negativePrompt: negativePrompt || undefined,
        style: style || undefined,
        seed: seedNum,
        audio: d.audio !== false,
        signal: ac.signal,
      };
      const out = model.kind === 'video' ? await prov.video!(cfg, req, (task) => patchRun(canvasId, nodeId, runRec.id, { task })) : await prov.image!(cfg, req);
      const files: string[] = [];
      for (const [i, f] of out.files.entries()) {
        let buf: Buffer, mime = f.mime || '';
        if (f.b64) buf = Buffer.from(f.b64, 'base64');
        else { const dl = await download(f.url!, ac.signal); buf = dl.buf; mime = mime || dl.mime; }
        const p = Store.resultPath(canvasId, nodeId, i, extOf(mime, model.kind === 'video' ? '.mp4' : '.png'));
        fs.writeFileSync(p.abs, buf);
        files.push(p.rel);
      }
      if (!files.length) throw new Error(T('模型没有返回图片或视频', 'The model returned nothing'));
      patchRun(canvasId, nodeId, runRec.id, { status: 'done', files, ms: Date.now() - t0 });
    } catch (e: any) {
      const stopped = ac.signal.aborted;
      patchRun(canvasId, nodeId, runRec.id, { status: stopped ? 'stopped' : 'error', error: stopped ? T('叫停了', 'Stopped') : Prov.scrub(String(e && e.message || e)).slice(0, 600), ms: Date.now() - t0 });
    } finally { running.delete(key); }
  })();
  return { ok: true };
}

export function stop(canvasId: string, nodeId: string) { const m = running.get(canvasId + ':' + nodeId); if (m) m.ac.abort(); }
export function stopAll() { for (const m of running.values()) m.ac.abort(); }
export const isRunning = (canvasId: string, nodeId: string) => running.has(canvasId + ':' + nodeId);
export function activeJobs() {
  return [...running.values()].map(({ ac: _ac, ...rest }) => rest);
}
