// 编辑器：VS Code 的编辑器核心 Monaco（MIT）。一个编辑器，每个打开的文件一个"模型"（切标签不丢光标和撤销记录）
// 对比：Monaco 自带的左右对比（改之前 / 改之后）
import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import { get } from '../api.ts';
import { S, useStore } from '../store.ts';
import { editText, saveFile } from './actions.ts';

(self as any).MonacoEnvironment = {
  getWorker(_: string, label: string) {
    if (label === 'json') return new JsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker();
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    return new EditorWorker();
  },
};

// 颜色跟着 HolaBot 走：背景就是面板的纸色，选中是浅蓝
function themeNow(): 'hola-dark' | 'hola-light' {
  const th = document.documentElement.dataset.theme;
  const dark = th ? th === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  return dark ? 'hola-dark' : 'hola-light';
}
let themed = false;
function defineThemes() {
  if (themed) return;
  themed = true;
  monaco.editor.defineTheme('hola-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.background': '#FFFFFF', 'editor.lineHighlightBackground': '#2563EB0A', 'editor.selectionBackground': '#2563EB2E', 'editorLineNumber.foreground': '#A3A9B3', 'editorGutter.background': '#FFFFFF', 'diffEditor.insertedLineBackground': '#16A34A14', 'diffEditor.removedLineBackground': '#D23B3214' } });
  monaco.editor.defineTheme('hola-dark', { base: 'vs-dark', inherit: true, rules: [], colors: { 'editor.background': '#18191C', 'editor.lineHighlightBackground': '#60A5FA12', 'editor.selectionBackground': '#3B82F655', 'editorLineNumber.foreground': '#5C6169', 'editorGutter.background': '#18191C', 'diffEditor.insertedLineBackground': '#4ADE801A', 'diffEditor.removedLineBackground': '#FF6A5E1A' } });
  const apply = () => monaco.editor.setTheme(themeNow());
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

const OPTS: monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true, fontFamily: '"Cascadia Mono", Consolas, "JetBrains Mono", Menlo, monospace', fontSize: 13.5, lineHeight: 21,
  minimap: { enabled: true, scale: 1, renderCharacters: false }, scrollBeyondLastLine: false, smoothScrolling: true, padding: { top: 6 },
  renderLineHighlight: 'all', roundedSelection: true, tabSize: 2, unicodeHighlight: { ambiguousCharacters: false },
};

const models = new Map<string, monaco.editor.ITextModel>();
function modelFor(project: string, path: string, text: string) {
  const uri = monaco.Uri.parse(`file:///${project}/${path.split('/').map(encodeURIComponent).join('/')}`);
  let m = monaco.editor.getModel(uri);
  if (!m) { m = monaco.editor.createModel(text, undefined, uri); models.set(path, m); }
  else if (m.getValue() !== text) m.setValue(text);
  return m;
}
// 关掉的标签：把模型也丢掉，省内存
export function dropModels(keep: string[]) {
  for (const [p, m] of models) if (!keep.includes(p)) { m.dispose(); models.delete(p); }
}

export function Editor({ path }: { path: string }) {
  const host = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const project = useStore((s) => s.projectId);
  const file = useStore((s) => s.files[path]);
  useEffect(() => {
    defineThemes();
    const e = monaco.editor.create(host.current!, { ...OPTS, theme: themeNow() });
    ed.current = e;
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => { const p = (e as any).__path; if (p) saveFile(p); });
    e.onDidChangeModelContent(() => { const p = (e as any).__path; if (p) editText(p, e.getValue()); });
    return () => e.dispose();
  }, []);
  // 换文件 / 磁盘上的内容变了：切模型；用户自己在打的字不会被覆盖（只有没改过的文件才会被刷新进来）
  useEffect(() => {
    const e = ed.current;
    if (!e || !file || file.binary || file.tooBig || file.error) return;
    const m = modelFor(project, path, file.text);
    (e as any).__path = null;
    if (e.getModel() !== m) e.setModel(m);
    if (m.getValue() !== file.text) m.setValue(file.text);
    (e as any).__path = path;
  }, [path, file && file.text, file && file.hash]);
  return <div className="monaco-host" ref={host} />;
}

// 这一轮改了什么：左边改之前，右边改之后
export function DiffView({ task, msg, path }: { task: string; msg: string; path: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    defineThemes();
    const d = monaco.editor.createDiffEditor(host.current!, { ...OPTS, readOnly: true, originalEditable: false, renderSideBySide: host.current!.clientWidth > 560, minimap: { enabled: false }, theme: themeNow(), renderOverviewRuler: true });
    let alive = true;
    const q = `task=${encodeURIComponent(task)}&msg=${encodeURIComponent(msg)}&path=${encodeURIComponent(path)}`;
    Promise.all([get('code/blob?' + q + '&side=before'), get('code/blob?' + q + '&side=after')]).then(([a, b]) => {
      if (!alive) return;
      const lang = langOf(path);
      const o = monaco.editor.createModel(a.text || '', lang);
      const m = monaco.editor.createModel(b.text || '', lang);
      d.setModel({ original: o, modified: m });
      d.onDidDispose(() => { o.dispose(); m.dispose(); });
    });
    return () => { alive = false; d.dispose(); };
  }, [task, msg, path]);
  return <div className="monaco-host" ref={host} />;
}

function langOf(path: string): string | undefined {
  const name = path.split('/').pop() || '';
  const ext = name.includes('.') ? '.' + name.split('.').pop()!.toLowerCase() : '';
  const hit = monaco.languages.getLanguages().find((l) => (l.extensions || []).includes(ext) || (l.filenames || []).includes(name));
  return hit ? hit.id : undefined;
}

export const fileModelsOpen =() => S().tabs.filter((x) => x.kind === 'file').map((x) => x.path);
