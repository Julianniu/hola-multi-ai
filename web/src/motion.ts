// 动效层（试验）：给现成的界面加上"怎么动"，不改结构。样式在 motion.css，全部挂在 <html class="m2"> 下面。
// 这里只做三件事：把那块"选中的底块"摆到选中的那一项上；发送时让纸飞机飞一下；记下谁刚干完活、谁点了下载，好让样式播一段。
const KEY = 'hola.m2';
const root = document.documentElement;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const on = () => root.classList.contains('m2') && !calm.matches;

// 哪些容器里有"选中的那一项"
const KINDS: [string, string][] = [['#convs', '.conv.on'], ['.setnav', 'button.on'], ['.seg', 'button.on'], ['.seg2', 'button.on'], ['.prism-seg', 'button.on'], ['.modes', 'button.on']];
const CONT = KINDS.map((k) => k[0]).join(',');
type Pill = HTMLElement & { _el?: Element | null; _x?: number; _y?: number };

function place(c: HTMLElement) {
  const kind = KINDS.find((k) => c.matches(k[0]));
  if (!kind || !c.isConnected) return;
  let p = c.querySelector<Pill>(':scope > .m2-pill');
  if (!p) { p = document.createElement('i') as Pill; p.className = 'm2-pill'; p.setAttribute('aria-hidden', 'true'); c.appendChild(p); }
  // 聊天区宽度那一组的选中是按 body[data-width] 画的，按钮上不一定有 .on
  const a = c.querySelector<HTMLElement>(kind[1]) || (c.classList.contains('wide3') ? c.querySelector<HTMLElement>('[data-chatw="' + (document.body.dataset.width || '') + '"]') : null);
  if (!a || !a.offsetParent) { p.style.opacity = '0'; p._el = null; return; }
  // 用 offset 一层层加上去（不用 getBoundingClientRect：页面缩放时两边的单位对不上）
  let x = 0, y = 0, e: HTMLElement | null = a;
  while (e && e !== c) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent as HTMLElement | null; }
  if (e !== c) { const cr = c.getBoundingClientRect(), r = a.getBoundingClientRect(); x = r.left - cr.left + c.scrollLeft; y = r.top - cr.top + c.scrollTop; }
  // 换了一项才滑过去；同一项只是位置变了（收起分组、改窗口大小）就直接跟上，第一次出现也不滑
  const jump = p._el === a || !p._el;
  if (jump) p.style.transition = 'none';
  p.style.transform = `translate(${x}px,${y}px)`; p.style.width = a.offsetWidth + 'px'; p.style.height = a.offsetHeight + 'px';
  p.style.borderRadius = getComputedStyle(a).borderRadius; p.style.opacity = '1';
  if (jump) { void p.offsetWidth; p.style.transition = ''; }
  // 翻页标签：分段选择、模式切换的选中块不是平移过去，是像一页纸一样翻过去（照 UI Moments 的 Leaf Tabs）
  if (!jump && on() && c.matches('.seg,.seg2,.modes') && p._x != null) {
    const x0 = p._x, y0 = p._y || 0, turn = x > x0 ? -180 : 180;
    p.animate([
      { transform: `translate(${x0}px,${y0}px) rotateY(0deg)`, filter: 'brightness(1)' },
      { transform: `translate(${(x0 + x) / 2}px,${(y0 + y) / 2}px) translateZ(14px) rotateY(${turn / 2}deg) scaleY(1.08)`, filter: 'brightness(.82)', offset: .5 },
      { transform: `translate(${x}px,${y}px) rotateY(${turn}deg)`, filter: 'brightness(1)' },
    ], { duration: 340, easing: 'cubic-bezier(.45,.05,.25,1)' });
  }
  p._el = a; p._x = x; p._y = y;
}

const dirty = new Set<HTMLElement>(); let raf = 0;
const flush = () => { raf = 0; const all = [...dirty]; dirty.clear(); all.forEach(place); };
const mark = (c: HTMLElement) => { dirty.add(c); if (!raf) raf = requestAnimationFrame(flush); };
const scan = (r: ParentNode) => r.querySelectorAll<HTMLElement>(CONT).forEach(mark);

