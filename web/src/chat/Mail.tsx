// 5.1.5 绑邮箱（"我"菜单 → 邮箱）：选邮箱服务商、填地址和授权码，保存时 Hola 当场试一下收信和发信（lib/im/mail.ts）
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { post, type Json } from '../api.ts';
import { ask } from '../ui/ask.ts';
import { tz } from './i18n.ts';

const T = ({ children }: { children: string }) => <>{tz(children)}</>;

export function MailDialog({ close }: { close: () => void }) {
  const [st, setSt] = useState<Json | null>(null);
  const [f, setF] = useState<Json>({ preset: 'qq', addr: '', pass: '', name: '', imap: '', smtp: '', user: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    fetch('/api/mail').then((r) => r.json()).then((j) => { setSt(j); const a = j.account; if (a) setF({ preset: a.preset, addr: a.addr, pass: '', name: a.name || '', imap: a.imap, smtp: a.smtp, user: a.user || '' }); }).catch(() => {});
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [close]);
  const presets: Json[] = (st && st.presets) || [];
  const p = presets.find((x) => x.id === f.preset) || {};
  const custom = f.preset === 'custom';
  const acct = st && st.account;
  const set = (k: string, v: string) => setF((o: Json) => ({ ...o, [k]: v }));
  const save = async () => {
    setBusy(true); setMsg(null);
    const j = await post('mail/setup', { ...f, imap: custom ? f.imap : '', smtp: custom ? f.smtp : '' });
    setBusy(false);
    if (j.mail) setSt(j.mail);
    setMsg(j.error ? { ok: false, text: j.error } : { ok: true, text: tz('收信和发信都试过了，可以用了。') });
    if (!j.error) set('pass', '');
  };
  const forget = async () => {
    if (!(await ask(tz('解除绑定这个邮箱？') + '\n\n' + tz('授权码会从这台电脑上删掉，队友就看不到你的邮件了。'), { ok: tz('解除绑定'), tone: 'danger' }))) return;
    const j = await post('mail/forget', {}); if (j.mail) setSt(j.mail); setMsg(null);
  };
  return createPortal(
    <div className="rtwrap mlwrap" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="mlbox" role="dialog" aria-label={tz('邮箱')}>
        <div className="rthead"><b><T>邮箱</T></b>{acct ? <span className={'rtst s-' + (acct.ok ? 'on' : 'proposed')}>{tz(acct.ok ? '已连上' : '没连上')}</span> : null}<span className="sp" /><button type="button" className="ibtn" aria-label={tz('关闭')} title={tz('关闭')} onClick={close}><svg className="i" aria-hidden="true"><use href="#i-x" /></svg></button></div>
        <div className="mlbody">
          <p className="rtnote"><T>绑好以后，队友能看你的邮件（只读，不会标成已读）；回信、发信都会先写成草稿卡，你点"发送"才发。授权码只存在这台电脑上。</T></p>
          <label className="mlf"><span><T>邮箱服务商</T></span>
            <select value={f.preset} onChange={(e) => set('preset', e.target.value)}>{presets.map((x) => <option key={x.id} value={x.id}>{tz(x.name)}</option>)}</select>
          </label>
          {p.help ? <p className="mlhelp" data-raw>{tz(p.help)}</p> : null}
          <label className="mlf"><span><T>邮箱地址</T></span><input type="email" value={f.addr} onChange={(e) => set('addr', e.target.value)} placeholder="name@example.com" autoComplete="off" /></label>
          <label className="mlf"><span><T>授权码 / 应用专用密码</T></span><input type="password" value={f.pass} onChange={(e) => set('pass', e.target.value)} placeholder={acct ? tz('不改就留空') : tz('不是邮箱的登录密码')} autoComplete="new-password" /></label>
          <label className="mlf"><span><T>发信显示的名字（可不填）</T></span><input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
          {custom ? <>
            <label className="mlf"><span>IMAP</span><input value={f.imap} onChange={(e) => set('imap', e.target.value)} placeholder="imap.example.com:993" /></label>
            <label className="mlf"><span>SMTP</span><input value={f.smtp} onChange={(e) => set('smtp', e.target.value)} placeholder="smtp.example.com:465" /></label>
            <label className="mlf"><span><T>登录名（和邮箱地址不一样时才填）</T></span><input value={f.user} onChange={(e) => set('user', e.target.value)} /></label>
          </> : null}
          {msg ? <p className={'mlmsg' + (msg.ok ? ' ok' : ' bad')} data-raw>{msg.text}</p> : acct && acct.error ? <p className="mlmsg bad" data-raw>{acct.error}</p> : null}
          <div className="hc-actrow"><button type="button" className="btn pri" disabled={busy} onClick={save}>{tz(busy ? '正在试…' : '保存并测试')}</button>{acct ? <button type="button" className="btn ghost" onClick={forget}><T>解除绑定</T></button> : null}</div>
        </div>
      </div>
    </div>, document.body);
}
