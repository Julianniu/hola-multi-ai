// 聊天页的小工具：从老页面 public/app.js 原样搬过来（名字、算法都不变），换成 TypeScript
import { S } from '../store.ts';
import { C, store } from './cstore.ts';
import { tz } from './i18n.ts';
import type { Json } from '../api.ts';

export const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T | null;
export function esc(s: any) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]); }
export const EN = () => S().lang === 'en';

const BUILTIN_COLORS: Record<string, string> = { claude: '#FF5A4E', codex: '#22D39A', gemini: '#3D7BFF' };
export const enabledMembers = () => S().members.filter((m) => m.enabled);
export function member(id: string): Json { return S().members.find((m) => m.id === id) || { id, name: id }; }
export const colorOf = (id: string) => (S().members.find((m) => m.id === id) || {}).color || BUILTIN_COLORS[id] || '#8C8FB8';
export const mainId = (): string => S().settings.conclusionBy || (S().members.find((m) => m.enabled && m.role !== 'helper') || {}).id;
export const mainName = () => String(S().settings.mainName || '').trim() || 'Hola';
export const isMain = (id: string) => !!id && id === mainId();
export function nameOf(id: string) { return id === 'boss' ? (C().profile.name || tz('你')) : id === 'system' ? tz('系统') : id && id === mainId() ? mainName() : member(id).name; }

