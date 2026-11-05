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
  no.hidden = o.cancel === null;
  no.textContent = o.cancel || t('取消', 'Cancel');
  return new Promise((res) => {
    const done = (v: boolean | string) => { d.onclose = null; if (d.open) d.close(); res(v); };
    ok.onclick = () => done(o.input !== undefined ? input.value : true);
    no.onclick = () => done(false);
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(input.value); } };
    d.onclose = () => res(false);
    d.showModal();
    (o.input !== undefined ? input : tone === 'danger' ? no : ok).focus();
  });
}
