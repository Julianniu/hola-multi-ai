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
import { watchDeclutter } from './declutter.ts';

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
  useLayoutEffect(() => { const el = ref.current!; if (hidden) el.hidden = true; autoTranslate(el); watchDeclutter(el); }, []);
  const Tag = tag as any;
  return <Tag ref={ref} id={id} className={className} aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />;
}
// 5.1.12 放上去之前改几处（markup/*.html 要和老页面一字不差，所以在这里改）：花费 → 用量
const SETPAGE0 = strip(setpageHtml).replace('<span>花费</span>', '<span>用量</span>').replace('#i-coin', '#p-chart')
  // 5.2 接入 AI（三类：命令行队友、聚合平台、官方 API），排在「通用」后面
  .replace('<span>通用</span></button>', '<span>通用</span></button>\n    <button type="button" data-go="ai"><svg class="i"><use href="#i-brain"/></svg><span>接入 AI</span></button>');
const SETPAGE = SETPAGE0;
const SPLIT = strip(splitHtml), LIBVIEW = strip(libviewHtml), DRAWER = strip(drawerHtml);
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
  box.innerHTML = moreSettings(strip(dialogsHtml)) + strip(gateHtml);
  document.body.appendChild(box);
  autoTranslate(box);
  watchDeclutter(box);
}

// 5.1.12 设置页里新加的几项：通用 → 聊天区宽度；开会与干活 → 主脑的名字（顶栏的"编辑"去掉了）；花费 → 用量（图表放 #usageField）
function moreSettings(h: string) {
  const width = '<div class="field" data-sec="general" id="sWidthField"><label>聊天区宽度</label><div class="seg2 wide3"><button type="button" data-chatw="normal">正常</button><button type="button" data-chatw="wide">宽</button><button type="button" data-chatw="full">铺满</button></div></div>';
  // 外观（压花玻璃后面放什么）：浅色 / 深色 / 绿植 / 我的图片，点了就换（glass/look.ts 统一接 [data-look] 的点击）
  const look = '<div class="field" data-sec="general" id="sLookField"><label>外观</label><div class="seg2 look4"><button type="button" data-look="light">浅色</button><button type="button" data-look="dark">深色</button><button type="button" data-look="garden">绿植</button><button type="button" data-look="white">纯白</button><button type="button" data-look="black">纯黑</button><button type="button" data-look="photo">我的图片</button></div><input type="file" id="lookFile" accept="image/png,image/jpeg,image/webp" hidden></div>'
    // 5.6.1 玻璃质感：毛玻璃 / 压花、纹理深浅、颗粒粗细、散开多少，每款外观各记各的（里面的内容由 glass/look.ts 画）
    + '<div class="field fsbox" data-sec="general" id="sGlassField"><label>玻璃质感</label><div id="glassBox" data-raw></div></div>';
  const name = '<div class="field" data-sec="work" id="sMainNameField"><label for="sMainName">主脑的名字</label><input id="sMainName" maxlength="20" placeholder="Hola" autocomplete="off"></div>';
  // 邮箱从"我"的菜单挪到 设置 → 连接（点了打开原来那个绑邮箱的小窗，Chat.tsx 里统一接 #openMail 的点击）
  const mail = '<div class="field" data-sec="connect" id="sMailField"><label>邮箱</label><button type="button" class="btn" id="openMail" style="align-self:flex-start"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4.5 7l7.5 6 7.5-6"/></svg>管理邮箱</button></div>';
  // 5.2.2 首次使用指引：通用里能再看一遍（Guide.tsx）
  const guide = '<div class="field" data-sec="general" id="sGuideField"><label>首次使用指引</label><button type="button" class="btn" id="guideAgain" style="align-self:flex-start">再看一遍</button></div>';
  // 密码保存器（外壳 7 起，vault.ts 填里面的内容；老外壳没有就一直藏着）
  const vault = '<div class="field fsbox" data-sec="connect" id="sVaultField" hidden><label>保存的登录</label><small>内置浏览器里登录过的网站，账号密码加密存在这台电脑上，下次自动填好；队友帮你办事时也能直接登录，但它看不到密码。</small><div id="vaultBox" data-raw></div></div>';
  return h
    .replace('<div class="field fsbox" data-sec="connect" id="sFeishuField" hidden>', vault + mail +'\n    <div class="field fsbox" data-sec="connect" id="sFeishuField" hidden>')
    .replace('<h3 class="sh" data-sec="spend">花费</h3>', '<h3 class="sh" data-sec="ai">接入 AI</h3><div class="field aif" data-sec="ai" id="aiField"></div>\n    <h3 class="sh" data-sec="spend">花费</h3>')
    .replace('<h3 class="sh" data-sec="spend">花费</h3>', '<h3 class="sh" data-sec="spend">用量</h3><div class="field usagef" data-sec="spend" id="usageField"></div>')
    .replace('<div class="field" data-sec="work">\n      <label for="sConcl">', name + '\n    <div class="field" data-sec="work">\n      <label for="sConcl">')
    .replace('<select id="sLang"><option value="zh">中文</option><option value="en">English</option></select>\n    </div>', '<select id="sLang"><option value="zh">中文</option><option value="en">English</option></select>\n    </div>\n    ' + look + width + guide);
}
