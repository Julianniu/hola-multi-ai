// 5.1.5 绑邮箱（"我"菜单 → 邮箱）：可以绑好几个（公司的、自己的）。每个选服务商、填地址和授权码，保存时当场试收信和发信（lib/im/mail.ts）
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { post, type Json } from '../api.ts';
import { ask } from '../ui/ask.ts';
import { tz } from './i18n.ts';

const T = ({ children }: { children: string }) => <>{tz(children)}</>;
const EMPTY = { preset: 'qq', addr: '', pass: '', name: '', imap: '', smtp: '', user: '', was: '' };

export function MailDialog({ close }: { close: () => void }) {
  const [st, setSt] = useState<Json | null>(null);
  const [f, setF] = useState<Json | null>(null); // 正在编辑的那个（null = 看列表）
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    fetch('/api/mail').then((r) => r.json()).then((j) => { setSt(j); if (!(j.accounts || []).length) setF({ ...EMPTY }); }).catch(() => {});
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [close]);
  const presets: Json[] = (st && st.presets) || [];
  const accounts: Json[] = (st && st.accounts) || [];
  const set = (k: string, v: string) => setF((o: Json | null) => ({ ...(o || EMPTY), [k]: v }));
  const edit = (a: Json) => { setMsg(null); setF({ preset: a.preset, addr: a.addr, pass: '', name: a.name || '', imap: a.imap, smtp: a.smtp, user: a.user || '', was: a.addr }); };
  const save = async () => {
    if (!f) return;
    setBusy('save'); setMsg(null);
    const custom = f.preset === 'custom';
    const j = await post('mail/setup', { ...f, imap: custom ? f.imap : '', smtp: custom ? f.smtp : '' });
    setBusy('');
    if (j.mail) setSt(j.mail);
    if (j.error) setMsg({ ok: false, text: j.error });
    else { setMsg({ ok: true, text: tz('收信和发信都试过了，可以用了。') }); setF(null); }
  };
  const retest = async (a: Json) => { setBusy(a.addr); const j = await post('mail/check', { addr: a.addr }); setBusy(''); if (j.mail) setSt(j.mail); setMsg(j.error ? { ok: false, text: a.addr + '：' + j.error } : { ok: true, text: a.addr + tz('：连上了') }); };
  const forget = async (a: Json) => {
    if (!(await ask(tz('解除绑定这个邮箱？') + '\n\n' + a.addr + '\n' + tz('授权码会从这台电脑上删掉，队友就看不到这个邮箱的邮件了。'), { ok: tz('解除绑定'), tone: 'danger' }))) return;
    const j = await post('mail/forget', { addr: a.addr }); if (j.mail) setSt(j.mail); setMsg(null);
    if (f && f.was === a.addr) setF(null);
  };
  const p = f ? presets.find((x) => x.id === f.preset) || {} : {};
  const custom = !!f && f.preset === 'custom';
  return createPortal(
    <div className="rtwrap mlwrap" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="mlbox" role="dialog" aria-label={tz('邮箱')}>
        <div className="rthead"><b><T>邮箱</T></b><span className="tipi" tabIndex={0} role="img" title={tz('可以绑好几个邮箱。绑好以后，队友能看这些邮箱里的邮件（只读，不会标成已读）；回信、发信都会先写成草稿卡，你点"发送"才发。授权码只存在这台电脑上。')} aria-label={tz('说明')}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M12 11v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><circle cx="12" cy="7.8" r="1.2" fill="currentColor" /></svg></span><span className="sp" /><button type="button" className="ibtn" aria-label={tz('关闭')} title={tz('关闭')} onClick={close}><svg className="i" aria-hidden="true"><use href="#i-x" /></svg></button></div>
        <div className="mlbody">
          {accounts.length ? <div className="rtlist">{accounts.map((a) => (
            <div key={a.addr} className="rtrow">
              <div className="rtmain"><div className="rtname"><b data-raw>{a.addr}</b><span className={'rtst s-' + (a.ok ? 'on' : 'proposed')}>{tz(a.ok ? '已连上' : '没连上')}</span></div>
                <small>{tz((presets.find((x) => x.id === a.preset) || {}).name || '')}</small>{!a.ok && a.error ? <small className="rtlast bad" data-raw>{a.error}</small> : null}</div>
              <div className="rtacts"><button type="button" className="btn ghost small" disabled={!!busy} onClick={() => retest(a)}>{tz(busy === a.addr ? '正在试…' : '再测一次')}</button><button type="button" className="btn ghost small" onClick={() => edit(a)}><T>修改</T></button><button type="button" className="btn ghost small" onClick={() => forget(a)}><T>解除绑定</T></button></div>
            </div>
          ))}</div> : null}
          {msg && !f ? <p className={'mlmsg' + (msg.ok ? ' ok' : ' bad')} data-raw>{msg.text}</p> : null}
          {!f ? <div className="hc-actrow"><button type="button" className="btn pri" onClick={() => { setMsg(null); setF({ ...EMPTY }); }}><T>添加邮箱</T></button></div> : (
            <div className="mlform">
              <b className="mlft">{tz(f.was ? '修改邮箱' : '添加邮箱')}</b>
              <label className="mlf"><span><T>邮箱服务商</T></span>
                <select value={f.preset} onChange={(e) => set('preset', e.target.value)}>{presets.map((x) => <option key={x.id} value={x.id}>{tz(x.name)}</option>)}</select>
              </label>
              {p.help ? <div className="mlhelp"><span data-raw>{tz(p.help)}</span>{(p.links || []).length ? <span className="mllinks">{p.links.map((l: Json) => <a key={l.url} className="btn small" href={l.url} target="_blank" rel="noopener noreferrer">{tz(l.text)}</a>)}</span> : null}</div> : null}
              <label className="mlf"><span><T>邮箱地址</T></span><input type="email" value={f.addr} onChange={(e) => set('addr', e.target.value)} placeholder="name@example.com" autoComplete="off" /></label>
              <label className="mlf"><span><T>授权码 / 应用专用密码</T></span><input type="password" value={f.pass} onChange={(e) => set('pass', e.target.value)} placeholder={f.was ? tz('不改就留空') : tz('不是邮箱的登录密码')} autoComplete="new-password" /></label>
              <label className="mlf"><span><T>发信显示的名字（可不填）</T></span><input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
              {custom ? <>
                <label className="mlf"><span>IMAP</span><input value={f.imap} onChange={(e) => set('imap', e.target.value)} placeholder="imap.example.com:993" /></label>
                <label className="mlf"><span>SMTP</span><input value={f.smtp} onChange={(e) => set('smtp', e.target.value)} placeholder="smtp.example.com:465" /></label>
                <label className="mlf"><span><T>登录名（和邮箱地址不一样时才填）</T></span><input value={f.user} onChange={(e) => set('user', e.target.value)} /></label>
              </> : null}
              {msg ? <p className={'mlmsg' + (msg.ok ? ' ok' : ' bad')} data-raw>{msg.text}</p> : null}
              <div className="hc-actrow"><button type="button" className="btn pri" disabled={!!busy} onClick={save}>{tz(busy === 'save' ? '正在试…' : '保存并测试')}</button>{accounts.length ? <button type="button" className="btn ghost" onClick={() => { setF(null); setMsg(null); }}><T>取消</T></button> : null}</div>
            </div>
          )}
        </div>
      </div>
    </div>, document.body);
}
