// 聊天页的英文：借用老页面 public/i18n.js 的词典（同一份，两边说法不会走样）。
// 新页面不开它的自动翻译，自己调用：tz('中文') 翻一句；translateIn(el) 翻一块自己拼出来的网页（消息、卡片），跳过 data-raw
import { S } from '../store.ts';

type Dict = { D: Record<string, string>; P: [RegExp, (...m: string[]) => string | undefined][] };
const dict = (): Dict | null => (window as any).HOLA_I18N || null;

export function tz(s: string): string {
  if (s == null || S().lang !== 'en') return s;
  const d = dict();
  if (!d) return s;
  const k = String(s).trim();
  if (!k || !/[一-鿿]/.test(k)) return s;
  let v: string | undefined = d.D[k];
  if (v == null) for (const [re, fn] of d.P) { const m = k.match(re); if (m) { v = fn(...m); if (v != null) break; } }
  return v == null ? s : String(s).replace(k, v);
}

const SKIP = 'script,style,textarea,[data-raw]';
export function translateIn(root: Element | null) {
  if (!root || S().lang !== 'en') return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && n.parentElement.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let n: Node | null;
  while ((n = w.nextNode())) { const v = tz(n.nodeValue || ''); if (v !== n.nodeValue) n.nodeValue = v; }
  for (const el of [root, ...root.querySelectorAll('[placeholder],[title],[aria-label]')]) {
    if (el.closest('[data-raw]')) continue;
    for (const a of ['placeholder', 'title', 'aria-label']) { const v = el.getAttribute(a); if (v) { const t = tz(v); if (t !== v) el.setAttribute(a, t); } }
  }
}
