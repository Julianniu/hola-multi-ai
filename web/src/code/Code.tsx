// 编程模式：左边项目和文件树，中间编辑器（标签页、对比）和终端，右边跟搭子对话（改了什么、撤销、审一下）
import { useEffect, useMemo, useRef, useState } from 'react';
import { get, post, rawUrl, type Json } from '../api.ts';
import { useStore, useT, S, t as tr } from '../store.ts';
import { Avatar, Still, Icon, MercButton, MercCheck, vendorOf } from '../ui/merc.tsx';
import { Md } from '../ui/md.tsx';
import { ask } from '../ui/ask.ts';
import { Editor, DiffView, dropModels } from './Editor.tsx';
import { TerminalPanel } from './Terminal.tsx';
import * as A from './actions.ts';

// ---------------------------------------------------------------- 左边：项目 + 文件树

export function CodeSide() {
  const projects = useStore((s) => s.projects);
  const pid = useStore((s) => s.projectId);
  const t = useT();
  useEffect(() => {
    if (pid || !projects.length) return;
    let last = '';
    try { last = localStorage.getItem('hola5.project') || ''; } catch (_) {}
    const p = projects.find((x) => x.id === last) || [...projects].sort((a, b) => b.opened - a.opened)[0];
    if (p) A.selectProject(p.id);
  }, [projects.length]);
  const forget = async (p: Json) => {
    if (!(await ask(t(`从列表里拿掉「${p.name}」？\n\n只是不在这里显示了，文件夹和里面的文件一个都不动。`, `Remove "${p.name}" from the list?\n\nOnly the entry goes; the folder and its files stay.`), { ok: t('拿掉', 'Remove') }))) return;
    await post('code/forget', { project: p.id });
    if (S().projectId === p.id) S().set({ projectId: '', tabs: [], files: {}, task: null, taskId: '', tasks: [] });
  };
  return (
    <div className="side-body">
      <div className="convs" style={{ flex: 'none', overflow: 'visible', paddingBottom: 4 }}>
        <div className="sechead"><span>{t('项目', 'Projects')}</span><button title={t('打开文件夹', 'Open folder')} aria-label={t('打开文件夹', 'Open folder')} onClick={() => A.openFolder()}><Icon id="i-plus" /></button></div>
        {projects.length ? [...projects].sort((a, b) => b.opened - a.opened).map((p) => (
          <div key={p.id} className={'prow' + (p.id === pid ? ' on' : '')} role="button" tabIndex={0} onClick={() => A.selectProject(p.id)} onKeyDown={(e) => { if (e.key === 'Enter') A.selectProject(p.id); }}>
            <span className="pt"><Icon id="i-folder" /></span>
            <span className="pm"><b>{p.name}</b><small title={p.path}>{p.path}{p.git ? ' · git' : ''}{p.exists === false ? t(' · 文件夹不在了', ' · folder missing') : ''}</small></span>
            <button className="px" title={t('从列表里拿掉', 'Remove from list')} aria-label={t('从列表里拿掉', 'Remove from list')} onClick={(e) => { e.stopPropagation(); forget(p); }}><Icon id="i-x" /></button>
          </div>
        )) : <button className="openbig" onClick={() => A.openFolder()}><Icon id="i-folder" />{t('打开一个项目文件夹', 'Open a project folder')}</button>}
        {pid ? <div className="sechead"><span>{t('文件', 'Files')}</span><span className="shbtns">
          <button title={t('新文件', 'New file')} aria-label={t('新文件', 'New file')} onClick={() => newEntry(false)}><Icon id="p-newfile" /></button>
          <button title={t('新文件夹', 'New folder')} aria-label={t('新文件夹', 'New folder')} onClick={() => newEntry(true)}><Icon id="p-newdir" /></button>
          <button title={t('在资源管理器里打开', 'Show in folder')} aria-label={t('在资源管理器里打开', 'Show in folder')} onClick={() => post('code/reveal', { project: S().projectId })}><Icon id="i-open" /></button>
        </span></div> : null}
      </div>
      {pid ? <Tree /> : null}
    </div>
  );
}

