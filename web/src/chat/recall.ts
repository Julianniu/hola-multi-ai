// 长期记忆（本机小模型）的设置卡：开关、模型下载进度、索引建到哪了。
// 卡片是老页面风格的一块固定结构（#recallBox 在 dialogs.html 里），文字写中文，靠 i18n.js 的词典翻成英文
import { get, post, onEvent, type Json } from '../api.ts';
import { esc, toast } from './util.ts';
import { translateIn } from './i18n.ts';

let st: Json | null = null;
const box = () => document.getElementById('recallBox');
const mb = (n: number) => (n / 1048576).toFixed(n > 10485760 ? 0 : 1);

function html(s: Json) {
  const sw = `<label class="fsst"><input type="checkbox" data-rc="on"${s.on ? ' checked' : ''} style="width:auto;margin:0 4px 0 0">开着</label>`;
  if (!s.on) return `<div class="fsrow"><span class="fsst">没开</span>${sw}</div>`;
  let line = '', btn = '';
  if (s.status === 'downloading') {
    line = `<span class="fsst">正在下载模型</span> <span class="fsst" data-raw>${mb(s.got)} / ${mb(s.size)} MB</span>`;
    btn = `<button type="button" class="btn" data-rc="cancel">取消</button>`;
  } else if (s.status === 'missing') {
    line = `<span class="fsst">还没下载模型</span>`;
    btn = `<button type="button" class="btn pri" data-rc="download">下载模型</button>`;
  } else if (s.status === 'error') {
    line = `<span class="fsst bad" data-raw>${esc(s.error || '')}</span>`;
    btn = `<button type="button" class="btn" data-rc="download">再试一次</button>`;
  } else if (s.status === 'indexing') {
    line = `<span class="fsst">正在给聊天记录建索引</span> <span class="fsst" data-raw>${s.done} / ${s.total}</span>`;
  } else if (s.status === 'ready') {
    line = `<span class="fsst ok">已就绪</span> <span class="fsst">已索引</span> <span class="fsst" data-raw>${s.chunks}</span> <span class="fsst">段记录</span>`;
    btn = `<button type="button" class="btn" data-rc="rebuild">补一遍索引</button>`;
  }
  return `<div class="fsrow">${line}${sw}</div>${btn ? `<div class="fsrow">${btn}</div>` : ''}`;
}
function render() {
  const b = box();
  if (!b || !st) return;
  b.innerHTML = html(st);
  translateIn(b);
}
async function act(action: string) {
  try { const r = await post('recall', { action }); if (r && r.error) toast(r.error); else { st = r; render(); } }
  catch (e: any) { toast(String(e && e.message || e)); }
}

let started = false;
export function startRecall() {
  if (started) return;
  started = true;
  const b = box();
  if (b) {
    b.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest('[data-rc]') as HTMLElement | null; if (t && t.tagName === 'BUTTON') act(t.dataset.rc || ''); });
    b.addEventListener('change', (e) => { const t = e.target as HTMLInputElement; if (t.dataset.rc === 'on') act(t.checked ? 'on' : 'off'); });
  }
  onEvent((ev: Json) => {
    if (ev.type === 'recall') { st = ev.recall; render(); }
    if (ev.type === 'init') get('recall').then((j) => { st = j; render(); }).catch(() => {});
  });
  get('recall').then((j) => { st = j; render(); }).catch(() => {});
}
