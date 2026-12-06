// Hola 6.0 · AGY 风格居中项目创建/编辑弹窗（支持命名、可选绑定本地文件夹、项目说明）
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { post, type Json } from '../api.ts';
import { ask } from '../ui/ask.ts';
import { tz } from './i18n.ts';
import { toast } from './util.ts';

export type ProjectModalReq = {
  proj?: Json | null;
  moveConv?: string | null;
};

function baseName(p: string): string {
  const s = String(p || '').trim().replace(/[\\/]+$/, '');
  const parts = s.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

export function ProjectModal({ req, close, onSaved }: {
  req: ProjectModalReq;
  close: () => void;
  onSaved?: (id: string, isNew: boolean) => void;
}) {
  const editing = req.proj || null;
  const [name, setName] = useState(() => (editing ? String(editing.name || '') : ''));
  const [folder, setFolder] = useState(() => (editing ? String(editing.folder || '') : ''));
  const [manualDir, setManualDir] = useState(false);
  const [brief, setBrief] = useState(() => (editing ? String(editing.brief || '') : ''));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => nameRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  const pickFolder = async () => {
    setErr('');
    const picker = (window as any).holaDesktop?.pickFolder;
    if (picker) {
      const picked = await picker(folder || '');
      if (picked) {
        setFolder(picked);
        if (!name.trim()) {
          const bn = baseName(picked);
          if (bn) setName(bn.slice(0, 40));
        }
      }
      return;
    }
    setManualDir(true);
  };

  const save = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setErr(tz('请填写项目名称'));
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await post('projects/save', {
        project: {
          id: editing ? editing.id : undefined,
          name: cleanName,
          folder: folder.trim(),
          brief: brief.trim(),
        },
      });
      if (res.error) {
        setErr(String(res.error));
        return;
      }
      if (req.moveConv && res.id) {
        await post('conv/project', { conv: req.moveConv, project: res.id });
      }
      toast(tz(editing ? '项目已保存' : '项目已创建'));
      const savedId = String(res.id || (editing && editing.id) || '');
      close();
      if (savedId && onSaved) onSaved(savedId, !editing);
    } catch (e: any) {
      setErr(String((e && e.message) || e || tz('保存失败')));
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    if (!editing) return;
    const ok = await ask(
      tz(`删除项目「${editing.name}」？\n\n项目里的任务不会被删除，会移回「新建」里。`),
      { ok: tz('删除'), tone: 'danger' },
    );
    if (!ok) return;
    setBusy(true);
    try {
      await post('projects/delete', { id: editing.id });
      toast(tz('已删除'));
      close();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      id="projModal"
      className="prism-scrim open"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pmTitle"
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <div
        className="prism-proj-box prism-rim"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.target as Element).tagName === 'INPUT' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
        }}
      >
        <div className="prism-proj-head">
          <h3 id="pmTitle">{tz(editing ? '编辑项目' : '新建项目')}</h3>
          <button type="button" className="prism-isl-ibtn" id="pmClose" aria-label={tz('关闭')} onClick={close}>
            <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>

        <div className="prism-proj-field">
          <label htmlFor="pmName">{tz('项目名称')}</label>
          <input
            ref={nameRef}
            id="pmName"
            type="text"
            maxLength={40}
            autoComplete="off"
            value={name}
            placeholder={tz('例如：双十二推广、官网改版…')}
            onChange={(e) => { setName(e.target.value); if (err) setErr(''); }}
          />
        </div>

        <div className="prism-proj-field">
          <label>{tz('本地文件夹（可选）')}</label>
          {folder ? (
            <div className="prism-proj-dir">
              <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-folder" /></svg>
              <span className="path" data-raw title={folder}>{folder}</span>
              <button type="button" className="link" onClick={pickFolder}>{tz('更换')}</button>
              <button type="button" className="clear" aria-label={tz('清除')} title={tz('清除')} onClick={() => { setFolder(''); setManualDir(false); }}>
                <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </div>
          ) : manualDir ? (
            <div className="prism-proj-dirin">
              <input
                id="pmFolderInput"
                type="text"
                autoComplete="off"
                value={folder}
                placeholder={tz('输入本地文件夹路径…')}
                onChange={(e) => setFolder(e.target.value)}
              />
              <button type="button" className="btn small" onClick={() => setManualDir(false)}>{tz('取消')}</button>
            </div>
          ) : (
            <button type="button" className="prism-proj-adddir" id="pmPickFolder" onClick={pickFolder}>
              <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-plus" /></svg>
              <span>{tz('选择本地文件夹')}</span>
            </button>
          )}
        </div>

        <div className="prism-proj-field">
          <label htmlFor="pmBrief">{tz('项目背景说明（可选）')}</label>
          <textarea
            id="pmBrief"
            rows={2}
            maxLength={3000}
            value={brief}
            placeholder={tz('目标、背景、时间节点、预算、要求……')}
            onChange={(e) => setBrief(e.target.value)}
          />
        </div>

        {err ? <div className="prism-proj-err" id="pmErr" role="alert">{err}</div> : null}

        <div className="prism-proj-foot">
          {editing ? (
            <button type="button" className="btn danger small" id="pmDelete" disabled={busy} onClick={del}>
              {tz('删除项目')}
            </button>
          ) : <span />}
          <div className="prism-proj-acts">
            <button type="button" className="btn small" id="pmCancel" disabled={busy} onClick={close}>
              {tz('取消')}
            </button>
            <button type="button" className="btn pri small" id="pmSave" disabled={busy} onClick={save}>
              {tz(editing ? '保存' : '创建项目')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