async function newEntry(dir: boolean) {
  const v = await ask(dir ? tr('新文件夹\n\n名字（可以带路径，比如 src/utils）', 'New folder\n\nName (may include a path, e.g. src/utils)') : tr('新文件\n\n名字（可以带路径，比如 src/app.js）', 'New file\n\nName (may include a path, e.g. src/app.js)'), { input: '' });
  if (typeof v !== 'string' || !v.trim()) return;
  const j = await post('code/file/new', { project: S().projectId, path: v.trim(), dir });
  if (j.error) { A.toast(j.error); return; }
  if (!dir) A.openFile(v.trim().replace(/\\/g, '/'));
}

type Item = { name: string; path: string; dir: boolean; heavy?: boolean };
function Tree() {
  const pid = useStore((s) => s.projectId);
  const ver = useStore((s) => s.treeVer);
  const active = useStore((s) => s.active);
  const task = useStore((s) => s.task);
  const files = useStore((s) => s.files);
  const [kids, setKids] = useState<Record<string, Item[]>>({});
  const [open, setOpen] = useState<Set<string>>(new Set(['']));
  const t = useT();
  const load = async (dir: string) => {
    const j = await get(`code/tree?project=${encodeURIComponent(pid)}&dir=${encodeURIComponent(dir)}`);
    setKids((k) => ({ ...k, [dir]: j.items || [] }));
  };
  useEffect(() => { setKids({}); setOpen(new Set([''])); load(''); }, [pid]);
  useEffect(() => { for (const d of open) load(d); }, [ver]);
  // 这一轮改过、还没撤销的文件，标一个 M（改）/ A（新）/ D（删）
  const marks = useMemo(() => {
    const m: Record<string, string> = {};
    const last = task && [...task.messages].reverse().find((x: Json) => x.reason === 'code' && (x.changes || []).length);
    if (last) for (const ch of last.changes) if (!(last.undone || {})[ch.path]) m[ch.path] = ch.status === 'added' ? 'A' : ch.status === 'deleted' ? 'D' : 'M';
    return m;
  }, [task]);
  const toggle = (d: string) => setOpen((o) => { const n = new Set(o); if (n.has(d)) n.delete(d); else { n.add(d); load(d); } return n; });
  const ctx = async (e: React.MouseEvent, it: Item) => {
    e.preventDefault();
    const what = await ask(t(`${it.path}\n\n要对它做什么？`, `${it.path}\n\nWhat do you want to do with it?`), { ok: t('改名', 'Rename'), cancel: t('删除', 'Delete') });
    if (what === true) {
      const v = await ask(t('改名\n\n新的路径', 'Rename\n\nNew path'), { input: it.path });
      if (typeof v === 'string' && v.trim() && v.trim() !== it.path) { const j = await post('code/file/rename', { project: pid, from: it.path, to: v.trim() }); if (j.error) A.toast(j.error); }
    } else if (await ask(t(`删除 ${it.path}？\n\n会先挪进 HolaBot 的回收站（数据文件夹里），删错了还能找回来。`, `Delete ${it.path}?\n\nIt goes to HolaBot's recycle folder first.`), { ok: t('删除', 'Delete'), tone: 'danger' })) {
      const j = await post('code/file/delete', { project: pid, path: it.path }); if (j.error) A.toast(j.error);
    }
  };
  const row = (it: Item, depth: number): React.ReactNode => {
    const isOpen = open.has(it.path);
    const on = !it.dir && active === A.fileKey(it.path);
    const dirty = !it.dir && files[it.path] && files[it.path].text !== files[it.path].saved;
    return (
      <div key={it.path}>
        <button type="button" className={'tr' + (on ? ' on' : '') + (it.heavy ? ' heavy' : '')} style={{ paddingLeft: 10 + depth * 14 }} onClick={() => (it.dir ? toggle(it.path) : A.openFile(it.path))} onContextMenu={(e) => ctx(e, it)} title={it.path}>
          {it.dir ? <svg className="i chev" aria-hidden="true" style={{ transform: isOpen ? 'rotate(90deg)' : 'none' }}><use href="#i-chev" /></svg> : <span className="sp14" />}
          <Icon id={it.dir ? 'i-folder' : 'i-file'} />
          <span className="nm">{it.name}</span>
          {dirty ? <span className="dot" title={t('还没保存', 'Unsaved')} /> : null}
          {marks[it.path] ? <span className={'mk mk-' + marks[it.path]}>{marks[it.path]}</span> : null}
        </button>
        {it.dir && isOpen ? (kids[it.path] || []).map((c) => row(c, depth + 1)) : null}
      </div>
    );
  };
  return <div className="tree">{(kids[''] || []).map((it) => row(it, 0))}</div>;
}

