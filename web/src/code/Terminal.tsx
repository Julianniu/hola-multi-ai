// 终端：显示用 xterm.js（VS Code 的终端同款）。完整终端（外壳带的 node-pty）每个按键直接送过去；
// 简化终端（没有外壳 / 旧外壳）由这里自己处理一行里的输入、退格，回车时整行送去运行
import { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { get, post, onEvent } from '../api.ts';
import { S } from '../store.ts';
import { openPreview, localUrl } from './actions.ts';

// 终端里出现的网址：本机的在旁边预览，外面的用浏览器打开
const URL_RE = /https?:\/\/[^\s'"<>`]+/g;
const LOCAL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?[^\s'"<>`]*/;
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

export type TermInfo = { id: string; mode: 'pty' | 'line' };

function colors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string) => cs.getPropertyValue(k).trim();
  const dark = (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  return { background: dark ? '#1C1D20' : '#F6F7F8', foreground: v('--ink') || (dark ? '#ECEDEF' : '#16181C'), cursor: v('--ink2') || '#4B5563', selectionBackground: dark ? '#3B82F655' : '#2563EB33' };
}

// 一个终端（一个标签）。放在哪一格都行：底栏、或者上面的某一栏
export function TermView({ info, visible, grab }: { info: TermInfo; visible: boolean; grab?: boolean }) {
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
  // 翻到面上时重新量一下大小；刚打开页面那一下不抢输入焦点（之后翻过来、点过来才给）
  const first = useRef(true);
  useEffect(() => { const g = !first.current || !!grab; first.current = false; if (visible) setTimeout(() => { try { fit.current!.fit(); if (g) xt.current!.focus(); } catch (_) {} }, 30); }, [visible]);
  return <div className="xt" ref={host} hidden={!visible} />;
}
