// 编程模式的操作：选项目、开任务、开文件、保存、看对比；后台推来的变化（文件被改、任务进展）也在这里接
import { get, post, onEvent, type Json } from '../api.ts';
import { S, t, type Tab, type FileState } from '../store.ts';
import { ask } from '../ui/ask.ts';

export const fileKey = (p: string) => 'f:' + p;
export const diffKey = (task: string, msg: string, p: string) => `d:${task}:${msg}:${p}`;

export function toast(text: string) {
  const el = document.createElement('div');
  el.className = 'toast show';
  el.textContent = text;
  el.setAttribute('role', 'status');
  Object.assign(el.style, { position: 'fixed', left: '50%', bottom: '28px', transform: 'translateX(-50%)', zIndex: '90', padding: '8px 16px', borderRadius: '14px', fontSize: '13px' });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

export async function pickFolder(): Promise<string> {
  const D = window.holaDesktop;
  if (D && D.pickFolder) return (await D.pickFolder('')) || '';
  const v = await ask(t('打开文件夹\n\n填项目文件夹的完整路径，比如 D:\\work\\shop-site', 'Open folder\n\nFull path of the project folder'), { input: '', ok: t('打开', 'Open') });
  return typeof v === 'string' ? v.trim() : '';
}

export async function openFolder(path?: string) {
  const p = path || (await pickFolder());
  if (!p) return;
  const j = await post('code/open', { path: p });
  if (j.error) { toast(j.error); return; }
  await selectProject(j.project.id);
}

export async function selectProject(id: string) {
  const st = S();
  if (st.projectId === id) return;
  st.set({ projectId: id, tabs: [], active: '', lastLocalUrl: '', files: {}, tasks: [], taskId: '', task: null, treeVer: st.treeVer + 1 });
  try { localStorage.setItem('hola5.project', id); } catch (_) {}
  const j = await get('code/tasks?project=' + encodeURIComponent(id));
  const tasks = j.tasks || [];
  S().set({ tasks });
  if (tasks.length) await selectTask(tasks[0].id);
}

export async function newTask() {
  const st = S();
  if (!st.projectId) return;
  const j = await post('code/task/new', { project: st.projectId, mate: currentMate() });
  if (j.error) { toast(j.error); return; }
  S().set({ taskId: j.id, task: j });
}
export async function selectTask(id: string) {
  const j = await get('code/task?id=' + encodeURIComponent(id));
  if (j.status === 200) S().set({ taskId: id, task: j });
}
export function currentMate(): string {
  const st = S();
  const p = st.projects.find((x) => x.id === st.projectId);
  return (st.task && st.task.mate) || (p && p.mate) || '';
}

export async function send(text: string, mate?: string) {
  const st = S();
  if (!st.projectId) return;
  if (!st.taskId) await newTask();
  const id = S().taskId;
  const j = await post('code/send', { task: id, text, mate });
  if (j.error) toast(j.error);
}
export const stop = () => post('code/stop', { task: S().taskId });

// ---------------------------------------------------------------- 编辑器里的文件

export async function loadFile(path: string, force = false): Promise<FileState | null> {
  const st = S();
  const old = st.files[path];
  if (old && !force) return old;
  const j = await get(`code/file?project=${encodeURIComponent(st.projectId)}&path=${encodeURIComponent(path)}`);
  const f: FileState = j.error ? { text: '', saved: '', hash: '', error: j.error, gone: !!j.gone } : { text: j.text ?? '', saved: j.text ?? '', hash: j.hash || '', eol: j.eol, bom: j.bom, binary: j.binary, tooBig: j.tooBig };
  S().set({ files: { ...S().files, [path]: f } });
  return f;
}

export function openTab(tab: Tab) {
  const st = S();
  const tabs = st.tabs.some((x) => x.key === tab.key) ? st.tabs : [...st.tabs, tab];
  st.set({ tabs, active: tab.key });
}
export async function openFile(path: string) {
  openTab({ key: fileKey(path), kind: 'file', path, title: path.split('/').pop() || path });
  await loadFile(path);
}
export function openDiff(task: string, msg: string, path: string) {
  openTab({ key: diffKey(task, msg, path), kind: 'diff', path, msg, task, title: (path.split('/').pop() || path) });
}
// 网页预览：只开本机网址（自己项目跑起来的开发服务器），HolaBot 自己的端口不开
export function localUrl(raw: string): string {
  let s = String(raw || '').trim().replace(/[)\].,;'"]+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = (/^\d+$/.test(s) ? 'http://localhost:' : 'http://') + s;
  let u: URL;
  try { u = new URL(s); } catch (_) { return ''; }
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (!/^https?:$/.test(u.protocol) || !(h === 'localhost' || h.endsWith('.localhost') || /^127\./.test(h) || h === '::1' || h === '0.0.0.0')) return '';
  if (h === '0.0.0.0') u.hostname = 'localhost';
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (port === (location.port || '80')) return '';
  return u.href;
}
export function openPreview(raw: string) {
  const url = localUrl(raw);
  if (!url) { toast(t('预览只开本机网址，比如 localhost:5173（外面的网页请用浏览器打开）', 'Preview only opens local addresses like localhost:5173')); return; }
  const st = S();
  const title = url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const tab: Tab = { key: 'web', kind: 'web', path: '', url, title };
  st.set({ tabs: st.tabs.some((x) => x.key === 'web') ? st.tabs.map((x) => (x.key === 'web' ? tab : x)) : [...st.tabs, tab], active: 'web' });
}
export async function closeTab(key: string) {
  const st = S();
  const tab = st.tabs.find((x) => x.key === key);
  if (tab && tab.kind === 'file') {
    const f = st.files[tab.path];
    if (f && f.text !== f.saved && !(await ask(t(`${tab.title} 还没保存\n\n关掉会丢掉这些改动。`, `${tab.title} has unsaved changes\n\nClosing will discard them.`), { ok: t('不保存，关掉', 'Discard'), tone: 'danger' }))) return;
  }
  const i = st.tabs.findIndex((x) => x.key === key);
  const tabs = st.tabs.filter((x) => x.key !== key);
  const files = { ...st.files };
  if (tab && tab.kind === 'file' && !tabs.some((x) => x.kind === 'file' && x.path === tab.path)) delete files[tab.path];
  st.set({ tabs, files, active: st.active === key ? (tabs[Math.max(0, i - 1)] || { key: '' }).key : st.active });
}

export function editText(path: string, text: string) {
  const st = S();
  const f = st.files[path];
  if (!f) return;
  st.set({ files: { ...st.files, [path]: { ...f, text } } });
}

export async function saveFile(path: string, force = false) {
  const st = S();
  const f = st.files[path];
  if (!f || f.binary || f.tooBig) return;
  const j = await post('code/file/save', { project: st.projectId, path, text: f.text, base: f.hash, force, eol: f.eol, bom: f.bom });
  if (j.conflict) {
    if (await ask(t(`${path} 在你打开之后被改过了\n\n可能是搭子或终端里的命令改的。用你现在的版本覆盖它吗？选“取消”可以先看看磁盘上的版本。`, `${path} changed on disk after you opened it\n\nOverwrite it with your version?`), { ok: t('覆盖', 'Overwrite'), tone: 'danger' })) return saveFile(path, true);
    S().set({ files: { ...S().files, [path]: { ...f, diskChanged: true } } });
    return;
  }
  if (j.error) { toast(j.error); return; }
  S().set({ files: { ...S().files, [path]: { ...f, saved: f.text, hash: j.hash, diskChanged: false } } });
}

// 后台推来的：文件被改了（AI、终端、别的编辑器）→ 没改过的标签页直接刷新，改过的提示一下；任务有进展 → 更新右边
onEvent(async (ev: Json) => {
  const st = S();
  if (ev.type === 'codefs' && ev.project === st.projectId) {
    st.set({ treeVer: st.treeVer + 1 });
    for (const p of ev.paths as string[]) {
      const f = S().files[p];
      if (!f) continue;
      if (f.text === f.saved) await loadFile(p, true);
      else {
        const j = await get(`code/file?project=${encodeURIComponent(st.projectId)}&path=${encodeURIComponent(p)}`);
        if (j.hash && j.hash !== f.hash) S().set({ files: { ...S().files, [p]: { ...S().files[p], diskChanged: true } } });
      }
    }
  }
  const task = st.task;
  if (!task || ev.conv !== task.id) {
    if (ev.type === 'state' && ev.conv && ev.conv.id === st.taskId && task) S().set({ task: { ...task, running: !!ev.conv.running } });
    return;
  }
  if (ev.type === 'msg') {
    const list = task.messages.slice();
    const i = list.findIndex((m: Json) => m.id === ev.msg.id);
    if (i >= 0) list[i] = { ...ev.msg, draft: list[i].draft && ev.msg.status === 'running' ? list[i].draft : undefined }; else list.push(ev.msg);
    S().set({ task: { ...task, messages: list } });
  } else if (ev.type === 'proc') {
    const list = task.messages.map((m: Json) => (m.id === ev.id ? { ...m, process: [...(m.process || []), ev.item] } : m));
    S().set({ task: { ...task, messages: list } });
  } else if (ev.type === 'draft') {
    const list = task.messages.map((m: Json) => (m.id === ev.id ? { ...m, draft: ev.text } : m));
    S().set({ task: { ...task, messages: list } });
  }
});
// 搭子在等你同意 / 问你一句
onEvent((ev: Json) => {
  const tk = S().task;
  if (!tk) return;
  if (ev.type === 'codeAsk' && ev.task === tk.id) S().set({ task: { ...tk, asks: [...(tk.asks || []).filter((a: Json) => a.id !== ev.ask.id), ev.ask] } });
  if (ev.type === 'codeAskDone' && ev.task === tk.id) S().set({ task: { ...tk, asks: (tk.asks || []).filter((a: Json) => a.id !== ev.id) } });
});
export const answerAsk = (id: string, ok: boolean, text?: string, always?: boolean) => post('code/answer', { id, ok, text, always });
onEvent((ev: Json) => { if (ev.type === 'state' && ev.conv && ev.conv.id === S().taskId) { const tk = S().task; if (tk) S().set({ task: { ...tk, running: !!ev.conv.running } }); } });
