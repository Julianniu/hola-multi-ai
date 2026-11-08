// HolaBot 5.2 · 设置 → 接入 AI（原型 https://claude.ai/artifact/E5z2ofwpYHPf1adEvL3qKK）
// ① 命令行队友：状态 + 一键安装 + 登录；② 聚合平台 / ③ 官方 API：粘 Key（或浏览器登录）→ 读模型 → 推荐队友 → 试通才加进团队；④ 出图 · 视频的 Key（和创作画布的钥匙同一块，create/Keys.tsx）
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { get, post, onEvent, type Json } from '../api.ts';
import { useT } from '../store.ts';
import { ProviderKeys } from '../create/Keys.tsx';

const card: React.CSSProperties = { border: '1px solid var(--line)', borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--paper)', minWidth: 0 };
const mono = (c: string, size = 40): React.CSSProperties => ({ width: size, height: size, borderRadius: size * 0.28, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: size * 0.42, color: '#fff', background: c, flex: 'none' });
const chip = (kind: 'ok' | 'warn' | 'none' | 'info'): React.CSSProperties => ({ borderRadius: 999, padding: '3px 10px', fontSize: 12.5, ...(kind === 'ok' ? { background: '#ECFDF3', color: '#166534' } : kind === 'warn' ? { background: '#FEF3C7', color: '#92400E' } : kind === 'info' ? { background: '#EFF6FF', color: '#1D4ED8' } : { background: 'var(--wash)', color: 'var(--ink2)' }) });
const grid = (min: number): React.CSSProperties => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 12 });
const h2: React.CSSProperties = { margin: 0, fontSize: 17, fontWeight: 700 };
const sub: React.CSSProperties = { margin: 0, fontSize: 13, color: 'var(--ink2)', lineHeight: 1.6 };

