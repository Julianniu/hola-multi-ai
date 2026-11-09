// Hola · 技能库：所有对话、所有队友共用的技能（读写、导入、给队友看的索引）
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const office = require('../office');
const { DATA_DIR, T, broadcast, wick } = require('./core');
const { convDir, safeJoin } = require('./convs');
const { canAct } = require('./tools');

// ---------------------------------------------------------------- 技能库（所有对话、所有队友共用）
// 每个技能是 data/skills/<id>/SKILL.md（和 Claude Skills 一样的格式：开头 name / description，后面是做法），
// 同一文件夹里还可以放模板、脚本等文件。队友干活前会看技能索引，用到时读 SKILL.md。

const SKILLS_DIR = path.join(DATA_DIR, 'skills');
const SKILLS_META = path.join(DATA_DIR, 'skills-meta.json');
let skillMeta = {};
try { skillMeta = JSON.parse(fs.readFileSync(SKILLS_META, 'utf8')); } catch (_) {}
function saveSkillMeta() { fs.writeFileSync(SKILLS_META, JSON.stringify(skillMeta, null, 2)); }

function parseSkill(text) {
  text = String(text || '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const out = { name: '', description: '', body: fm ? fm[2] : text };
  if (fm) {
    let key = null;
    for (const line of fm[1].split('\n')) {
      const kv = line.match(/^([A-Za-z_-]+)\s*:\s*(.*)$/);
      if (kv) { key = kv[1].toLowerCase(); const v = kv[2].trim().replace(/^["']|["']$/g, ''); if (key === 'name') out.name = v; else if (key === 'description') out.description = v === '|' || v === '>' ? '' : v; }
      else if (key === 'description' && line.trim()) out.description += (out.description ? ' ' : '') + line.trim();
    }
  }
  if (!out.name) { const h = out.body.match(/^#\s+(.+)$/m); if (h) out.name = h[1].trim(); }
  out.body = out.body.trim();
  return out;
}
const yamlStr = (s) => (/^[\w一-鿿][^:#\n]*$/.test(s) && !/\s$/.test(s) ? s : JSON.stringify(s));
function skillText(sk) { return `---\nname: ${yamlStr(sk.name)}\ndescription: ${yamlStr(sk.description.replace(/\s*\n\s*/g, ' '))}\n---\n\n${sk.body.trim()}\n`; }

function skillSlug(name) {
  const base = String(name).toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'skill';
  let id = base, n = 2;
  while (fs.existsSync(path.join(SKILLS_DIR, id))) id = `${base}-${n++}`;
  return id;
}
function skillFiles(dir) {
  const out = [];
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else if (r !== 'SKILL.md') out.push(r); } };
  try { walk(dir, ''); } catch (_) {}
  return out.slice(0, 50);
}
function listSkills() {
  let dirs = [];
  try { dirs = fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name); } catch (_) {}
  return dirs.map((id) => {
    const f = path.join(SKILLS_DIR, id, 'SKILL.md');
    let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch (_) { return null; }
    const sk = parseSkill(txt);
    const meta = skillMeta[id] || {};
    return { id, name: sk.name || id, description: sk.description, body: sk.body, enabled: meta.enabled !== false, uses: meta.uses || 0, lastUsed: meta.lastUsed || 0, source: meta.source || '', from: meta.from || '', fromConv: meta.fromConv || '', updatedAt: fs.statSync(f).mtimeMs, files: skillFiles(path.join(SKILLS_DIR, id)) };
  }).filter(Boolean).sort((a, b) => (b.lastUsed || b.updatedAt) - (a.lastUsed || a.updatedAt));
}
function broadcastSkills() { broadcast({ type: 'skills', skills: listSkills() }); }

function writeSkill(sk, meta = {}) {
  const name = String(sk.name || '').trim().slice(0, 60);
  if (!name) throw new Error(T('请填写技能名称', 'Please enter a skill name'));
  const description = String(sk.description || '').trim().slice(0, 600);
  const body = String(sk.body || '').trim().slice(0, 60000);
  if (!body) throw new Error(T('请填写技能的具体做法', 'Please write the instructions'));
  fs.mkdirSync(SKILLS_DIR, { recursive: true });
  let id = sk.id && /^[\w一-鿿.-]+$/.test(sk.id) && fs.existsSync(path.join(SKILLS_DIR, sk.id)) ? sk.id : null;
  if (!id) { const same = listSkills().find((x) => x.name.toLowerCase() === name.toLowerCase()); id = same ? same.id : skillSlug(name); }
  const dir = path.join(SKILLS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'SKILL.md');
  try {
    const old = fs.readFileSync(file, 'utf8');
    const hist = path.join(SKILLS_DIR, '.history', id);
    fs.mkdirSync(hist, { recursive: true });
    fs.writeFileSync(path.join(hist, `${new Date().toISOString().replace(/[:.]/g, '-')}.md`), old);
  } catch (_) {}
  fs.writeFileSync(file, skillText({ name, description, body }));
  skillMeta[id] = { ...(skillMeta[id] || {}), ...meta };
  if (typeof sk.enabled === 'boolean') skillMeta[id].enabled = sk.enabled;
  saveSkillMeta();
  return id;
}

// 导入的技能：重新导入同名技能 = 换成新的一份（旧的附带文件清掉，SKILL.md 旧版进 .history）。
// SKILL.md 原文开头写了 name 的，原样保留（allowed-tools、license 这些别的字段也留着）。
function clearSkillFiles(dir) {
  try { for (const e of fs.readdirSync(dir)) if (e !== 'SKILL.md') fs.rmSync(path.join(dir, e), { recursive: true, force: true }); } catch (_) {}
}
function keepOriginal(id, text) {
  const t = String(text || '').replace(/^﻿/, '');
  const fm = t.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---/);
  if (fm && /^name\s*:\s*\S/m.test(fm[1])) fs.writeFileSync(path.join(SKILLS_DIR, id, 'SKILL.md'), t);
}

function importSkill(buf, filename) {
  if (/\.zip$/i.test(filename)) {
    const zip = office.readZip(buf);
    const mdName = zip.names().filter((n) => /(^|\/)SKILL\.md$/i.test(n)).sort((a, b) => a.length - b.length)[0];
    if (!mdName) throw new Error(T('压缩包里没找到 SKILL.md', 'No SKILL.md found in the zip'));
    const prefix = mdName.slice(0, mdName.length - 'SKILL.md'.length);
    const text = zip.text(mdName);
    const sk = parseSkill(text);
    if (!sk.name) sk.name = prefix.split('/').filter(Boolean).pop() || filename.replace(/\.zip$/i, '');
    const id = writeSkill(sk, { source: 'import' });
    const dir = path.join(SKILLS_DIR, id);
    clearSkillFiles(dir);
    keepOriginal(id, text);
    for (const n of zip.names()) {
      if (!n.startsWith(prefix) || n.endsWith('/') || n === mdName) continue;
      const rel = n.slice(prefix.length);
      const dest = safeJoin(dir, rel);
      if (!dest || rel.split('/').some((p) => p.startsWith('.'))) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, zip.bytes(n));
    }
    return id;
  }
  const sk = parseSkill(buf.toString('utf8'));
  if (!sk.name) sk.name = filename.replace(/\.(md|markdown|txt)$/i, '').replace(/^SKILL$/i, 'skill');
  return writeSkill(sk, { source: 'import' });
}

// ---------------------------------------------------------------- 电脑上已装的技能（2026-11-09，种子用户问"已装的 skill 能直接导进来吗"）
// Claude Code、Codex、CodeBuddy 等把技能放在各自家目录的 skills 文件夹里，一个技能 = 一个带 SKILL.md 的文件夹，
// 旁边常有脚本、模板、小工具。这里找出来给老板勾选，整个文件夹复制进技能库（HOLA_SCAN_HOME 给测试用）。
function localSkillRoots() {
  const home = process.env.HOLA_SCAN_HOME || os.homedir();
  const codex = (!process.env.HOLA_SCAN_HOME && process.env.CODEX_HOME) || path.join(home, '.codex');
  return [
    ['Claude Code', path.join(home, '.claude', 'skills')],
    ['Codex', path.join(codex, 'skills')],
    ['Codex', path.join(home, '.agents', 'skills')],
    ['CodeBuddy', path.join(home, '.codebuddy', 'skills')],
    ['Gemini', path.join(home, '.gemini', 'skills')],
    ['Antigravity', path.join(home, '.gemini', 'antigravity', 'skills')],
    ['Cursor', path.join(home, '.cursor', 'skills')],
  ];
}
const SKIP_DIR = /^(\.|node_modules$|__pycache__$)/;
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }
// 带 SKILL.md 的文件夹；没有的往下再找一层（像 skills/某个合集/各个技能）。技能文件夹里面套的子技能算它自己的附带文件
function skillDirsIn(root, depth = 2) {
  const out = [];
  let ents = [];
  try { ents = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    if (SKIP_DIR.test(e.name)) continue;
    const d = path.join(root, e.name);
    if (!(e.isDirectory() || (e.isSymbolicLink() && isDir(d)))) continue;
    if (fs.existsSync(path.join(d, 'SKILL.md'))) out.push(d);
    else if (depth > 1) out.push(...skillDirsIn(d, depth - 1));
  }
  return out;
}
// 会被复制的附带文件数（和 copySkillFiles 一样跳过点开头的、node_modules、快捷方式）
function countFiles(dir) {
  let n = 0;
  const walk = (s) => {
    let ents = [];
    try { ents = fs.readdirSync(s, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (n > MAX_FILES || SKIP_DIR.test(e.name) || (s === dir && e.name === 'SKILL.md')) continue;
      if (e.isDirectory()) walk(path.join(s, e.name));
      else if (e.isFile()) n++;
    }
  };
  walk(dir);
  return n;
}
function localSkills() {
  const have = new Map(listSkills().map((s) => [s.name.toLowerCase(), s.id]));
  const seen = new Set(), items = [], roots = [];
  for (const [from, root] of localSkillRoots()) {
    if (!isDir(root)) continue;
    const dirs = skillDirsIn(root);
    roots.push({ from, dir: root, found: dirs.length });
    for (const d of dirs) {
      let real = d; try { real = fs.realpathSync(d); } catch (_) {}
      if (seen.has(real)) continue;
      seen.add(real);
      let sk; try { sk = parseSkill(fs.readFileSync(path.join(d, 'SKILL.md'), 'utf8').slice(0, 200000)); } catch (_) { continue; }
      const name = sk.name || path.basename(d);
      items.push({ dir: d, from, name, description: sk.description.slice(0, 300), files: countFiles(d), have: have.has(name.toLowerCase()) });
    }
  }
  return { roots, items };
}

const MAX_FILES = 2000, MAX_BYTES = 50 * 1024 * 1024;
function copySkillFiles(src, dest) {
  let n = 0, bytes = 0;
  const walk = (s, d) => {
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      if (SKIP_DIR.test(e.name)) continue;
      const sp = path.join(s, e.name), dp = path.join(d, e.name);
      if (s === src && e.name === 'SKILL.md') continue;
      let st; try { st = fs.lstatSync(sp); } catch (_) { continue; } // 里面的快捷方式（符号链接）不跟进去，免得绕圈
      if (st.isDirectory()) { walk(sp, dp); continue; }
      if (!st.isFile()) continue;
      if (++n > MAX_FILES || (bytes += st.size) > MAX_BYTES) throw new Error(T(`文件太多或太大（最多 ${MAX_FILES} 个、50 MB），没导完`, `Too many or too large files (max ${MAX_FILES}, 50 MB); import stopped`));
      fs.mkdirSync(d, { recursive: true });
      fs.copyFileSync(sp, dp);
    }
  };
  walk(src, dest);
  return n;
}
function importOneDir(d, from) {
  const text = fs.readFileSync(path.join(d, 'SKILL.md'), 'utf8');
  const sk = parseSkill(text);
  if (!sk.name) sk.name = path.basename(d);
  if (!sk.body) sk.body = sk.description || sk.name;
  const id = writeSkill(sk, { source: 'import', from: from || '' });
  const dest = path.join(SKILLS_DIR, id);
  clearSkillFiles(dest);
  keepOriginal(id, text);
  const files = copySkillFiles(d, dest);
  return { id, name: sk.name, files };
}
// 一个技能文件夹，或者装着好几个技能的文件夹（比如整个 ~/.claude/skills）
function importSkillDirs(dirs, from) {
  const done = [], failed = [];
  const inside = (p, root) => { const r = path.relative(root, p); return !r || (!r.startsWith('..') && !path.isAbsolute(r)); };
  for (const raw of (Array.isArray(dirs) ? dirs : []).slice(0, 200)) {
    const dir = String(raw || '').trim();
    if (!dir || !path.isAbsolute(dir) || !isDir(dir)) { failed.push({ dir, error: T('文件夹不存在', 'Folder not found') }); continue; }
    if (inside(path.resolve(dir), DATA_DIR) || inside(DATA_DIR, path.resolve(dir))) { failed.push({ dir, error: T('这是 Hola 自己的数据文件夹', "This is Hola's own data folder") }); continue; }
    const list = fs.existsSync(path.join(dir, 'SKILL.md')) ? [dir] : skillDirsIn(dir);
    if (!list.length) { failed.push({ dir, error: T('这个文件夹里没找到 SKILL.md', 'No SKILL.md in this folder') }); continue; }
    for (const d of list.slice(0, 100)) {
      try { done.push(importOneDir(d, from)); } catch (e) { failed.push({ dir: d, error: e.message }); }
    }
  }
  if (done.length) broadcastSkills();
  return { imported: done, failed };
}

// 每次干活前，把启用的技能同步到对话文件夹的 .hola/skills 里，所有命令行队友都能用相对路径读到
function syncSkillsTo(c) {
  const dest = path.join(convDir(c), '.hola', 'skills');
  try { fs.rmSync(dest, { recursive: true, force: true }); } catch (_) {}
  const list = listSkills().filter((s) => s.enabled);
  for (const s of list) { try { fs.cpSync(path.join(SKILLS_DIR, s.id), path.join(dest, s.id), { recursive: true }); } catch (_) {} }
  return list;
}

function skillsPromptText(c, m) {
  const list = listSkills().filter((s) => s.enabled);
  if (!list.length) return '';
  // 能动手的 API 队友：只列名字和适用场景，用到哪个再用 read_skill 读全文（wick skillsLazy）。
  // 以前每轮都把技能全文塞进去（最多 2.4 万字），Claude 的做法是"先给名字和一句说明，用到才读"
  if (m.type === 'api' && wick('skillsLazy') && canAct(m)) {
    return `【Hola 技能库】团队共用的做事方法（老板和队友沉淀下来的）。任务符合某个技能的"适用"说明时，先用 read_skill 读它的全文，再照着做：\n` +
      list.map((s) => `- ${s.name}：${s.description || '（没写适用场景，读全文判断）'}`).join('\n') + '\n\n';
  }
  if (m.type === 'api') {
    let budget = 24000;
    const parts = [];
    for (const s of list) {
      const txt = `### ${s.name}\n适用：${s.description || '（未写）'}\n${s.body}`;
      if (txt.length > budget) { parts.push(`### ${s.name}\n适用：${s.description}\n（内容太长，没有附上）`); continue; }
      budget -= txt.length; parts.push(txt);
    }
    return `【Hola 技能库】团队共用的做事方法。任务符合某个技能的"适用"说明时，就按它的做法来：\n${parts.join('\n\n')}\n\n`;
  }
  return `【Hola 技能库】团队共用的做事方法（老板和队友沉淀下来的）。任务符合某个技能的说明时，先读它的 SKILL.md 再动手，同一文件夹里的模板、脚本按 SKILL.md 说的用：\n` +
    list.map((s) => `- ${s.name}：${s.description || '（没写适用场景，读 SKILL.md 判断）'}（.hola/skills/${s.id}/SKILL.md）`).join('\n') + '\n\n';
}

const TAG_SKILL = /^[ \t>*_]*【\s*(?:技能|用了技能|Skill)\s*】\s*[:：]?\s*(.+?)\s*[*_]*\s*$/m;
function noteSkillUse(text, msg) {
  const mt = text.match(TAG_SKILL);
  if (!mt) return text;
  const all = listSkills();
  const names = mt[1].split(/[、,，;；]/).map((x) => x.trim().replace(/^[「"']|[」"']$/g, '')).filter(Boolean);
  const used = [];
  for (const n of names) {
    const s = all.find((x) => x.name.toLowerCase() === n.toLowerCase() || x.id === n);
    if (s) { used.push({ id: s.id, name: s.name }); skillMeta[s.id] = { ...(skillMeta[s.id] || {}), uses: (skillMeta[s.id]?.uses || 0) + 1, lastUsed: Date.now() }; }
  }
  if (used.length) { msg.skills = used; saveSkillMeta(); broadcastSkills(); }
  return text.replace(TAG_SKILL, '').trim();
}

module.exports = { SKILLS_DIR, SKILLS_META, skillMeta, saveSkillMeta, parseSkill, yamlStr, skillText, skillSlug, skillFiles, listSkills, broadcastSkills, writeSkill, importSkill, localSkills, importSkillDirs, syncSkillsTo, skillsPromptText, TAG_SKILL, noteSkillUse };
