// Shared by both chat clients. Drafts stay in this window and are scoped to the conversation.
'use strict';
window.createHolaMemoryPanel = function ({ current, api, $, t, confirmReload }) {
  const drafts = new Map();
  let active = null, baseline = '', revision = null, loadKey = 0, contextKey = 0, saving = false;
  const input = $('#memText'), saved = $('#memSaved'), button = $('#memSave');
  let incoming = null;
  function conflict(doc) {
    incoming = doc;
    $('#memConflict').hidden = !doc;
    $('#memConflict').open = !!doc;
    $('#memIncoming').textContent = doc ? doc.memory : '';
  }
  const status = (msg) => { saved.textContent = msg ? t(msg) : ''; };
  const inView = id => id === current() && id === active;
  const dirty = () => !!active && drafts.has(active);
  function mount(c) {
    if (!c || current() !== c.id) return;
    active = c.id;
    const draft = drafts.get(active);
    baseline = draft ? draft.base : c.memory || '';
    revision = draft ? draft.revision : c.memoryRevision;
    input.value = draft ? draft.text : baseline;
    input.disabled = !!c.memoryUnavailable && !draft;
    button.disabled = c.memoryUnavailable || revision == null;
    conflict(draft && c.memoryRevision && draft.revision !== c.memoryRevision ? c : null);
    status(c.memoryUnavailable ? '记忆文件暂时无法读取' : draft && revision !== c.memoryRevision ? '记忆已更新，草稿已保留。请核对两个版本。' : draft ? '草稿未保存' : c.memoryImport === 'ambiguous' ? '无法确认旧记忆文件的归属或版本，原件保留在原处，请核对后手动合并。' : '');
  }
  input.addEventListener('input', () => {
    if (!inView(active)) return;
    if (input.value === baseline) drafts.delete(active);
    else drafts.set(active, { base: baseline, revision, text: input.value });
    status(dirty() ? '草稿未保存' : '');
  });
  async function load(reload = false) {
    const id = current(), token = ++loadKey, draft = drafts.get(id);
    if (!id || (reload && draft && !await confirmReload())) return null;
    if (token !== loadKey || id !== current()) return null;
    if (active !== id) { active = id; revision = null; baseline = ''; input.value = ''; button.disabled = true; input.disabled = true; }
    try {
      const res = await fetch('/api/conv/' + encodeURIComponent(id));
      if (!res.ok) throw Error();
      const c = await res.json();
      if (token !== loadKey || !inView(id)) return null;
      if (reload && draft === drafts.get(id) && !c.memoryUnavailable) drafts.delete(id);
      mount(c);
      return c;
    } catch (_) { if (token === loadKey && inView(id)) status('记忆文件暂时无法读取'); return null; }
  }
  function event(ev) {
    if (!inView(ev.conv)) return;
    if (dirty()) {
      if (ev.memoryRevision !== revision) { conflict(ev); status('记忆已更新，草稿已保留。请核对两个版本。'); }
      return;
    }
    mount({ id: ev.conv, memory: ev.memory, memoryRevision: ev.memoryRevision });
    status('队友刚更新了记忆');
  }
  async function save() {
    if (saving || !inView(active) || revision == null) return;
    const id = active, text = input.value, expectedRevision = revision;
    // Preserve even an unchanged editor value if another writer wins while this request is in flight.
    if (!drafts.has(id)) drafts.set(id, { base: baseline, text, revision });
    saving = true;
    try {
      const res = await api('memory', { conv: id, text, expectedRevision });
      if (res.code === 'memory_conflict' || res.error || !res.memoryRevision) {
        if (inView(id) && res.code === 'memory_conflict') conflict(res);
        if (inView(id)) status(res.code === 'memory_conflict' ? '记忆已更新，草稿已保留。请核对两个版本。' : '保存失败，草稿已保留');
        return;
      }
      const d = drafts.get(id);
      if (!d || d.text === text) drafts.delete(id);
      else drafts.set(id, { ...d, base: text, revision: res.memoryRevision });
      if (inView(id)) { mount({ id, memory: text, memoryRevision: res.memoryRevision }); status(dirty() ? '草稿未保存' : '已保存'); }
    } catch (_) { if (inView(id)) status('保存失败，草稿已保留'); }
    finally { saving = false; }
  }
  async function showContext() {
    const box = $('#taskContextList'), id = current(), token = ++contextKey;
    if (!box) return;
    box.replaceChildren();
    if (!id || !$('#taskContext').open) return;
    box.textContent = t('正在读取…');
    try {
      const r = await fetch('/api/conv/' + encodeURIComponent(id) + '/context');
      if (!r.ok) throw Error();
      const view = await r.json();
      if (token !== contextKey || id !== current()) return;
      box.replaceChildren();
      const add = (label, value, source) => {
        if (!value) return;
        const el = document.createElement('p'), name = document.createElement('b'), raw = document.createElement('span');
        name.textContent = t(label) + ' · '; raw.dataset.raw = ''; raw.textContent = String(value);
        el.append(name, raw);
        if (source) { const ref = document.createElement('small'); ref.dataset.raw = ''; ref.textContent = ' #' + source; el.append(ref); }
        box.append(el);
      };
      if (view.goal) add('原要求', view.goal.text, view.goal.source);
      for (const it of view.instructions || []) add('补充要求', it.text, it.source);
      for (const it of view.decisions || []) add('用户决定', it.text, it.source);
      for (const it of view.progress || []) add('队友记录', it.text, it.source);
      for (const it of view.steps || []) add('任务步骤', it.title || it.text, it.source);
      for (const it of view.files || []) add('文件', it.path + ' · ' + t(({available:'可用', missing:'找不到文件', changed:'文件已变更', unverified:'未核对'})[it.status] || '未核对'), it.source);
      if (Object.values(view.omitted || {}).some(n => n > 0)) add('提示', t('此处仅列出部分记录，完整原文在对话中'));
      if (view.recall?.turn) {
        const title = document.createElement('h4'); title.textContent = t('上一轮附带的历史片段'); box.append(title);
        for (const f of view.recall.fragments || []) add('历史原文', f.text, f.source);
        if (view.recall.unavailable) add('提示', t('部分历史来源无法核对，已隐藏'));
        else if (!view.recall.fragments?.length) add('提示', t('这一轮没有可核验的历史片段'));
      }
      if (!box.childElementCount) box.textContent = t('当前还没有可交接的任务记录');
    } catch (_) { if (token === contextKey && id === current()) box.textContent = t('暂时无法读取任务依据'); }
  }
  $('#taskContext').addEventListener('toggle', showContext);
  $('#memMerge').onclick = () => {
    if (!incoming || !inView(active) || saving) return;
    revision = incoming.memoryRevision; baseline = incoming.memory;
    drafts.set(active, { revision, base: baseline, text: input.value });
    conflict(null); return save();
  };
  button.onclick = save;
  $('#memReload').onclick = () => load(true);
  return { mount, load, event, showContext, dirty };
};