export function ConnectPanel() {
  const t = useT();
  const [st, setSt] = useState<Json | null>(null);
  const [open, setOpen] = useState<Json | null>(null);
  const load = () => get('ai').then((j) => { if (j && j.platforms) setSt(j); }).catch(() => {});
  useEffect(() => {
    load();
    return onEvent((ev) => { if (ev.type === 'aiConnect' && ev.state) setSt(ev.state); else if (ev.type === 'members') load(); });
  }, []);
  if (!st) return <div style={sub}>{t('读取中…', 'Loading…')}</div>;
  const ready: Json[] = st.clis.ready, later: Json[] = st.clis.later;
  const aggs = st.platforms.filter((p: Json) => p.kind === 'agg'), apis = st.platforms.filter((p: Json) => p.kind === 'api');
  const goTeam = () => { const g = (window as any).goSet; if (typeof g === 'function') g('team'); };
  return (
    <div className="aip" style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      <p style={sub}>{t('HolaBot 自己不带模型。你的队友从下面三种地方来，接好一家，就能把它加进团队。', "HolaBot has no model of its own. Your teammates come from the three kinds of places below: connect one and add it to the team.")}</p>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={h2}>{t('① 命令行队友', '① Command-line teammates')} <span style={{ fontWeight: 400, fontSize: 13, color: 'var(--ink2)' }}>{t('自带干活本领', 'with their own harness')}</span></h3>
        <p style={sub}>{t('装在你电脑上的 AI 工具，自己会读写文件、跑命令。用你自己的订阅或账号付费。', 'AI tools installed on your computer that read and write files and run commands themselves, paid with your own subscription or account.')}</p>
        <div style={grid(250)}>
          {ready.map((c) => {
            const status = c.busy ? [t('正在安装…', 'Installing…'), 'info'] : c.online ? [c.isMain ? t('已就绪 · 主脑', 'Ready · main brain') : t('已就绪', 'Ready'), 'ok'] : c.installed ? [t('要登录', 'Sign in needed'), 'warn'] : [t('未安装', 'Not installed'), 'none'];
            return (
              <div key={c.id} style={card} data-cli={c.id}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div aria-hidden="true" data-raw style={mono(c.color)}>{c.mono}</div>
                  <div style={{ minWidth: 0 }}><div style={{ fontWeight: 700 }} data-raw>{c.name}</div><div style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{c.maker} · {c.pay}</div></div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span style={chip(status[1] as any)}>{status[0]}</span>
                  <span style={{ display: 'flex', gap: 6 }}>
                    {c.online ? <button type="button" className="btn" onClick={goTeam}>{t('管理', 'Manage')}</button> : null}
                    {!c.online && c.installed ? <button type="button" className="btn pri" onClick={() => post('ai/cli/login', { id: c.id })}>{t('登录', 'Sign in')}</button> : null}
                    {!c.installed && !c.busy && c.canInstall ? <button type="button" className="btn pri" onClick={() => post('ai/cli/install', { id: c.id })}>{t('一键安装', 'Install')}</button> : null}
                  </span>
                </div>
                {c.busy || c.error ? <div style={{ fontSize: 12, color: c.error ? 'var(--bad)' : 'var(--ink3)', wordBreak: 'break-all' }} data-raw>{c.error || c.log}</div>
                  : !c.online && c.problem ? <div style={{ fontSize: 12, color: 'var(--ink3)' }} data-raw>{c.problem}</div> : null}
              </div>
            );
          })}
          {later.map((c) => (
            <div key={c.name} style={{ ...card, opacity: 0.6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div aria-hidden="true" data-raw style={mono(c.color)}>{c.mono}</div>
                <div><div style={{ fontWeight: 700 }} data-raw>{c.name}</div><div style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{c.maker}</div></div>
              </div>
              <span style={{ ...chip('none'), alignSelf: 'flex-start' }}>{t('即将支持', 'Coming soon')}</span>
            </div>
          ))}
        </div>
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={h2}>{t('② 聚合平台', '② Aggregators')} <span style={{ fontWeight: 400, fontSize: 13, color: 'var(--ink2)' }}>{t('一个 Key 用很多家模型', 'one key, many models')}</span></h3>
        <p style={sub}>{t('粘一次 Key，Hola 读出能用的模型、配好一组不同家的队友，每位先试通再加进团队。', 'Paste one key: Hola lists the models, suggests teammates from different families and tests each before adding it.')}</p>
        <div style={grid(250)}>{aggs.map((p: Json) => <PlatformCard key={p.id} p={p} onOpen={() => setOpen(p)} />)}</div>
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h3 style={h2}>{t('③ 官方 API', '③ Official APIs')} <span style={{ fontWeight: 400, fontSize: 13, color: 'var(--ink2)' }}>{t('直接找模型厂家', 'straight from the model maker')}</span></h3>
        <div style={grid(250)}>{apis.map((p: Json) => <PlatformCard key={p.id} p={p} onOpen={() => setOpen(p)} />)}</div>
        <p style={sub}>{t('自己填地址、公司中转站、本机 Ollama：在「队友」里点「添加队友」。', 'Your own address, a company relay or local Ollama: Teammates → Add teammate.')}</p>
      </section>

      <section id="aiCreate" style={{ display: 'flex', flexDirection: 'column', gap: 12, scrollMarginTop: 16 }}>
        <h3 style={h2}>{t('④ 出图 · 视频', '④ Images · video')} <span style={{ fontWeight: 400, fontSize: 13, color: 'var(--ink2)' }}>{t('给「创作」用', 'for Create')}</span></h3>
        <p style={sub}>{t('这里填的 Key 只用来出图、出视频，不会变成队友。填好一家，在创作画布上或跟 Hola 说一句就能出图。', 'Keys here are only for making images and video; they don’t become teammates. Fill in one, then make pictures on a Create canvas or just ask Hola.')}</p>
        <ProviderKeys />
      </section>

      {open ? createPortal(<ConnectDialog p={open} st={st} onClose={() => { setOpen(null); load(); }} />, document.body) : null}
    </div>
  );
}

function PlatformCard({ p, onOpen }: { p: Json; onOpen: () => void }) {
  const t = useT();
  const on = (p.teammates || []).length;
  return (
    <div style={card} data-platform={p.id}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div aria-hidden="true" data-raw style={mono(p.color)}>{p.mono}</div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700 }}>{p.name}{p.rec ? <span style={{ ...chip('info'), marginLeft: 6, fontSize: 11 }}>{t('推荐', 'Recommended')}</span> : null}</div>
          <div style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{p.region === 'cn' ? t('国内', 'China') : t('海外', 'Overseas')}{p.oauth ? t(' · 浏览器里登录，不用粘 Key', ' · sign in in the browser') : ''}</div>
        </div>
      </div>
      {p.desc ? <div style={{ fontSize: 12.5, color: 'var(--ink2)', lineHeight: 1.6 }}>{p.desc}</div> : null}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span style={on ? chip('ok') : { fontSize: 12.5, color: 'var(--ink3)' }} data-raw>{on ? t('已接入 · ', 'Connected · ') + p.teammates.join('、') : ''}</span>
        <button type="button" className={on ? 'btn' : 'btn pri'} onClick={onOpen}>{on ? t('再加队友', 'Add more') : p.oauth ? t('登录', 'Sign in') : t('接入', 'Connect')}</button>
      </div>
    </div>
  );
}