// 队友头像右下角的标：各家自己的标志（index.html 里的 #v-xxx）
const VENDORS: [string, RegExp][] = [['codebuddy', /codebuddy|workbuddy/], ['deepseek', /deepseek/], ['qwen', /qwen|dashscope|tongyi|bailian/], ['kimi', /kimi|moonshot/], ['zhipu', /zhipu|bigmodel|glm/], ['doubao', /doubao|volces|volcengine/], ['minimax', /minimax|abab/], ['wenxin', /wenxin|ernie|qianfan|baidu/], ['hunyuan', /hunyuan|tencent/], ['spark', /xfyun|xinghuo|iflytek|spark/], ['yi', /lingyi|01\.ai|\byi-/], ['baichuan', /baichuan/], ['stepfun', /stepfun|\bstep-\d/], ['grok', /grok|x\.ai/], ['mistral', /mistral|mixtral|codestral/], ['meta', /(^|[^o])llama|meta-/], ['claude', /claude|anthropic/], ['gemini', /gemini|generativelanguage|antigravity/], ['openai', /codex|openai|gpt/], ['perplexity', /perplexity|sonar/], ['ollama', /ollama|:11434/], ['openrouter', /openrouter/], ['siliconcloud', /silicon/]];
export function vendorOf(m: Json | null | undefined): string {
  if (!m || !m.id) return 'generic';
  const e = m.edit || {}, p = e.parser || '';
  if (m.builtin) { if (m.id === 'claude' || p === 'claude-stream') return 'claude'; if (m.id === 'codex' || p === 'codex-json') return 'openai'; if (m.id === 'gemini' || p === 'agy-json') return 'gemini'; if (m.id === 'codebuddy' || p === 'codebuddy-stream') return 'codebuddy'; }
  const txt = [m.name, m.id, e.baseUrl, e.model, e.cmd, m.model].join(' ').toLowerCase();
  for (const [v, re] of VENDORS) if (re.test(txt)) return v;
  return p === 'claude-stream' ? 'claude' : p === 'codex-json' ? 'openai' : p === 'agy-json' ? 'gemini' : p === 'codebuddy-stream' ? 'codebuddy' : 'generic';
}
const VBG: Record<string, string> = { claude: '#D97757', openai: '#111827', gemini: '#4285F4', deepseek: '#4D6BFE', codebuddy: '#6C4DFF' };
export const badgeBg = (id: string) => VBG[vendorOf(member(id))] || '#6B7280';
export const vendorSVG = (id: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#v-${vendorOf(member(id))}"/></svg>`;
export const orbHTML = (id: string, cls?: string) => `<span class="orb${cls ? ' ' + cls : ''}">${vendorSVG(id)}</span>`;
export const LOGO = '<svg class="logo" viewBox="0 0 256 256" aria-hidden="true"><use href="#hola-logo"/></svg>';
export function modelOf(id: string) { const m = member(id); return m.model || ({ claude: 'Claude', openai: 'Codex', gemini: 'Gemini', deepseek: 'DeepSeek' } as any)[vendorOf(m)] || m.name || ''; }
// 聊天记录里的静止头像：画好的直接用；水银的着色器还在后台编译时先放一个空位（data-still），编好了再填上、淡入
// （以前每次开页面都要停下来等编译，几百毫秒）。换深浅色时按新主题重画
const pendStill = new Set<string>(); let stillRaf = 0;
export function stillImg(id: string, px: number) {
  const M = (window as any).Merc, trio = isMain(id), k = (trio ? 't' : 'o') + px;
  const u = M && M.avatarStill ? M.avatarStill(trio, px, 0, 'peek') : '';
  if (u) return '<img class="avst" data-still="' + k + '" src="' + u + '" alt="" style="--s:' + px + 'px">';
  if (u === null) { pendStill.add(k); stillSoon(); return '<img class="avst pend" data-still="' + k + '" alt="" style="--s:' + px + 'px">'; }
  return '<span class="avst fb" style="--s:' + px + 'px"></span>';
}
// 页面空下来时再画（画一张要从显卡读回来，第一次可能要等几百毫秒，不能挡在打开对话的路上）
const idle = (f: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(f, { timeout: 400 }) : setTimeout(f, 60));
function stillSoon() { if (!stillRaf) stillRaf = idle(() => fillStills()); }
export function fillStills(all?: boolean) {
  stillRaf = 0;
  const M = (window as any).Merc;
  if (!M || !M.avatarStill) return;
  const keys = all ? new Set([...document.querySelectorAll<HTMLElement>('img[data-still]')].map((x) => x.dataset.still || '')) : new Set(pendStill);
  for (const k of keys) {
    if (!k) continue;
    const u = M.avatarStill(k[0] === 't', +k.slice(1), 0, 'try');
    if (u === null) { pendStill.add(k); continue; }
    pendStill.delete(k);
    document.querySelectorAll<HTMLImageElement>('img[data-still="' + k + '"]').forEach((img) => {
      if (!u) { const fb = document.createElement('span'); fb.className = 'avst fb'; fb.style.cssText = img.style.cssText; img.replaceWith(fb); return; }
      if (img.getAttribute('src') !== u) img.src = u;
      img.classList.remove('pend');
    });
  }
  if (pendStill.size) stillSoon();
}
try {
  new MutationObserver(() => fillStills(true)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => fillStills(true));
} catch (_) {}
export function avStillHTML(id: string) { return stillImg(id, 36) + '<span class="avb" style="background:' + badgeBg(id) + '">' + vendorSVG(id) + '</span>'; }

export function fmtTime(ts: number) { return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); }
export function timeOf(ts: number) { if (!ts) return ''; const d = new Date(ts), now = new Date(); return d.toDateString() === now.toDateString() ? fmtTime(ts) : (EN() ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : (d.getMonth() + 1) + '月' + d.getDate() + '日'); }
export function dur(ms: number) { const s = Math.max(0, Math.round(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
export function size(n: number) { return n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n > 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B'; }
export function fileUrl(p: string, dl?: boolean, cv?: string) { return `/files/${cv || C().cur}/${p.split('/').map(encodeURIComponent).join('/')}${dl ? '?download' : ''}`; }

// 用量（tokens）
export function fmtTok(n: number) { n = +n || 0; return n < 1000 ? String(n) : n < 1e6 ? (n / 1000).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'k' : (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'; }
export function usageTip(u: Json) {
  const loc = (x: any) => (+x || 0).toLocaleString();
  return EN()
    ? `Input ${loc(u.input)} tokens${u.cached ? `, of which ${loc(u.cached)} are cached (re-read context, cheaper)` : ''}\nOutput ${loc(u.output)} tokens\nOn a subscription this counts toward your plan's quota and isn't billed separately; on an API it's billed at the provider's price.`
    : `输入 ${loc(u.input)} tokens${u.cached ? `，其中 ${loc(u.cached)} 是缓存（重复读取的上下文，更省）` : ''}\n输出 ${loc(u.output)} tokens\n用订阅时计入订阅额度，不另外收费；用 API 时按服务商的价格计费。`;
}
const EFFORT_LABEL: Record<string, string> = { low: '低', medium: '中', high: '高', xhigh: '很高', max: '最高', ultra: '极限' };
export function usageLine(m: Json) {
  const parts: string[] = [];
  if (m.model) parts.push(esc(m.model) + (m.effort ? ` (${esc(EN() ? m.effort : (EFFORT_LABEL[m.effort] || m.effort))})` : ''));
  if (m.usage) parts.push(`<span title="${esc(usageTip(m.usage))}">${EN() ? 'in' : '输入'} ${fmtTok(m.usage.input)} · ${EN() ? 'out' : '输出'} ${fmtTok(m.usage.output)}</span>`);
  if (m.cost) parts.push(`<span title="${EN() ? 'Estimated cost of this reply' : '这条回复大约花了多少钱'}">¥${m.cost < 0.01 ? m.cost.toFixed(4) : m.cost.toFixed(2)}</span>`);
  return parts.length ? `<span class="usage" data-raw> · ${parts.join(' · ')}</span>` : '';
}

// markdown（老页面的写法：先转义，再认标题、列表、表格、引用、代码块；@名字 高亮；指向本对话文件夹的链接变成文件链接）
export function mentionRe() {
  const names = enabledMembers().map((m) => m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  return new RegExp('@(' + [...names, '全员', '所有人', '大家'].join('|') + ')', 'gi');
}
function inline(s: string) {
  return s.replace(/`([^`\n]+)`/g, (_, c) => '\u0001' + btoa(unescape(encodeURIComponent(c))) + '\u0001')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_m, t, u) => linkHTML(t, u))
    .replace(/(^|[\s(（])(https?:\/\/[^\s<)）]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>')
    .replace(mentionRe(), (_m, n) => { const mm = enabledMembers().find((x) => x.name.toLowerCase() === n.toLowerCase()); return `<span class="mention" ${mm ? `style="--mc:${mm.color}"` : ''}>@${n}</span>`; })
    .replace(/\u0001([^\u0001]+)\u0001/g, (_, b) => '<code>' + decodeURIComponent(escape(atob(b))) + '</code>');
}
export function convRel(u: string): string | null {
  const cur = C().cur || '';
  u = u.replace(/&amp;/g, '&').replace(/^file:\/+/i, '');
  try { u = decodeURI(u); } catch (_) {}
  u = u.replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(u) || u.startsWith('/')) { const k = u.indexOf('/' + cur + '/'); if (k < 0) return null; u = u.slice(k + cur.length + 2); }
  u = u.replace(/^\.\//, '');
  if (u.split('/').includes('..')) return null;
  return u;
}
function linkHTML(t: string, u: string) {
  u = u.trim().replace(/^&lt;/, '').replace(/&gt;$/, '').trim();
  if (/^https?:/i.test(u)) return `<a href="${u}" target="_blank" rel="noopener">${t}</a>`;
  const rel = C().cur ? convRel(u) : null;
  return rel === null ? t : `<a href="#" class="flink" data-file="${esc(rel)}" title="${esc(rel)}">${t}</a>`;
}
export function md(src: string) {
  const blocks: string[] = []; let s = String(src || '');
  s = s.replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, c) => { blocks.push('<pre><code>' + esc(c.replace(/\n$/, '')) + '</code></pre>'); return '\n\u0000' + (blocks.length - 1) + '\u0000\n'; });
  const lines = esc(s).split('\n'); const out: string[] = []; let i = 0;
  const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  while (i < lines.length) {
    const l = lines[i];
    const blk = l.match(/^\u0000(\d+)\u0000$/); if (blk) { out.push(blocks[+blk[1]]); i++; continue; }
    if (/^\s*$/.test(l)) { i++; continue; }
    const h = l.match(/^(#{1,6})\s+(.*)/); if (h) { const n = Math.min(5, h[1].length + 2); out.push(`<h${n}>${inline(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (isRow(l) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const cells = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
      let t = '<table><thead><tr>' + cells(l).map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>'; i += 2;
      while (i < lines.length && isRow(lines[i])) { t += '<tr>' + cells(lines[i]).map((c) => `<td>${c}</td>`).join('') + '</tr>'; i++; }
      out.push(t + '</tbody></table>'); continue;
    }
    if (/^\s*&gt;\s?/.test(l)) { const q: string[] = []; while (i < lines.length && /^\s*&gt;\s?/.test(lines[i])) { q.push(lines[i].replace(/^\s*&gt;\s?/, '')); i++; } out.push('<blockquote>' + inline(q.join('<br>')) + '</blockquote>'); continue; }
    const li = l.match(/^\s*([-*•]|\d+[.、)])\s+/);
    if (li) {
      const ordered = /\d/.test(li[1]); const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*([-*•]|\d+[.、)])\s+(.*)/); if (!m) break; items.push(inline(m[2])); i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*•]|\d+[.、)])\s+/.test(lines[i])) { items[items.length - 1] += '<br>' + inline(lines[i].trim()); i++; }
      }
      out.push(`<${ordered ? 'ol' : 'ul'}>` + items.map((x) => `<li>${x}</li>`).join('') + `</${ordered ? 'ol' : 'ul'}>`); continue;
    }
    const p: string[] = [];
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6})\s|^\u0000\d+\u0000$|^\s*([-*•]|\d+[.、)])\s+|^\s*&gt;/.test(lines[i]) && !(isRow(lines[i]) && p.length === 0)) { p.push(lines[i]); i++; }
    if (p.length) out.push('<p>' + inline(p.join('\n')).replace(/\n/g, '<br>') + '</p>'); else { out.push('<p>' + inline(l) + '</p>'); i++; }
  }
  return out.join('');
}

