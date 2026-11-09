// 技能库 → 导入（2026-11-09，种子用户："电脑上已装的 skill 能直接导进 Hola 吗""有些 skill 带脚本文件和工具"）。
// 一个窗口：列出电脑上 Claude Code / Codex / CodeBuddy… 已装的技能（勾选，整个文件夹连脚本一起复制），
// 也能选一个技能文件夹，或者老办法选 .md / .zip 文件。后端：GET /api/skills/local，POST /api/skills/import-dir。
import { tz, translateIn } from './i18n.ts';
import { esc } from './util.ts';
import { ask } from '../ui/ask.ts';

type Item = { dir: string; from: string; name: string; description: string; files: number; have: boolean };
type Opts = { toast: (s: string) => void; pickFile: () => void };

const HTML = `<div class="dlg">
  <h3>导入技能</h3>
  <div class="skiurl"><input id="skiUrl" type="url" placeholder="粘贴 GitHub / Hugging Face 上技能的链接" spellcheck="false" autocomplete="off"><button class="btn" id="skiUrlGo" type="button">获取</button></div>
  <div class="scrollable"><div id="skiList" class="skilist"></div></div>
  <div class="testres" id="skiRes"></div>
  <div class="dfoot"><div class="left"><button class="btn pri" id="skiGo" disabled>导入选中的</button><button class="btn" id="skiDir">选择文件夹…</button><button class="btn" id="skiFile">选择文件（.md / .zip）</button></div><button class="btn" id="skiClose">取消</button></div>
</div>`;

