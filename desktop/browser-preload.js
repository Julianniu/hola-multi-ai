// 内置浏览器里每个网页都会先装上这一小段（外壳 7，密码保存器）。它跑在和网页隔开的环境里，网页的脚本碰不到它。
// 只做两件事：① 看到登录框，问外壳"这个网站存过账号吗"，存过就填好；② 你点登录时，把这次用的账号密码交给外壳，
// 由外壳决定要不要问你"保存吗"。网站是哪个由外壳自己看（看的是真实地址），不听这里说的。只管最外层的网页，不管嵌在里面的小框。
'use strict';
const { ipcRenderer } = require('electron');

if (window === window.top) (function () {
  const vis = (el) => { try { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none'; } catch (_) { return false; } };
  const pwFields = () => [...document.querySelectorAll('input[type=password]')].filter(vis);
  // 用户名框：同一个表单里，排在密码框前面、离它最近的那个文本框
  function userField(pw) {
    const scope = pw.form || document;
    let best = null;
    for (const i of scope.querySelectorAll('input')) {
      const t = (i.getAttribute('type') || 'text').toLowerCase();
      if (!['text', 'email', 'tel'].includes(t) || !vis(i)) continue;
      if (i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) best = i;
    }
    return best;
  }
  // 像真的打字那样填（很多网站用 React / Vue，直接改 value 它们不认）
  const setVal = (el, v) => {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    d.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  let filled = false, asked = 0;
  async function tryFill() {
    if (filled) return;
    const pws = pwFields();
    if (pws.length !== 1) return;                 // 注册、改密码的页面有两三个密码框：不填
    if (Date.now() - asked < 1500) return;
    asked = Date.now();
    let list = null;
    try { list = await ipcRenderer.invoke('hola:vault-fill'); } catch (_) {}
    if (!list || !list.length) return;
    const pw = pwFields()[0];
    if (!pw || pw.value) return;                  // 你已经自己填了，就不动
    const u = userField(pw);
    const pick = (u && u.value && list.find((x) => x.user === u.value)) || list[0];
    if (u && !u.value && pick.user) setVal(u, pick.user);
    setVal(pw, pick.password);
    filled = true;
    try { ipcRenderer.send('hola:vault-used', pick.id); } catch (_) {}
  }

  let lastSent = '', watch = null;
  function seen() {
    const pws = pwFields().filter((p) => p.value);
    if (pws.length !== 1) return;
    const pw = pws[0], u = userField(pw);
    const user = u ? String(u.value || '').trim() : '';
    const key = user + '\n' + pw.value;
    if (key === lastSent) return;
    lastSent = key;
    try { ipcRenderer.send('hola:vault-seen', { user, password: pw.value }); } catch (_) {}
    // 不换页面的网站：登录框消失了 = 登进去了，告诉外壳一声
    clearInterval(watch);
    let n = 0;
    watch = setInterval(() => {
      if (++n > 60) return clearInterval(watch);
      if (!pwFields().length) { clearInterval(watch); try { ipcRenderer.send('hola:vault-gone'); } catch (_) {} }
    }, 500);
  }
  document.addEventListener('submit', seen, true);
  document.addEventListener('click', (e) => { const b = e.target && e.target.closest && e.target.closest('button,input[type=submit],input[type=button],[role=button],a'); if (b) seen(); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT') seen(); }, true);

  // 登录框可能晚一点才出现（点了"登录"才弹出来的那种）：页面有变化就再看一眼，最多看 2 分钟
  const start = () => {
    tryFill();
    let t = null;
    const mo = new MutationObserver(() => { if (filled) return mo.disconnect(); clearTimeout(t); t = setTimeout(tryFill, 300); });
    try { mo.observe(document.documentElement, { childList: true, subtree: true }); } catch (_) {}
    setTimeout(() => mo.disconnect(), 120000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();
