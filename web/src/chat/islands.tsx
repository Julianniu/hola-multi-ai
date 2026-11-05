// 搬来的老网页结构放在哪：React 只摆出外壳（设置页、右侧预览、资料库、对话记忆、审批卡片），里面的内容是固定的老网页，
// 由 legacy/port.ts 里搬来的老代码管；弹窗、开屏、登录页放在 #root 外面的一个容器里。
// 这些地方的英文用一个只看它们的"自动翻译"（和老页面一样的词典、一样的做法），不碰 React 管的地方
import { useLayoutEffect, useRef } from 'react';
import setpageHtml from './markup/setpage.html?raw';
import splitHtml from './markup/split.html?raw';
import libviewHtml from './markup/libview.html?raw';
import drawerHtml from './markup/drawer.html?raw';
import dialogsHtml from './markup/dialogs.html?raw';
import gateHtml from './markup/gate.html?raw';
import { translateIn } from './i18n.ts';
import { useStore } from '../store.ts';

const strip = (h: string) => h.replace(/^<!--[\s\S]*?-->\n/, '');
const watched = new WeakSet<Element>();
const roots = new Set<Element>();
// 界面语言是后台连上以后才知道的：换成英文时，已经放上去的这几块整块再翻一遍
useStore.subscribe((s, p) => { if (s.lang !== p.lang) for (const r of roots) { if (r.isConnected) translateIn(r); else roots.delete(r); } });
// 只看这一块：里面新加的、改了的字都翻一遍（跳过 data-raw）
export function autoTranslate(root: Element | null) {
  if (!root || watched.has(root)) return;
  watched.add(root);
  roots.add(root);
  translateIn(root);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') { const p = (m.target as Node).parentElement; if (p) translateIn(p); }
      else if (m.type === 'attributes') translateIn(m.target as Element);
      else m.addedNodes.forEach((n) => { if (n.nodeType === 1) translateIn(n as Element); else if (n.nodeType === 3 && n.parentElement) translateIn(n.parentElement); });
    }
  }).observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
}

// 外壳：固定的 id / class，里面是老网页；React 以后重画也不会动里面（内容不变就不重设）
function Host({ tag = 'section', id, className, label, html, hidden }: { tag?: 'section' | 'div'; id: string; className: string; label?: string; html: string; hidden?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => { const el = ref.current!; if (hidden) el.hidden = true; autoTranslate(el); }, []);
  const Tag = tag as any;
  return <Tag ref={ref} id={id} className={className} aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />;
}
const SETPAGE = strip(setpageHtml), SPLIT = strip(splitHtml), LIBVIEW = strip(libviewHtml), DRAWER = strip(drawerHtml);
export const SetPageHost = () => <Host id="setPage" className="setpage" label="设置" html={SETPAGE} hidden />;
export const SplitHost = () => <Host id="split" className="split" label="文件预览" html={SPLIT} hidden />;
export const LibHost = () => <Host id="libView" className="libview" label="资料库" html={LIBVIEW} />;
export const DrawerHost = () => <Host id="drawer" className="drawer" label="对话记忆" html={DRAWER} />;
export const AsksHost = () => <Host tag="div" id="bAsks" className="basks" html="" />;

// 弹窗、开屏、登录页：只放一次，放在 body 最后（#root 外面）
export function mountOverlays() {
  if (document.getElementById('chatOverlays')) return;
  const box = document.createElement('div');
  box.id = 'chatOverlays';
  box.style.display = 'contents';
  box.innerHTML = strip(dialogsHtml) + strip(gateHtml);
  document.body.appendChild(box);
  autoTranslate(box);
}
