// 终端：显示用 xterm.js（VS Code 的终端同款）。完整终端（外壳带的 node-pty）每个按键直接送过去；
// 简化终端（没有外壳 / 旧外壳）由这里自己处理一行里的输入、退格，回车时整行送去运行
import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { get, post, onEvent } from '../api.ts';
import { useStore, useT, S } from '../store.ts';
import { openPreview, localUrl } from './actions.ts';

// 终端里出现的网址：本机的在旁边预览，外面的用浏览器打开
const URL_RE = /https?:\/\/[^\s'"<>`]+/g;
const LOCAL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?[^\s'"<>`]*/;
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
import { Icon } from '../ui/merc.tsx';

type TermInfo = { id: string; title: string; mode: 'pty' | 'line'; alive: boolean };

function colors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string) => cs.getPropertyValue(k).trim();
  const dark = (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  return { background: dark ? '#1C1D20' : '#F6F7F8', foreground: v('--ink') || (dark ? '#ECEDEF' : '#16181C'), cursor: v('--ink2') || '#4B5563', selectionBackground: dark ? '#3B82F655' : '#2563EB33' };
}

function TermView({ info, visible }: { info: TermInfo; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const xt = useRef<XTerm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  useEffect(() => {
    const x = new XTerm({ fontFamily: '"Cascadia Mono", Consolas, "JetBrains Mono", monospace', fontSize: 13, lineHeight: 1.2, cursorBlink: true, theme: colors(), allowProposedApi: true, scrollback: 5000, convertEol: false });
    const f = new FitAddon();
    x.loadAddon(f);
    x.open(host.current!);
    x.registerLinkProvider({
      provideLinks(y, cb) {
        const line = x.buffer.active.getLine(y - 1);
        const text = line ? line.translateToString(true) : '';
        const links: any[] = [];
        for (const m of text.matchAll(URL_RE)) {
          const raw = m[0].replace(/[)\].,;]+$/, '');
          const at = m.index || 0;
          links.push({ text: raw, range: { start: { x: at + 1, y }, end: { x: at + raw.length, y } }, decorations: { underline: true, pointerCursor: true },
            activate: () => (localUrl(raw) ? openPreview(raw) : window.open(raw, '_blank', 'noreferrer')) });
        }
        cb(links.length ? links : undefined);
      },
    });
    xt.current = x; fit.current = f;
    try { f.fit(); } catch (_) {}
    get('code/term/buffer?id=' + encodeURIComponent(info.id)).then((j) => { if (j.data) x.write(j.data); });
    let line = '';
    let pend = '', timer: any = null;
    const flush = () => { timer = null; const d = pend; pend = ''; if (d) post('code/term/write', { id: info.id, data: d }); };
    x.onData((d) => {
      if (info.mode === 'pty') { pend += d; if (!timer) timer = setTimeout(flush, 8); return; }
      // 简化终端：自己回显
      for (const ch of d) {
        if (ch === '\r') { x.write('\r\n'); post('code/term/write', { id: info.id, data: line + '\r' }); line = ''; }
        else if (ch === '\x7f' || ch === '\b') { if (line) { line = line.slice(0, -1); x.write('\b \b'); } }
        else if (ch === '\x03') { line = ''; post('code/term/write', { id: info.id, data: '\x03' }); }
        else if (ch >= ' ' || ch === '\t') { line += ch; x.write(ch); }
      }
    });
    const off = onEvent((ev) => {
      if (ev.type === 'term' && ev.id === info.id) { x.write(ev.data); const m = stripAnsi(String(ev.data)).match(LOCAL_RE); if (m && localUrl(m[0])) S().set({ lastLocalUrl: localUrl(m[0]) }); }
      if (ev.type === 'termExit' && ev.id === info.id) x.write('\r\n\x1b[90m（终端已结束）\x1b[0m\r\n');
    });
    const ro = new ResizeObserver(() => { try { f.fit(); post('code/term/resize', { id: info.id, cols: x.cols, rows: x.rows }); } catch (_) {} });
    ro.observe(host.current!);
    const theme = () => { x.options.theme = colors(); };
    const mo = new MutationObserver(theme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { off(); ro.disconnect(); mo.disconnect(); x.dispose(); };
  }, [info.id]);
  useEffect(() => { if (visible) setTimeout(() => { try { fit.current!.fit(); xt.current!.focus(); } catch (_) {} }, 30); }, [visible]);
  return <div className="xt" ref={host} hidden={!visible} />;
}

export function TerminalPanel() {
  const project = useStore((s) => s.projectId);
  const mode = useStore((s) => s.termMode);
  const t = useT();
  const seen = useStore((s) => s.lastLocalUrl);
  const [terms, setTerms] = useState<TermInfo[]>([]);
  const [cur, setCur] = useState('');
  const load = async () => {
    const j = await get('code/term/list?project=' + encodeURIComponent(project));
    let list: TermInfo[] = j.terms || [];
    if (!list.length) { const n = await post('code/term/open', { project, cols: 100, rows: 12 }); if (n.id) list = [n as any]; }
    setTerms(list);
    setCur((c) => (list.some((x) => x.id === c) ? c : list[0] ? list[0].id : ''));
  };
  useEffect(() => { if (project) load(); }, [project]);
  const add = async () => { const n = await post('code/term/open', { project, cols: 100, rows: 12 }); if (n.id) { setTerms((l) => [...l, n as any]); setCur(n.id); } };
  const close = async (id: string) => { await post('code/term/kill', { id }); const rest = terms.filter((x) => x.id !== id); setTerms(rest); if (cur === id) setCur(rest[0] ? rest[0].id : ''); };
  return (
    <div className="term">
      <div className="ttabs">
        {terms.map((x, i) => (
          <button key={x.id} type="button" className={'etab' + (cur === x.id ? ' on' : '')} onClick={() => setCur(x.id)}>
            <Icon id="p-term" />{t('终端', 'Terminal')} {i + 1}
            <span className="tx" role="button" tabIndex={0} aria-label={t('关掉这个终端', 'Close terminal')} onClick={(e) => { e.stopPropagation(); close(x.id); }}>×</span>
          </button>
        ))}
        <button className="ibtn" style={{ width: 28, height: 28 }} title={t('新终端', 'New terminal')} aria-label={t('新终端', 'New terminal')} onClick={add}><Icon id="i-plus" style={{ width: 15, height: 15 }} /></button>
        {seen ? <button className="btn small pv" onClick={() => openPreview(seen)} title={seen}><Icon id="p-globe" />{t('预览 ', 'Preview ')}{seen.replace(/^https?:\/\//, '').replace(/\/$/, '')}</button> : null}
        <span className="hint">{mode === 'pty' ? t('终端和搭子用的是同一个项目文件夹', 'Same folder as your teammate') : t('简化终端：装一次新版安装包就有完整终端', 'Simple terminal; install the latest HolaBot for the full one')}</span>
      </div>
      <div className="tout">{terms.map((x) => <TermView key={x.id} info={x} visible={x.id === cur} />)}</div>
    </div>
  );
}
