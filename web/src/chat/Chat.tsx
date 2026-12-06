// 聊天模式的界面：侧栏（主脑、群聊、队友）、顶栏（谁在线、开会的水银）、聊天记录、输入框。
// 网页结构、id、class 和老页面（public/index.html + app.js）一模一样：样式（app.css）、自动测试、英文词典都能直接用
import { UpdatePill } from '../ui/UpdatePill.tsx';
import { MacTraffic, hasCustomMacTraffic } from '../ui/MacTraffic.tsx';
import { P, usePrism } from '../prism.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { post, type Json } from '../api.ts';
import { useStore, S } from '../store.ts';
import { useChat, C, store } from './cstore.ts';
import { tz } from './i18n.ts';
import { renderFeed, onFeedClick, onFeedMenu, onFeedBlur, setQuote, revealTask, fileKind } from './feed.ts';
import * as A from './actions.ts';
import { SideSearch, SearchResults, useSearchOk } from './Search.tsx';
import { WORD_BOX } from '../ui/wordmark.ts';
import { RoutinesButton } from './Routines.tsx';
import { MailDialog } from './Mail.tsx';
import { L } from './legacy/port.ts';
import { LibHost, DrawerHost, AsksHost } from './islands.tsx';
import {
  enabledMembers, member, mainId, mainName, isMain, nameOf, vendorOf, modelOf, timeOf, unread, previewOf, busyOf, gmem, groupWho,
  activeFor, toast, dur, colorOf, esc, fileUrl, assistName, PRISM_SVG,
} from './util.ts';

const T = ({ children }: { children: string }) => <>{tz(children)}</>;
const Ic = ({ id, style }: { id: string; style?: React.CSSProperties }) => <svg className="i" style={style} aria-hidden="true"><use href={'#' + id} /></svg>;