const ROLES: Array<[string, string, string]> = [['main', '主脑', 'Main brain'], ['brain', '大脑', 'Brain'], ['helper', '帮手', 'Helper']];
export function ConnectDialog({ p, st, onClose }: { p: Json; st: Json; onClose: () => void }) {
  const t = useT();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState<Json | null>(null);
  const [picks, setPicks] = useState<Json[]>([]);
  const [makeMain, setMakeMain] = useState(!st.mainOnline);
  const [done, setDone] = useState<Json | null>(null);
  const saved = !!p.key;
  const read = async (k: string) => {
    setBusy('read'); setErr('');
    const r = await post('ai/models', { platform: p.id, key: k });
    setBusy('');
    if (r.error) { setErr(r.error); return; }
    setInfo(r); setPicks((r.picks || []).map((x: Json) => ({ ...x, on: true })));
  };
  useEffect(() => {
    if (saved && !p.oauth) read('');
    return onEvent((ev) => { if (ev.type === 'aiConnect' && ev.signedIn === p.id) read(''); });
  }, []);
  const signIn = async () => { setErr(''); const r = await post('ai/oauth/start', { platform: p.id }); if (r.error) setErr(r.error); else { setBusy('oauth'); window.open(r.url, '_blank', 'noopener'); } };
  const join = async () => {
    setBusy('join'); setErr('');
    const r = await post('ai/join', { platform: p.id, key, makeMain, picks: picks.filter((x) => x.on).map(({ model, name, role }) => ({ model, name, role, vision: (models.find((m) => m.id === model) || {}).vision })) });
    setBusy('');
    if (r.error) setErr(r.error); else setDone(r);
  };
  const set = (i: number, k: string, v: any) => setPicks((ps) => ps.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const models: Json[] = (info && info.models) || [];
  const n = picks.filter((x) => x.on).length;
  return (
    <div id="aiDlg" role="dialog" aria-modal="true" aria-label={p.name} style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: 16 }} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div style={{ width: 'min(640px, 100%)', maxHeight: '90vh', overflow: 'auto', background: 'var(--paper)', color: 'var(--ink)', borderRadius: 22, padding: 26, display: 'flex', flexDirection: 'column', gap: 18, boxShadow: '0 24px 60px rgba(17,24,39,.25)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div aria-hidden="true" data-raw style={mono(p.color, 44)}>{p.mono}</div>
          <div><div style={{ fontSize: 19, fontWeight: 700 }}>{t('接入', 'Connect ')}{p.name}</div><div style={{ fontSize: 12.5, color: 'var(--ink2)' }}>{p.kind === 'agg' ? t('读出能用的模型，帮你配好一组队友', 'Lists the models and suggests a set of teammates') : t('加一位队友', 'Adds one teammate')}</div></div>
        </div>

        {done ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {done.results.map((r: Json, i: number) => (
              <div key={i} style={{ fontSize: 14, color: r.ok ? 'var(--ink)' : 'var(--bad)' }} data-raw>
                {r.ok ? `✓ ${r.name}（${r.model}）` + (r.tools ? t(' · 能用工具', ' · tools') : t(' · 只动脑', ' · no tools')) + (r.vision ? t(' · 能看图', ' · images') : '') : `✗ ${r.model}：${r.error}`}
              </div>
            ))}
            {done.mainChanged ? <div style={{ fontSize: 13, color: 'var(--ink2)' }}>{t('已经设为主脑。', 'Set as the main brain.')}</div> : null}
            <button type="button" className="btn pri" style={{ alignSelf: 'flex-end' }} onClick={onClose}>{t('好了', 'Done')}</button>
          </div>
        ) : (
          <>
            {p.oauth && !saved ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button type="button" className="btn pri" style={{ alignSelf: 'flex-start' }} onClick={signIn} disabled={busy === 'oauth'}>{busy === 'oauth' ? t('在浏览器里登录，完成后回到这里…', 'Finish signing in in your browser…') : t('在浏览器里登录', 'Sign in in the browser')}</button>
              </div>
            ) : !info ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label htmlFor="aiKey" style={{ fontWeight: 700, fontSize: 14 }}>API Key</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input id="aiKey" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={saved ? t('已保存（', 'Saved (') + p.key + t('），留空就用它', '), leave empty to use it') : 'sk-…'} style={{ flex: 1, minWidth: 0 }} />
                  <button type="button" className="btn pri" disabled={busy === 'read' || (!key && !saved)} onClick={() => read(key)}>{busy === 'read' ? t('读取中…', 'Reading…') : t('读取', 'Read')}</button>
                </div>
              </div>
            ) : null}
            {(p.links || []).length ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 13 }}>{p.links.map((l: Json) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.text}</a>)}</div> : null}
            {info ? (
              <>
                <div style={{ ...chip(info.catalog ? 'info' : 'ok'), borderRadius: 10, padding: '8px 12px', fontSize: 13.5 }} data-raw>
                  {info.catalog ? t('这家平台不提供模型列表，先按官方文档里的常用型号配；Key 对不对，加进团队时会先试一句话', "This platform doesn't list its models, so these are the common ones from its docs; the key is checked when each teammate is tested") : t(`Key 有效 · 读到 ${info.count} 个聊天模型`, `Key works · ${info.count} chat models`)}{info.balance ? t(` · 余额 ${info.balance.currency === 'CNY' ? '¥' : info.balance.currency + ' '}${info.balance.amount}`, ` · balance ${info.balance.currency} ${info.balance.amount}`) : ''}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {picks.map((x, i) => (
                    <div key={i} className="aipick">
                      <input type="checkbox" checked={x.on} onChange={(e) => set(i, 'on', e.target.checked)} aria-label={t('加入这位', 'Add this one')} />
                      <select value={x.role} onChange={(e) => set(i, 'role', e.target.value)} aria-label={t('角色', 'Role')}>{ROLES.map(([v, zh, en]) => <option key={v} value={v}>{t(zh, en)}</option>)}</select>
                      <input value={x.name} maxLength={20} onChange={(e) => set(i, 'name', e.target.value)} aria-label={t('名字', 'Name')} />
                      <select value={x.model} onChange={(e) => set(i, 'model', e.target.value)} aria-label={t('模型', 'Model')}>{models.map((m) => <option key={m.id} value={m.id}>{m.id}</option>)}</select>
                    </div>
                  ))}
                  <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setPicks((ps) => [...ps, { role: 'brain', model: models[0] && models[0].id, name: '', on: true }])}>{t('＋ 再加一位', '+ Add another')}</button>
                </div>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13.5 }}>
                  <input type="checkbox" checked={makeMain} onChange={(e) => setMakeMain(e.target.checked)} />
                  {st.mainOnline ? t('把选成「主脑」的那位设为主脑（现在的主脑不动就别勾）', 'Make the one marked "Main brain" the main brain') : t('设为主脑（现在没有在线的主脑）', 'Make it the main brain (none is online now)')}
                </label>
              </>
            ) : null}
            {err ? <div style={{ color: 'var(--bad)', fontSize: 13 }} data-raw>{err}</div> : null}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{info ? t('每位都会先试一句话，通了才加进团队', 'Each one is tested first and only added if it works') : ''}</span>
              <span style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={onClose}>{t('取消', 'Cancel')}</button>
                {info ? <button type="button" className="btn pri" disabled={!n || busy === 'join'} onClick={join}>{busy === 'join' ? t('正在试…', 'Testing…') : t(`加入团队（${n} 位）`, `Add to team (${n})`)}</button> : null}
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
