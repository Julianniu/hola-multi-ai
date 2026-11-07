// 聊天模式的界面：侧栏（主脑、群聊、队友）、顶栏（谁在线、开会的水银）、聊天记录、输入框。
// 网页结构、id、class 和老页面（public/index.html + app.js）一模一样：样式（app.css）、自动测试、英文词典都能直接用
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { post, type Json } from '../api.ts';
import { useStore, S } from '../store.ts';
import { useChat, C, store } from './cstore.ts';
import { tz } from './i18n.ts';
import { renderFeed, onFeedClick } from './feed.ts';
import * as A from './actions.ts';
import { SideSearch, SearchResults } from './Search.tsx';
import { RoutinesButton } from './Routines.tsx';
import { MailDialog } from './Mail.tsx';
import { L } from './legacy/port.ts';
import { LibHost, DrawerHost, AsksHost } from './islands.tsx';
import {
  enabledMembers, member, mainId, mainName, isMain, nameOf, vendorOf, badgeBg, modelOf, timeOf, unread, previewOf, busyOf, busyWord, gmem, groupWho,
  activeFor, toast, dur, colorOf,
} from './util.ts';

const T = ({ children }: { children: string }) => <>{tz(children)}</>;
const Ic = ({ id, style }: { id: string; style?: React.CSSProperties }) => <svg className="i" style={style} aria-hidden="true"><use href={'#' + id} /></svg>;

