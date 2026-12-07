// Hola 5.0 · 创作模式的接口（/api/create/…）。http.js 先核对来源和这次启动的口令，再交给这里
import core from '../core.js';
import * as Store from './store.ts';
import * as Prov from './providers.ts';
import * as Jobs from './jobs.ts';
import * as Chat from './chat.ts';
import './vendors.ts';
import './cli.ts';

const { T } = core;
Prov.loadPlugins();

type Ctx = { req: any; res: any; url: URL; json: (o: any, code?: number) => void; body: () => Promise<any>; raw: (limit: number) => Promise<Buffer>; sendFile: (res: any, f: string, dl: boolean, trusted: boolean, req: any) => void; openPath: (p: string) => void };

export async function handle(x: Ctx): Promise<boolean> {
  const { url, json } = x;
  const q = url.searchParams;
  const p = url.pathname;
  if (x.req.method === 'GET') {
    switch (p) {
      case '/api/create/list': json({ canvases: Store.list() }); return true;
      case '/api/create/canvas': { const c = Store.load(String(q.get('id') || '')); if (!c) { json({ error: 'not found' }, 404); return true; } json(c); return true; }
      case '/api/create/providers': json({ providers: Prov.publicList() }); return true;
      case '/api/create/active': json({ jobs: Jobs.activeJobs() }); return true;
      // 5.1 画布旁边的 Hola 对话框：这块画布的对话（没有就建一个），消息走 /api/conv/:id 和 SSE msg
      case '/api/create/chat': { const c = Chat.chatOf(String(q.get('canvas') || '')); if (!c) { json({ error: 'not found' }, 404); return true; } json({ conv: c.id }); return true; }
      case '/api/create/file': {
        const f = Store.filePath(String(q.get('canvas') || ''), String(q.get('path') || ''));
        if (!f) { x.res.writeHead(404); x.res.end(); return true; }
        x.sendFile(x.res, f, q.has('download'), false, x.req); return true;
      }
    }
    return false;
  }
  if (x.req.method !== 'POST') return false;
  // 上传素材：原样的文件内容（最大 500 MB）
  if (p === '/api/create/upload') {
    const buf = await x.raw(500 << 20);
    const r = Store.saveUpload(String(q.get('canvas') || ''), String(q.get('name') || ''), buf);
    json(r, r.error ? 400 : 200); return true;
  }
  const b = await x.body();
  switch (p) {
    case '/api/create/new': json(Store.create(b.title)); return true;
    case '/api/create/save': { const c = Store.update(String(b.id || ''), b); if (!c) { json({ error: 'not found' }, 404); return true; } json({ ok: true, updated: c.updated }); return true; }
    case '/api/create/delete': Chat.dropChat(String(b.id || '')); Store.remove(String(b.id || '')); json({ ok: true }); return true;
    case '/api/create/chat/send': { const err = Chat.send(String(b.canvas || ''), String(b.text || '')); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
    case '/api/create/optimize': { const r = await Chat.optimizePrompt(b || {}); json(r, r.error ? 400 : 200); return true; }
    case '/api/create/run': { const r = await Jobs.run(String(b.canvas || ''), String(b.node || '')); json(r, r.error ? 400 : 200); return true; }
    case '/api/create/stop': Jobs.stop(String(b.canvas || ''), String(b.node || '')); json({ ok: true }); return true;
    case '/api/create/reveal': {
      const f = b.path ? Store.filePath(String(b.canvas || ''), String(b.path || '')) : Store.canvasDir(String(b.canvas || ''));
      if (f) x.openPath(f);
      json({ ok: !!f });
      return true;
    }
    case '/api/create/key': {
      if (!Prov.setConfig(String(b.provider || ''), b.fields || {})) { json({ error: 'no provider' }, 404); return true; }
      json({ ok: true, providers: Prov.publicList() }); return true;
    }
    case '/api/create/forget': Prov.forget(String(b.provider || '')); json({ ok: true, providers: Prov.publicList() }); return true;
    case '/api/create/test': {
      // 测一下 Key：真生成一张最小的图要花钱，所以只在用户点"保存并测试"时做；视频模型不测（太贵太慢）
      const prov = Prov.get(String(b.provider || ''));
      const cfg = prov && Prov.config(prov.id);
      if (!prov || !cfg) { json({ error: T('先把需要的都填上', 'Fill in the fields first') }, 400); return true; }
      if (prov.test) { try { json({ ok: true, note: await prov.test(cfg) }); } catch (e: any) { json({ error: Prov.scrub(e.message) }, 400); } return true; }
      const m = prov.models.find((y) => y.kind === 'image' && (!b.model || y.id === b.model));
      if (!m || !prov.image) { json({ ok: true, note: T('已保存（这一家只有视频模型，生成时再看能不能用）', 'Saved (video-only; checked when you generate)') }); return true; }
      try {
        const out = await prov.image(cfg, { model: m.id, prompt: 'a small blue circle on white', ratio: '1:1', n: 1, refs: [], signal: AbortSignal.timeout(120000) });
        const ok = out.files.length > 0;
        Prov.setConfig(prov.id, {}); // 记下测过
        json({ ok, note: ok ? T(`能用：${m.name} 生成了一张测试图`, `Works: ${m.name} made a test image`) : T('接口通了，但没返回图片', 'Connected but no image returned') });
      } catch (e: any) { json({ error: Prov.scrub(e.message) }, 400); }
      return true;
    }
  }
  return false;
}

export function shutdown() { Jobs.stopAll(); }