// ---------------------------------------------------------------- 中间：标签页、编辑器 / 对比、终端

export function CodeMain() {
  const pid = useStore((s) => s.projectId);
  const projects = useStore((s) => s.projects);
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const files = useStore((s) => s.files);
  const showAi = useStore((s) => s.showAi);
  const set = useStore((s) => s.set);
  const [termOpen, setTermOpen] = useState(true);
  const t = useT();
  const tab = tabs.find((x) => x.key === active);
  const proj = projects.find((x) => x.id === pid);
  useEffect(() => { dropModels(tabs.filter((x) => x.kind === 'file').map((x) => x.path)); }, [tabs.length]);
  if (!pid) {
    return (
      <main className="codemain">
        <div className="welcome">
          <Icon id="p-code" className="i big" />
          <h2>{t('编程', 'Code')}</h2>
          <p>{t('打开电脑上的一个代码文件夹，就能在这里看代码、改代码、跑命令；右边让搭子（Claude Code、Codex、Gemini、CodeBuddy，或你配的 API 模型）帮你干活，每一轮改了什么都能看对比、一键撤销。', 'Open a code folder on your computer. Read and edit code, run commands, and let a teammate work on it; every change can be compared and undone.')}</p>
          <button className="btn pri" onClick={() => A.openFolder()}>{t('打开文件夹', 'Open folder')}</button>
        </div>
      </main>
    );
  }
  const f = tab && tab.kind === 'file' ? files[tab.path] : null;
  return (
    <main className="codemain">
      <div className="etabs">
        {tabs.map((x) => {
          const dirty = x.kind === 'file' && files[x.path] && files[x.path].text !== files[x.path].saved;
          return (
            <button key={x.key} type="button" className={'etab' + (x.key === active ? ' on' : '')} onClick={() => set({ active: x.key })} onAuxClick={(e) => { if (e.button === 1) A.closeTab(x.key); }} title={x.path}>
              <Icon id={x.kind === 'diff' ? 'p-diff' : x.kind === 'web' ? 'p-globe' : 'i-file'} />
              {x.kind === 'diff' ? t('对比：', 'Diff: ') : ''}{x.title}
              {dirty ? <span className="dot" /> : null}
              <span className="tx" role="button" tabIndex={0} aria-label={t('关掉', 'Close')} onClick={(e) => { e.stopPropagation(); A.closeTab(x.key); }}>×</span>
            </button>
          );
        })}
        <span className="sp" />
        <button className="hbtn" title={t('用 VS Code 打开', 'Open in VS Code')} aria-label={t('用 VS Code 打开', 'Open in VS Code')} onClick={async () => { const j = await post('code/vscode', { project: pid, path: tab && tab.kind === 'file' ? tab.path : '' }); if (j.error) A.toast(j.error); }}><Icon id="p-vscode" /></button>
        <button className={'hbtn' + (tab && tab.kind === 'web' ? ' on' : '')} title={t('网页预览', 'Web preview')} aria-label={t('网页预览', 'Web preview')} onClick={() => askPreview()}><Icon id="p-globe" /></button>
        <button className={'hbtn' + (termOpen ? ' on' : '')} title={t('终端', 'Terminal')} aria-label={t('终端', 'Terminal')} onClick={() => setTermOpen((v) => !v)}><Icon id="p-term" /></button>
        <button className={'hbtn' + (showAi ? ' on' : '')} title={t('搭子面板', 'Teammate panel')} aria-label={t('搭子面板', 'Teammate panel')} onClick={() => set({ showAi: !showAi })}><Icon id="p-panel" /></button>
      </div>
      <div className="crumbs">
        <span className="cpath">{proj ? proj.name : ''}{tab && tab.kind === 'web' ? t(' › 网页预览', ' › Web preview') : tab ? ' › ' + tab.path.split('/').join(' › ') : ''}{tab && tab.kind === 'diff' ? t(' · 这一轮的改动', ' · changes in this turn') : ''}</span>
        {f && f.text !== f.saved ? <button className="btn small" onClick={() => A.saveFile(tab!.path)}><Icon id="p-save" />{t('保存', 'Save')} <kbd>Ctrl+S</kbd></button> : null}
        {f && f.diskChanged ? <span className="warnline">{t('磁盘上的文件被改过了', 'Changed on disk')} <button className="lk" onClick={() => A.loadFile(tab!.path, true)}>{t('用磁盘上的', 'Use disk version')}</button></span> : null}
      </div>
      <div className="edarea">
        {!tab ? <div className="edempty">{t('从左边的文件树里点一个文件打开；Ctrl+S 保存。', 'Pick a file on the left to open it. Ctrl+S saves.')}</div>
          : tab.kind === 'diff' ? <DiffView key={tab.key} task={tab.task!} msg={tab.msg!} path={tab.path} />
          : tab.kind === 'web' ? <WebPreview url={tab.url!} />
          : !f ? <div className="edempty">…</div>
          : f.error ? <div className="edempty">{f.error}</div>
          : f.binary ? <BinaryView path={tab.path} />
          : f.tooBig ? <div className="edempty">{t('这个文件太大（超过 4 MB），不在编辑器里打开。', 'This file is too big (over 4 MB) to open here.')}</div>
          : <Editor path={tab.path} />}
      </div>
      {termOpen ? <TerminalPanel /> : null}
    </main>
  );
}