// ---------------------------------------------------------------- 头像：Hola 的水银（主脑三颗、队友一颗、群几颗分开）+ 右下角模型小标
function Av({ id = '', size, n = 0, busy = false }: { id?: string; size: number; n?: number; busy?: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const api = useRef<any>(null);
  const trio = !n && isMain(id);
  useEffect(() => { const M = (window as any).Merc; if (cv.current && M && M.avatar) api.current = M.avatar(cv.current, { trio, n }); }, [trio, n]);
  useEffect(() => { if (api.current) api.current.set(busy); }, [busy]);
  const v = n ? 'generic' : vendorOf(member(id));
  return (
    <span className={'av2' + (trio ? ' trio' : '') + (n ? ' grp' : '')} style={{ ['--s' as any]: size + 'px' }}>
      <canvas ref={cv} className="avc" aria-hidden="true" />
      <span className="avfb" />
      <span className="avb" style={n ? undefined : { background: badgeBg(id) }} title={n ? undefined : modelOf(id)}><svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#v-' + v} /></svg></span>
    </span>
  );
}
const grpN = (c: Json) => Math.max(2, Math.min(4, gmem(c).length));

// ---------------------------------------------------------------- 侧栏
export function ChatSide({ modes }: { modes: ReactNode }) {
  useChat((s) => s.ver);
  const convs = useChat((s) => s.convs);
  const cur = useChat((s) => s.cur);
  const profile = useChat((s) => s.profile);
  const members = useStore((s) => s.members);
  const [menu, setMenu] = useState<'' | 'plus' | 'me'>('');
  const [mailOpen, setMailOpen] = useState(false);
  const [q, setQ] = useState('');
  const [spend, setSpend] = useState<{ text: string; w: number } | null>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!(e.target as Element).closest('#plusMenu,#meMenu,#newConv,#meBtn')) setMenu(''); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  useEffect(() => {
    if (menu !== 'me') return;
    fetch('/api/spend').then((r) => r.json()).then((j) => { const day = (j.budget && j.budget.perDay) || 0, today = +j.today || 0; setSpend({ text: '¥' + today.toFixed(2) + (day ? ' / ¥' + day : ''), w: day ? Math.min(100, today / day * 100) : 0 }); }).catch(() => setSpend(null));
  }, [menu]);
  const hc = convs.find((c) => c.kind === 'hub');
  const wait = convs.reduce((n, c) => n + (c.kind ? (c.waiting || 0) : 0), 0);
  const groups = convs.filter((c) => c.kind === 'group' || !c.kind).sort((a, b) => ((b.standing ? 1 : 0) - (a.standing ? 1 : 0)) || (b.updated - a.updated));
  const dms = new Map(convs.filter((c) => c.kind === 'dm').map((c) => [c.peer, c]));
  const mates = members.filter((m) => m.enabled && m.id !== mainId());
  const go = (fn: () => void) => { fn(); document.getElementById('side')!.classList.remove('show'); };
  const mcpOn = ((C().mcp && C().mcp!.servers) || []).filter((x: Json) => x.on);
  const sub = [profile.title, profile.org].filter(Boolean).join(' · ');
  return (
    <>
      <div className="brand"><svg className="logo" aria-label="HolaBot"><use href="#hola-logo" /></svg><b>HolaBot</b><button className="build" id="buildTag" hidden /><span className="sp" />
        <button className="ibtn" id="newConv" title={tz('新建群聊 / 添加队友')} aria-label={tz('新建')} aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); setMenu((m) => (m === 'plus' ? '' : 'plus')); }}><Ic id="i-plus" /></button>
      </div>
      {modes}
      <div className="popmenu" id="plusMenu" role="menu" hidden={menu !== 'plus'}>
        <button type="button" role="menuitem" id="newGroup" onClick={() => { setMenu(''); L.openGroupDlg(null); }}><Ic id="i-users" /><span><T>新建群聊</T></span></button>
        <button type="button" role="menuitem" id="addMate" onClick={() => { setMenu(''); L.openMember(null); }}><Ic id="i-plus" /><span><T>添加队友</T></span></button>
        <button type="button" role="menuitem" id="newClassic" onClick={() => { setMenu(''); go(() => { A.newClassic().then(() => document.getElementById('input')?.focus()); }); }}><Ic id="i-new" /><span><T>新建经典对话</T></span></button>
      </div>
      <button className={'hubcard' + (hc && hc.id === cur ? ' on' : '') + (hc && unread(hc) && !wait ? ' unread' : '')} id="hubCard" type="button" onClick={() => go(() => { A.openHub(); })}>
        <span className="hcav" id="hubAv"><Av id={mainId()} size={64} busy={busyOf(mainId())} /></span><b id="hubName" data-raw>{mainName()}</b>
        <span className="hcpend" id="hubPend" hidden={!wait}>{tz(wait + ' 件等你处理')}</span>
      </button>
      <RoutinesButton />
      <SideSearch q={q} setQ={setQ} />
      {q.trim() ? <SearchResults q={q} done={() => document.getElementById('side')!.classList.remove('show')} /> : null}
      <div className="convs" id="convs" hidden={!!q.trim()}>
        <div className="sechead"><span><T>群聊</T></span></div>
        {groups.map((c) => (
          <div key={c.id} className={'conv grp' + (c.id === cur ? ' on' : '')} data-id={c.id} role="button" tabIndex={0}
            onClick={(e) => { if ((e.target as Element).closest('[data-menu]')) return; go(() => A.openConv(c.id)); }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) A.openConv(c.id); }}>
            <Av size={40} n={grpN(c)} busy={!!c.running} />
            <span className="cm">
              <span className="cl"><span className="t" data-raw>{c.title}</span>{c.kind ? null : <em className="classic"><T>经典</T></em>}<span className="tm">{timeOf((c.last && c.last.ts) || c.updated)}</span></span>
              <span className="cl"><span className={'pv' + (c.running ? ' busy' : '')} data-raw>{c.running ? tz(previewOf(c)) : previewOf(c)}</span>{unread(c) ? <i className="udot" /> : null}</span>
            </span>
            {c.standing ? null : <button className="x" data-menu title={tz('更多')} aria-label={tz('更多')} onClick={(e) => { e.stopPropagation(); L.convMenu(e.currentTarget, c); }}><Ic id="i-dots" style={{ width: 15, height: 15 }} /></button>}
          </div>
        ))}
        <div className="sechead"><span><T>队友</T></span></div>
        {mates.map((m) => {
          const c = dms.get(m.id), busy = busyOf(m.id);
          const pv = busy ? tz(busyWord(m.id)) : !m.online ? tz(m.problem || '不在线') : c && c.last ? (c.running ? tz(previewOf(c)) : previewOf(c)) : (m.strengths || '');
          return (
            <div key={m.id} className={'conv mate' + (c && c.id === cur ? ' on' : '') + (m.online ? '' : ' off')} data-mate={m.id} role="button" tabIndex={0}
              onClick={() => go(() => { A.openMate(m.id); })} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) A.openMate(m.id); }}>
              <Av id={m.id} size={40} busy={busy} />
              <span className="cm">
                <span className="cl"><span className="t" data-raw>{m.name}</span>{m.role === 'helper' ? <em className="chip"><T>帮手</T></em> : null}<span className="tm">{c && c.last ? timeOf(c.last.ts) : ''}</span></span>
                <span className="cl"><span className={'pv' + (busy ? ' busy' : '')} data-raw>{pv}</span>{unread(c) ? <i className="udot" /> : null}</span>
              </span>
            </div>
          );
        })}
        {!mates.length ? <div className="phint"><T>还没有别的队友。点上面的 + 添加。</T></div> : null}
      </div>
      <div className="sbot">
        <button className="mebtn" id="meBtn" type="button" title={tz('我的菜单')} aria-label={tz('我的菜单')} aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); setMenu((m) => (m === 'me' ? '' : 'me')); }}>
          <span className={'ava' + (profile.avatar ? ' pic' : '')} id="meAva" style={profile.avatar ? { backgroundImage: `url('${profile.avatar}')` } : undefined} />
        </button>
        <button className="connpill" id="connPill" type="button" onClick={() => { document.getElementById('openSettings')!.click(); setTimeout(() => L.goSet('connect'), 0); }}><span><T>连接应用</T></span>
          <span className="cicons" id="connIcons">{mcpOn.slice(0, 3).map((x: Json, i: number) => <i key={i} data-raw>{[...String(x.name || '?')][0]}</i>)}{mcpOn.length > 3 ? <small>{'+' + (mcpOn.length - 3)}</small> : null}</span>
        </button>
      </div>
      <nav className="popmenu memenu" id="meMenu" aria-label={tz('我的菜单')} hidden={menu !== 'me'} onClick={(e) => { if ((e.target as Element).closest('button')) setTimeout(() => setMenu(''), 0); }}>
        <div className="spend" id="meSpend" hidden={!spend}><div className="sl"><b><T>今天花费</T></b><span id="meSpendText" data-raw>{spend ? spend.text : ''}</span></div><div className="sbar"><i id="meSpendBar" style={{ width: (spend ? spend.w : 0) + '%' }} /></div><small><T>只算按用量收费的 API 队友，订阅制的不按次收钱</T></small></div>
        <button className="me" id="openProfile" title={tz('个人主页')} aria-label={tz('个人主页')}><span className="sr"><b id="meName" data-raw>{profile.name || tz('你')}</b><small id="meSub" hidden={!sub}>{sub}</small></span></button>
        <button className="ibtn" id="openSettings" title={tz('设置')} aria-label={tz('设置')}><Ic id="i-gear" /><span><T>设置</T></span></button>
        <button className="ibtn" id="openTeam" title={tz('队友')} aria-label={tz('队友')}><Ic id="i-users" /><span><T>队友</T></span></button>
        <button className="ibtn lib" id="openImages" title={tz('图片库')} aria-label={tz('图片库')}><Ic id="i-image" /><span><T>图片库</T></span></button>
        <button className="ibtn lib" id="openFiles" title={tz('文件库')} aria-label={tz('文件库')}><Ic id="i-file" /><span><T>文件库</T></span></button>
        <button className="ibtn" id="openMail" title={tz('邮箱')} aria-label={tz('邮箱')} onClick={() => setMailOpen(true)}><svg className="i" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="M4.5 7l7.5 6 7.5-6" /></svg><span><T>邮箱</T></span></button>
        <button className="ibtn" id="toggleTheme" title={tz('切换深浅色')} aria-label={tz('切换深浅色')} onClick={toggleTheme}><Ic id="i-moon" /><span><T>深浅色</T></span></button>
      </nav>
      {mailOpen ? <MailDialog close={() => setMailOpen(false)} /> : null}
    </>
  );
}
function toggleTheme() {
  const de = document.documentElement;
  const dark = de.dataset.theme === 'dark' || (!de.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  const t = dark ? 'light' : 'dark'; de.dataset.theme = t; store.set('hola.theme', t);
  const M = (window as any).Merc; if (M) M.redraw();
  if (L.previewTheme) L.previewTheme();
}

// ---------------------------------------------------------------- 顶栏"在线"那颗水银：每位队友一滴；开会时参会的几滴融了又分，得出共识时融成一滩
function Lights() {
  useChat((s) => s.ver);
  const members = useStore((s) => s.members);
  const cv = useRef<HTMLCanvasElement>(null);
  const lm = useRef<any>(null);
  const [pop, setPop] = useState(false);
  const [cards, setCards] = useState<Json>({});
  const st = C();
  const cs = st.conv ? st.convs.find((c) => c.id === st.cur) : undefined;
  const working: string[] = (cs && cs.working) || [];
  const act = activeFor(cs), list = members.filter((m) => m.enabled), n = list.length;
  const r = n <= 1 ? 0 : n === 2 ? 5 : n === 3 ? 6.2 : 7.5, rad = n <= 3 ? 8.5 : n <= 5 ? 7 : 6;
  useEffect(() => {
    const M = (window as any).Merc;
    if (!M || !cv.current) return;
    if (!lm.current) { lm.current = M.lights(cv.current); document.getElementById('lights')!.classList.add('merc'); }
    const ph = cs && cs.phase;
    let mode = 'idle', timer: any = 0;
    if (working.length && (ph === 'initial' || ph === 'discuss')) mode = 'meet';
    else if (working.length && ph === 'conclusion') mode = 'merge';
    else {
      const lc = st.conv && [...st.conv.messages].reverse().find((x: Json) => x.reason === 'conclusion');
      const left = lc && lc.status === 'done' && lc.consensus && lc.endedAt ? 12000 - (Date.now() - lc.endedAt) : 0;
      if (left > 0) { mode = 'merge'; timer = setTimeout(() => C().set({ ver: C().ver + 1 }), left + 50); }
    }
    lm.current.set(list.map((m) => ({ id: m.id, color: m.color, on: !!m.online, join: act.includes(m.id) && m.role !== 'helper' && !!m.online })), mode);
    return () => clearTimeout(timer);
  });
  useEffect(() => { const close = (e: MouseEvent) => { if (!(e.target as Element).closest('#lights')) setPop(false); }; document.addEventListener('click', close); return () => document.removeEventListener('click', close); }, []);
  const on = list.filter((m) => m.online).length;
  const PH: Record<string, string> = { initial: '各自思考中', discuss: '内部讨论中', conclusion: '整理结论中', decided: '按你的拍板分工中', memory: '整理记忆中', skill: '整理技能中' };
  const who = working.length ? ((cs && PH[cs.phase]) || (working.length > 1 ? `${working.length} 位在干活` : `${member(working[0]).name} 在干活`)) : list.some((m) => m.problem === '检查中…') ? '检查中' : `${on}/${n} 在线`;
  return (
    <button className="lights" id="lights" aria-label={tz('队友状态')} onClick={(e) => { if ((e.target as Element).closest('.pop')) return; const show = !pop; setPop(show); if (show) fetch('/api/cards').then((r) => r.json()).then((j) => setCards(j.cards || {})).catch(() => {}); }}>
      <canvas id="lightsMerc" ref={cv} aria-hidden="true" />
      <svg viewBox="0 0 40 32" aria-hidden="true" id="lightsSvg">
        {list.map((m, i) => {
          const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(n, 1), x = 20 + r * Math.cos(a), y = 16 + r * Math.sin(a);
          const cls = !m.online ? 'off' : working.includes(m.id) ? 'work' : working.length || !act.includes(m.id) ? 'dim' : '';
          return <circle key={m.id} cx={x.toFixed(1)} cy={y.toFixed(1)} r={rad} fill="#9AA0A9" className={cls} />;
        })}
      </svg>
      <span className="who" id="whoText">{tz(who)}</span>
      <div className={'pop' + (pop ? ' show' : '')} id="memberPop">
        {list.map((m) => (
          <div key={m.id} className="mem-row"><span className={'orb' + (m.online ? '' : ' off')}><svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#v-' + vendorOf(m)} /></svg></span><div><b>{m.name}</b>{tz(m.type === 'api' ? ' · API' : m.access === 'full' ? ' · 完全权限' : m.readOnly ? ' · 只读' : '')}<p>{tz(m.strengths || '')}</p>
            <p className={m.online ? '' : 'bad'}>{m.online ? tz('在线 ') + (m.version || '') : tz(m.problem || '不在线')}{m.model && m.model !== m.version ? <> · <span data-raw>{m.model}</span></> : null}</p>
            {cards[m.id] && cards[m.id].line ? <p className="card" data-raw>{cards[m.id].line}</p> : null}
          </div></div>
        ))}
        <UsageSum />
        <div style={{ padding: '6px 8px 4px', display: 'flex', gap: 6 }}>
          <span className="btn" id="popRecheck" role="button" onClick={(e) => { e.stopPropagation(); post('recheck'); toast('正在重新检查队友'); }}><T>重新检查</T></span>
          <span className="btn" id="popTeam" role="button" onClick={(e) => { e.stopPropagation(); setPop(false); L.openTeam(); }}><T>管理队友</T></span>
        </div>
      </div>
    </button>
  );
}
// 本对话里每位队友的用量合计
function UsageSum() {
  const conv = C().conv;
  const tot: Record<string, Json> = {};
  for (const x of (conv && conv.messages) || []) if (x.usage) { const t = tot[x.from] || (tot[x.from] = { input: 0, cached: 0, output: 0 }); t.input += x.usage.input || 0; t.cached += x.usage.cached || 0; t.output += x.usage.output || 0; }
  const ids = Object.keys(tot); if (!ids.length) return null;
  const en = S().lang === 'en';
  const fk = (n: number) => (n < 1000 ? String(n) : n < 1e6 ? (n / 1000).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'k' : (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M');
  return <div className="usage-sum"><b><T>本对话用量</T></b>{ids.map((id) => <div key={id} data-raw><span>{nameOf(id)}</span><span>{(en ? 'in ' : '输入 ') + fk(tot[id].input) + (en ? ' · out ' : ' · 输出 ') + fk(tot[id].output)}</span></div>)}<small><T>用订阅时计入订阅额度，不另外收费。</T></small></div>;
}

// ---------------------------------------------------------------- 主区：顶栏 + 聊天记录 + 输入框
const WIDTHS = ['normal', 'wide', 'full'], WIDTH_LABEL: Record<string, string> = { normal: '标准宽度', wide: '加宽', full: '铺满' };
export function ChatMain() {
  // 5.1 群里直接发 = 干活，要开会就点这个按钮（派活方式选"先确认"时，群里直接发还是开会，按钮照旧不显示）
  const groupMeet = useStore((s) => (s.settings || {}).workMode) !== 'confirm';
  useChat((s) => s.ver);
  const cur = useChat((s) => s.cur);
  const conv = useChat((s) => s.conv);
  const convs = useChat((s) => s.convs);
  const pending = useChat((s) => s.pending);
  const lib = useChat((s) => s.lib);
  const members = useStore((s) => s.members);
  const [width, setWidth] = useState(() => (WIDTHS.includes(store.get('hola.width') || '') ? store.get('hola.width')! : 'normal'));
  const [text, setText] = useState('');
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState(() => store.get('hola.notice51') || '');
  const input = useRef<HTMLTextAreaElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const dragN = useRef(0);
  useEffect(() => { document.body.dataset.width = width; store.set('hola.width', width); }, [width]);
  useEffect(() => { renderFeed(); }, []);
  const k = conv && conv.kind;
  useEffect(() => { document.body.dataset.kind = k || ''; return () => { document.body.dataset.kind = ''; }; }, [k]);
  const cs = convs.find((x) => x.id === cur);
  const running = !!(cs && cs.running);
  // 顶部和输入框：跟着对话种类变
  let title = conv ? conv.title : 'HolaBot', sub = '', edit = false, ph = '说说要做什么，@ 谁就让谁来', head: ReactNode = null;
  if (k === 'hub') { title = mainName(); sub = '主脑 · 现在用 ' + modelOf(mainId()); head = <Av id={mainId()} size={36} busy={busyOf(mainId())} />; edit = true; ph = '跟 ' + mainName() + ' 说…（不用 @，有事都找我）'; }
  else if (k === 'dm') { const m = member(conv!.peer); title = m.name; sub = (m.role === 'helper' ? '帮手 · 只接活，不开会' : '大脑 · 参加开会') + ' · 现在用 ' + modelOf(conv!.peer); head = <Av id={conv!.peer} size={36} busy={busyOf(conv!.peer)} />; edit = true; ph = '直接找 ' + m.name + '（' + mainName() + ' 也看得到）'; }
  else if (k === 'group') { sub = groupWho(conv!); head = <Av size={36} n={grpN(conv!)} busy={running} />; edit = true; ph = groupMeet ? '有事直接说，Hola 交给合适的人去做' : '在群里说话 = 这几位一起讨论'; }
  const canSend = !!(text.trim() || pending.some((p) => p.done)) && !pending.some((p) => !p.done);
  const grow = () => { const el = input.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 220) + 'px'; };
  useEffect(grow, [text]);
  const doSend = async (mode?: 'discuss') => { const v = text.trim(); if (!v && !pending.some((p) => p.done)) return; setText(''); await A.send(v, mode); };
  const act = activeFor(cs);
  const folder = conv && conv.folder, fname = folder ? folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder : '';
  const hooks = { openConv: (id: string) => A.openConv(id), openMate: (id: string) => A.openMate(id), openFile: (rel: string) => L.openFileLink(rel), openPreview: (rel: string, cv: string) => L.openPreview(rel, cv), setInput: (v: string) => { setText(v); input.current?.focus(); }, openSkill: (k: any) => L.openSkill(k), distillSkill: (id: string) => L.distillSkill(id), openMemory: () => { if (!document.getElementById('drawer')!.classList.contains('show')) document.getElementById('memBtn')!.click(); } };
  const isFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');
  return (
    <main id="main"
      onDragEnter={(e) => { if (isFiles(e)) { dragN.current++; setDrag(true); } }}
      onDragLeave={() => { if (--dragN.current <= 0) { dragN.current = 0; setDrag(false); } }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); dragN.current = 0; setDrag(false); const fs = [...e.dataTransfer.files]; if (C().lib) L.libUploadFiles(fs); else A.addFiles(fs); }}>
      <header>
        <button className="ibtn menu" id="menuBtn" aria-label={tz('收起 / 展开对话列表')} title={tz('收起 / 展开对话列表')} onClick={() => { if (matchMedia('(max-width:760px)').matches) { document.getElementById('side')!.classList.toggle('show'); return; } store.set('hola.sideOff', document.body.classList.toggle('side-off') ? '1' : ''); }}><Ic id="i-menu" /></button>
        <span className="hav" id="headAv">{head}</span>
        <div className="ttl"><div className="title" id="title" data-raw>{lib ? tz(lib === 'images' ? '图片库' : '文件库') : title}</div><div className="tsub" id="tSub" data-raw hidden={!sub}>{tz(sub)}</div></div>
        <button className="hbtn" id="editThread" title={tz('编辑')} hidden={!edit}><Ic id="i-pen" /><span><T>编辑</T></span></button>
        <Lights />
        <button className="hbtn" id="widthBtn" title={tz('聊天区宽度：标准 / 宽 / 铺满')} onClick={() => setWidth(WIDTHS[(WIDTHS.indexOf(width) + 1) % WIDTHS.length])}><Ic id="i-width" /><span id="widthLabel">{tz(WIDTH_LABEL[width])}</span></button>
        <button className="hbtn" id="skillsBtn" title={tz('团队共用的技能库')}><Ic id="i-book" /><span><T>技能库</T></span></button>
        <button className="hbtn" id="memBtn" title={tz('对话记忆')}><Ic id="i-brain" /><span><T>对话记忆</T></span></button>
        <button className={'hbtn' + (folder ? ' on' : '')} id="dirBtn" title={folder ? tz('工作文件夹') + '：' + folder : tz('工作文件夹')}><Ic id="i-folder" /><span><T>文件夹</T></span></button>
        <button className="hbtn" id="browserBtn" hidden title={tz('内置浏览器：你和队友都能用')}><Ic id="i-globe" /><span><T>浏览器</T></span></button>
      </header>

      <div className="scroll" id="scroll"><div className="feed" id="feed" onClick={(e) => onFeedClick(e.nativeEvent, hooks)} /></div>
      <LibHost />
      <AsksHost />

      <div className="notice" id="v12Notice" hidden={!!notice}><b><T>新的用法</T></b><T>有事直接跟主脑 Hola 说：它自己答，或者交给合适的队友直接开干，做完结果交回这里。要大家讨论出结论，点它回答下面的「让大家讨论一下」，或者在群里点「开会讨论」。</T><button className="btn" id="v12Ok" onClick={() => { store.set('hola.notice51', '1'); setNotice('1'); }}><T>知道了</T></button></div>

      <div className="composer-wrap">
        <Board />
        <div className="composer">
          <Mentions text={text} input={input} setText={setText} />
          <div className="tray" id="tray">
            {pending.map((p, i) => (
              <div key={i} className={'item' + (p.done ? '' : ' up')}>{p.preview ? <img src={p.preview} alt="" /> : <Ic id="i-file" style={{ color: 'var(--ink3)' }} />}<span className="n" data-raw>{p.name}</span><button className="rm" aria-label={tz('移除')} onClick={() => A.removePending(i)}><Ic id="i-x" style={{ width: 14, height: 14 }} /></button></div>
            ))}
          </div>
          <div className="inrow">
            <button className="ibtn" id="attachBtn" title={tz('添加图片或文件')} onClick={() => fileIn.current?.click()}><Ic id="i-clip" /></button>
            <input type="file" id="fileInput" multiple hidden ref={fileIn} onChange={(e) => { A.addFiles([...(e.target.files || [])]); e.target.value = ''; }} />
            <textarea id="input" rows={1} ref={input} value={text} placeholder={tz(ph)}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); A.addFiles(fs); } }}
              onKeyDown={(e) => { if ((window as any).__mpopKey && (window as any).__mpopKey(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); doSend(); } }} />
            <button className={'stop' + (running ? ' show' : '')} id="stopBtn" onClick={A.stop}><Ic id="i-stop" /><T>叫停</T></button>
            <button className="meet" id="meetBtn" disabled={!canSend} hidden={k === 'dm' || (k === 'group' && !groupMeet)} title={tz(k === 'hub' ? '拉群讨论：拿到全员讨论组里开会' : k === 'group' ? '开会讨论：让群里的大脑各自作答、讨论出团队结论' : '开会讨论：让几位大脑讨论出团队结论')} aria-label={tz('开会讨论')} onClick={() => doSend('discuss')}><Ic id="i-meet" /></button>
            <SendButton disabled={!canSend} title={tz(k === 'dm' ? '发送：由 Ta 回答' : k === 'group' ? (groupMeet ? '发送：Hola 交给合适的人去做' : '发送：大家一起讨论') : '发送：由主脑回答')} onClick={() => doSend()} />
          </div>
        </div>
        <div className="under" id="under">
          <span className="lbl"><T>参与</T></span>
          {members.filter((m) => m.enabled).map((m) => {
            const on = act.includes(m.id);
            return (
              <button key={m.id} className={'part' + (on ? '' : ' off') + (m.online ? '' : ' down')} style={{ ['--mc' as any]: m.color }} data-part={m.id} data-orb title={tz(on ? '点一下：这次不让 Ta 参与' : '点一下：让 Ta 参与') + (m.online ? '' : tz('（不在线）'))} onClick={() => A.setActive(m.id, enabledMembers().map((x) => x.id))}>
                <span className="orb"><svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#v-' + vendorOf(m)} /></svg></span><span>{m.name}</span>{m.role === 'helper' ? <em><T>帮手</T></em> : null}
              </button>
            );
          })}
          <button className={'dirchip' + (folder ? ' on' : '')} id="dirChip" title={folder ? tz('工作文件夹') + '：' + folder : tz('点这里换成你电脑上的文件夹')} onClick={() => document.getElementById('dirBtn')?.click()}><Ic id="i-folder" /><span><T>工作文件夹</T></span>{folder ? <b data-raw>{fname}</b> : <b><T>默认位置</T></b>}</button>
          <span className="hint"><T>发送：主脑回答 · 开会讨论：大脑们讨论出团队结论 · @ 某人：按 @ 的顺序来</T></span>
        </div>
      </div>

      <DrawerHost />
      <div className={'drop' + (drag ? ' show' : '')} id="drop"><div><T>松手就能添加到这条消息</T></div></div>
    </main>
  );
}

