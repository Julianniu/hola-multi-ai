// 自己画的确认框 / 输入框（和聊天页的 #askDlg 同一个样子），不用系统弹窗
import { t } from '../store.ts';

const ICON: Record<string, string> = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  danger: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
};

function dialog(): HTMLDialogElement {
  let d = document.getElementById('askDlg') as HTMLDialogElement | null;
  if (d) return d;
  d = document.createElement('dialog');
  d.id = 'askDlg';
  d.innerHTML = '<div class="dlg"><div class="ah"><span class="ai"></span><h3></h3></div><p class="ab"></p><div class="field" data-in hidden><input type="text" id="askInput"></div><div class="dfoot"><button type="button" class="btn" data-no></button><button type="button" class="btn pri" data-ok></button></div></div>';
  document.body.appendChild(d);
  return d;
}

// 按住才执行：按着的时候底色从左往右填满（1.1 秒），填满才算数；松手就退回去。太快松手时按钮左右晃一下，提示要按住
function armHold(b: HTMLButtonElement, fire: () => void) {
  const fill = b.querySelector('.hf') as HTMLElement, label = b.querySelector('.hl') as HTMLElement, DUR = 1100;
  let grow: Animation | null = null, trem: Animation | null = null, timer = 0, t0 = 0;
  const level = () => parseFloat(getComputedStyle(fill).scale) || 0;
  const finish = () => { delete b.dataset.holding; trem?.cancel(); b.dataset.done = ''; window.setTimeout(fire, 420); };
  const start = () => {
    if (b.dataset.done !== undefined || b.dataset.holding !== undefined) return;
    t0 = performance.now(); b.dataset.holding = '';
    grow = fill.animate([{ scale: level() + ' 1' }, { scale: '1 1' }], { duration: DUR, easing: 'cubic-bezier(.45,0,.6,1)', fill: 'forwards' });
    trem = label.animate([{ translate: '0 0' }, { translate: '-.6px 0' }, { translate: '.6px 0' }, { translate: '0 0' }], { duration: 110, iterations: Infinity, delay: DUR * .55 });
    timer = window.setTimeout(finish, DUR);
  };
  const release = () => {
    if (b.dataset.holding === undefined) return;
    delete b.dataset.holding; clearTimeout(timer);
    const at = level(); grow?.cancel(); trem?.cancel();
    fill.animate([{ scale: at + ' 1' }, { scale: '0 1' }], { duration: 320, easing: 'cubic-bezier(.16,1,.3,1)' });
    if (performance.now() - t0 < 240) b.animate([{ translate: '0 0' }, { translate: '-5px 0' }, { translate: '4px 0' }, { translate: '-2px 0' }, { translate: '0 0' }], { duration: 300, easing: 'ease-out' });
  };
  b.onclick = (e) => e.preventDefault();
  b.onpointerdown = (e) => { if (e.button !== 0) return; try { b.setPointerCapture(e.pointerId); } catch (_) {} start(); };
  b.onpointerup = b.onpointercancel = release;
  b.onkeydown = (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } };
  b.onkeyup = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); release(); } };
  b.onblur = release;
}

// msg 里第一段是标题，空一行之后是正文
export function ask(msg: string, o: { ok?: string; cancel?: string | null; tone?: 'info' | 'danger'; input?: string; placeholder?: string } = {}): Promise<boolean | string> {
  const d = dialog();
  const cut = msg.indexOf('\n\n');
  const tone = o.tone || 'info';
  d.className = tone;
  d.querySelector('.ai')!.innerHTML = `<svg class="i" viewBox="0 0 24 24">${ICON[tone]}</svg>`;
  d.querySelector('h3')!.textContent = cut < 0 ? msg : msg.slice(0, cut);
  const body = d.querySelector('.ab') as HTMLElement;
  body.textContent = cut < 0 ? '' : msg.slice(cut + 2);
  body.hidden = cut < 0;
  const box = d.querySelector('[data-in]') as HTMLElement;
  const input = d.querySelector('#askInput') as HTMLInputElement;
  box.hidden = o.input === undefined;
  input.value = o.input || '';
  input.placeholder = o.placeholder || '';
  const ok = d.querySelector('[data-ok]') as HTMLButtonElement, no = d.querySelector('[data-no]') as HTMLButtonElement;
  ok.textContent = o.ok || t('好', 'OK');
  ok.className = 'btn ' + (tone === 'danger' ? 'danger solid' : 'pri');
  // 6.0.0 删除这类不能恢复的操作：按住按钮约一秒才执行，中途松手就退回去（照 UI Moments 的 Hold to Confirm；老板 2026-12-03 同意改交互）。
  // 只在新界面（html.m2）里这样；键盘也一样，按住空格或回车。
  const hold = tone === 'danger' && document.documentElement.classList.contains('m2');
  ok.classList.toggle('m2-hold', hold);
  delete ok.dataset.done; delete ok.dataset.holding;
  ok.onpointerdown = ok.onpointerup = ok.onpointercancel = ok.onkeydown = ok.onkeyup = ok.onblur = null;
  if (hold) {
    const label = t('按住', 'Hold: ') + (o.ok || t('好', 'OK'));
    ok.innerHTML = '<i class="hf"></i><span class="hl"></span><svg class="hc" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg>';
    ok.querySelector('.hl')!.textContent = label;
    ok.setAttribute('aria-label', label);
  } else ok.removeAttribute('aria-label');
  no.hidden = o.cancel === null;
  no.textContent = o.cancel || t('取消', 'Cancel');
  return new Promise((res) => {
    const done = (v: boolean | string) => { d.onclose = null; if (d.open) d.close(); res(v); };
    if (hold) armHold(ok, () => done(true));
    else ok.onclick = () => done(o.input !== undefined ? input.value : true);
    no.onclick = () => done(false);
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(input.value); } };
    d.onclose = () => res(false);
    d.showModal();
    (o.input !== undefined ? input : tone === 'danger' ? no : ok).focus();
  });
}
