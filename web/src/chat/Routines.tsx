// 5.1.4 "动态"面板（老板 2026-11-07："我安排的任务，是不是有一个地方能看见才对"）：
// Hola 的定时任务和监控、提醒、电脑任务计划里队友建的任务，都在这一个地方看、停、删（lib/im/routines.ts）
import { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { post, onEvent, type Json } from '../api.ts';
import { ask } from '../ui/ask.ts';
import { tz } from './i18n.ts';
import { toast } from './util.ts';

const T = ({ children }: { children: string }) => <>{tz(children)}</>;
const p2 = (n: number) => String(n).padStart(2, '0');
function when(at: number) {
  if (!at) return '';
  const d = new Date(at), now = new Date();
  const day = d.toDateString() === now.toDateString() ? tz('今天') : d.toDateString() === new Date(now.getTime() + 864e5).toDateString() ? tz('明天') : `${d.getMonth() + 1}/${d.getDate()}`;
  return `${day} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
const ST: Record<string, string> = { proposed: '等你开启', on: '开着', off: '停着', ended: '已到期' };

async function load(fresh?: boolean) { try { return await (await fetch('/api/routines' + (fresh ? '?fresh=1' : ''))).json(); } catch (_) { return null; } }

// 侧栏 Hola 卡片右上角的小时钟（5.1.12 老板："动态变成 hola 卡片右上方的一个小按钮即可"）：有等你开启的挂橙点，鼠标放上去看几项在跑
export function RoutinesButton() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Json | null>(null);
  const refresh = useCallback(async (fresh?: boolean) => { const j = await load(fresh); if (j) setData(j); }, []);
  useEffect(() => { refresh(); const t = setInterval(() => refresh(), open ? 15000 : 60000); return () => clearInterval(t); }, [open, refresh]);
  // 任务、提醒一变（开启、到点、到期），服务器推一条，这里马上跟上
  useEffect(() => onEvent((ev: Json) => { if (ev.type === 'routines' || ev.type === 'reminders') refresh(); }), [refresh]);
  const rs = ((data && data.routines) || []) as Json[];
  const n = rs.filter((r) => r.status === 'on').length + ((data && data.reminders) || []).length + ((data && data.system) || []).filter((x: Json) => x.on).length;
  const wait = rs.filter((r) => r.status === 'proposed').length;
  return (
    <>
      <button type="button" className={'rtclock' + (wait ? ' wait' : '')} id="openRoutines" title={wait ? tz('动态 · ' + wait + ' 个等你开启') : n ? tz('动态 · ' + n + ' 项在跑') : tz('动态')} aria-label={tz('动态')} onClick={(e) => { e.stopPropagation(); setOpen(true); refresh(true); }}>
        <svg className="i" aria-hidden="true"><use href="#p-clock" /></svg>
        {wait ? <i className="rdot" /> : null}
      </button>
      {open ? createPortal(<RoutinesPanel data={data} refresh={refresh} close={() => setOpen(false)} />, document.body) : null}
    </>
  );
}

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <label className="rtsw"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} aria-label={label} /><span /></label>;
}

function RoutinesPanel({ data, refresh, close }: { data: Json | null; refresh: (fresh?: boolean) => Promise<void>; close: () => void }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [close]);
  const rs = (((data && data.routines) || []) as Json[]).slice().sort((a, b) => (a.status === 'proposed' ? -1 : 0) - (b.status === 'proposed' ? -1 : 0) || (a.next || 9e15) - (b.next || 9e15));
  const rem = ((data && data.reminders) || []) as Json[];
  const sys = ((data && data.system) || []) as Json[];
  const act = async (id: string, a: string) => { const j = await post('routines/act', { id, act: a }); if (j.error) toast(j.error); await refresh(); };
  const sysAct = async (x: Json, a: string) => {
    if (a === 'delete' && !(await ask(tz('删除电脑里的这个计划任务？') + '\n\n' + x.name + '\n' + x.action, { ok: tz('删除'), tone: 'danger' }))) return;
    const j = await post('routines/system', { name: x.name, path: x.path, act: a }); if (j.error) toast(j.error); await refresh(true);
  };
  const delR = async (r: Json) => { if (await ask(tz('删除这个任务？') + '\n\n' + r.name, { ok: tz('删除'), tone: 'danger' })) act(r.id, 'delete'); };
  return (
    <div className="rtwrap" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <aside className="rtpanel" role="dialog" aria-label={tz('动态')}>
        <div className="rthead"><b><T>动态</T></b><span className="sp" /><button type="button" className="ibtn" aria-label={tz('关闭')} title={tz('关闭')} onClick={close}><svg className="i" aria-hidden="true"><use href="#i-x" /></svg></button></div>
        <div className="rtbody">
          <div className="rtsec"><T>即将进行</T></div>
          {rs.length ? <div className="rtlist">{rs.map((r) => (
            <div key={r.id} className={'rtrow s-' + r.status}>
              <div className="rtmain">
                <div className="rtname"><b data-raw>{r.name}</b><span className="rtkind">{tz(r.kind === 'watch' ? '监控' : '定时')}</span><span className={'rtst s-' + r.status}>{tz(ST[r.status] || '')}</span></div>
                <small><span data-raw>{r.when}</span>{r.status === 'on' && r.next ? <> · <T>下次</T> {when(r.next)}</> : null}{r.until ? <> · <T>截止</T> {when(r.until).replace(/ \d\d:\d\d$/, '')}</> : null}</small>
                {r.kind === 'watch' ? <code className="rtcmd" data-raw>{r.what}</code> : <small className="rtwhat" data-raw>{r.what}</small>}
                {r.last ? <small className={'rtlast' + (r.last.ok ? '' : ' bad')}><T>上次</T> {when(r.last.at)}：<span data-raw>{r.last.ok ? (r.last.out ? r.last.out.split('\n')[0].slice(0, 80) : tz('没有新情况')) : r.last.out}</span></small> : null}
              </div>
              <div className="rtacts">
                {r.status === 'proposed' ? <><button type="button" className="btn pri small" onClick={() => act(r.id, 'on')}><T>开启</T></button><button type="button" className="btn small" onClick={() => act(r.id, 'off')}><T>不要</T></button></>
                  : r.status === 'ended' ? <button type="button" className="btn ghost small" onClick={() => delR(r)}><T>删除</T></button>
                  : <><Switch on={r.status === 'on'} label={tz(r.status === 'on' ? '停用' : '开启')} onChange={(v) => act(r.id, v ? 'on' : 'off')} /><button type="button" className="btn ghost small" onClick={() => act(r.id, 'run')}><T>现在跑一次</T></button><button type="button" className="btn ghost small" onClick={() => delR(r)}><T>删除</T></button></>}
              </div>
            </div>
          ))}</div> : <div className="rtempty" title={tz('跟 Hola 说"每天早上 9 点给我一份简报""群里出现 Brief 就告诉我"就行。')}><T>没有</T></div>}
          <div className="rtsec"><T>提醒</T></div>
          {rem.length ? <div className="rtlist">{rem.map((x) => (
            <div key={x.id} className="rtrow"><div className="rtmain"><div className="rtname"><b data-raw>{x.text}</b></div><small>{when(x.at)}</small></div>
              <div className="rtacts"><button type="button" className="btn ghost small" onClick={async () => { const j = await post('remind/cancel', { id: x.id }); if (j.error) toast(j.error); await refresh(); }}><T>取消</T></button></div></div>
          ))}</div> : <div className="rtempty"><T>没有</T></div>}
          {sys.length ? <>
            <div className="rtsec" title={tz('这些是队友直接建在 Windows 任务计划里的，HolaBot 管不到它们怎么跑，但可以在这里停用或删除。以后的定时任务都由 Hola 来跑。')}><T>电脑任务计划里的</T></div>
            <div className="rtlist">{sys.map((x) => (
              <div key={x.path + x.name} className={'rtrow' + (x.on ? '' : ' s-off')}>
                <div className="rtmain"><div className="rtname"><b data-raw>{x.name}</b><span className={'rtst s-' + (x.on ? 'on' : 'off')}>{tz(x.on ? '开着' : '停着')}</span></div>
                  <small>{x.next ? <><T>下次</T> {when(x.next)}</> : null}{x.last ? <> · <T>上次</T> {when(x.last)}</> : null}</small>
                  <code className="rtcmd" data-raw>{x.action}</code></div>
                <div className="rtacts"><Switch on={x.on} label={tz(x.on ? '停用' : '开启')} onChange={(v) => sysAct(x, v ? 'on' : 'off')} /><button type="button" className="btn ghost small" onClick={() => sysAct(x, 'delete')}><T>删除</T></button></div>
              </div>
            ))}</div>
          </> : null}
        </div>
      </aside>
    </div>
  );
}
