// 编程模式中间的工作区（老板 2026-11-24：像 Claude 桌面版的编程界面那样，能开很多个子界面）：
// 几栏并排，每栏可以上下叠两组，每组一排标签；最下面一条通栏的底栏（默认放终端）。
// 子界面的种类：文件、对比、浏览器、终端、改动、进展。怎么摆记在本机，每个项目各记各的。
import { useEffect, useMemo, useRef, useState } from 'react';
import { post, rawUrl, type Json } from '../api.ts';
import { useStore, useT, S } from '../store.ts';
import { Icon } from '../ui/merc.tsx';
import { Grip } from '../ui/Grip.tsx';
import { Editor, DiffView, dropModels } from './Editor.tsx';
import { TermView } from './Terminal.tsx';
import { BrowserPane, startCodeBrowser, nativeBrowser } from './BrowserPane.tsx';
import * as A from './actions.ts';
import * as D from './dock.ts';
import * as L from './layout.ts';
import { tz } from '../chat/i18n.ts';
import './panes.css';

const Svg = ({ d }: { d: string }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d={d} /></svg>;
const IRight = () => <Svg d="M12 4v16" />;
const IDown = () => <Svg d="M3 12h18" />;
const IDock = () => <Svg d="M3 15h18" />;
const IUp = () => <Svg d="M3 9h18" />;

function usePop() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: Event) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', f, true);
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('pointerdown', f, true); document.removeEventListener('keydown', k); };
  }, [open]);
  return { open, setOpen, ref };
}

// ---------------------------------------------------------------- "新开"菜单

