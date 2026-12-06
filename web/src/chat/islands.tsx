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
// 6.0 PRISM 设置导航：按真实功能重排为 3 分组 × 7 项（彻底移除「用量 / 花费」，将「队友」与「接入 AI」合为「队友与接入」）
const PRISM_NAV = `<nav class="setnav" id="setNav">
    <div class="snh">设置</div>
    <div class="sng">工作台</div>
    <button type="button" data-go="general"><svg class="i"><use href="#i-sliders"/></svg><span>通用</span></button>
    <button type="button" data-go="profile"><svg class="i"><use href="#i-person"/></svg><span>我的资料</span></button>
    <div class="sng">AI 团队</div>
    <button type="button" data-go="team"><svg class="i"><use href="#i-users"/></svg><span>队友与接入</span></button>
    <button type="button" data-go="work"><svg class="i"><use href="#i-meet"/></svg><span>开会与干活</span></button>
    <button type="button" data-go="skills"><svg class="i"><use href="#i-book"/></svg><span>技能库</span></button>
    <div class="sng">连接与账号</div>
    <button type="button" data-go="connect"><svg class="i"><use href="#i-link"/></svg><span>连接</span></button>
    <button type="button" data-go="account"><svg class="i"><use href="#i-globe"/></svg><span>账号</span></button>
    <button type="button" class="snback" id="setBack"><svg class="i"><use href="#i-back"/></svg><span>回到对话</span></button>
  </nav>`;
const SETPAGE = strip(setpageHtml).replace(/<nav class="setnav" id="setNav">[\s\S]*?<\/nav>/, PRISM_NAV);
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
  // 6.0 PRISM 外观：素白 / 曜石 / 我的图片（彻底去掉冗余玻璃滑杆与噪点背景）
  const look = '<div class="field" data-sec="general" id="sLookField"><label>外观</label><div class="seg2 look3"><button type="button" data-look="white">素白</button><button type="button" data-look="black">曜石</button><button type="button" data-look="photo">我的图片</button></div><input type="file" id="lookFile" accept="image/png,image/jpeg,image/webp" hidden></div>'
    + '<div class="field fsbox" data-sec="general" id="sGlassField" hidden><label>玻璃质感</label><div id="glassBox" data-raw></div></div>';
  const name = '<div class="field" data-sec="work" id="sMainNameField"><label for="sMainName">主脑的名字</label><input id="sMainName" maxlength="20" placeholder="Hola" autocomplete="off"></div>';
  // 邮箱从"我"的菜单挪到 设置 → 连接（点了打开原来那个绑邮箱的小窗，Chat.tsx 里统一接 #openMail 的点击）
  const mail = '<div class="field" data-sec="connect" id="sMailField"><label>邮箱</label><button type="button" class="btn" id="openMail" style="align-self:flex-start"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4.5 7l7.5 6 7.5-6"/></svg>管理邮箱</button></div>';
  // 5.2.2 首次使用指引：通用里能再看一遍（Guide.tsx）
  const guide = '<div class="field" data-sec="general" id="sGuideField"><label>首次使用指引</label><button type="button" class="btn" id="guideAgain" style="align-self:flex-start">再看一遍</button></div>';
  // 密码保存器（外壳 7 起，vault.ts 填里面的内容；老外壳没有就一直藏着）
  const vault = '<div class="field fsbox" data-sec="connect" id="sVaultField" hidden><label>保存的登录</label><small>内置浏览器里登录过的网站，账号密码加密存在这台电脑上，下次自动填好；队友帮你办事时也能直接登录，但它看不到密码。</small><div id="vaultBox" data-raw></div></div>';
  const teamBarAi = '<div class="prism-team-bar" data-sec="ai"><h3 class="sh" data-sec="ai">队友与接入</h3><div class="prism-seg" role="tablist"><button type="button" data-teamsub="team">我的队友</button><button type="button" data-teamsub="ai" class="on">接入模型</button></div></div>';
  const teamBarMembers = '<div class="prism-team-bar"><h3>队友与接入</h3><div class="prism-seg" role="tablist"><button type="button" data-teamsub="team" class="on">我的队友</button><button type="button" data-teamsub="ai">接入模型</button></div></div>';
  return h
    .replace('<div class="field fsbox" data-sec="connect" id="sFeishuField" hidden>', vault + mail +'\n    <div class="field fsbox" data-sec="connect" id="sFeishuField" hidden>')
    .replace('<h3 class="sh" data-sec="spend">花费</h3>', teamBarAi + '<div class="field aif" data-sec="ai" id="aiField"></div>\n    <h3 class="sh" data-sec="spend">花费</h3>')
    .replace('<dialog id="teamDlg">\n  <div class="dlg">\n    <h3>队友</h3>', '<dialog id="teamDlg">\n  <div class="dlg">\n    ' + teamBarMembers)
    .replace('<div class="field" data-sec="work">\n      <label for="sConcl">', name + '\n    <div class="field" data-sec="work">\n      <label for="sConcl">')
    .replace('<select id="sLang"><option value="zh">中文</option><option value="en">English</option></select>\n    </div>', '<select id="sLang"><option value="zh">中文</option><option value="en">English</option></select>\n    </div>\n    ' + look + width + guide);
}