// 网页预览：问一个本机网址（默认用终端里最近出现的那个）
async function askPreview() {
  const st = S();
  const cur = st.tabs.find((x) => x.key === 'web');
  if (cur && st.active !== 'web') { st.set({ active: 'web' }); return; }
  const v = await ask(tr('预览哪个网址？\n\n填你的项目跑起来的本机地址，比如 localhost:5173 或 5173。', 'Which address?\n\nThe local address your project runs on, e.g. localhost:5173 or 5173.'), { ok: tr('打开', 'Open'), input: (cur && cur.url) || st.lastLocalUrl || 'localhost:5173' });
  if (typeof v === 'string' && v.trim()) A.openPreview(v);
}

function WebPreview({ url }: { url: string }) {
  const t = useT();
  const [n, setN] = useState(0);
  const [addr, setAddr] = useState(url);
  useEffect(() => { setAddr(url); }, [url]);
  return (
    <div className="webprev">
      <form className="wbar" onSubmit={(e) => { e.preventDefault(); if (A.localUrl(addr) === url) setN((x) => x + 1); else A.openPreview(addr); }}>
        <button type="button" className="ibtn" title={t('刷新', 'Reload')} aria-label={t('刷新', 'Reload')} onClick={() => setN((x) => x + 1)}><Icon id="p-refresh" /></button>
        <input value={addr} onChange={(e) => setAddr(e.target.value)} spellCheck={false} aria-label={t('网址', 'Address')} />
        <a className="lk" href={url} target="_blank" rel="noreferrer">{t('在浏览器打开', 'Open in browser')}</a>
      </form>
      <iframe key={url + '#' + n} src={url} title={t('网页预览', 'Web preview')} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads" />
      <p className="wnote">{t('一片空白？先在终端里把项目跑起来（比如 npm run dev），再点刷新。', 'Blank? Start your project in the terminal first (e.g. npm run dev), then reload.')}</p>
    </div>
  );
}

function BinaryView({ path }: { path: string }) {
  const pid = useStore((s) => s.projectId);
  const t = useT();
  if (/\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(path)) return <div className="edimg"><img src={rawUrl(pid, path)} alt={path} /></div>;
  return <div className="edempty">{t('这是二进制文件，编辑器打不开。', 'Binary file; the editor can’t open it.')}</div>;
}

// ---------------------------------------------------------------- 右边：搭子

