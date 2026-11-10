// 出图、出视频的 Key（各家平台）：创作画布上的钥匙按钮和 设置 → 接入 AI → ④ 出图 · 视频 用的是同一块
// （5.2.6，老板："藏挺深"——以前只能在创作里打开一块画布、再点画布名字旁边的钥匙才能填）
import { useEffect, useState } from 'react';
import { post, type Json } from '../api.ts';
import { useT } from '../store.ts';
import { useCreate, C, loadProviders } from './state.ts';

export function ProviderKeys({ only }: { only?: 'video' | 'image' }) {
  const providers = useCreate((s) => s.providers);
  const t = useT();
  const [open, setOpen] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadProviders().catch(() => {}); }, []);
  const list = only ? providers.filter((x) => x.models.some((m: Json) => m.kind === only) || !x.models.length) : providers;
  const p = providers.find((x) => x.id === open);
  const pick = (x: Json) => { setOpen(x.id === open ? '' : x.id); setVals(Object.fromEntries(x.fields.map((f: Json) => [f.key, f.value || '']))); };
  const save = async (test: boolean) => {
    if (!p) return;
    setBusy(true);
    const fields: Json = {};
    for (const f of p.fields) fields[f.key] = f.secret && vals[f.key] === f.value ? { keep: true } : vals[f.key] || '';
    const j = await post('create/key', { provider: p.id, fields });
    if (j.providers) C().set({ providers: j.providers });
    if (test) {
      const r = await post('create/test', { provider: p.id });
      setMsg((m) => ({ ...m, [p.id]: r.error ? { ok: false, text: r.error } : { ok: true, text: r.note || t('能用', 'Works') } }));
      loadProviders();
    } else setMsg((m) => ({ ...m, [p.id]: { ok: true, text: t('已保存', 'Saved') } }));
    setBusy(false);
  };
  return (
    <div className="provkeys">
      <div className="provgrid">
        {list.map((x) => (
          <button key={x.id} type="button" className={'mkcard prov' + (open === x.id ? ' on' : '')} data-prov={x.id} onClick={() => pick(x)}>
            <span className="lg" style={{ background: x.color }} data-raw>{x.mark}</span>
            <span className="mkt1"><b data-raw>{x.name}</b>{x.models.length ? <span data-raw>{x.models.map((m: Json) => m.name).join(' · ')}</span> : <span>{t('自己填模型名', 'Your own models')}</span>}</span>
            <i className={x.ready ? 'ok' : 'no'}>{x.ready ? t('已接好', 'Ready') : x.noKey ? t('没登录', 'Not signed in') : t('没填 Key', 'No key')}</i>
          </button>
        ))}
      </div>
      {p ? (
        <div className="pdet">
          <h4><span className="lg" style={{ width: 28, height: 28, borderRadius: 9, display: 'grid', placeItems: 'center', color: '#fff', fontSize: 12, background: p.color }} data-raw>{p.mark}</span><span data-raw>{p.name}</span></h4>
          {p.fields.map((f: Json) => (
            <div className="field" key={f.key}><label htmlFor={'f-' + f.key}>{f.label}{f.optional ? t('（可不填）', ' (optional)') : ''}</label>
              <input id={'f-' + f.key} value={vals[f.key] || ''} placeholder={f.placeholder || (f.secret ? t('粘贴 Key', 'Paste key') : '')} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} autoComplete="off" spellCheck={false} />
            </div>
          ))}
          {p.models.length ? <p className="muted" style={{ fontSize: 12.5 }}>{t('能用：', 'Models: ')}{p.models.map((m: Json, i: number) => <span key={m.id}>{i ? t('，', ', ') : ''}<span data-raw>{m.name}</span>{t(m.kind === 'video' ? '（视频）' : '（图片）', m.kind === 'video' ? ' (video)' : ' (image)')}</span>)}</p> : null}
          {p.noKey ? <p className="provstatus" style={{ fontSize: 13.5, margin: '10px 0 4px', color: p.ready ? 'var(--ok)' : 'var(--ink2)' }}>{p.status}</p> : null}
          <div className="row2" hidden={!!p.noKey}>
            <button className="btn pri" disabled={busy} onClick={() => save(true)}>{busy ? t('测试中…', 'Testing…') : t('保存并测试', 'Save and test')}</button>
            <button className="btn" disabled={busy} onClick={() => save(false)}>{t('只保存', 'Save only')}</button>
            {p.get ? <a className="lk" href={p.get} target="_blank" rel="noreferrer">{t('去拿 Key ↗', 'Get a key ↗')}</a> : null}
            {msg[p.id] ? <span className="msg" style={{ color: msg[p.id].ok ? 'var(--ok)' : 'var(--bad)' }}>{msg[p.id].text}</span> : null}
          </div>
          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>{p.hint || t('“保存并测试”会真的生成一张很小的测试图（大约花几分钱）；只有视频模型的不测。', '“Save and test” makes one small test image (costs a little); video-only providers are not tested.')}</p>
        </div>
      ) : null}
    </div>
  );
}

// 能出这一类（图片 / 视频）的平台，有没有至少一家接好了
export const hasReady = (providers: Json[], kind?: string) => providers.some((p) => p.ready && p.enabled !== false && p.models.some((m: Json) => !kind || m.kind === kind));

// 去填 Key：打开 设置 → 接入 AI，滚到 ④ 出图 · 视频（聊天页有设置页；创作页没有，就在画布那边打开钥匙页）
export function openKeys() {
  const g = (window as any).goSet;
  if (!/^#(create|code)/.test(location.hash) && typeof g === 'function') { g('ai'); setTimeout(() => document.getElementById('aiCreate')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 300); return; }
  C().set({ settings: true });
}