// 聊天模式（4.0）：谁在干活、群里有谁、未读
const MEETING_PH = ['initial', 'discuss', 'conclusion'];
export const busyOf = (id: string) => { for (const w of C().busy.values()) if (w.includes(id)) return true; return false; };
export const busyWord = (id: string) => { for (const [cid, w] of C().busy) if (w.includes(id)) return MEETING_PH.includes(C().busyPhase.get(cid) || '') ? '开会中…' : '打螺丝中…'; return ''; };
export const gmem = (c: Json): string[] => (c.members && c.members.length ? c.members : c.active && c.active.length ? c.active : enabledMembers().filter((m) => m.role !== 'helper').map((m) => m.id));
export const groupWho = (c: Json) => gmem(c).map(nameOf).join('、');
export const seenAt = (id: string) => +(store.get('hola.seen.' + id) || 0) || 0;
export const markSeen = (id: string | null) => { if (id) store.set('hola.seen.' + id, String(Date.now())); };
export const unread = (c: Json | undefined) => !!(c && c.id !== C().cur && c.last && c.last.from !== 'boss' && c.last.ts > seenAt(c.id));
const PHASE_WORD: Record<string, string> = { initial: '开会中 · 各自思考', discuss: '开会中 · 讨论', conclusion: '开会中 · 写结论', decided: '按你的拍板分工', review: '验收中', memory: '整理记忆' };
// 侧栏预览只要一行纯文字：去掉 Markdown 记号（**粗体**、# 标题、列表点、`代码`、[链接](…)）和换行
const plain = (s: string) => String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|>\s?|\d+[.)]\s+)/gm, '').replace(/(\*\*|__|`)/g, '').replace(/\s+/g, ' ').trim();
export function previewOf(c: Json) { if (c.running) return PHASE_WORD[c.phase] || '干活中…'; if (!c.last) return ''; return (c.last.from === 'boss' ? tz('你') + '：' : '') + plain(c.last.text); }
export function activeFor(c: Json | undefined) { const all = enabledMembers().map((m) => m.id); return c && Array.isArray(c.active) ? all.filter((id) => c.active.includes(id)) : all; }

export function toast(text: string) {
  let e = document.getElementById('toast');
  if (!e) { e = document.createElement('div'); e.id = 'toast'; e.className = 'toast'; document.body.appendChild(e); }
  e.textContent = tz(text); e.classList.add('show');
  clearTimeout((e as any)._t); (e as any)._t = setTimeout(() => e!.classList.remove('show'), 2200);
}
// 5.7.2 飞书助手 / 钉钉助手：放外部消息的那两个对话的名字
export const assistName = (ch: string) => tz(ch === 'feishu' ? '飞书助手' : '钉钉助手');