type Kind = 'web' | 'term' | 'changes' | 'tasks' | 'room';
function openKind(k: Kind, where: L.Where = 'auto') {
  if (k === 'term') D.newTerminal(where);
  else if (k === 'changes') D.openChanges(where);
  else if (k === 'tasks') D.openTasks(where);
  else if (k === 'room') { if (D.dock().panes[D.ROOM]) D.apply((l) => L.focus(l, D.ROOM)); else D.openPane({ key: D.ROOM, kind: 'web', title: '', room: true }, where); }
  else {
    // 浏览器：终端里出现过本机网址（开发服务器）就直接预览它；否则开一格空的，自己输网址
    const seen = S().lastLocalUrl;
    if (seen && !D.dock().panes.web) D.openLocalPreview(seen, where);
    else D.openBrowser('', where);
  }
}
function useKinds() {
  const t = useT();
  return [
    { k: 'web' as Kind, icon: 'p-globe', name: t('浏览器', 'Browser'), tip: t('预览项目跑起来的网页，或者打开任意网页', 'Preview your running project or open any page') },
    ...(nativeBrowser() ? [{ k: 'room' as Kind, icon: 'p-globe', name: t('搭子的浏览器', "Teammate's browser"), tip: t('看搭子打开的网页', 'See the pages your teammate opens') }] : []),
    { k: 'term' as Kind, icon: 'p-term', name: t('终端', 'Terminal'), tip: t('再开一个命令行', 'Another command line') },
    { k: 'changes' as Kind, icon: 'p-diff', name: t('改动', 'Changes'), tip: t('每一轮改了哪些文件，点开看对比', 'Files changed in each turn, with diffs') },
    { k: 'tasks' as Kind, icon: 'p-list', name: t('进展', 'Progress'), tip: t('搭子正在做的步骤、在跑的终端、这个项目的任务', "Your teammate's steps, running terminals and this project's tasks") },
  ];
}
function AddMenu({ where, big }: { where?: L.Where; big?: boolean }) {
  const t = useT();
  const pop = usePop();
  const kinds = useKinds();
  const tip = t('新开一个子界面', 'Open a pane');
  return (
    <span className="pwrap" ref={pop.ref}>
      <button type="button" className={big ? 'btn padd' : 'ibtn padd'} data-padd title={tip} aria-label={tip} aria-haspopup="menu" aria-expanded={pop.open} onClick={() => pop.setOpen(!pop.open)}><Icon id="i-plus" />{big ? t('新开', 'Open') : null}</button>
      {pop.open ? (
        <div className={'popmenu pmenu' + (big ? ' right' : '')} role="menu">
          {kinds.map((x) => <button key={x.k} type="button" role="menuitem" data-kind={x.k} title={x.tip} onClick={() => { pop.setOpen(false); openKind(x.k, where); }}><Icon id={x.icon} />{x.name}</button>)}
          <p className="pmhint">{t('文件在左边点开', 'Open files from the list on the left')}</p>
        </div>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------- 一组标签

function useTitle() {
  const t = useT();
  const terms = D.terms((s) => s.list);
  const panes = D.useDock((s) => s.layout.panes);
  return (p: L.Pane) => {
    if (p.kind === 'term') { const all = Object.values(panes).filter((x) => x.kind === 'term'); const i = terms.findIndex((x) => x.id === p.term); return t('终端', 'Terminal') + ' ' + ((i >= 0 ? i : all.indexOf(p)) + 1); }
    if (p.kind === 'changes') return t('改动', 'Changes');
    if (p.kind === 'tasks') return t('进展', 'Progress');
    if (p.kind === 'web') return p.title || (p.room ? t('搭子的浏览器', "Teammate's browser") : t('浏览器', 'Browser'));
    if (p.kind === 'diff') return t('对比：', 'Diff: ') + p.title;
    return p.title;
  };
}
const iconOf = (p: L.Pane) => (p.kind === 'diff' || p.kind === 'changes' ? 'p-diff' : p.kind === 'web' ? 'p-globe' : p.kind === 'term' ? 'p-term' : p.kind === 'tasks' ? 'p-list' : 'i-file');

function MoveMenu({ g, inDock }: { g: L.Group; inDock: boolean }) {
  const t = useT();
  const pop = usePop();
  const key = g.active;
  const go = (w: L.Where) => { pop.setOpen(false); D.apply((l) => L.move(l, key, w)); };
  const tip = t('把这个标签挪到别处', 'Move this tab');
  return (
    <span className="pwrap" ref={pop.ref}>
      <button type="button" className="ibtn" data-pmove title={tip} aria-label={tip} aria-haspopup="menu" aria-expanded={pop.open} onClick={() => pop.setOpen(!pop.open)}><IRight /></button>
      {pop.open ? (
        <div className="popmenu pmenu right" role="menu">
          {inDock ? <button type="button" role="menuitem" data-to="up" onClick={() => go(D.dock().cols.length ? { group: D.dock().cols[D.dock().cols.length - 1].groups[0].id } : 'right')}><IUp />{t('放到上面', 'Move up')}</button> : null}
          <button type="button" role="menuitem" data-to="right" onClick={() => go('right')}><IRight />{t('放到右边（并排）', 'Move right (side by side)')}</button>
          {inDock ? null : <button type="button" role="menuitem" data-to="down" onClick={() => go('down')}><IDown />{t('放到下面（上下）', 'Move below (stacked)')}</button>}
          {inDock ? null : <button type="button" role="menuitem" data-to="dock" onClick={() => go('dock')}><IDock />{t('放到底栏', 'Move to the bottom bar')}</button>}
        </div>
      ) : null}
    </span>
  );
}

function GroupView({ g, inDock }: { g: L.Group; inDock: boolean }) {
  const t = useT();
  const panes = D.useDock((s) => s.layout.panes);
  const focus = D.useDock((s) => s.layout.focus);
  const many = D.useDock((s) => L.groups(s.layout).length > 1);
  const files = useStore((s) => s.files);
  const seen = useStore((s) => s.lastLocalUrl);
  const terms = D.terms((s) => s.list);
  const title = useTitle();
  const [over, setOver] = useState(false);
  const act = panes[g.active];
  const drop = (e: React.DragEvent) => { const k = e.dataTransfer.getData('text/x-hola-pane'); setOver(false); if (k) { e.preventDefault(); D.apply((l) => L.move(l, k, { group: g.id })); } };
  const lineTerm = act && act.kind === 'term' && (terms.find((x) => x.id === act.term) || { mode: 'pty' }).mode === 'line';
  return (
    <section className={'pgroup' + (inDock ? ' term pdock' : '') + (focus === g.id && many ? ' focus' : '') + (over ? ' over' : '')} data-group={g.id} onPointerDownCapture={() => D.apply((l) => L.focusGroup(l, g.id))}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('text/x-hola-pane')) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={drop}>
      <div className={'ptabs' + (inDock ? ' ttabs' : '')} role="tablist">
        {g.tabs.map((k) => {
          const p = panes[k];
          if (!p) return null;
          const dirty = p.kind === 'file' && files[p.path!] && files[p.path!].text !== files[p.path!].saved;
          return (
            <button key={k} type="button" role="tab" aria-selected={k === g.active} className={'etab' + (k === g.active ? ' on' : '')} data-pane={p.kind} draggable title={p.kind === 'web' ? p.url || title(p) : p.path || title(p)}
              onDragStart={(e) => { e.dataTransfer.setData('text/x-hola-pane', k); e.dataTransfer.effectAllowed = 'move'; }}
              onClick={() => D.apply((l) => L.focus(l, k))} onAuxClick={(e) => { if (e.button === 1) A.closeTab(k); }}>
              <Icon id={iconOf(p)} /><span className="tl">{title(p)}</span>
              {dirty ? <span className="dot" /> : null}
              <span className="tx" role="button" tabIndex={0} aria-label={t('关掉', 'Close')} onClick={(e) => { e.stopPropagation(); A.closeTab(k); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); A.closeTab(k); } }}>×</span>
            </button>
          );
        })}
        <AddMenu where={{ group: g.id }} />
        {inDock && seen ? <button className="btn small pv" onClick={() => A.openPreview(seen)} title={seen}><Icon id="p-globe" />{t('预览 ', 'Preview ')}{seen.replace(/^https?:\/\//, '').replace(/\/$/, '')}</button> : null}
        <span className="sp" />
        {lineTerm ? <span className="hint" title={t('简化终端：一行一条命令。完整终端要桌面版', 'Simple terminal: one command per line. The full one needs the desktop app')}>{t('简化终端', 'Simple terminal')}</span> : null}
        {act ? <MoveMenu g={g} inDock={inDock} /> : null}
        {inDock ? <button type="button" className="ibtn" title={t('收起底栏', 'Hide the bottom bar')} aria-label={t('收起底栏', 'Hide the bottom bar')} onClick={() => D.apply((l) => L.setDockOpen(l, false))}><Icon id="i-down" /></button> : null}
      </div>
      {act && act.kind === 'file' ? <FileBar path={act.path!} /> : null}
      <div className={'pbody' + (inDock ? ' tout' : '')}>
        {g.tabs.map((k) => {
          const p = panes[k];
          if (!p) return null;
          const on = k === g.active;
          // 终端和浏览器翻到背面也留着（不然网页要重新加载、终端要重画）；其他的只画面上那个
          if (p.kind === 'term') { const info = terms.find((x) => x.id === p.term); return info ? <TermView key={k} info={info} visible={on} grab={D.freshTerms.delete(info.id)} /> : null; }
          if (p.kind === 'web') return <BrowserPane key={k} pane={p} visible={on} />;
          if (!on) return null;
          if (p.kind === 'diff') return <DiffView key={k} task={p.task!} msg={p.msg!} path={p.path!} />;
          if (p.kind === 'changes') return <ChangesPane key={k} />;
          if (p.kind === 'tasks') return <TasksPane key={k} />;
          return <FilePane key="file" path={p.path!} />;
        })}
      </div>
    </section>
  );
}

function FileBar({ path }: { path: string }) {
  const t = useT();
  const f = useStore((s) => s.files[path]);
  return (
    <div className="crumbs">
      <span className="cpath">{path.split('/').join(' › ')}</span>
      {f && f.text !== f.saved ? <button className="btn small" onClick={() => A.saveFile(path)}><Icon id="p-save" />{t('保存', 'Save')} <kbd>Ctrl+S</kbd></button> : null}
      {f && f.diskChanged ? <span className="warnline">{t('磁盘上的文件被改过了', 'Changed on disk')} <button className="lk" onClick={() => A.loadFile(path, true)}>{t('用磁盘上的', 'Use disk version')}</button></span> : null}
    </div>
  );
}
function FilePane({ path }: { path: string }) {
  const t = useT();
  const pid = useStore((s) => s.projectId);
  const f = useStore((s) => s.files[path]);
  // 重开 Hola 后记下的标签还在，内容要重新读
  useEffect(() => { if (!S().files[path]) A.loadFile(path); }, [path, pid]);
  if (!f) return <div className="edempty">…</div>;
  if (f.error) return <div className="edempty">{f.error}</div>;
  if (f.binary) return /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(path) ? <div className="edimg"><img src={rawUrl(pid, path)} alt={path} /></div> : <div className="edempty">{t('这是二进制文件，编辑器打不开。', 'Binary file; the editor can’t open it.')}</div>;
  if (f.tooBig) return <div className="edempty">{t('这个文件太大（超过 4 MB），不在编辑器里打开。', 'This file is too big (over 4 MB) to open here.')}</div>;
  return <Editor path={path} />;
}

// ---------------------------------------------------------------- 改动：这个任务里每一轮改了哪些文件

function ChangesPane() {
  const t = useT();
  const task = useStore((s) => s.task);
  const mates = useStore((s) => s.mates);
  const turns: Json[] = task ? task.messages.filter((m: Json) => m.reason === 'code' && (m.changes || []).length).reverse() : [];
  if (!turns.length) {
    return <div className="pempty"><Icon id="p-diff" className="i big" /><b>{t('改动', 'Changes')}</b><p>{t('搭子改了文件之后，这里列出每一轮改了什么，点一下看改之前和改之后的对比。撤销在右边对话里那一轮的卡片上。', 'After your teammate edits files, each turn is listed here; click a file for a before / after diff. Undo is on the turn card in the chat.')}</p></div>;
  }
  return (
    <div className="plist">
      {turns.map((m) => {
        const who = mates.find((x) => x.id === m.from);
        const all: Json[] = m.changes;
        const add = all.reduce((n, c) => n + (c.add || 0), 0), del = all.reduce((n, c) => n + (c.del || 0), 0);
        return (
          <div key={m.id} className="pturn">
            <div className="ph"><b>{who ? who.name : m.from}</b><span>{new Date(m.ts).toTimeString().slice(0, 5)}</span><span>{t(`${all.length} 个文件`, `${all.length} files`)}</span><span className="a">+{add}</span><span className="d">−{del}</span></div>
            {all.map((c) => {
              const undone = (m.undone || {})[c.path];
              const canDiff = !c.binary && !c.untracked;
              return (
                <button key={c.path} type="button" className={'prow2' + (undone ? ' gone' : '')} title={c.path} onClick={() => (canDiff ? A.openDiff(task!.id, m.id, c.path) : c.status !== 'deleted' ? A.openFile(c.path) : undefined)}>
                  <span className={'st st-' + c.status}>{c.status === 'added' ? t('新', 'A') : c.status === 'deleted' ? t('删', 'D') : t('改', 'M')}</span>
                  <span className="fn">{c.path}</span>
                  {undone ? <span className="d">{t('已撤销', 'undone')}</span> : c.binary ? <span className="d">{t('二进制', 'binary')}</span> : <><span className="a">+{c.add}</span><span className="d">−{c.del}</span></>}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- 进展：搭子这一轮的步骤（有计划就列计划）、在跑的终端、这个项目的任务

// API 搭子（Wick 带着干活的）会用"计划清单"工具，过程里留下一条"计划：☐ / ▶ / ☑ …"。命令行搭子（Claude Code 等）没有这条数据
function planOf(m: Json | undefined): { s: string; text: string }[] {
  const p = m && [...(m.process || [])].reverse().find((x: Json) => typeof x.t === 'string' && /^计划：\n/.test(x.t));
  if (!p) return [];
  return String(p.t).split('\n').slice(1).map((line) => ({ s: line[0] === '☑' ? 'done' : line[0] === '▶' ? 'doing' : 'todo', text: line.slice(1).trim() })).filter((x) => x.text);
}
function TasksPane() {
  const t = useT();
  const task = useStore((s) => s.task);
  const tasks = useStore((s) => s.tasks);
  const mates = useStore((s) => s.mates);
  const terms = D.terms((s) => s.list);
  const panes = D.useDock((s) => s.layout.panes);
  const last: Json | undefined = task ? [...task.messages].reverse().find((m: Json) => m.from !== 'boss' && m.from !== 'system') : undefined;
  const running = !!(task && task.running && last && last.status === 'running');
  const who = last ? mates.find((x) => x.id === last.from) : null;
  const steps: Json[] = last ? (last.process || []).filter((p: Json) => !/^计划：\n/.test(String(p.t))) : [];
  const plan = planOf(last);
  const [, tick] = useState(0);
  useEffect(() => { if (!running) return; const h = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(h); }, [running]);
  const secs = last && last.startedAt ? Math.max(0, Math.round(((last.endedAt || Date.now()) - last.startedAt) / 1000)) : 0;
  const dur = secs < 60 ? secs + 's' : Math.floor(secs / 60) + 'm' + String(secs % 60).padStart(2, '0') + 's';
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current; if (el && running) el.scrollTop = el.scrollHeight; }, [steps.length, running]);
  return (
    <div className="plist">
      <div className="pturn">
        <div className="ph"><b>{t('搭子这一轮', "This turn")}</b>{last ? <span>{who ? who.name : last.from}</span> : null}{last ? <span className={running ? 'live' : ''}>{running ? t('干活中', 'Working') : last.status === 'error' ? t('出错了', 'Failed') : last.status === 'stopped' ? t('停了', 'Stopped') : t('做完了', 'Done')}</span> : null}{last && last.startedAt ? <span>{dur}</span> : null}</div>
        {!last ? <p className="pnone">{t('还没开始。在右边跟搭子说要做什么。', 'Nothing yet. Tell your teammate what to do on the right.')}</p> : null}
        {plan.length ? <div className="pplan">{plan.map((x, i) => <div key={i} className={'pl ' + x.s}><span className="bx">{x.s === 'done' ? '✓' : x.s === 'doing' ? '▸' : ''}</span>{x.text}</div>)}</div> : null}
        {steps.length ? <div className="psteps" ref={box}>{steps.slice(-60).map((p, i) => <div key={i} className={'step ' + p.k}>{tz(p.t)}</div>)}</div> : last ? <p className="pnone">{running ? t('还没有步骤…', 'No steps yet…') : t('这一轮没有留下步骤', 'No steps recorded for this turn')}</p> : null}
      </div>
      <div className="pturn">
        <div className="ph"><b>{t('终端', 'Terminals')}</b><span>{terms.length}</span></div>
        {terms.length ? terms.map((x, i) => {
          const key = D.termKey(x.id);
          return <button key={x.id} type="button" className="prow2" onClick={() => (panes[key] ? D.apply((l) => L.focus(l, key)) : D.openPane({ key, kind: 'term', term: x.id, title: '' }))}><Icon id="p-term" /><span className="fn">{t('终端', 'Terminal')} {i + 1}</span><span className="d">{x.mode === 'line' ? t('简化终端', 'simple') : ''}</span></button>;
        }) : <p className="pnone">{t('没有开着的终端', 'No terminals open')}</p>}
      </div>
      <div className="pturn">
        <div className="ph"><b>{t('这个项目的任务', "This project's tasks")}</b><span>{tasks.length}</span></div>
        {tasks.length ? tasks.map((x) => <button key={x.id} type="button" className={'prow2' + (task && x.id === task.id ? ' on' : '')} onClick={() => A.selectTask(x.id)}><span className={'pdot' + (x.running ? ' live' : '')} /><span className="fn">{x.title}</span><span className="d">{x.running ? t('干活中', 'working') : ''}</span></button>) : <p className="pnone">{t('还没有任务', 'No tasks yet')}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 分隔条：拖动重新分两边的大小，双击平分

function Divider({ axis, pair, set }: { axis: 'x' | 'y'; pair: () => [HTMLElement | null, HTMLElement | null]; set: (fa: number) => void }) {
  const t = useT();
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const [a, b] = pair();
    if (!a || !b || e.button !== 0) return;
    e.preventDefault();
    const g = e.currentTarget;
    const size = (el: HTMLElement) => (axis === 'x' ? el.getBoundingClientRect().width : el.getBoundingClientRect().height);
    const a0 = size(a), total = a0 + size(b), start = axis === 'x' ? e.clientX : e.clientY, min = Math.min(axis === 'x' ? 180 : 90, total / 2);
    g.setPointerCapture(e.pointerId);
    g.classList.add('drag');
    document.body.classList.add(axis === 'x' ? 'dragging-x' : 'dragging-y');
    const move = (ev: PointerEvent) => { const v = Math.max(min, Math.min(total - min, a0 + (axis === 'x' ? ev.clientX : ev.clientY) - start)); set(v / total); };
    const up = () => {
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      g.classList.remove('drag');
      document.body.classList.remove('dragging-x', 'dragging-y');
      window.dispatchEvent(new Event('resize'));
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  };
  const tip = t('拖动调整大小，双击平分', 'Drag to resize, double-click to even out');
  return <div className={'pdiv ' + axis} role="separator" aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'} title={tip} aria-label={tip} onPointerDown={down} onDoubleClick={() => D.apply(L.even)} />;
}

// ---------------------------------------------------------------- 整个工作区

function Welcome() {
  const t = useT();
  const kinds = useKinds();
  return (
    <div className="pwelcome">
      <Icon id="p-code" className="i big" />
      <h3>{t('这里可以同时开好几个子界面', 'Open several panes here, side by side')}</h3>
      <p>{t('在左边点一个文件打开它，或者从下面选一个。开了之后可以并排、上下放，拖标签换位置。', 'Click a file on the left, or pick one below. Panes can sit side by side or stacked; drag a tab to move it.')}</p>
      <div className="pcards">
        {kinds.map((x) => <button key={x.k} type="button" className="pcard" data-kind={x.k} onClick={() => openKind(x.k)}><Icon id={x.icon} /><b>{x.name}</b><small>{x.tip}</small></button>)}
      </div>
    </div>
  );
}

export function Workbench() {
  const layout = D.useDock((s) => s.layout);
  const pid = useStore((s) => s.projectId);
  const projects = useStore((s) => s.projects);
  const showAi = useStore((s) => s.showAi);
  const set = useStore((s) => s.set);
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const proj = projects.find((x) => x.id === pid);
  useEffect(() => { startCodeBrowser(); }, []);
  const fileKeys = useMemo(() => Object.values(layout.panes).filter((p) => p.kind === 'file').map((p) => p.path!).join('\n'), [layout.panes]);
  useEffect(() => { dropModels(fileKeys ? fileKeys.split('\n') : []); }, [fileKeys]);
  const active = layout.panes[L.activeKey(layout)];
  const el = (sel: string) => (root.current ? (root.current.querySelector(sel) as HTMLElement | null) : null);
  const hasTerm = !!layout.dock;
  const toggleDock = () => { if (!layout.dock) D.newTerminal('dock'); else D.apply((l) => L.setDockOpen(l, !l.dockOpen)); };
  return (
    <main className="codemain" ref={root as any}>
      <div className="etabs ctop">
        <span className="cproj" title={proj ? proj.path : ''}><Icon id="i-folder" /><b>{proj ? proj.name : ''}</b></span>
        <span className="sp" />
        <AddMenu big />
        <button className="hbtn" title={t('用 VS Code 打开', 'Open in VS Code')} aria-label={t('用 VS Code 打开', 'Open in VS Code')} onClick={async () => { const j = await post('code/vscode', { project: pid, path: active && active.kind === 'file' ? active.path : '' }); if (j.error) A.toast(j.error); }}><Icon id="p-vscode" /></button>
        <button className={'hbtn' + (hasTerm && layout.dockOpen ? ' on' : '')} data-dock title={t('底栏（终端）', 'Bottom bar (terminal)')} aria-label={t('底栏（终端）', 'Bottom bar (terminal)')} onClick={toggleDock}><Icon id="p-term" /></button>
        <button className={'hbtn' + (showAi ? ' on' : '')} title={t('搭子面板', 'Teammate panel')} aria-label={t('搭子面板', 'Teammate panel')} onClick={() => set({ showAi: !showAi })}><Icon id="p-panel" /></button>
      </div>
      <div className="pcols">
        {layout.cols.length ? layout.cols.map((c, i) => (
          <div key={c.id} className="pcolwrap" style={{ flex: `${c.size} 1 0` }} data-col={c.id}>
            {i ? <Divider axis="x" pair={() => [el(`[data-col="${layout.cols[i - 1].id}"]`), el(`[data-col="${c.id}"]`)]} set={(fa) => { const tot = layout.cols[i - 1].size + c.size; D.apply((l) => L.resizeCols(l, i - 1, tot * fa, tot * (1 - fa))); }} /> : null}
            <div className="pcol">
              {c.groups.map((g, j) => (
                <div key={g.id} className="pstack" style={{ flex: `${g.size} 1 0` }} data-row={g.id}>
                  {j ? <Divider axis="y" pair={() => [el(`[data-row="${c.groups[j - 1].id}"]`), el(`[data-row="${g.id}"]`)]} set={(fa) => { const tot = c.groups[j - 1].size + g.size; D.apply((l) => L.resizeRows(l, c.id, j - 1, tot * fa, tot * (1 - fa))); }} /> : null}
                  <GroupView g={g} inDock={false} />
                </div>
              ))}
            </div>
          </div>
        )) : <Welcome />}
      </div>
      {layout.dock && layout.dockOpen ? <><Grip name="code.term" cssVar="--term-h" axis="y" dir={-1} min={110} max={() => innerHeight * 0.75} target={() => document.querySelector('.codemain .term')} /><GroupView g={layout.dock} inDock /></> : null}
    </main>
  );
}
