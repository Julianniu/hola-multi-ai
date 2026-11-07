// 5.1.12 纯图标引导（老板 2026-11-07："所有的任何地方有描述性语言的非必要都删除""我希望画面是非常干净的"）：
// 设置页、弹窗里的说明文字不再整段摆着，收成标题旁边的一个 ⓘ，鼠标放上去才看。
// 搬来的老网页结构（markup/*.html）要和老页面 index.html 一字不差，所以在这里放上去以后再收，不改那几份文件。
// 不收的：里面有链接 / 按钮 / 输入框、或者带 id（内容是程序填的，比如"今天已花 ¥…"）的说明。
const SEL = '.field > small, .dlg > p, p.sh, .dlg > .scrollable > p, .drawer p.note';
const done = new WeakSet<Element>();

function tipify(el: HTMLElement) {
  if (done.has(el)) return;
  done.add(el);
  if (el.id || el.querySelector('a,button,input,select,textarea') || el.classList.contains('ver')) return;
  // 里面夹着程序填的字（带 id 的 span，比如"今天已花 ¥…"）：说明收起来，那一小段留着
  const live = [...el.querySelectorAll('[id]')];
  const text = live.length
    ? [...el.childNodes].filter((n) => !live.some((x) => x === n || x.contains(n))).map((n) => n.textContent || '').join('').trim()
    : (el.textContent || '').trim();
  if (!text) return;
  // 挂到哪：同一块里的标题（label），弹窗的 h3，设置页一节的 h3
  let host: Element | null = null;
  const field = el.closest('.field');
  if (field && el.parentElement === field) host = field.querySelector(':scope > label, :scope > .mcphead > label');
  if (!host && el.tagName === 'P') {
    let p = el.previousElementSibling;
    while (p && !/^(H[1-4]|B)$/.test(p.tagName)) p = p.previousElementSibling;
    host = p;
  }
  if (host && !host.querySelector(':scope > .tipi')) {
    const i = document.createElement('span');
    i.className = 'tipi';
    i.tabIndex = 0;
    i.setAttribute('role', 'img');
    i.title = text;
    i.setAttribute('aria-label', text);
    i.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.8" r="1.2" fill="currentColor"/></svg>';
    host.appendChild(i);
  }
  if (live.length) { [...el.childNodes].forEach((n) => { if (!live.some((x) => x === n || x.contains(n))) n.remove(); }); return; }
  el.classList.add('tipd');
}

export function declutter(root: Element | null) {
  if (!root) return;
  root.querySelectorAll<HTMLElement>(SEL).forEach(tipify);
}

// 后来才画出来的块（队友编辑、连接里的卡片）也收
export function watchDeclutter(root: Element | null) {
  if (!root) return;
  declutter(root);
  let t: any = 0;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => declutter(root), 50); }).observe(root, { childList: true, subtree: true });
}
