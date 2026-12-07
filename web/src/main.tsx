// HolaBot 5.0 新页面入口：编程、创作两个模式（聊天还在原来的页面，左上角切换）。
// 样式（app.css）、水银（mercury.js）、图标（index.html 里的那组）都和聊天页用同一份，长得一样
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { connect, onEvent, get, post } from './api.ts';
import { useStore, S } from './store.ts';
import { startChat } from './chat/events.ts';
import iconsHtml from './ui/hola-icons.html?raw';
import './styles.css';
import './polish.css';
import './settings.css';
import './glass.css';
import './motion.css';
import './prism.css';
import { startMotion } from './motion.ts';
import { startPrism } from './prism.ts';
import { bootLook } from './glass/look.ts';
import { startSelects } from './ui/select.ts';
import { startPresence } from './presence.ts';
import { startUpdate } from './update.ts';

function loadCss(href: string) {
  return new Promise<void>((res) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.onload = l.onerror = () => res(); document.head.prepend(l); });
}
function loadScript(src: string) {
  return new Promise<void>((res) => { const s = document.createElement('script'); s.src = src; s.onload = s.onerror = () => res(); document.head.appendChild(s); });
}

async function boot() {
  const fav = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
  if (fav) fav.href = '/favicon.png';
  // 英文词典（public/i18n.js）只借来查词，不让它自动翻译整页
  (window as any).HOLA_NO_OBSERVE = true;
  await Promise.all([loadCss('/app.css'), loadScript('/mercury.js'), loadScript('/i18n.js')]);
  // 图标：和聊天页同一组 <symbol>（拷在 ui/hola-icons.html 里，不再去老页面取）
  const holder = document.createElement('div');
  holder.innerHTML = iconsHtml;
  if (holder.firstElementChild) document.body.prepend(holder.firstElementChild);
  try { const th = localStorage.getItem('hola.theme'); if (th) document.documentElement.dataset.theme = th; } catch (_) {}
  const D = window.holaDesktop;
  if (D) document.body.classList.add('desktop', 'os-' + D.platform);
  if (D && D.win) document.body.classList.add('own-ctl');
  const M = window.Merc;
  if (M) { try { M.wall(document.getElementById('wall')); } catch (_) {} }
  // 压花玻璃背景（three.js，后到）：起得来就盖在液态银上面，起不来还是原来的底
  bootLook();
  // 开关里的水银珠只在设置、弹窗里出现：等页面空下来再画（开页面那一下少等一次编译）
  if (M) (window.requestIdleCallback || ((f: () => void) => setTimeout(f, 300)))(() => { try { M.bead(); } catch (_) {} }, { timeout: 3000 });
  const redraw = () => { if (window.Merc) window.Merc.redraw(); syncTitleBar(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  syncTitleBar();

  onEvent((ev) => {
    const st = S();
    switch (ev.type) {
      case 'init': {
        // 界面语言：和老页面一样以设置为准（i18n.js 按本机记下的 hola.lang 或电脑的系统语言猜）。
        // 设置里还没有就把猜的记进设置；对不上就改本机记录、重开一次（同一次打开只重开一回，免得来回刷新）
        const have = window.HOLA_LANG === 'en' ? 'en' : 'zh';
        const want = ev.settings && ev.settings.uiLang;
        if (!want) post('settings', { uiLang: have }).catch(() => {});
        else if (want !== have && window.setHolaLang) {
          let again = true;
          try { again = sessionStorage.getItem('hola.langFix') !== want; sessionStorage.setItem('hola.langFix', want); } catch (_) {}
          if (again) { window.setHolaLang(want); location.reload(); return; }
        }
        const lang = (want || have) === 'en' ? 'en' : 'zh';
        document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
        st.set({ ready: true, settings: ev.settings || {}, members: ev.members || [], account: ev.account || null, lang, avatar: (ev.profile && ev.profile.avatar) || '' });
        refreshCode();
        startUpdate((ev.build && ev.build.version) || '');
        break;
      }
      case 'members': st.set({ members: ev.members || [] }); refreshCode(); break;
      case 'settings': st.set({ settings: ev.settings || st.settings }); break;
      case 'account': st.set({ account: ev.account || null }); break;
      case 'profile': st.set({ avatar: (ev.profile && ev.profile.avatar) || '' }); break;
      case 'codeProjects': st.set({ projects: ev.projects || [] }); break;
      case 'codeTasks': if (ev.project === st.projectId) st.set({ tasks: ev.tasks || [] }); break;
    }
  });
  startChat();
  connect();
  startPresence();
  const hash = location.hash.replace('#', '');
  // 首页就是聊天；#code / #create 打开编程、创作
  useStore.getState().set({ mode: hash === 'create' || hash === 'code' ? hash : 'chat' });
  createRoot(document.getElementById('root')!).render(<App />);
  try { startSelects(); } catch (e) { console.error(e); }
}

export async function refreshCode() {
  const j = await get('code/state');
  if (j.status === 200) S().set({ projects: j.projects || [], mates: j.mates || [], termMode: j.termMode || 'line' });
}

// 桌面版：最上面那条标题栏的颜色跟着背景走（和聊天页一样）；外壳 10 起顺便同步深浅色给独立原生灵动岛
function syncTitleBar() {
  const D = window.holaDesktop;
  if (!D) return;
  if (D.island && D.island.setTheme) {
    const de = document.documentElement;
    const dark = de.dataset.theme === 'dark' || (!de.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    try { D.island.setTheme(dark ? 'dark' : 'light'); } catch (_) {}
  }
  if (!D.setTitleBarColors) return;
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string) => { const x = cs.getPropertyValue(k).trim(); if (/^#[0-9a-f]{6}$/i.test(x)) return x.toLowerCase(); return '#' + (x.match(/\d+/g) || []).slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join(''); };
  try { D.setTitleBarColors(v('--wallTop'), v('--ink2')); } catch (_) {}
}

// 独立原生桌面灵动岛入口（/#island）：不加载聊天主界面样式/水银墙，保持极轻极快且全程透明
async function bootIsland() {
  document.documentElement.classList.add('island-win');
  const { NativeIsland } = await import('./island/NativeIsland.tsx');
  createRoot(document.getElementById('root')!).render(<NativeIsland />);
}

if (location.hash === '#island') {
  bootIsland();
} else {
  // 外壳 10：从独立灵动岛点击某条任务 / 审批 / 创作卡片，主窗口立刻切到对应页面
  if (window.holaDesktop && window.holaDesktop.onOpenConv) {
    window.holaDesktop.onOpenConv(async (id: string) => {
      if (!id) return;
      if (id.startsWith('create:')) {
        const [, canvasId, nodeId] = id.split(':');
        if (canvasId) {
          try { localStorage.setItem('hola5.canvas', canvasId); } catch (_) {}
        }
        const already = S().mode === 'create';
        if (!already) {
          document.querySelector<HTMLButtonElement>('#side .modes button[data-m="create"]')?.click();
        }
        if (canvasId) {
          setTimeout(async () => {
            const CS = await import('./create/state.ts');
            await CS.openCanvas(canvasId, nodeId || '');
          }, already ? 0 : 120);
        }
        return;
      }
      if (S().mode !== 'chat') {
        try { localStorage.setItem('hola.cur', id); } catch (_) {}
        document.querySelector<HTMLButtonElement>('#side .modes button[data-m="chat"]')?.click();
        return;
      }
      const A = await import('./chat/actions.ts');
      A.openConv(id);
    });
  }
  boot();
  startMotion();
  startPrism();
}