export function AiPanel() {
  const pid = useStore((s) => s.projectId);
  const task = useStore((s) => s.task);
  const tasks = useStore((s) => s.tasks);
  const mates = useStore((s) => s.mates);
  const projects = useStore((s) => s.projects);
  const settings = useStore((s) => s.settings);
  const t = useT();
  const [pick, setPick] = useState(false);
  const [text, setText] = useState('');
  const feed = useRef<HTMLDivElement>(null);
  const proj = projects.find((x) => x.id === pid);
  const mateId = A.currentMate() || (mates.find((m) => m.online && m.login === 'yes') || mates[0] || {}).id;
  const mate = mates.find((m) => m.id === mateId);
  const running = !!(task && task.running);
  useEffect(() => { const el = feed.current; if (el) el.scrollTop = el.scrollHeight; }, [task && task.messages.length, task && task.id]);
  // 回答里点到的文件链接：在项目里的就在编辑器里打开
  useEffect(() => {
    const f = (e: Event) => {
      const st = S(), p = st.projects.find((x) => x.id === st.projectId);
      if (!p) return;
      let href = decodeURIComponent(String((e as CustomEvent).detail || '')).replace(/^file:\/\/\/?/, '').replace(/[#?].*$/, '').replace(/\\/g, '/');
      const root = String(p.path).replace(/\\/g, '/').replace(/\/$/, '');
      if (href.toLowerCase().startsWith(root.toLowerCase() + '/')) href = href.slice(root.length + 1);
      if (/^[a-z]:\//i.test(href) || href.startsWith('/') || href.split('/').includes('..')) { A.toast(tr('这个文件不在项目里', 'That file is outside the project')); return; }
      A.openFile(href);
    };
    window.addEventListener('hola:open-file', f);
    return () => window.removeEventListener('hola:open-file', f);
  }, []);
  if (!pid) return null;
  const chooseMate = async (id: string) => {
    setPick(false);
    await post('code/project/set', { project: pid, mate: id });
    const tk = S().task;
    if (tk) S().set({ task: { ...tk, mate: id } });
  };
  const setFree = (v: boolean) => post('code/project/set', { project: pid, free: v });
  const go = async () => {
    const v = text.trim();
    if (!v || running) return;
    setText('');
    await A.send(v, mateId);
  };
  const clis = mates.filter((m) => m.kind === 'cli'), apis = mates.filter((m) => m.kind === 'api');
  return (
    <section className="split side2" aria-label={t('搭子', 'Teammate')}>
      <div className="aih">
        <button className="mate" type="button" aria-haspopup="menu" onClick={() => setPick((v) => !v)}>
          <Avatar size={40} vendor={vendorOf(mate)} busy={running} />
          <span className="nm"><b>{mate ? mate.name : t('还没有搭子', 'No teammate yet')}</b><small>{mate ? (mate.kind === 'cli' ? (mate.login === 'no' ? t('没登录', 'Not signed in') : t('已登录 · 用它自己的本事', 'Signed in · its own tools')) : t('你的 API · HolaBot 的 Wick 引擎带着干活', 'Your API · run by HolaBot’s Wick engine')) : t('登录一个命令行工具，或在设置里加 API 模型', 'Sign in to a CLI or add an API model')}</small></span>
          <Icon id="i-chev" className="i chev90" />
        </button>
        <label className="freebox" title={t('放手干：项目文件夹里直接改、直接跑命令；每轮都能撤销', 'Hands-off: edit and run commands in the project; every turn can be undone')}>
          {t('放手干', 'Hands-off')}
          <input type="checkbox" className="msw" checked={!proj || proj.free !== false} onChange={(e) => setFree(e.target.checked)} />
        </label>
        {pick ? (
          <div className="popmenu pick" role="menu">
            <h6>{t('电脑上的 AI 工具（用它们自己的本事）', 'AI tools on this computer (their own tools)')}</h6>
            {clis.length ? clis.map((m) => (
              <button key={m.id} type="button" className={m.id === mateId ? 'on' : ''} disabled={!m.online || m.login === 'no'} onClick={() => chooseMate(m.id)}>
                <Avatar size={22} vendor={vendorOf(m)} /> {m.name}
                <span className={'st' + (m.online && m.login !== 'no' ? '' : ' off')}>{!m.online ? t('没装好', 'Not installed') : m.login === 'no' ? t('没登录', 'Not signed in') : m.login === 'yes' ? t('已登录', 'Signed in') : t('可能已登录', 'Maybe signed in')}</span>
              </button>
            )) : <p className="none">{t('一个都没有：装好并登录 Claude Code / Codex / Gemini / CodeBuddy 之后会出现在这里', 'None yet')}</p>}
            <h6>{t('你配的 API 模型（HolaBot 的 Wick 引擎带着干活）', 'Your API models (run by HolaBot’s Wick engine)')}</h6>
            {apis.length ? apis.map((m) => (
              <button key={m.id} type="button" className={m.id === mateId ? 'on' : ''} disabled={!m.online} onClick={() => chooseMate(m.id)}>
                <Avatar size={22} vendor={vendorOf(m)} /> {m.name}<span className="st off">{m.model}</span>
              </button>
            )) : <p className="none">{t('还没有：在聊天页的 设置 → 队友 里加一个（比如 DeepSeek）', 'None yet: add one in Settings → Teammates')}</p>}
          </div>
        ) : null}
      </div>
      <div className="taskbar">
        <select value={task ? task.id : ''} onChange={(e) => A.selectTask(e.target.value)} aria-label={t('任务', 'Task')}>
          {!task ? <option value="">{t('新任务', 'New task')}</option> : null}
          {tasks.map((x) => <option key={x.id} value={x.id}>{x.title}{x.running ? t('（干活中）', ' (working)') : ''}</option>)}
        </select>
        <button className="lk" onClick={() => A.newTask()}>+ {t('新任务', 'New task')}</button>
      </div>
      <div className="afeed" ref={feed}>
        {!task || !task.messages.length ? (
          <div className="ahint">
            <p>{t('跟搭子说你要做什么，比如：', 'Tell your teammate what to do, e.g.:')}</p>
            <ul>
              <li>{t('看一下这个项目是做什么的，怎么跑起来', 'Explain this project and how to run it')}</li>
              <li>{t('把购物车的数量改成可以直接输入，超过库存要提示，再补上测试', 'Let users type cart quantities, warn above stock, add tests')}</li>
              <li>{t('跑一下测试，有失败的帮我修好', 'Run the tests and fix failures')}</li>
            </ul>
            <p className="muted">{t('每一轮改了哪些文件都会列出来，能看对比、一键撤销。', 'Every changed file is listed; compare or undo with one click.')}</p>
          </div>
        ) : task.messages.filter((m: Json) => m.from !== 'system').map((m: Json) => <Msg key={m.id} m={m} task={task} showProc={!!settings.showProcess} />)}
      </div>
      {task && (task.asks || []).length ? <div className="asks">{task.asks.map((a: Json) => <AskCard key={a.id} a={a} />)}</div> : null}
      <div className="composer-wrap">
        <div className="composer"><div className="inrow">
          <textarea id="codeInput" rows={1} value={text} placeholder={t(`跟 ${mate ? mate.name : '搭子'} 说…`, `Tell ${mate ? mate.name : 'your teammate'}…`)} aria-label={t('给搭子的话', 'Message')}
            onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(220, e.target.scrollHeight) + 'px'; }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
          {running ? <button className="stop" onClick={() => A.stop()}><Icon id="i-stop" />{t('叫停', 'Stop')}</button> : null}
          <MercButton className="send" busy={running} disabled={!text.trim() || running || !mate} onClick={go} aria-label={t('发送', 'Send')} title={t('发送', 'Send')}><Icon id="i-send" /></MercButton>
        </div></div>
        <div className="under"><span>{proj && proj.free === false ? t('放手干已关：搭子要跑命令时会先问你（Claude Code、CodeBuddy、API 模型）', 'Hands-off is off: commands need your OK') : t('放手干：直接改、直接跑；每轮都能撤销', 'Hands-off: every turn can be undone')}</span></div>
      </div>
    </section>
  );
}

function Msg({ m, task, showProc }: { m: Json; task: Json; showProc: boolean }) {
  const members = useStore((s) => s.members);
  const mates = useStore((s) => s.mates);
  const t = useT();
  const who = members.find((x) => x.id === m.from) || mates.find((x) => x.id === m.from);
  if (m.from === 'boss') return <div className="row boss"><span className="av boss" /><div className="col"><div className="bubble"><Md text={m.text} /></div></div></div>;
  const steps: Json[] = (m.process || []).filter((p: Json) => showProc || p.k !== 'log');
  const running = m.status === 'running';
  return (
    <div className="row mem">
      <Still size={36} vendor={vendorOf(who)} />
      <div className="col">
        <div className="meta"><span className="who">{who ? who.name : m.from}</span>{m.reason === 'code-review' ? <span>{t('审一下', 'Review')}</span> : null}<span>{new Date(m.ts).toTimeString().slice(0, 5)}</span></div>
        {steps.length ? (
          <details className="proc"><summary><Icon id="i-chev" />{t(`${steps.length} 步`, `${steps.length} steps`)}{m.endedAt ? t(` · 用时 ${dur(m.endedAt - m.startedAt)}`, ` · ${dur(m.endedAt - m.startedAt)}`) : ''}</summary>
            <div className="steps">{steps.slice(-80).map((p, i) => <div key={i} className={'step ' + p.k}>{p.t}</div>)}</div>
          </details>
        ) : null}
        <div className="bubble">
          {running ? (m.draft ? <Md text={m.draft} /> : <div className="working"><span>{t('干活中', 'Working')}</span><span className="beam" /></div>) : <Md text={m.text} />}
        </div>
        {m.reason === 'code' && (m.changes || []).length ? <Changes m={m} task={task} /> : null}
        {m.reason === 'code' && !running && m.status === 'done' && !(m.changes || []).length ? <div className="nochg">{t('这一轮没有改文件', 'No files changed in this turn')}</div> : null}
        {m.reason === 'code-review' && !running ? <ReviewResult m={m} task={task} /> : null}
      </div>
    </div>
  );
}
const dur = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') + 's'; };

function Changes({ m, task }: { m: Json; task: Json }) {
  const t = useT();
  const mates = useStore((s) => s.mates);
  const [pick, setPick] = useState(false);
  const undone = m.undone || {};
  const all = m.changes as Json[];
  const allUndone = all.every((c) => undone[c.path]);
  const add = all.reduce((n, c) => n + (c.add || 0), 0), del = all.reduce((n, c) => n + (c.del || 0), 0);
  const undo = async (path?: string, redo = false, force = false): Promise<void> => {
    const j = await post('code/undo', { task: task.id, msg: m.id, path, redo, force });
    if (j.error) { A.toast(j.error); return; }
    const changed = Object.entries(j.results || {}).filter(([, r]: any) => r.changed).map(([p]) => p);
    const big = Object.entries(j.results || {}).filter(([, r]: any) => r.error === 'too-big').map(([p]) => p);
    if (big.length) A.toast(t(`${big.join('、')} 太大，没存下改之前的内容，撤销不了`, `${big.join(', ')} too big to undo`));
    if (changed.length && await ask(t(`${changed.join('、')} 在这一轮之后又被改过\n\n还要${redo ? '恢复' : '撤销'}吗？之后的那些改动会被覆盖。`, `${changed.join(', ')} changed after this turn\n\n${redo ? 'Redo' : 'Undo'} anyway? Later edits will be lost.`), { ok: redo ? t('恢复', 'Redo') : t('撤销', 'Undo'), tone: 'danger' })) {
      for (const p of changed) await undo(p, redo, true);
    }
  };
  const reviewers = mates.filter((x) => x.online && x.login !== 'no' && x.id !== m.from);
  return (
    <div className="chg">
      <div className="ch"><b>{t(`这一轮改了 ${all.length} 个文件`, `${all.length} files changed`)}</b><span className="a">+{add}</span><span className="d">−{del}</span><span className="sp" />
        <button className="lk" onClick={() => undo(undefined, allUndone)}><Icon id={allUndone ? 'p-redo' : 'p-undo'} />{allUndone ? t('恢复这一轮', 'Redo turn') : t('撤销这一轮', 'Undo turn')}</button>
      </div>
      {all.map((c) => (
        <div key={c.path} className={'fr' + (undone[c.path] ? ' gone' : '')}>
          <span className={'st st-' + c.status}>{c.status === 'added' ? t('新', 'A') : c.status === 'deleted' ? t('删', 'D') : t('改', 'M')}</span>
          <span className="fn" title={c.path}>{c.path}</span>
          {c.binary ? <span className="d">{t('二进制', 'binary')}</span> : <><span className="a">+{c.add}</span><span className="d">−{c.del}</span></>}
          {!c.binary && !c.untracked ? <button className="lk dif" onClick={() => A.openDiff(task.id, m.id, c.path)}>{t('看对比', 'Diff')}</button> : null}
          <button className="lk" onClick={() => undo(c.path, !!undone[c.path])}>{undone[c.path] ? t('恢复', 'Redo') : t('撤销', 'Undo')}</button>
        </div>
      ))}
      {m.changesPartial ? <div className="fr"><span className="d">{t('项目太大，只记了一部分文件（超过 2 MB 的和太多的文件撤销不了）', 'Project too big; some files are not tracked')}</span></div> : null}
      <div className="cf">
        <button className="btn" onClick={() => setPick((v) => !v)}><Icon id="p-search" />{t('审一下', 'Review')}</button>
        <small>{t('想审再点：找另一位队友看看这些改动（只看不改）', 'Ask another teammate to look over these changes')}</small>
      </div>
      {pick ? (
        <div className="revpick"><span>{t('请谁来审？', 'Who reviews?')}</span>
          {reviewers.length ? reviewers.map((r) => <button key={r.id} className="btn" onClick={async () => { setPick(false); const j = await post('code/review', { task: task.id, msg: m.id, reviewer: r.id }); if (j.error) A.toast(j.error); }}>{r.name}</button>) : <span className="muted">{t('没有别的搭子在线', 'No other teammate online')}</span>}
        </div>
      ) : null}
    </div>
  );
}

function ReviewResult({ m, task }: { m: Json; task: Json }) {
  const t = useT();
  const mates = useStore((s) => s.mates);
  const by = mates.find((x) => x.id === m.from);
  const target = task.messages.find((x: Json) => x.id === m.reviewOf);
  const doer = target && mates.find((x) => x.id === target.from);
  if (m.verdict === 'pass') return <div className="passrow"><MercCheck id={m.id} ts={m.endedAt || 0} />{t(`${by ? by.name : ''} 审过了：没问题`, `${by ? by.name : ''}: looks good`)}</div>;
  if (m.verdict !== 'fix') return null;
  return (
    <div className="rev">
      <div className="acts">
        <button className="btn pri" onClick={() => A.send(t(`请按 ${by ? by.name : '审查'} 的意见修改：\n\n${m.text}`, `Please fix per ${by ? by.name : 'the'} review:\n\n${m.text}`), doer ? doer.id : undefined)}>{t(`交给 ${doer ? doer.name : '搭子'} 按意见改`, `Have ${doer ? doer.name : 'it'} fix these`)}</button>
      </div>
    </div>
  );
}

// 搭子在等你：要运行一条命令（关掉了"放手干"），或者问你一句
function AskCard({ a }: { a: Json }) {
  const t = useT();
  const [text, setText] = useState('');
  if (a.kind === 'question') {
    return (
      <div className="askcard">
        <b>{t('搭子问你', 'Your teammate asks')}</b>
        <p>{a.detail}</p>
        <div className="askrow">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('打字回答…', 'Type your answer…')} aria-label={t('回答', 'Answer')} onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) A.answerAsk(a.id, true, text.trim()); }} />
          <button className="btn pri" disabled={!text.trim()} onClick={() => A.answerAsk(a.id, true, text.trim())}>{t('回答', 'Answer')}</button>
          <button className="btn" onClick={() => A.answerAsk(a.id, false)}>{t('你自己判断', 'You decide')}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="askcard">
      <b>{a.kind === 'command' ? t('搭子想运行这条命令', 'Your teammate wants to run') : t('搭子想用这个工具', 'Your teammate wants to use')}{a.cwd ? t(`（在 ${a.cwd} 里）`, ` (in ${a.cwd})`) : ''}</b>
      <pre>{a.detail}</pre>
      <div className="askrow">
        <button className="btn pri" onClick={() => A.answerAsk(a.id, true)}>{t('同意', 'Allow')}</button>
        <button className="btn" onClick={() => A.answerAsk(a.id, true, undefined, true)}>{t('这个任务里都同意', 'Allow all in this task')}</button>
        <button className="btn danger" onClick={() => A.answerAsk(a.id, false)}>{t('不行', 'Deny')}</button>
      </div>
    </div>
  );
}
