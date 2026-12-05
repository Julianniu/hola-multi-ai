// 聊天模式要做的事：打开对话 / 私聊 / 主脑，发消息、开会、叫停，传附件
import { post, type Json } from '../api.ts';
import { C, bump, store, type Pend } from './cstore.ts';
import { renderFeed } from './feed.ts';
import { isMain, markSeen, toast } from './util.ts';
import { leaveSettings } from '../leaveSettings.ts';

// auto：不是老板点的（连上后台时自动回到上次的对话）——这时候设置页开着就让它开着
export async function openConv(id: string | null, auto?: boolean) {
  if (!auto) leaveSettings();
  const st = C();
  // 待发送的附件是传到上一个对话里的：换对话时清掉，免得带到别的对话里找不到文件
  const pending = id !== st.cur ? [] : st.pending;
  st.set({ cur: id, conv: null, kids: new Map(), pending });
  store.set('hola.cur', id || '');
  markSeen(id);
  const after = () => { for (const f of afterOpen) { try { f(!!auto); } catch (e) { console.error(e); } } };
  if (!id) { renderFeed(); bump(); after(); return; }
  const r = await fetch('/api/conv/' + id);
  if (!r.ok) { C().set({ cur: null }); renderFeed(); bump(); after(); return; }
  const conv = await r.json();
  if (C().cur !== id) return;
  C().set({ conv, kids: new Map((conv.children || []).map((k: Json) => [k.id, k])) });
  renderFeed();
  bump();
  after();
}
// 打开对话以后还要做的事（搬来的老代码登记：资料库切回聊天、对话记忆抽屉、规矩建议）。auto = 这次不是老板点的
export const afterOpen: ((auto: boolean) => void)[] = [];
export async function openHub() {
  const st = C();
  if (st.hub) return openConv(st.hub);
  const j = await post('hub');
  C().set({ hub: j.hub, group: j.group });
  return openConv(j.hub);
}
export async function openMate(id: string) {
  if (isMain(id)) { if (C().hub) openConv(C().hub); return; }
  const c = C().convs.find((x) => x.kind === 'dm' && x.peer === id);
  const cid = c ? c.id : (await post('dm/open', { member: id })).id;
  if (cid) openConv(cid);
}
export async function ensureConv(): Promise<string> {
  const st = C();
  if (st.cur && st.conv) return st.cur;
  const { id } = await post('conv/new');
  await openConv(id);
  return id;
}
export async function newClassic() { const { id } = await post('conv/new'); await openConv(id); }
// 新开一个任务（5.8）：o = { title?, project? | projectName? }，后台保证它在某个项目里；返回它所在的项目
export async function newTask(o: Json): Promise<string> { const j = await post('conv/new', o); await openConv(j.id); return j.project || ''; }

export async function send(text: string, mode?: 'discuss') {
  const st = C();
  const atts = st.pending.filter((p) => p.done).map((p) => ({ path: p.path }));
  if (!text && !atts.length) return false;
  if (st.pending.some((p) => !p.done)) { toast('附件还在上传'); return false; }
  const id = await ensureConv();
  // 引用（5.7.4）：只带这个对话里选的那一条
  const q = st.quote && st.quote.forConv === id ? st.quote : null;
  C().set({ pending: [], quote: null });
  try {
    const j = await post('send', { conv: id, text, attachments: atts, ...(mode === 'discuss' ? { mode } : {}), ...(q ? { quote: { msg: q.msg, ...(q.conv ? { conv: q.conv } : {}), ...(q.row != null ? { row: q.row } : {}), ...(q.card != null ? { card: q.card } : {}) } } : {}) });
    if (j && j.quoteLost) toast('引用的那条消息找不到了，这句话没带引用');
  } catch (_) { toast('发送失败：Hola 后台可能没在运行'); }
  return true;
}
export function stop() { const cur = C().cur; if (cur) post('stop', { conv: cur }); }

export async function addFiles(files: File[]) {
  if (!files.length) return;
  const id = await ensureConv();
  for (const f of files) {
    const name = f.name && f.name !== 'image.png' ? f.name : `粘贴图片-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.png`;
    const p: Pend = { name, done: false, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : '' };
    C().set({ pending: [...C().pending, p] });
    try {
      const r = await fetch(`/api/upload?conv=${id}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'application/octet-stream' }, body: f });
      const info = await r.json(); if (!r.ok || info.error) throw new Error(info.error);
      Object.assign(p, { done: true, path: info.path, name: info.name });
      C().set({ pending: [...C().pending] });
    } catch (_) { C().set({ pending: C().pending.filter((x) => x !== p) }); toast('上传失败：' + name); }
  }
}
export function removePending(i: number) { const l = [...C().pending]; l.splice(i, 1); C().set({ pending: l }); }

export async function setActive(memberId: string, all: string[]) {
  const id = await ensureConv(); const c = C().convs.find((x) => x.id === id);
  const cur = c && Array.isArray(c.active) ? all.filter((x) => c.active.includes(x)) : all;
  const a = cur.includes(memberId) ? cur.filter((x) => x !== memberId) : [...cur, memberId];
  if (c) c.active = a;
  bump();
  await post('conv/active', { conv: id, active: a });
}

// 文件链接 / 预览（右侧分屏还没搬过来：先在新窗口里打开）
const IMG_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i, PREVIEW_RE = /\.(docx|xlsx|pptx|pdf|csv|tsv|md|txt|json)$/i;
const furl = (p: string, cv: string, dl?: boolean) => `/files/${cv}/${p.split('/').map(encodeURIComponent).join('/')}${dl ? '?download' : ''}`;
export function openPreview(rel: string, cv: string) { window.open(IMG_RE.test(rel) ? furl(rel, cv) : `/preview/${cv}/${rel.split("/").map(encodeURIComponent).join("/")}`, "_blank"); }
export function openFileLink(rel: string, cv: string) {
  if (/\/$/.test(rel) || !/\.[A-Za-z0-9]{1,8}$/.test(rel)) { post('open', { conv: cv, file: rel.replace(/\/$/, '') }); return; }
  if (PREVIEW_RE.test(rel) || IMG_RE.test(rel)) { openPreview(rel, cv); return; }
  location.href = furl(rel, cv, true);
}