async function post(path: string, body: any) {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

export function openSkillImport(o: Opts) {
  let dlg = document.getElementById('skImportDlg') as HTMLDialogElement | null;
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'skImportDlg';
    (document.getElementById('chatOverlays') || document.body).appendChild(dlg);
  }
  const d = dlg;
  d.innerHTML = HTML;
  translateIn(d);
  const q = <T extends HTMLElement = HTMLElement>(s: string) => d.querySelector(s) as T;
  const list = q('#skiList'), res = q('#skiRes'), go = q<HTMLButtonElement>('#skiGo');
  // 列表 = 链接里下载到的技能（5.3.0，在上面、默认勾上）+ 电脑上已装的技能
  let items: Item[] = [], local: Item[] = [], linked: Item[] = [];
  const picked = () => [...list.querySelectorAll<HTMLInputElement>('input[data-i]')].filter((x) => x.checked).map((x) => items[+x.dataset.i!]);
  const sync = () => { const n = picked().length; go.disabled = !n; go.textContent = n ? tz('导入选中的') + ` (${n})` : tz('导入选中的'); };
  const say = (s: string, bad?: boolean) => { res.textContent = s; res.className = 'testres' + (bad ? ' bad' : s ? ' ok' : ''); };

  // 导入结果：全成功就关窗口；有失败的留在窗口里说清楚哪个、为什么
  const finish = (r: any) => {
    const ok = r.imported || [], bad = r.failed || [];
    if (ok.length && !bad.length) { d.close(); o.toast(tz('已导入技能') + (ok.length > 1 ? ` × ${ok.length}` : '')); return; }
    const lines = bad.map((x: any) => `· ${x.dir.split(/[\\/]/).pop()}：${x.error}`);
    say((ok.length ? tz('已导入技能') + ` × ${ok.length}\n` : '') + tz('没导进来的：') + '\n' + lines.join('\n'), true);
    if (ok.length) load();
  };
  const importDirs = async (dirs: string[], from: string) => {
    go.disabled = true; say(tz('正在导入…'));
    try { finish(await post('skills/import-dir', { dirs, from })); } catch (e: any) { say(tz('导入失败：') + e.message, true); }
    finally { sync(); }
  };

  async function load() {
    list.innerHTML = `<div class="skinone">${esc(tz('正在找电脑上已装的技能…'))}</div>`;
    let j: any;
    try { j = await (await fetch('/api/skills/local')).json(); } catch (e: any) { j = { items: [], error: String((e && e.message) || e) }; }
    local = j.items || [];
    render(j.error);
  }
  function render(err?: string) {
    items = [...linked, ...local];
    if (!items.length) {
      list.innerHTML = `<div class="skinone"><b>${esc(tz('电脑上没找到已装的技能'))}</b><br>${esc(tz('找过 Claude Code、Codex、CodeBuddy、Gemini、Cursor 放技能的文件夹。也可以选一个技能文件夹，或者 .md / .zip 文件。'))}${err ? `<br><small data-raw>${esc(err)}</small>` : ''}</div>`;
      sync();
      return;
    }
    const groups = new Map<string, number[]>();
    items.forEach((x, i) => { const k = x.from; if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(i); });
    list.innerHTML = [...groups].map(([from, idx]) => `<div class="skigrp" data-raw>${esc(from)}</div>` + idx.map((i) => {
      const x = items[i];
      const meta = [x.files ? tz(`附带 ${x.files} 个文件`) : tz('只有 SKILL.md'), x.have ? tz('技能库里已有同名的，导入会换成这一份') : ''].filter(Boolean).join(' · ');
      const on = i < linked.length || (!linked.length && !x.have);
      return `<label class="skirow" title="${esc(x.dir)}"><input type="checkbox" data-i="${i}"${on ? ' checked' : ''}><div class="info"><b data-raw>${esc(x.name)}</b>${x.description ? `<p data-raw>${esc(x.description)}</p>` : ''}<small>${esc(meta)}</small></div></label>`;
    }).join('')).join('');
    list.querySelectorAll('input[data-i]').forEach((x) => x.addEventListener('change', sync));
    sync();
  }

  go.onclick = async () => {
    const sel = picked();
    if (!sel.length) return;
    // 来源分开导，技能库里能看到"导入 · Claude Code"
    const byFrom = new Map<string, string[]>();
    for (const x of sel) { if (!byFrom.has(x.from)) byFrom.set(x.from, []); byFrom.get(x.from)!.push(x.dir); }
    go.disabled = true; say(tz('正在导入…'));
    const all: any = { imported: [], failed: [] };
    try {
      for (const [from, dirs] of byFrom) { const r = await post('skills/import-dir', { dirs, from }); all.imported.push(...(r.imported || [])); all.failed.push(...(r.failed || [])); }
      finish(all);
    } catch (e: any) { say(tz('导入失败：') + e.message, true); }
    finally { sync(); }
  };
  // 5.3.0 粘贴链接：后台下载到临时文件夹，列出里面的技能（默认都勾上），再点"导入选中的"
  const urlIn = q<HTMLInputElement>('#skiUrl'), urlGo = q<HTMLButtonElement>('#skiUrlGo');
  const fetchUrl = async () => {
    const url = urlIn.value.trim();
    if (!url) { urlIn.focus(); return; }
    urlGo.disabled = true; urlIn.disabled = true; say(tz('正在下载…'));
    try {
      const r = await post('skills/fetch-url', { url });
      linked = r.items || [];
      say(tz('找到技能') + ` × ${linked.length}`);
      render();
      list.scrollTop = 0;
    } catch (e: any) { say(tz('下载失败：') + e.message, true); }
    finally { urlGo.disabled = false; urlIn.disabled = false; }
  };
  urlGo.onclick = fetchUrl;
  urlIn.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); fetchUrl(); } };
  q('#skiDir').onclick = async () => {
    const pick = (window as any).holaDesktop && (window as any).holaDesktop.pickFolder;
    let p: any = pick ? await pick('') : await ask(tz('技能文件夹的完整路径（里面有 SKILL.md；也可以是装着好几个技能的文件夹）'), { ok: tz('导入'), input: '', placeholder: 'C:\\Users\\…\\skills\\my-skill' });
    p = typeof p === 'string' ? p.trim().replace(/^"|"$/g, '') : '';
    if (p) importDirs([p], '');
  };
  q('#skiFile').onclick = () => { d.close(); o.pickFile(); };
  q('#skiClose').onclick = () => d.close();
  say('');
  if (!d.open) d.showModal();
  load();
}
