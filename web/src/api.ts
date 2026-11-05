// 和 Hola 后台说话：普通接口（X-Hola）、编程 / 创作接口（再带这次启动的口令）、实时推送（/api/events）
export const TOKEN = (document.querySelector('meta[name="hola-token"]') as HTMLMetaElement | null)?.content || '';

export type Json = Record<string, any>;

async function parse(r: Response): Promise<Json> {
  const t = await r.text();
  let j: Json;
  try { j = JSON.parse(t); } catch (_) { j = { raw: t }; }
  // 没登录：聊天里搬来的登录页在这一页弹出来；编程 / 创作单独打开时还没有登录页，回聊天页去登录
  if (r.status === 401 && j.login) { const w = window as any; if (w.__holaLogin) w.__holaLogin(); else location.href = '/'; }
  return { status: r.status, ...j };
}

export async function get(p: string): Promise<Json> {
  return parse(await fetch('/api/' + p, { headers: { 'X-Hola-Token': TOKEN } }));
}
export async function post(p: string, body: Json = {}): Promise<Json> {
  return parse(await fetch('/api/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1', 'X-Hola-Token': TOKEN }, body: JSON.stringify(body) }));
}
export const rawUrl = (project: string, path: string) => `/api/code/raw?project=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}&t=${encodeURIComponent(TOKEN)}`;

type Handler = (ev: Json) => void;
const handlers = new Set<Handler>();
export function onEvent(h: Handler) { handlers.add(h); return () => { handlers.delete(h); }; }

let es: EventSource | null = null;
export function connect() {
  if (es) return;
  es = new EventSource('/api/events');
  es.onmessage = (e) => {
    let ev: Json;
    try { ev = JSON.parse(e.data); } catch (_) { return; }
    for (const h of handlers) { try { h(ev); } catch (err) { console.error(err); } }
  };
  es.onerror = () => { /* 浏览器会自己重连 */ };
}