// 谁刚从"在干活"变成"干完了"：头像右上角冒一个对勾
const busy = new WeakMap<Element, boolean>();
function busyCheck(row: Element) {
  const now = !!row.querySelector('.pv.busy'), was = busy.get(row);
  busy.set(row, now);
  if (!was || now || !on()) return;
  const av = row.querySelector('.av2,.appav'); if (!av) return;
  av.classList.add('m2-done'); setTimeout(() => av.classList.remove('m2-done'), 1650);
  burst(av, 26);
}

// 发送：纸飞机飞出去，过一会儿从左下飞回来
function fly(btn: Element) {
  const icon = btn.querySelector<SVGElement>('svg.i'); if (!icon || !on()) return;
  icon.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate(-3px,3px) rotate(8deg)', opacity: 1, offset: .2 }, { transform: 'translate(34px,-26px) rotate(-14deg) scale(.5)', opacity: 0 }],
    { duration: 520, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' });
  icon.animate([{ transform: 'translate(-30px,14px) rotate(10deg) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }],
    { duration: 460, delay: 900, easing: 'cubic-bezier(.2,.8,.3,1.15)', fill: 'forwards' });
}

// ---------- 大面积的切换：一行一行错开浮上来（只动位移和透明度，放完不留痕迹）
const EASE = 'cubic-bezier(.16,1,.3,1)';
function stagger(els: Element[], o: { y?: number; x?: number; step?: number; dur?: number; delay?: number } = {}) {
  if (!on()) return;
  const { y = 10, x = 0, step = 18, dur = 260, delay = 0 } = o;
  els.forEach((el, i) => el.animate([{ opacity: 0, transform: `translate(${x}px,${y}px)` }, { opacity: 1, transform: 'none' }], { duration: dur, delay: delay + i * step, easing: EASE, fill: 'backwards' }));
}
const shown = (e: Element) => !!(e as HTMLElement).offsetParent;
let lastFeed = 0;
// 换对话 / 从设置回来：顶栏的头像和名字先到，屏幕里看得见的那几条消息从上到下依次浮上来
function feedIn() {
  const now = performance.now(); if (now - lastFeed < 200) return; lastFeed = now;
  const feed = document.getElementById('feed'), box = document.getElementById('scroll'); if (!feed || !box) return;
  const r = box.getBoundingClientRect();
  const rows = [...feed.children].filter((e) => { if (e.id === 'typing' || !shown(e)) return false; const b = e.getBoundingClientRect(); return b.bottom > r.top && b.top < r.bottom; });
  stagger(rows.slice(-8), { y: 10, step: 18, dur: 260 });
  stagger([...document.querySelectorAll('#main > header > #headAv, #main > header > .ttl')], { y: 0, x: -8, step: 20, dur: 240 });
}
// 设置里看得见的那些栏目
function setRows() {
  const body = document.getElementById('setBody'); if (!body) return [];
  let rows = [...body.querySelectorAll('.field, .glassbox, #glassBox, .upd, .card')].filter((e) => shown(e) && !e.parentElement!.closest('.field, .glassbox, #glassBox, .upd, .card'));
  if (rows.length < 2) { const d = [...body.children].find(shown); rows = d ? [...d.querySelectorAll(':scope > *, :scope > form > *')].filter(shown) : []; }
  return rows.slice(0, 8);
}
function setIn(first: boolean) {
  const page = document.getElementById('setPage'); if (!page || !on()) return;
  if (first) {
    // 整页不做位移和缩放：设置页是一整块磨砂玻璃，动它每一帧都要把整块重新模糊一遍，是这一版发卡的主要嫌疑
    stagger([...page.querySelectorAll('.setnav > button')].filter(shown).slice(0, 10), { y: 0, x: -8, step: 12, dur: 220 });
  }
  stagger(setRows(), { y: 10, step: 18, dur: 260, delay: first ? 40 : 0 });
  odoAll();
}

// ---------- 6.0.0：图鉴里带粒子的那几样（涟漪、点赞爆发、墨滴溅出）画在最上面的一层里，放完就删
const zoomOf = () => (parseFloat((getComputedStyle(root) as any).zoom) || 1) * (parseFloat((getComputedStyle(document.body) as any).zoom) || 1);
function fx(cls: string, x: number, y: number) {
  let layer = document.getElementById('m2Fx');
  if (!layer) { layer = document.createElement('div'); layer.id = 'm2Fx'; layer.setAttribute('aria-hidden', 'true'); document.body.appendChild(layer); }
  const e = document.createElement('i'); e.className = cls; e.style.left = x + 'px'; e.style.top = y + 'px'; layer.appendChild(e); return e;
}
// 点赞爆发（Like Burst）：一圈光环加八颗小点炸开。用在"干完了"的那一刻
function burst(el: Element, r = 22) {
  if (!on()) return;
  const b = el.getBoundingClientRect(), z = zoomOf(), x = (b.left + b.width / 2) / z, y = (b.top + b.height / 2) / z;
  const ring = fx('m2-bring', x, y); ring.style.width = ring.style.height = r * 2 + 'px'; ring.style.margin = -r + 'px';
  ring.animate([{ scale: .4, opacity: .9 }, { scale: 1.55, opacity: 0 }], { duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => ring.remove();
  for (let i = 0; i < 8; i++) {
    const s = fx('m2-spark' + (i % 2 ? ' s' : ''), x, y), a = i / 8 * Math.PI * 2 + .2, d = (i % 2 ? 1.55 : 1.9) * r;
    s.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d}px) scale(.2)`, opacity: 0 }], { duration: 560, delay: 60, easing: 'cubic-bezier(.15,.75,.3,1)', fill: 'both' }).onfinish = () => s.remove();
  }
}
// 果冻（Jelly Cube）：按钮点下去压扁，再弹回来
const JELLY = 'button.btn,a.btn,.ibtn,.hbtn,.lg-btn,.spx,.secadd,#sendBtn,.meet';
function jelly(el: Element) { if (on()) el.animate([{ scale: '1 1' }, { scale: '.92 .95', offset: .25 }, { scale: '1.05 1.03', offset: .6 }, { scale: '1 1' }], { duration: 280, easing: 'ease-out' }); }
// 墨滴开关：滑块压扁再弹回；打开时溅出三滴
function ink(t: HTMLInputElement) {
  if (!on()) return;
  t.animate([{ scale: '1 1' }, { scale: '1.3 .84', offset: .32 }, { scale: '.94 1.06', offset: .68 }, { scale: '1 1' }], { duration: 520, easing: 'cubic-bezier(.3,.7,.4,1)', pseudoElement: '::before' });
  if (!t.checked) return;
  const b = t.getBoundingClientRect(), z = zoomOf(), x = b.left / z + 14, y = (b.top + b.height / 2) / z;
  for (let i = 0; i < 3; i++) {
    const a = (-60 + i * 60) * Math.PI / 180, dx = Math.cos(a) * (15 + i * 3), dy = Math.sin(a) * 9, d = fx('m2-drop', x, y);
    d.animate([{ opacity: 1, transform: 'translate(0,0) scale(1)' }, { opacity: 1, transform: `translate(${dx}px,${dy}px) scale(.9)`, offset: .55 }, { opacity: 0, transform: `translate(${dx * 1.25}px,${dy * 1.25}px) scale(0)` }], { duration: 460, delay: 40 + i * 30, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = () => d.remove();
  }
}
// 通知铃（Bell Toggle）：来了没看的消息，那一行的头像像铃铛一样晃几下
function swing(dot: Element) {
  const av = dot.closest('.conv')?.querySelector('.av2,.appav'); if (!av || !on()) return;
  av.animate([0, 18, -15, 11, -7, 3, 0].map((d) => ({ rotate: d + 'deg' })), { duration: 760, easing: 'ease-out' });
}
// 验证码（Code Shake）：错了整排左右晃
function otpShake() {
  const o = document.getElementById('lgOtp'); if (!o || !o.offsetParent) return;
  o.classList.add('m2-err'); setTimeout(() => o.classList.remove('m2-err'), 1200);
  if (on()) o.animate([{ translate: '0 0' }, { translate: '-9px 0' }, { translate: '8px 0' }, { translate: '-6px 0' }, { translate: '4px 0' }, { translate: '0 0' }], { duration: 420, easing: 'ease-out' });
}

// 滚轮数字（Odometer Stepper）：滑块旁边的数字一位一位滚到位。原来的 <output> 留着（读屏用），旁边放一份会滚的
const REEL = '<i>0<br>1<br>2<br>3<br>4<br>5<br>6<br>7<br>8<br>9</i>';
function odo(box: Element) {
  const out = box.querySelector('output'), inp = box.querySelector<HTMLInputElement>('input[type=range]'); if (!out || !inp) return;
  let o = box.querySelector<HTMLElement>('.m2-odo');
  if (!o) { o = document.createElement('span'); o.className = 'm2-odo'; o.setAttribute('aria-hidden', 'true'); o.setAttribute('data-raw', ''); out.after(o); }
  const ch = [...(out.textContent || inp.value || '').trim()];
  while (o.children.length < ch.length) o.prepend(document.createElement('b'));
  while (o.children.length > ch.length) o.firstElementChild!.remove();
  [...o.children].forEach((c, i) => {
    const el = c as HTMLElement, d = ch[i];
    if (!/\d/.test(d)) { el.textContent = d; delete el.dataset.d; return; }
    if (!el.dataset.d) { el.innerHTML = REEL; el.dataset.d = '1'; void el.offsetHeight; }
    (el.firstElementChild as HTMLElement).style.transform = `translateY(${-(+d) * 10}%)`;
  });
}
const odoAll = () => { document.querySelectorAll('#setBody .grange').forEach(odo); document.querySelectorAll<HTMLInputElement>('#sRounds,#sHops').forEach(stepper); };

// 滚轮步进器（Odometer Stepper）：讨论轮数、接力次数这类整数，从输入框换成"− 数字 +"，数字像里程表一样滚。
// 原来的输入框留着不显示，值照样写回它并发 input / change 事件，保存设置走的还是原来那条路
const CELLS = '<i>' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0].join('<br>') + '</i>';
type Step = HTMLElement & { _v?: number };
function stepper(inp: HTMLInputElement) {
  let box = inp.nextElementSibling as Step | null;
  const min = +inp.min || 0, max = +inp.max || 99, n = String(max).length;
  if (!box || !box.classList.contains('m2-step')) {
    box = document.createElement('span') as Step; box.className = 'm2-step'; box.setAttribute('data-raw', '');
    box.innerHTML = '<button type="button" data-d="-1" aria-label="-1">−</button><span class="rl" role="spinbutton" tabindex="0">' + ('<b>' + CELLS + '</b>').repeat(n) + '</span><button type="button" data-d="1" aria-label="+1">+</button>';
    inp.classList.add('m2-stepped'); inp.after(box);
    const bump = (d: number) => { const v = Math.max(min, Math.min(max, (+inp.value || 0) + d)); if (v === +inp.value) return; inp.value = String(v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); stepper(inp); };
    box.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-d]'); if (b) bump(+b.dataset.d!); });
    box.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); bump(1); } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); bump(-1); } });
  }
  const v = Math.max(min, Math.min(max, +inp.value || 0)), old = box._v, up = old == null || v > old;
  const now = String(v).padStart(n, '0'), was = old == null ? now : String(old).padStart(n, '0');
  box.querySelectorAll<HTMLElement>('.rl b').forEach((cell, i) => {
    const strip = cell.firstElementChild as HTMLElement, d = +now[i], o = +was[i], pos = (k: number) => `translateY(${-k * 100 / 11}%)`;
    strip.style.transform = pos(d);
    cell.toggleAttribute('data-zero', d === 0 && i < n - 1 && +now.slice(0, i + 1) === 0);
    if (old == null || d === o || !on()) return;
    // 第 11 格重复一个 0：9→0 接着往上滚，0→9 往回滚，不会倒着穿过所有数字
    const from = !up && d > o ? 10 : o, to = up && d < o ? 10 : d;
    strip.animate([{ transform: pos(from) }, { transform: pos(to) }], { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1.12)' });
  });
  box._v = v;
  box.querySelector('.rl')!.setAttribute('aria-valuenow', String(v));
  (box.querySelector('[data-d="-1"]') as HTMLButtonElement).disabled = v <= min;
  (box.querySelector('[data-d="1"]') as HTMLButtonElement).disabled = v >= max;
}

// 滑动确认（Swipe to Confirm）：替老板发给别人的消息，要把圆钮拖到头才发。发的动作还是原来那个"发送"按钮，这里只是替它按
function swipeDone(track: HTMLElement) {
  if (track.dataset.done !== undefined) return;
  const knob = track.querySelector('.sk') as HTMLElement, max = track.offsetWidth - knob.offsetWidth - 6;
  track.style.setProperty('--x', String(max)); track.style.setProperty('--progress', '1'); track.dataset.done = '';
  if (on()) knob.animate([{ scale: '.96' }, { scale: '1.06' }, { scale: '1' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.34,1.16)' });
  // 替它按的是哪个按钮：外发消息是"发送"；队友要动外部东西时是"允许"，旁边勾了"这个对话里都允许"就按那一个
  const host = track.parentElement, also = host?.querySelector('[data-alsoconv]') as HTMLInputElement | null;
  const sel = also && also.checked ? '[data-bans="conv"]' : track.dataset.btn || '[data-ibsend]';
  setTimeout(() => (host?.querySelector(sel) as HTMLButtonElement | null)?.click(), 320);
  // 没发出去（卡片还在）：退回去，可以再滑一次
  setTimeout(() => { if (track.isConnected) { delete track.dataset.done; track.style.setProperty('--x', '0'); track.style.setProperty('--progress', '0'); } }, 3200);
}
function swipe(e: PointerEvent, knob: HTMLElement) {
  const track = knob.parentElement as HTMLElement; if (track.dataset.done !== undefined) return;
  const max = track.offsetWidth - knob.offsetWidth - 6, sc = track.getBoundingClientRect().width / track.offsetWidth || 1, x0 = e.clientX / sc;
  let x = 0, lastX = x0, lastT = e.timeStamp, vx = 0;
  try { knob.setPointerCapture(e.pointerId); } catch (_) {}
  track.dataset.drag = '';
  const move = (ev: PointerEvent) => {
    const cx = ev.clientX / sc; vx = (cx - lastX) / Math.max(1, ev.timeStamp - lastT) * 1000; lastX = cx; lastT = ev.timeStamp;
    x = Math.max(0, Math.min(max, cx - x0)); track.style.setProperty('--x', String(x)); track.style.setProperty('--progress', String(max ? x / max : 0));
  };
  // 只有真的松手（pointerup）而且拖到了头才算；系统中途取消的拖动（pointercancel）一律退回去
  const end = (ev: PointerEvent) => {
    knob.removeEventListener('pointermove', move); knob.removeEventListener('pointerup', end); knob.removeEventListener('pointercancel', end);
    delete track.dataset.drag;
    if (ev.type === 'pointerup' && (x >= max * .88 || (x > max * .5 && vx > 450 && x + vx * .12 >= max))) swipeDone(track);
    else { track.style.setProperty('--x', '0'); track.style.setProperty('--progress', '0'); }
  };
  knob.addEventListener('pointermove', move); knob.addEventListener('pointerup', end); knob.addEventListener('pointercancel', end);
}

let started = false;
export function startMotion() {
  if (started) return; started = true;
  let pref: string | null = null; try { pref = localStorage.getItem(KEY); } catch (_) {}
  root.classList.toggle('m2', pref !== '0');

  let inSet = document.body.classList.contains('view-set'), lastSec = '';
  new MutationObserver((recs) => {
    for (const r of recs) {
      const t = r.target as HTMLElement; if (t.nodeType !== 1 || t.classList.contains('m2-pill')) continue;
      if (r.type === 'attributes') {
        if (t === document.body && r.attributeName === 'class') { const v = t.classList.contains('view-set'); if (v !== inSet) { inSet = v; if (v) requestAnimationFrame(() => setIn(true)); } }
        if (t.id === 'setBody' && r.attributeName === 'data-sec') { if (inSet && t.dataset.sec !== lastSec) requestAnimationFrame(() => setIn(false)); lastSec = t.dataset.sec || ''; continue; }
        if (t.id === 'feed' && r.attributeName === 'class') { if (t.classList.contains('swap')) feedIn(); continue; }
        if (t === document.body || t === root || r.attributeName !== 'class') { scan(document); continue; }
        if (t.classList.contains('pv')) { const row = t.closest('.conv'); if (row) busyCheck(row); }
        // 任务板的一步刚做完：方框那里炸一下
        if (t.classList.contains('bitem') && t.classList.contains('s-done') && r.oldValue && !/\bs-done\b/.test(r.oldValue)) { const box = t.querySelector('i'); if (box) burst(box, 13); }
      } else if (!t.closest('#feed')) {
        if (t.id === 'lgErr' && (t.textContent || '').trim()) otpShake();
        r.addedNodes.forEach((n) => { if (n.nodeType === 1) { const el = n as HTMLElement; if (el.classList.contains('udot')) swing(el); if (el.matches(CONT)) mark(el); if (el.childElementCount) scan(el); } });
      }
      const c = t.closest<HTMLElement>(CONT); if (c) mark(c);
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'data-width', 'data-sec'], attributeOldValue: true });
  addEventListener('resize', () => scan(document));
  scan(document);

  document.addEventListener('click', (e) => {
    const t = e.target as Element; if (!t || !t.closest) return;
    const send = t.closest<HTMLButtonElement>('#sendBtn'); if (send && !send.disabled) fly(send);
    const dl = t.closest<HTMLAnchorElement>('.aa a[href*="download"]');
    if (dl && on()) { dl.classList.remove('m2-dl'); void dl.offsetWidth; dl.classList.add('m2-dl'); setTimeout(() => dl.classList.remove('m2-dl'), 1550); }
  }, true);
  document.addEventListener('click', (e) => { const el = (e.target as Element).closest?.(JELLY); if (el && !(el as HTMLButtonElement).disabled && !el.classList.contains('m2-hold')) jelly(el); }, true);
  // 滑动确认：按住圆钮往右拖；键盘上按回车或空格等于滑到头
  document.addEventListener('pointerdown', (e) => { const k = (e.target as Element).closest?.('.m2-swipe .sk') as HTMLElement | null; if (k && e.button === 0) swipe(e, k); }, true);
  // 键盘：右方向键每按一下往右走四分之一，走到头才发；回车和空格不算数（发给别人的消息，不能一键就出去）
  document.addEventListener('keydown', (e) => {
    const k = (e.target as Element).closest?.('.m2-swipe .sk') as HTMLElement | null; if (!k || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const track = k.parentElement as HTMLElement; if (track.dataset.done !== undefined) return;
    e.preventDefault();
    const max = track.offsetWidth - k.offsetWidth - 6, x = Math.max(0, Math.min(max, (parseFloat(track.style.getPropertyValue('--x')) || 0) + (e.key === 'ArrowRight' ? 1 : -1) * max / 4));
    if (x >= max - .5) swipeDone(track); else { track.style.setProperty('--x', String(x)); track.style.setProperty('--progress', String(x / max)); }
  }, true);
  document.addEventListener('change', (e) => { const t = e.target as HTMLInputElement; if (t.matches && t.matches('dialog input[type=checkbox]')) ink(t); }, true);
  document.addEventListener('input', (e) => { const box = (e.target as Element).closest?.('.grange'); if (box) requestAnimationFrame(() => odo(box)); }, true);
  document.addEventListener('click', (e) => { if ((e.target as Element).closest?.('#glassBox')) setTimeout(odoAll, 60); }, true);
  document.addEventListener('input', (e) => { const t = e.target as HTMLInputElement; if (on() && t.matches && t.matches('#lgOtp input') && t.value) t.animate([{ scale: 1 }, { scale: 1.14 }, { scale: 1 }], { duration: 260, easing: 'ease-out' }); }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || (e.target as Element).id !== 'input') return;
    const send = document.querySelector<HTMLButtonElement>('#sendBtn'); if (send && !send.disabled) fly(send);
  }, true);
}