// ---------------------------------------------------------------- 6.0 PRISM 纯单色光学头像（零 3D 银色水银球）
function Av({ id = '', size, n = 0, busy = false, soft = false }: { id?: string; size: number; n?: number; busy?: boolean; soft?: boolean }) {
  if (n > 0) {
    return (
      <span className={'prism-grp-ic' + (busy ? ' busy' : '')} aria-hidden="true">
        <Ic id="i-users" style={{ width: 15, height: 15 }} />
      </span>
    );
  }
  const trio = isMain(id);
  const v = vendorOf(member(id));
  return (
    <span
      className={'av-brand' + (trio ? ' main' : '') + (size <= 24 ? ' sm' : size >= 32 ? ' lg' : '') + (busy ? ' orbit' : '') + (soft ? ' soft' : '')}
      style={{ width: size, height: size }}
      title={trio ? mainName() : modelOf(id)}
    >
      {trio ? <span className="av-svg" dangerouslySetInnerHTML={{ __html: PRISM_SVG }} /> : <svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#v-' + v} /></svg>}
    </span>
  );
}
const grpN = (c: Json) => Math.max(2, Math.min(4, gmem(c).length));

// ---------------------------------------------------------------- 侧栏
// 5.1.12 老板："不再区分群聊和队友，头像就能看出区别""类似微信的逻辑"：群和队友排在一个列表里，最近说过话的在上面，还没聊过的队友排最后。
// 5.8 老板 2026-11-16 改了主意（"这逻辑有点乱，就是得分一下了"）：分四段——消息（钉钉助手、飞书助手，对接外面的）、队友、群聊、任务；
// 每段能收起展开（记在这台电脑上）；任务都归在项目下面，没归类的在「新建」项目里；主脑派出去的活也显示在任务里（带"主脑派的"）。
const SHUT_KEY = 'hola.side.shut';
const Chev = () => <svg className="chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>;
const Svg = ({ id }: { id: string }) => <svg className="i" aria-hidden="true"><use href={'#' + id} /></svg>;
export function ChatSide({ modes }: { modes: ReactNode }) {
  useChat((s) => s.ver);
  const convs = useChat((s) => s.convs);
  const cur = useChat((s) => s.cur);
  const profile = useChat((s) => s.profile);
  const members = useStore((s) => s.members);
  const [menu, setMenu] = useState<'' | 'plus' | 'me'>('');
  const [mailOpen, setMailOpen] = useState(false);
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const canSearch = useSearchOk();
  const projects = useChat((s) => s.projects);
  const gtasks = useChat((s) => s.tasks);
  const [shut, setShut] = useState<Record<string, boolean>>(() => { try { return JSON.parse(store.get(SHUT_KEY) || '{}') || {}; } catch (_) { return {}; } });
  const toggle = (k: string, v?: boolean) => setShut((o) => { const n = { ...o, [k]: v == null ? !o[k] : v }; store.set(SHUT_KEY, JSON.stringify(n)); return n; });
  // 新开任务：必须选一个项目（不选就是「新建」）
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState('pnew');
  const [ntName, setNtName] = useState('');
  const [ntProj, setNtProj] = useState('');
  const startAdd = () => { setPick('pnew'); setNtName(''); setNtProj(''); setAdding(true); toggle('tasks', false); setTimeout(() => { const i = document.getElementById('ntName'); if (i) { i.scrollIntoView({ block: 'nearest' }); i.focus(); } }, 0); };
  const createTask = () => { const o: Json = { title: ntName.trim(), ...(ntProj.trim() ? { projectName: ntProj.trim() } : { project: pick }) }; setAdding(false); go(() => { A.newTask(o).then((pj) => { if (pj) toggle('p:' + pj, false); document.getElementById('input')?.focus(); }); }); };
  useEffect(() => {
    const close = (e: MouseEvent) => {
      const t = e.target as Element;
      if (t.closest && t.closest('#openMail')) setMailOpen(true);
      if (!t.closest || !t.closest('#plusMenu,#meMenu,#newConv,#meBtn')) setMenu('');
    };
    // 左上角"新建"和左下角"我"的菜单：按 Esc 也能收起（以前只能点外面）
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(''); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', esc); };
  }, []);
  const hc = convs.find((c) => c.kind === 'hub' && !c.channel);
  // 顶栏的"在线"胶囊去掉了：主脑不在线时 Hola 卡片变灰，鼠标放上去看原因（队友不在线，列表里那一行本来就写着）
  const mainOff = !!(members.length && mainId() && !member(mainId()).online);
  const wait = convs.reduce((n, c) => n + (c.kind ? (c.waiting || 0) : 0), 0);
  const dms = new Map(convs.filter((c) => c.kind === 'dm').map((c) => [c.peer, c]));
  const mates = members.filter((m) => m.enabled && m.id !== mainId());
  const lastTs = (c: Json | undefined) => (c ? (c.last && c.last.ts) || 0 : 0);
  const byTs = (x: { ts: number }, y: { ts: number }) => y.ts - x.ts;
  const tsOf = (c: Json) => lastTs(c) || c.updated || 0;
  // 消息：飞书助手 / 钉钉助手（连上才有）
  const msgs = convs.filter((c) => c.kind === 'hub' && c.channel).sort((a, b) => tsOf(b) - tsOf(a));
  const mateRows = mates.map((m) => { const c = dms.get(m.id); return { ts: lastTs(c), c, m }; }).sort(byTs);
  const groups = convs.filter((c) => c.kind === 'group').sort((a, b) => tsOf(b) - tsOf(a));
  // 任务：自己开的（以前叫经典对话）+ 主脑派出去的，按项目归拢；项目按最近动过的排，「新建」固定在最后
  const taskItems = [...convs.filter((c) => !c.kind).map((c) => ({ ts: tsOf(c), project: c.project || 'pnew', c: c as Json | null, g: null as Json | null })),
    ...gtasks.map((g) => ({ ts: (g.last && g.last.ts) || g.updated || 0, project: g.project || 'pnew', c: null as Json | null, g: g as Json | null }))];
  const plist = projects.some((p) => p.id === 'pnew') ? projects : [...projects, { id: 'pnew', name: '新建', fixed: true }];
  const projRows = plist.map((p) => { const items = taskItems.filter((x) => x.project === p.id).sort(byTs); return { p, items, ts: items.length ? items[0].ts : p.createdAt || 0 }; })
    .filter((x) => x.items.length || !x.p.fixed).sort((a, b) => (a.p.fixed ? 1 : 0) - (b.p.fixed ? 1 : 0) || b.ts - a.ts);
  const go = (fn: () => void) => { fn(); document.getElementById('side')!.classList.remove('show'); };
  const assistRow = (c: Json) => (
    <div key={'g' + c.id} className={'conv grp assist' + (c.id === cur ? ' on' : '')} data-id={c.id} data-channel={c.channel} role="button" tabIndex={0}
      onClick={() => go(() => A.openConv(c.id))} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) A.openConv(c.id); }}>
      <span className="av appav prism-appav"><img src={'/apps/' + c.channel + '.png'} alt="" aria-hidden="true" /></span>
      <span className="cm">
        <span className="cl"><span className="t">{assistName(c.channel)}</span><span className={'prism-sdot' + ((c.waiting || 0) > 0 ? ' amber' : unread(c) ? ' ok' : '')} aria-hidden="true" /></span>
      </span>
    </div>
  );
  const groupRow = (c: Json) => c.kind === 'hub' ? assistRow(c) : (
    <div key={'g' + c.id} className={'conv grp' + (c.id === cur ? ' on' : '')} data-id={c.id} role="button" tabIndex={0}
      onClick={(e) => { if ((e.target as Element).closest('[data-menu]')) return; go(() => A.openConv(c.id)); }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) A.openConv(c.id); }}>
      <Av size={24} n={grpN(c)} busy={!!c.running} />
      <span className="cm">
        <span className="cl"><span className="t" data-raw>{c.title}</span>{c.running || unread(c) ? <span className={'prism-sdot' + (c.running ? ' run' : ' amber')} aria-hidden="true" /> : null}</span>
      </span>
      {c.standing ? null : <button className="x" data-menu title={tz('更多')} aria-label={tz('更多')} onClick={(e) => { e.stopPropagation(); L.convMenu(e.currentTarget, c); }}><Ic id="i-dots" style={{ width: 15, height: 15 }} /></button>}
    </div>
  );
  const mateRow = (m: Json, c: Json | undefined) => {
    const busy = busyOf(m.id);
    return (
      <div key={'m' + m.id} className={'conv mate' + (c && c.id === cur ? ' on' : '') + (m.online ? '' : ' off')} data-mate={m.id} role="button" tabIndex={0}
        onClick={() => go(() => { A.openMate(m.id); })} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) A.openMate(m.id); }}>
        <Av id={m.id} size={24} busy={busy} soft={!m.online} />
        <span className="cm">
          <span className="cl"><span className="t" data-raw>{m.name}</span>{m.role === 'helper' ? <em className="chip"><T>帮手</T></em> : null}{busy || unread(c) ? <span className={'prism-sdot' + (busy ? ' run' : ' amber')} aria-hidden="true" /> : null}</span>
          {!m.online ? <span className="cl"><span className="pv" data-raw>{tz(m.problem || '不在线')}</span></span> : null}
        </span>
      </div>
    );
  };
  // 任务的一行：没有头像，名字 + 时间，下面一行是最后一句
  const taskRow = (c: Json) => (
    <div key={'t' + c.id} className={'conv task' + (c.id === cur ? ' on' : '')} data-id={c.id} role="button" tabIndex={0}
      onClick={(e) => { if ((e.target as Element).closest('[data-menu]')) return; go(() => A.openConv(c.id)); }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) A.openConv(c.id); }}>
      <span className="cm">
        <span className="cl"><span className="t" data-raw>{c.title}</span><span className="tm">{timeOf((c.last && c.last.ts) || c.updated)}</span></span>
        <span className="cl"><span className={'pv' + (c.running ? ' busy' : '')} data-raw>{c.running ? tz(previewOf(c)) : previewOf(c)}</span>{unread(c) ? <i className="udot" /> : null}</span>
      </span>
      <button className="x" data-menu title={tz('更多')} aria-label={tz('更多')} onClick={(e) => { e.stopPropagation(); L.convMenu(e.currentTarget, c); }}><Ic id="i-dots" style={{ width: 15, height: 15 }} /></button>
    </div>
  );
  // 主脑派出去的活：点了回到派它的那个对话，停在这件事的卡片上
  const gtaskRow = (g: Json) => (
    <div key={'k' + g.id} className="conv task gtask" data-task={g.id} role="button" tabIndex={0}
      onClick={() => go(() => { A.openConv(g.parent).then(() => revealTask(g.id)); })} onKeyDown={(e) => { if (e.key === 'Enter') A.openConv(g.parent).then(() => revealTask(g.id)); }}>
      <span className="cm">
        <span className="cl"><span className="t" data-raw>{g.title}</span><span className="tm">{timeOf((g.last && g.last.ts) || g.updated)}</span></span>
        <span className="cl"><em className="chip gtag"><T>主脑派的</T></em><span className={'pv' + (g.open ? ' busy' : '')}>{tz(g.open ? '在办' : '做完了')}</span></span>
      </span>
    </div>
  );
  // 一段：标题点一下收起 / 展开；收起时显示数量，里面有没看的消息就亮红点
  const sec = (id: string, title: string, n: number, dot: boolean, plus: ReactNode, body: ReactNode) => (
    <section key={id} className={'sec' + (shut[id] ? ' shut' : '')} data-sec={id}>
      <div className="sech"><button type="button" className="secb" aria-expanded={!shut[id]} onClick={() => toggle(id)}><Chev /><span>{tz(title)}</span>{shut[id] ? <em className="secn">{n}</em> : null}{shut[id] && dot ? <i className="udot" /> : null}</button>{plus}</div>
      {shut[id] ? null : <div className="secrows">{body}</div>}
    </section>
  );
  const addBtn = (id: string, label: string, fn: () => void) => <button type="button" className="secadd" id={id} title={tz(label)} aria-label={tz(label)} onClick={fn}><Ic id="i-plus" style={{ width: 15, height: 15 }} /></button>;
  const newTaskForm = adding ? (
    <div className="newtask" id="newTask" onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as Element).tagName === 'INPUT' && !e.nativeEvent.isComposing) { e.preventDefault(); createTask(); } if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }}>
      <label htmlFor="ntName"><T>任务叫什么（可以不填）</T></label>
      <input id="ntName" value={ntName} maxLength={40} placeholder={tz('不填就先叫「新建」')} autoComplete="off" onChange={(e) => setNtName(e.target.value)} />
      <label><T>放进哪个项目（必须选一个）</T></label>
      <div className="ntps">{plist.map((p) => <button type="button" key={p.id} className={'ntp' + (!ntProj.trim() && pick === p.id ? ' on' : '')} data-p={p.id} data-raw={p.fixed ? undefined : ''} onClick={() => { setPick(p.id); setNtProj(''); }}>{p.fixed ? tz('新建') : p.name}</button>)}</div>
      <input id="ntProj" value={ntProj} maxLength={40} placeholder={tz('或者写一个新项目的名字')} autoComplete="off" onChange={(e) => setNtProj(e.target.value)} />
      <div className="ntgo"><button type="button" className="btn small" id="ntCancel" onClick={() => setAdding(false)}><T>取消</T></button><button type="button" className="btn pri small" id="ntGo" onClick={createTask}><T>开始</T></button></div>
    </div>
  ) : null;
  const ava = profile.avatar ? { backgroundImage: `url('${profile.avatar}')` } : undefined;
  const islOn = usePrism((s) => s.islandVisible);
  return (
    <>
      {searching && canSearch ? <SideSearch q={q} setQ={setQ} close={() => setSearching(false)} /> : (
        <div className="brand">
          {hasCustomMacTraffic() ? <MacTraffic /> : <svg className="word" viewBox={WORD_BOX} role="img" aria-label="HolaBot"><use href="#hola-word" /></svg>}
          <button className="build" id="buildTag" hidden /><span className="sp" />
          {canSearch ? <button className="ibtn" id="searchBtn" title={tz('搜索')} data-tip={tz('搜索 / 命令台 (⌘ K)')} aria-label={tz('搜索')} onClick={() => setSearching(true)}><Svg id="p-search" /></button> : null}
          <button className="ibtn" id="newConv" title={tz('新建群聊 / 添加队友')} data-tip={tz('新建')} aria-label={tz('新建')} aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); setMenu((m) => (m === 'plus' ? '' : 'plus')); }}><Ic id="i-plus" /></button>
        </div>
      )}
      <div className="popmenu" id="plusMenu" role="menu" hidden={menu !== 'plus'}>
        <button type="button" role="menuitem" id="newGroup" onClick={() => { setMenu(''); L.openGroupDlg(null); }}><Ic id="i-users" /><span><T>新建群聊</T></span></button>
        <button type="button" role="menuitem" id="addMate" onClick={() => { setMenu(''); L.openMember(null); }}><Ic id="i-plus" /><span><T>添加队友</T></span></button>
        <button type="button" role="menuitem" id="newClassic" onClick={() => { setMenu(''); startAdd(); }}><Ic id="i-new" /><span><T>新任务</T></span></button>
      </div>
      <div className="hubwrap">
        <button className={'hubcard' + (hc && hc.id === cur ? ' on' : '') + (hc && unread(hc) && !wait ? ' unread' : '') + (mainOff ? ' off' : '')} id="hubCard" type="button" title={mainOff ? tz(member(mainId()).problem || '不在线') : undefined} onClick={() => go(() => { A.openHub(); })}>
          <span className="hcav" id="hubAv"><Av id={mainId()} size={32} busy={busyOf(mainId())} soft={mainOff} /></span>
          <b id="hubName" className="mname" data-raw>{mainName()}</b>
          <span className={'prism-hdot' + (wait > 0 ? ' amber' : busyOf(mainId()) ? ' run' : mainOff ? ' off' : '')} aria-hidden="true" />
          <span className="hcpend" id="hubPend" hidden>{wait > 0 ? tz(wait + ' 件等你处理') : ''}</span>
        </button>
        <RoutinesButton />
      </div>
      {q.trim() && searching ? <SearchResults q={q} done={() => document.getElementById('side')!.classList.remove('show')} /> : null}
      <div className="convs" id="convs" hidden={!!(q.trim() && searching)}>
        {msgs.length ? sec('msg', '消息', msgs.length, msgs.some((c) => unread(c) || (c.waiting || 0) > 0), null, msgs.map((c) => assistRow(c))) : null}
        {sec('mates', '队友', mateRows.length, mateRows.some((r) => unread(r.c)), addBtn('secAddMate', '添加队友', () => L.openMember(null)), mateRows.map((r) => mateRow(r.m, r.c)))}
        {sec('groups', '群聊', groups.length, groups.some((c) => unread(c)), addBtn('secAddGroup', '新建群聊', () => L.openGroupDlg(null)), groups.map((c) => groupRow(c)))}
        {sec('tasks', '任务', taskItems.length, taskItems.some((x) => x.c && unread(x.c)), addBtn('secAddTask', '新开一个任务', () => (adding ? setAdding(false) : startAdd())), <>
          {newTaskForm}
          {projRows.map(({ p, items }) => { const k = 'p:' + p.id, off = !!shut[k]; return (
            <div key={p.id} className={'sproj' + (off ? ' shut' : '')} data-proj={p.id}>
              <div className="sprojh"><button type="button" className="sprojb" aria-expanded={!off} onClick={() => toggle(k)}><Chev /><Ic id="i-folder" style={{ width: 15, height: 15 }} />{p.fixed ? <span className="t">{tz('新建')}</span> : <span className="t" data-raw>{p.name}</span>}<em className="secn">{items.length}</em>{off && items.some((x) => x.c && unread(x.c)) ? <i className="udot" /> : null}</button>
                {p.fixed ? null : <button type="button" className="x" title={tz('编辑项目')} aria-label={tz('编辑项目')} onClick={() => L.openProject(p)}><Ic id="i-dots" style={{ width: 15, height: 15 }} /></button>}</div>
              {off ? null : <div className="secrows">{items.length ? items.map((x) => (x.c ? taskRow(x.c) : gtaskRow(x.g!))) : <div className="sprojempty"><T>还没有任务</T></div>}</div>}
            </div>
          ); })}
        </>)}
      </div>
      <UpdatePill />
      <div className="side-mode-row">{modes}</div>
      <div className="sbot">
        <div className="sbot-group">
          <button className="mebtn" id="meBtn" type="button" title={tz('我的菜单')} data-tip={tz('我的菜单')} aria-label={tz('我的菜单')} aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); setMenu((m) => (m === 'me' ? '' : 'me')); }}>
            <span className={'ava' + (profile.avatar ? ' pic' : '')} id="meAva" style={ava} />
          </button>
        </div>
        <div className="sbot-group">
          <button className={'prism-uicon' + (islOn ? ' on' : '')} id="prismIslandBtn" type="button" data-tip={tz('伴生灵动岛')} aria-label={tz('伴生灵动岛')} onClick={() => P().set({ islandVisible: !islOn, islandOpen: !islOn })}>
            <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="8" width="16" height="8" rx="4" /><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" /><path d="M13 12h3.5" /></svg>
          </button>
          <button className="prism-uicon" id="prismThemeBtn" type="button" data-tip={tz('切换深浅色')} aria-label={tz('切换深浅色')} onClick={toggleTheme}><Svg id="p-moon" /></button>
        </div>
      </div>
      <nav className="popmenu memenu" id="meMenu" aria-label={tz('我的菜单')} hidden={menu !== 'me'} onClick={(e) => { if ((e.target as Element).closest('button')) setTimeout(() => setMenu(''), 0); }}>
        <button className="me" id="openProfile" title={tz('个人主页')} aria-label={tz('个人主页')}><span className={'ava' + (profile.avatar ? ' pic' : '')} style={ava} /><span className="sr"><b id="meName" data-raw>{profile.name || tz('你')}</b></span></button>
        <hr />
        <button className="ibtn" id="openTeam" title={tz('队友')} aria-label={tz('队友')}><Ic id="i-users" /><span><T>队友</T></span></button>
        <button className="ibtn" id="openSkills" title={tz('技能库')} aria-label={tz('技能库')} onClick={() => L.openSkills()}><Svg id="p-book" /><span><T>技能库</T></span></button>
        <button className="ibtn lib" id="openImages" title={tz('图片库')} aria-label={tz('图片库')}><Ic id="i-image" /><span><T>图片库</T></span></button>
        <button className="ibtn lib" id="openFiles" title={tz('文件库')} aria-label={tz('文件库')}><Ic id="i-file" /><span><T>文件库</T></span></button>
        <hr />
        <button className="ibtn" id="openConnect" title={tz('连接')} aria-label={tz('连接')} onClick={() => L.goSet('connect')}><Svg id="p-link" /><span><T>连接</T></span></button>
        <hr />
        <div className="merow">
          <button className="ibtn" id="openSettings" title={tz('设置')} aria-label={tz('设置')}><Ic id="i-gear" /><span><T>设置</T></span></button>
          <button className="ibtn theme" id="toggleTheme" title={tz('切换深浅色')} aria-label={tz('切换深浅色')} onClick={toggleTheme}><Svg id="p-moon" /></button>
        </div>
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