function SendButton({ disabled, title, onClick }: { disabled: boolean; title: string; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { const M = (window as any).Merc; if (ref.current && M && M.button) M.button(ref.current); }, []);
  return <button ref={ref} className="send mb" id="sendBtn" aria-label={tz('发送')} title={title} disabled={disabled} onClick={onClick}><Ic id="i-send" /></button>;
}

// @ 谁：输入 @ 之后弹出队友名单，上下键选、回车 / Tab 选中
function Mentions({ text, input, setText }: { text: string; input: React.RefObject<HTMLTextAreaElement | null>; setText: (v: string) => void }) {
  const [idx, setIdx] = useState(0);
  const [hide, setHide] = useState(false);
  const el = input.current;
  const pos = el ? el.selectionStart : text.length;
  const m = text.slice(0, pos).match(/@([A-Za-z一-龥]*)$/);
  const opts = m && !hide ? [...enabledMembers().map((x) => ({ v: x.name as string, id: x.id as string, d: x.online ? '' : '不在线' })), { v: '全员', id: 'all', d: '开会讨论' }].filter((o) => o.v.toLowerCase().startsWith(m[1].toLowerCase())) : [];
  const show = opts.length > 0;
  const i = Math.min(idx, Math.max(0, opts.length - 1));
  useEffect(() => { setHide(false); }, [text]);
  const pick = (v: string) => {
    if (!el || !m) return;
    const start = pos - m[0].length;
    const nv = text.slice(0, start) + '@' + v + ' ' + text.slice(pos);
    setText(nv); setIdx(0);
    const np = start + v.length + 2;
    setTimeout(() => { el.focus(); el.setSelectionRange(np, np); }, 0);
  };
  (window as any).__mpopKey = (e: React.KeyboardEvent) => {
    if (!show || !['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) return false;
    if (e.key === 'Escape') { setHide(true); setIdx(0); return true; }
    e.preventDefault();
    if (e.key === 'ArrowDown') setIdx((i + 1) % opts.length);
    else if (e.key === 'ArrowUp') setIdx((i - 1 + opts.length) % opts.length);
    else pick(opts[i].v);
    return true;
  };
  return (
    <div className={'mpop' + (show ? ' show' : '')} id="mpop">
      {opts.map((o, j) => (
        <button key={o.id} className={j === i ? 'sel' : ''} data-v={o.v} onMouseDown={(e) => { e.preventDefault(); pick(o.v); }}>
          {o.id === 'all' ? <span className="orb"><svg viewBox="0 0 256 256" style={{ fill: 'none', filter: 'none', color: '#E9EBEE' }}><use href="#hola-logo" /></svg></span> : <span className="orb"><svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#v-' + vendorOf(member(o.id))} /></svg></span>}
          {o.v}<small>{tz(o.d)}</small>
        </button>
      ))}
    </div>
  );
}

// 输入框上方："在办"条（主脑私聊里各事项做到哪）；别的对话的任务板下一步搬
// 任务板（主脑私聊以外）：这件事拆成了哪几步、谁在做、做到哪；点没做完的一项可以改派、取消
const B_REASON: Record<string, string> = { main: '主脑', route: '派活', mention: '点名', handoff: '接力', review: '验收', fix: '返工', replan: '调整', decided: '执行', discuss: '开会' };
const B_STATUS: Record<string, string> = { queued: '排队', running: '进行中', done: '完成', error: '出错', cancelled: '已取消', skipped: '跳过', stopped: '中断' };
function TaskBoard() {
  const st = C(), b = st.conv && st.conv.board, items: Json[] = (b && b.items) || [];
  const [fold, setFold] = useState(() => store.get('hola.boardFold') === '1');
  const [menu, setMenu] = useState('');
  useEffect(() => { if (!menu) return; const off = (e: MouseEvent) => { if (!(e.target as Element).closest('.bmenu,.bitem')) setMenu(''); }; document.addEventListener('click', off); return () => document.removeEventListener('click', off); }, [menu]);
  const open = items.filter((x) => x.status === 'queued' || x.status === 'running');
  // 只有主脑一步就答完的小事不显示；分了几步、或者还有没做完的才显示
  if (!items.length || (items.length < 2 && !open.length)) return <div className="board" id="board" hidden />;
  const n = (s: string) => items.filter((x) => x.status === s).length;
  const sum = [n('running') && tz('进行中 ' + n('running')), n('queued') && tz('排队 ' + n('queued')), n('done') && tz('完成 ' + n('done'))].filter(Boolean) as string[];
  const toggle = () => { const v = !fold; setFold(v); store.set('hola.boardFold', v ? '1' : ''); };
  const act = (it: Json) => activeFor(st.convs.find((c) => c.id === st.cur)).filter((id) => id !== it.member && member(id).online);
  const reassign = async (it: Json, to: string) => { setMenu(''); const j = await post('board/reassign', { conv: st.cur, item: it.id, member: to }); if (j.error) toast(j.error); };
  const cancel = async (it: Json) => { setMenu(''); const j = await post('board/cancel', { conv: st.cur, item: it.id }); if (j.error) toast(j.error); };
  return (
    <div className="board" id="board">
      <div className="bhead"><b><T>任务板</T></b><span className="bsum">{sum.map((s, i) => <span key={i}>{(i ? ' · ' : '') + s}</span>)}</span>{b.plan && b.plan.status === 'approved' ? <span className="bplan"><T>方案已确认</T></span> : null}
        <button className="ibtn" id="boardFold" title={tz(fold ? '展开' : '收起')} aria-label={tz(fold ? '展开' : '收起')} onClick={toggle}><svg className={'i chev' + (fold ? '' : ' up')}><use href="#i-chev" /></svg></button>
      </div>
      {fold ? null : (
        <>
          <div className="bitems">
            {items.map((x) => {
              const live = x.status === 'queued' || x.status === 'running';
              const to = live && x.status === 'queued' && x.reason !== 'discuss' ? act(x) : [];
              return (
                <div key={x.id} style={{ display: 'contents' }}>
                  <button className={'bitem s-' + x.status} data-bitem={x.id} style={{ ['--mc' as any]: colorOf(x.member) }} tabIndex={live ? 0 : -1} onClick={() => setMenu(live && menu !== x.id ? x.id : '')}>
                    <i /><span className="who">{x.reason === 'discuss' ? tz('大家') : nameOf(x.member)}</span><em>{tz(B_REASON[x.reason] || '')}</em><span className="what" data-raw>{x.title || ''}</span>
                    <span className="st">{x.status === 'running' && x.start ? <span className="timer" data-start={x.start}>{dur(Date.now() - x.start)}</span> : tz(B_STATUS[x.status] || '')}</span>
                    {x.note ? <span className="bnote" data-raw>{x.note}</span> : null}
                  </button>
                  {menu === x.id ? (
                    <div className="bmenu">
                      {to.length ? <><div className="bml"><T>改派给</T></div>{to.map((id) => <button key={id} data-to={id} style={{ ['--mc' as any]: colorOf(id) }} onClick={() => reassign(x, id)}><i />{nameOf(id)}</button>)}</> : null}
                      <button data-cancel className="danger" onClick={() => cancel(x)}>{tz(x.status === 'running' ? '取消这一项（让 Ta 停下）' : '取消这一项')}</button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          {((b.log) || []).slice(-3).map((l: Json, i: number) => <div key={i} className="blog" data-raw>{l.t}</div>)}
        </>
      )}
    </div>
  );
}

function Board() {
  useChat((s) => s.ver);
  const st = C();
  if (!(st.conv && st.conv.kind === 'hub')) return <TaskBoard />;
  const open = [...st.kids.values()].filter((k) => k.kind === 'task').map((k) => ({ k, items: ((k.board && k.board.items) || []).filter((x: Json) => x.status === 'queued' || x.status === 'running') })).filter((x) => x.items.length);
  if (!open.length) return <div className="board" id="board" hidden />;
  return (
    <div className="board" id="board">
      <div className="strip"><span className="lbl"><T>在办</T></span>
        {open.map(({ k, items }) => { const r = items.find((x: Json) => x.status === 'running') || items[0]; return <button key={k.id} className="schip" data-gomate={r.member} onClick={() => A.openMate(r.member)}><i className="sdot" /><span data-raw>{k.title}</span><span>{' · ' + nameOf(r.member) + tz(r.status === 'running' ? ' 在做' : ' 排队')}</span></button>; })}
      </div>
    </div>
  );
}

