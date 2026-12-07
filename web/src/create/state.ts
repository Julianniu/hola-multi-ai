// 创作模式的数据：画布列表、当前画布（节点、连线）、各家模型、选中的节点
import { create } from 'zustand';
import type { Node, Edge, Viewport } from '@xyflow/react';
import { get, post, onEvent, TOKEN, type Json } from '../api.ts';

type St = {
  canvases: Json[];
  id: string;
  title: string;
  nodes: Node[];
  edges: Edge[];
  viewport: Viewport | null;
  providers: Json[];
  sel: string;
  settings: boolean;
  tab: 'hola' | 'node';
  set: (p: Partial<St>) => void;
};
export const useCreate = create<St>((set) => ({ canvases: [], id: '', title: '', nodes: [], edges: [], viewport: null, providers: [], sel: '', settings: false, tab: 'hola', set: (p) => set(p) }));
export const C = () => useCreate.getState();

export const fileUrl = (canvas: string, rel: string) => `/api/create/file?canvas=${encodeURIComponent(canvas)}&path=${encodeURIComponent(rel)}&t=${encodeURIComponent(TOKEN)}`;
export const isImg = (f: string) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(f);
export const isVid = (f: string) => /\.(mp4|webm|mov|m4v)$/i.test(f);

export async function loadList() { const j = await get('create/list'); C().set({ canvases: j.canvases || [] }); return j.canvases || []; }
export async function loadProviders() { const j = await get('create/providers'); C().set({ providers: j.providers || [] }); }
export async function openCanvas(id: string, selectNodeId = '') {
  await flush();
  const j = await get('create/canvas?id=' + encodeURIComponent(id));
  if (j.status !== 200) return;
  try { localStorage.setItem('hola5.canvas', id); } catch (_) {}
  const nodes = (j.nodes || []).map(toFlow).map((n: Node) => (selectNodeId ? { ...n, selected: n.id === selectNodeId } : n));
  C().set({
    id,
    title: j.title,
    nodes,
    edges: (j.edges || []).map(edgeFlow),
    viewport: j.viewport || null,
    sel: selectNodeId || '',
    settings: false,
    ...(selectNodeId ? { tab: 'node' } : {}),
  });
}
export async function newCanvas() {
  const j = await post('create/new', {});
  if (j.id) { await loadList(); await openCanvas(j.id); }
}
const toFlow = (n: Json): Node => ({ id: n.id, type: n.type, position: n.position, data: n.data || {}, ...(n.width ? { width: n.width } : {}), ...(n.height ? { height: n.height } : {}) });
const edgeFlow = (e: Json): Edge => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null, label: e.label, data: e.data, className: e.data && e.data.auto ? 'auto' : '' });

// 改动 0.6 秒后存一次（拖动、打字时不会每一下都存）
let timer: any = null;
export function saveSoon() { clearTimeout(timer); timer = setTimeout(flush, 600); }
export async function flush() {
  clearTimeout(timer); timer = null;
  const s = C();
  if (!s.id) return;
  await post('create/save', {
    id: s.id, title: s.title, viewport: s.viewport || undefined,
    nodes: s.nodes.map((n) => ({ id: n.id, type: n.type, position: n.position, width: n.width, height: n.height, data: strip(n.data) })),
    edges: s.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, label: e.label, data: e.data })),
  });
}
const strip = (d: any) => { const { busy, ...rest } = d || {}; return rest; };

export function patchNode(id: string, data: Json) {
  const s = C();
  s.set({ nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n)) });
  saveSoon();
}

let seq = 0;
export const newId = (p: string) => p + Date.now().toString(36) + (seq++).toString(36);

// 后台推来的：某个生成节点有了新进展；画布列表变了
onEvent((ev: Json) => {
  const s = C();
  if (ev.type === 'createRun' && ev.canvas === s.id) {
    s.set({ nodes: s.nodes.map((n) => {
      if (n.id !== ev.node) return n;
      const runs: Json[] = [...((n.data as any).runs || [])];
      const i = runs.findIndex((r) => r.id === ev.run.id);
      if (i >= 0) runs[i] = ev.run; else runs.push(ev.run);
      return { ...n, data: { ...n.data, runs, cur: ev.cur ?? (n.data as any).cur } };
    }) });
    if (ev.run.status === 'done') loadList();
  }
  if (ev.type === 'createList') s.set({ canvases: ev.canvases || [] });
  // 5.1 Hola 在后台改了画布（对话框里出图）：把新节点、新连线、换过的提示词合进来，别等刷新
  if (ev.type === 'createCanvas' && ev.canvas === s.id) {
    const byId = new Map((ev.nodes || []).map((n: Json) => [n.id, n]));
    const nodes = s.nodes.map((n) => { const x: any = byId.get(n.id); if (!x) return n; byId.delete(n.id); return { ...n, data: { ...n.data, ...x.data, runs: (n.data as any).runs || x.data.runs || [] } }; });
    for (const x of byId.values()) nodes.push(toFlow(x as Json));
    const have = new Set(s.edges.map((e) => e.id));
    // Hola 删掉的节点 / 连线（【删除】）：页面上也拿掉，否则页面下次自动保存会把它们又存回去
    const gone = new Set<string>(ev.removed || []), goneE = new Set<string>(ev.removedEdges || []);
    const keepN = nodes.filter((n) => !gone.has(n.id));
    const keepE = [...s.edges, ...(ev.edges || []).filter((e: Json) => !have.has(e.id)).map(edgeFlow)].filter((e) => !goneE.has(e.id) && !gone.has(e.source) && !gone.has(e.target));
    const nextSel = ev.select && keepN.some((n) => n.id === ev.select) ? String(ev.select) : (gone.has(s.sel) ? '' : s.sel);
    s.set({
      nodes: nextSel && ev.select ? keepN.map((n) => ({ ...n, selected: n.id === nextSel })) : keepN,
      edges: keepE,
      ...(nextSel !== s.sel ? { sel: nextSel } : {}),
    });
  }
});

export async function upload(file: File): Promise<string> {
  const s = C();
  const r = await fetch(`/api/create/upload?canvas=${encodeURIComponent(s.id)}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'X-Hola': '1', 'X-Hola-Token': TOKEN }, body: file });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.file;
}