// ---------------------------------------------------------------- 这个对话的文件（5.1.12 顶栏文件夹按钮）
// 老板："现在的文件库是选择工作文件夹，现在还要陈列产出文件"：上面是队友做出来的 / 你发进来的文件，最下面是工作文件夹和「更换」
function FilesPanel({ close, hooks }: { close: () => void; hooks: Parameters<typeof onFeedClick>[1] }) {
  useChat((s) => s.ver);
  const conv = C().conv;
  const [tab, setTab] = useState<'out' | 'in'>('out');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const off = (e: MouseEvent) => { const t = e.target as Element; if (!t.closest('#filesPanel,#dirBtn,dialog,.lightbox')) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); };
    document.addEventListener('click', off); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', off); document.removeEventListener('keydown', esc); };
  }, [close]);
  const msgs: Json[] = (conv && conv.messages) || [];
  const seen = new Set<string>();
  const list: { f: Json; ts: number }[] = [];
  for (const m of [...msgs].reverse()) {
    const fs: Json[] = tab === 'out' ? (m.from !== 'boss' ? m.files || [] : []) : (m.from === 'boss' ? m.attachments || [] : []);
    for (const f of fs) { const k = (f.conv || '') + '|' + f.path; if (seen.has(k)) continue; seen.add(k); list.push({ f, ts: m.endedAt || m.ts }); }
  }
  const cvOf = (f: Json) => f.conv || C().cur || '';
  const kb = (n: number) => (!n ? '' : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB');
  const folder = conv && conv.folder;
  const html = list.map(({ f, ts }) => {
    const t = fileKind(f);
    const open = f.image ? `data-img="${fileUrl(f.path, false, cvOf(f))}" data-rel="${esc(f.path)}"` : f.preview || f.audio || f.video ? `data-preview="${esc(f.path)}"` : `data-reveal="${esc(f.path)}"`;
    return `<div class="fprow"><button class="fpm" type="button" data-pconv="${cvOf(f)}" ${open} title="${esc(f.name)}"><span class="ft ${t.k}" data-raw>${esc(t.label)}</span><span class="an"><b data-raw>${esc(f.name)}</b><small>${timeOf(ts)}${f.size ? ' · ' + kb(f.size) : ''}</small></span></button><button class="ibtn" type="button" data-reveal="${esc(f.path)}" data-pconv="${cvOf(f)}" title="${tz('在文件夹中显示')}" aria-label="${tz('在文件夹中显示')}"><svg class="i"><use href="#i-folder"/></svg></button></div>`;
  }).join('');
  return (
    <div className="fpanel" id="filesPanel" role="dialog" aria-label={tz('这个对话的文件')}>
      <div className="fphead">
        <div className="seg2" role="tablist">
          <button type="button" role="tab" id="fpOut" aria-selected={tab === 'out'} className={tab === 'out' ? 'on' : ''} onClick={() => setTab('out')}><T>产出</T></button>
          <button type="button" role="tab" id="fpIn" aria-selected={tab === 'in'} className={tab === 'in' ? 'on' : ''} onClick={() => setTab('in')}><T>附件</T></button>
        </div>
        <span className="sp" />
        <button type="button" className="ibtn" title={tz('关闭')} aria-label={tz('关闭')} onClick={close}><Svg id="p-x" /></button>
      </div>
      <div className="fplist" ref={box} onClick={(e) => onFeedClick(e.nativeEvent, hooks)} dangerouslySetInnerHTML={{ __html: html || `<div class="fpempty">${tz('还没有')}</div>` }} />
      <div className="fpdir">
        <Svg id="p-folder" />
        <button type="button" className="fppath" id="fpPath" title={tz('打开文件夹')} onClick={() => post('open', { conv: C().cur })} data-raw>{folder || tz('默认位置')}</button>
        <button type="button" className="ibtn" id="fpChange" title={tz('更换工作文件夹')} aria-label={tz('更换工作文件夹')} onClick={() => L.changeFolder()}><Svg id="p-pen" /></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 顶栏头像位置的团队水银（群、经典对话）
// 5.1.12 顶栏"在线 / 谁在干活"那颗胶囊去掉了，水银挪到标题左边的头像里：每位参与的队友一滴；
// 开会时参会的几滴融了又分，写结论时、得出共识后 12 秒融成一滩（和原来 Merc.lights 一样，老板 v2.0.1 定的）
function HeadLights({ conv }: { conv: Json }) {
  useChat((s) => s.ver);
  const members = useStore((s) => s.members);
  const cv = useRef<HTMLCanvasElement>(null);
  const lm = useRef<any>(null);
  const st = C();
  const cs = st.convs.find((c) => c.id === conv.id);
  const working: string[] = (cs && cs.working) || [];
  const act = activeFor(cs);
  const inGroup: string[] = conv.kind === 'group' ? (conv.members || act) : [];
  const list = members.filter((m) => m.enabled && (conv.kind !== 'group' || inGroup.includes(m.id)));
  useEffect(() => {
    const M = (window as any).Merc;
    if (!M || !cv.current) return;
    if (!lm.current) lm.current = M.lights(cv.current);
    const ph = cs && cs.phase;
    let mode = 'idle', timer: any = 0;
    if (working.length && (ph === 'initial' || ph === 'discuss')) mode = 'meet';
    else if (working.length && ph === 'conclusion') mode = 'merge';
    else {
      const lc = st.conv && [...st.conv.messages].reverse().find((x: Json) => x.reason === 'conclusion');
      const left = lc && lc.status === 'done' && lc.consensus && lc.endedAt ? 12000 - (Date.now() - lc.endedAt) : 0;
      if (left > 0) { mode = 'merge'; timer = setTimeout(() => C().set({ ver: C().ver + 1 }), left + 50); }
    }
    lm.current.set(list.map((m) => ({ id: m.id, color: m.color, on: !!m.online, join: act.includes(m.id) && (m.role !== 'helper' || conv.kind === 'group') && !!m.online })), mode);
    return () => clearTimeout(timer);
  });
  return <span className="hlights" title={tz(working.length ? '开会中' : '团队')}><canvas id="lightsMerc" ref={cv} aria-hidden="true" /></span>;
}

// ---------------------------------------------------------------- 主区：顶栏 + 聊天记录 + 输入框
// 5.1.12 聊天区宽度不再放在顶栏，默认「宽」，设置 → 通用里改（data-chatw 按钮）；老的 hola.width 每个人都存成了 normal，所以换一个键
const WIDTHS = ['normal', 'wide', 'full'];
// 最后一次在输入框以外的地方点鼠标是什么时候（判断草稿该留在哪个对话用）
let lastClickAt = 0;
try { document.addEventListener('pointerdown', (e) => { const t = e.target as Element; if (!(t && t.closest && t.closest('.composer'))) lastClickAt = performance.now(); }, true); } catch (_) {}

export function ChatMain() {
  // 5.1 群里直接发 = 干活，要开会就点这个按钮（派活方式选"先确认"时，群里直接发还是开会，按钮照旧不显示）
  const groupMeet = useStore((s) => (s.settings || {}).workMode) !== 'confirm';
  useChat((s) => s.ver);
  const cur = useChat((s) => s.cur);
  const conv = useChat((s) => s.conv);
  const convs = useChat((s) => s.convs);
  const pending = useChat((s) => s.pending);
  const quote = useChat((s) => s.quote);
  const lib = useChat((s) => s.lib);
  const members = useStore((s) => s.members);
  const [width, setWidth] = useState(() => (WIDTHS.includes(store.get('hola.chatw') || '') ? store.get('hola.chatw')! : 'wide'));
  const [text, setText] = useState('');
  // 每个对话各有各的草稿：写了一半换到别的对话，那边的输入框是空的；回来时写了一半的还在（以前会带着走）
  // 例外：点了新建 / 换对话之后、对话还没换过来就开始打字——这些字是打给新对话的，跟着过去，不留在旧对话里
  // （怎么分：字是在最后一次点鼠标之后打的 = 点完才打的；先打字再点别的对话 = 留在原来的对话里）
  const textRef = useRef(''), typedAt = useRef(0), prevCur = useRef<string | null>(null);
  if (textRef.current !== text) typedAt.current = performance.now();
  textRef.current = text;
  useEffect(() => {
    const key = (id: string | null) => 'hola.draft.' + (id || '');
    const get = (id: string | null) => { try { return sessionStorage.getItem(key(id)) || ''; } catch (_) { return ''; } };
    const put = (id: string | null, v: string) => { try { if (v) sessionStorage.setItem(key(id), v); else sessionStorage.removeItem(key(id)); } catch (_) {} };
    const old = prevCur.current, mine = textRef.current, saved = get(cur);
    prevCur.current = cur;
    if (old === cur) return;
    const justTyped = !!mine && typedAt.current > lastClickAt;
    if (justTyped && !saved) { put(old, ''); return; }
    if (old !== null) put(old, mine);
    setText(saved);
  }, [cur]);
  // 发出去 / 清空了：这个对话存着的草稿也清掉
  useEffect(() => { if (!text) { try { sessionStorage.removeItem('hola.draft.' + (cur || '')); } catch (_) {} } }, [text, cur]);
  const [drag, setDrag] = useState(false);
  const [files, setFiles] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const dragN = useRef(0);
  useEffect(() => {
    document.body.dataset.width = width; store.set('hola.chatw', width);
    document.querySelectorAll<HTMLElement>('[data-chatw]').forEach((b) => b.classList.toggle('on', b.dataset.chatw === width));
  }, [width]);
  useEffect(() => {
    const pick = (e: MouseEvent) => { const b = (e.target as Element).closest && (e.target as Element).closest<HTMLElement>('[data-chatw]'); if (b) setWidth(b.dataset.chatw || 'wide'); };
    document.addEventListener('click', pick);
    return () => document.removeEventListener('click', pick);
  }, []);
  useEffect(() => { renderFeed(); }, []);
  useEffect(() => { setFiles(false); }, [cur]);
  const cs = convs.find((x) => x.id === cur);
  // 换对话时新对话还在加载（conv 还是空的）：顶栏先用列表里的名字、种类，不闪成"HolaBot"
  const cv: Json | null = conv || (cs ? cs : null);
  const k = cv && cv.kind;
  useEffect(() => { document.body.dataset.kind = k || ''; return () => { document.body.dataset.kind = ''; }; }, [k]);
  const running = !!(cs && cs.running);
  // 6.0 PRISM：极简纯净输入提示 + 主脑顶栏零球体干扰（AI 思考中支持随时插嘴切到新指令）
  let title = cv ? cv.title : 'Hola', ph = running ? '插嘴发新指令，AI 会立即停下并跟随…' : '输入消息…', head: ReactNode = null;
  if (k === 'hub' && cv!.channel) { title = assistName(cv!.channel); head = <span className="av appav prism-appav"><img src={'/apps/' + cv!.channel + '.png'} alt="" aria-hidden="true" /></span>; }
  else if (k === 'hub') { title = mainName(); head = null; }
  else if (k === 'dm') { const m = member(cv!.peer); title = m.name; head = <Av id={cv!.peer} size={24} busy={busyOf(cv!.peer)} />; }
  else if (k === 'group') { head = <HeadLights conv={cv!} />; }
  else if (conv && !lib) head = <HeadLights conv={conv} />;
  const waitTotal = convs.reduce((n, c) => n + (c.kind ? (c.waiting || 0) : 0), 0);
  const canSend = !!(text.trim() || pending.some((p) => p.done)) && !pending.some((p) => !p.done);
  const grow = () => { const el = input.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 220) + 'px'; };
  useEffect(grow, [text]);
  const doSend = async (mode?: 'discuss') => { const v = text.trim(); if (!v && !pending.some((p) => p.done)) return; setText(''); await A.send(v, mode); };
  const act = activeFor(cs);
  const folder = conv && conv.folder;
  const hooks = { openConv: (id: string) => A.openConv(id), openMate: (id: string) => A.openMate(id), openFile: (rel: string) => L.openFileLink(rel), openPreview: (rel: string, cv: string) => L.openPreview(rel, cv), setInput: (v: string) => { setText(v); input.current?.focus(); }, openSkill: (k: any) => L.openSkill(k), distillSkill: (id: string) => L.distillSkill(id), openMemory: () => { if (!document.getElementById('drawer')!.classList.contains('show')) document.getElementById('memBtn')!.click(); } };
  const isFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');
  return (
    <main id="main"
      onDragEnter={(e) => { if (isFiles(e)) { dragN.current++; setDrag(true); } }}
      onDragLeave={() => { if (--dragN.current <= 0) { dragN.current = 0; setDrag(false); } }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); dragN.current = 0; setDrag(false); const fs = [...e.dataTransfer.files]; if (C().lib) L.libUploadFiles(fs); else A.addFiles(fs); }}>
      <header>
        <MacTraffic className="in-head" />
        <button className="ibtn menu" id="menuBtn" aria-label={tz('收起 / 展开对话列表')} title={tz('收起 / 展开对话列表')} onClick={() => { if (matchMedia('(max-width:760px)').matches) { document.getElementById('side')!.classList.toggle('show'); return; } store.set('hola.sideOff', document.body.classList.toggle('side-off') ? '1' : ''); }}><Ic id="i-menu" /></button>
        <span className="hav" id="headAv">{head}</span>
        <div className="ttl"><div className={'title' + (k === 'hub' && !cv!.channel && !lib ? ' mname' : '')} id="title" data-raw>{lib ? tz(lib === 'images' ? '图片库' : '文件库') : title}</div></div>
        {/* 老代码还给这两个按钮挂了点击：改名挪到侧栏 ⋯ 和设置里，技能库挪到"我"的菜单，按钮留着但不显示 */}
        <span style={{ display: 'none' }}><button id="editThread" type="button" /><button id="skillsBtn" type="button" /></span>
        <button type="button" className={'prism-decision-pill' + (waitTotal > 0 ? ' pending' : '')} id="prismDecisionPill" data-tip={waitTotal > 0 ? `${tz('待你拍板')} · ${waitTotal}` : tz('老板待办决策坞')} aria-label={tz('老板待办决策坞')} onClick={() => P().set({ deckOpen: true })}>
          <span className="pdot" /><span>{waitTotal}</span>
        </button>
        <button className="hbtn" id="memBtn" title={tz('对话记忆')} data-tip={tz('对话记忆')} aria-label={tz('对话记忆')}><Ic id="i-brain" /></button>
        <button className={'hbtn' + (folder ? ' on' : '') + (files ? ' open' : '')} id="dirBtn" title={tz('这个对话的文件')} data-tip={tz('这个对话的文件')} aria-label={tz('这个对话的文件')} aria-expanded={files} onClick={() => { if (lib) { post('open', { library: true }); return; } setFiles((v) => !v); }}><Ic id="i-folder" /></button>
        <button className="hbtn" id="browserBtn" hidden title={tz('内置浏览器')} data-tip={tz('内置浏览器')} aria-label={tz('内置浏览器')}><Ic id="i-globe" /></button>
        {files && conv ? <FilesPanel close={() => setFiles(false)} hooks={hooks} /> : null}
      </header>

      <div className="scroll" id="scroll"><div className="feed" id="feed" onClick={(e) => onFeedClick(e.nativeEvent, hooks)} onContextMenu={(e) => onFeedMenu(e.nativeEvent)} onBlur={(e) => onFeedBlur(e.nativeEvent)} /></div>
      <LibHost />
      <AsksHost />

      <div className="composer-wrap">
        <Board />
        <div className="composer prism-rim">
          <Mentions text={text} input={input} setText={setText} />
          {quote && quote.forConv === cur ? (
            <div className="qbar" id="quoteBar" data-raw>
              <b>{quote.label}</b><span>{String(quote.text || '').replace(/\s+/g, ' ').slice(0, 160)}</span>
              <button className="rm" id="quoteX" title={tz('不引用了')} aria-label={tz('不引用了')} onClick={() => setQuote(null)}><Ic id="i-x" style={{ width: 14, height: 14 }} /></button>
            </div>
          ) : null}
          <div className="tray" id="tray">
            {pending.map((p, i) => (
              <div key={i} className={'item' + (p.done ? '' : ' up')}>{p.preview ? <img src={p.preview} alt="" /> : <Ic id="i-file" style={{ color: 'var(--ink3)' }} />}<span className="n" data-raw>{p.name}</span><button className="rm" aria-label={tz('移除')} onClick={() => A.removePending(i)}><Ic id="i-x" style={{ width: 14, height: 14 }} /></button></div>
            ))}
          </div>
          <div className="inrow prism-comp-top">
            <input type="file" id="fileInput" multiple hidden ref={fileIn} onChange={(e) => { A.addFiles([...(e.target.files || [])]); e.target.value = ''; }} />
            <textarea id="input" rows={1} ref={input} value={text} placeholder={tz(ph)}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); A.addFiles(fs); } }}
              onKeyDown={(e) => { if ((window as any).__mpopKey && (window as any).__mpopKey(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); doSend(); } }} />
          </div>
          <div className="prism-comp-bar">
            <div className="prism-comp-left">
              <button className="ibtn" id="attachBtn" title={tz('添加图片或文件')} data-tip={tz('添加图片或文件')} aria-label={tz('添加图片或文件')} onClick={() => fileIn.current?.click()}><Ic id="i-clip" /></button>
              <div className="under" id="under">
                {members.filter((m) => m.enabled).map((m) => {
                  const on = act.includes(m.id);
                  return (
                    <button key={m.id} className={'part' + (on ? '' : ' off') + (m.online ? '' : ' down')} style={{ ['--mc' as any]: m.color }} data-part={m.id} data-orb data-tip={m.name + (m.online ? '' : ' · ' + tz('不在线'))} title={tz(on ? '点一下：这次不让 Ta 参与' : '点一下：让 Ta 参与') + (m.online ? '' : tz('（不在线）'))} onClick={() => A.setActive(m.id, enabledMembers().map((x) => x.id))}>
                      <span className="orb"><svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#v-' + vendorOf(m)} /></svg></span><span>{m.name}</span>{m.role === 'helper' ? <em><T>帮手</T></em> : null}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="prism-comp-right">
              <button className={'stop' + (running ? ' show' : '')} id="stopBtn" title={tz('叫停')} onClick={A.stop}><Ic id="i-stop" /><T>叫停</T></button>
              <button className="meet" id="meetBtn" disabled={!canSend} hidden={k === 'dm' || (k === 'group' && !groupMeet)} title={tz(k === 'hub' ? '拉群讨论' : '开会讨论')} data-tip={tz(k === 'hub' ? '拉群讨论' : '开会讨论')} aria-label={tz('开会讨论')} onClick={() => doSend('discuss')}><Ic id="i-meet" /></button>
              <SendButton disabled={!canSend} title={tz(running ? '插嘴并立即执行新指令' : '发送')} onClick={() => doSend()} />
            </div>
          </div>
        </div>
      </div>

      <DrawerHost />
      <div className={'drop' + (drag ? ' show' : '')} id="drop"><div><T>松手添加</T></div></div>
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

