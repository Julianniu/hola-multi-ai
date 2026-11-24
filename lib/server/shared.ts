// Hola · 网页接口的公用工具（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import office from '../../office.js';
import { spawn, execFile } from 'node:child_process';
import m1 from '../core.js';
const { EN, ATTACH_DIR, DATA_DIR, HIDDEN, IS_WIN, MEMORY_NAME, PORT, PROFILE_FIELDS, ROOT, T, WORKSPACE, avatarFile, broadcast, clients, fileExists, profile, publicProfile, saveProfile, saveSettings, settings, syncLang } = m1;
import m2 from '../members.js';
const { EFFORTS, MODEL_RE, ORDER, PALETTE, PARSERS, RELAY_PARSERS, buildMembers, checkAll, checkChanged, customMembers, members, modelChoices, publicMembers, relays, saveCustomMembers, saveRelays, splitArgs } = m2;
import m3 from '../convs.js';
const { folderProblem, childrenOf, ensureAllGroup, ensureDm, ensureHub, finishAttachment, broadcastConvList, broadcastProjects, broadcastState, convDir, homeDir, TEXT_DIR, convList, convSummary, convertOffice, convs, createConv, fileInfo, loadConvs, newMsg, projects, readMemory, rt, safeJoin, saveConv, saveProjects, saveTimers, uniqueName } = m3;
import m4 from '../run.js';
const { API_EFFORTS, remoteModels, testMember } = m4;
import m5 from '../skills.js';
const { SKILLS_DIR, broadcastSkills, importSkill, listSkills, saveSkillMeta, skillMeta, writeSkill } = m5;
import m6 from '../engine.js';
const { hubRunning, answerRuleHint, anyRunning, answerPlan, cancelItem, decide, escalate, onBossMessage, pendingDecision, pump, reassign, resumeWork, stopConv } = m6;
import m7 from '../wick-env.js';
const { startEnvProbe, envNotes, setEnvNote } = m7;
import m8 from '../wick-cards.js';
const { allCards, cardLine, recommendTeam, runHealth } = m8;
import m9 from '../core.js';
const { DEMO, wick } = m9;
import m10 from '../wick-guard.js';
const { findTraps } = m10;
import m11 from '../wick-trace.js';
const { providerOf } = m11;
import m12 from '../wick-team.js';
const { callTeamTool } = m12;
import m13 from '../wick-api.js';
const { spentToday } = m13;
import m14 from '../library.js';
const { LIBRARY_DIR, PIN_BUDGET, attachFromLibrary, deleteFromLibrary, libraryFile, listLibrary, setPinned } = m14;
import m15 from '../build-check.js';
const { BUILD } = m15;
import m16 from '../browser.js';
const { answerAsk, browserState, callTool } = m16;
import mcp from '../mcp.js';
import account from '../account.js';
import * as code from '../code/routes.ts';
import * as create from '../create/routes.ts';

// HolaBot 云端（hola-ai.app）上的版本和更新记录：设置里的"更新记录"、更新后的"这次更新了什么"用。由后台去取（页面不直接连外网），缓存 10 分钟；演示模式和 HOLA_CLOUD=off 不连网
const CLOUD_SITE = process.env.HOLA_CLOUD || 'https://hola-ai.app';
let cloudCache = { at: 0, data: null };
export async function cloudVersions() {
  if ((DEMO && !process.env.HOLA_CLOUD) || CLOUD_SITE === 'off') return { versions: [] };
  if (cloudCache.data && Date.now() - cloudCache.at < 10 * 60 * 1000) return cloudCache.data;
  try {
    const r = await fetch(CLOUD_SITE + '/api/versions', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    const data = { versions: (j.versions || []).slice(0, 30).map((v) => ({ version: String(v.version), notes: String(v.notes || ''), published_at: v.published_at || 0 })), site: CLOUD_SITE };
    cloudCache = { at: Date.now(), data };
    return data;
  } catch (e) { return cloudCache.data || { versions: [], error: e.message }; }
}

// ---------------------------------------------------------------- HTTP

// 文件预览（对话里的文件和资料库的文件共用）：Office、表格、文本转成安全的网页；其他（图片、PDF 等）跳到原文件
// theme：页面传来的浅色 / 深色，预览跟着 Hola 走

// 彻底删除一个对话：聊天记录、对话记忆、记忆历史版本、附件和产出文件全部删掉，不可恢复。
// 用的是老板自己选的文件夹时，只删 Hola 自己放进去的东西（.hola、对话记忆、文字版），老板的文件一个不碰
export function delConv(c) {
  stopConv(c);
  clearTimeout(saveTimers.get(c.id));
  saveTimers.delete(c.id);
  const rm = (p) => fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  if (c.folder) for (const x of ['.hola', MEMORY_NAME, TEXT_DIR]) rm(path.join(c.folder, x));
  rm(homeDir(c));
  convs.delete(c.id);
}

export function previewFile(res, p, rawUrl, theme) {
  const page = (html) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:" }); res.end(html); };
  const name = path.basename(p);
  try {
    if (office.OFFICE_EXT.test(p)) return page(office.toHtml(office.readOffice(p, { visual: true }), name, theme));
    if (/\.(csv|tsv)$/i.test(p)) {
      const txt = fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
      const sep = /\.tsv$/i.test(p) ? '\t' : ',';
      const rows = txt.split(/\r?\n/).filter((l) => l.length).slice(0, 1000).map((l) => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; });
      return page(office.previewPage(name, T('表格预览（最多显示 1000 行）', 'Table preview (up to 1000 rows)'), office.htmlTable(rows, true), theme));
    }
    if (/\.(md|txt|json)$/i.test(p)) return page(office.previewPage(name, T('文本预览', 'Text preview'), `<pre>${office.esc(fs.readFileSync(p, 'utf8').slice(0, 500000))}</pre>`, theme));
  } catch (e) { return page(office.previewPage(name, T('没法预览这个文件', "Can't preview this file"), `<p>${office.esc(e.message)}${T('。可以下载原文件查看。', '. Download the original file to view it.')}</p>`, theme)); }
  res.writeHead(302, { Location: rawUrl });
  return res.end();
}

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.flac': 'audio/flac',
};

// cache：平时 no-store（文件名不变、更新后要马上换新）；/web/assets 里的文件名带内容指纹，可以长期缓存（immutable）；
// 字体、应用图标用 no-cache + ETag：每次问一下有没有变，没变就 304，不用再传一遍（字体 2 MB）
export function sendFile(res, file, download, trusted, req?, cache?: string) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache || 'no-store', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' };
    if (cache) {
      const tag = '"' + st.size.toString(36) + '-' + Math.floor(st.mtimeMs).toString(36) + '"';
      headers['ETag'] = tag;
      if (req && req.headers['if-none-match'] === tag) { res.writeHead(304, headers); return res.end(); }
    }
    if (!trusted && (ext === '.html' || ext === '.svg')) headers['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src * data:; style-src 'unsafe-inline'";
    if (download || !MIME[ext]) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`;
    // 支持分段读取，视频才能拖动进度条
    const range = req && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && st.size > 0) {
      let start = range[1] === '' ? Math.max(0, st.size - Number(range[2])) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  });
}

export function readBody(req, limit = 2e6): Promise<any> {
  return new Promise((resolve) => {
    let b = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { b += d; if (b.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (_) { resolve({}); } });
  });
}

// 原样读请求体（上传文件用），超过上限就断开
export function readRaw(req, limit): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks = []; let size = 0;
    req.on('data', (d) => { size += d.length; if (size > limit) req.destroy(); else chunks.push(d); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.alloc(0)));
  });
}

// HOLA_NO_OPEN=1（测试用）：不真的去开访达 / 资源管理器 / 办公软件，只回报本来要做什么
const NO_OPEN = !!process.env.HOLA_NO_OPEN;
function launch(cmd, args) {
  if (NO_OPEN) return;
  try { spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref(); } catch (_) {}
}
export function openPath(p) {
  launch(IS_WIN ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open', [p]);
}
// 5.9.0 在文件夹里显示并选中这个文件（方便直接拖到微信 / 钉钉）：以前"在文件夹中显示"按钮走的是 openPath，结果是用办公软件把文件打开了
export function revealPath(p) {
  let dir = false;
  try { dir = fs.statSync(p).isDirectory(); } catch (_) {}
  if (dir) return openPath(p);
  if (IS_WIN) launch('explorer', ['/select,' + p]);
  else if (process.platform === 'darwin') launch('open', ['-R', p]);
  else openPath(path.dirname(p));
}
// 用指定的软件打开（Mac：某个 .app）；软件不在了就退回系统默认
export function appOk(app) {
  return process.platform === 'darwin' && typeof app === 'string' && /\.app\/?$/.test(app) && path.isAbsolute(app) && fs.existsSync(app);
}
export function openWith(p, app) {
  if (appOk(app)) launch('open', ['-a', app, p]); else openPath(p);
}
// 让老板挑一个软件。Mac：系统自带的"选择应用程序"窗口，回来的是那个 .app 的路径；Windows：系统的"打开方式"窗口（它自己负责打开，这里拿不到选了谁）
export function chooseApp(p): Promise<{ app?: string, done?: boolean, cancelled?: boolean }> {
  if (NO_OPEN) return Promise.resolve({ cancelled: true });
  if (IS_WIN) { launch('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', p]); return Promise.resolve({ done: true }); }
  if (process.platform !== 'darwin') { openPath(p); return Promise.resolve({ done: true }); }
  return new Promise((resolve) => {
    execFile('osascript', ['-e', 'POSIX path of (choose application with prompt "' + T('用哪个软件打开？', 'Open with which app?') + '" as alias)'], { timeout: 120000 }, (err, out) => {
      const app = String(out || '').trim().replace(/\/$/, '');
      resolve(err || !appOk(app) ? { cancelled: true } : { app });
    });
  });
}

// 只认"本机"这个门牌：浏览器发来的请求都带着它要访问的网址（Host）。坏网站用 DNS 重绑定把自己的域名指到 127.0.0.1 时，
// Host 还是它自己的域名，这里直接拒绝，所以它读不到聊天、文件和事件流（5.0 修：以前 GET 不核对，能读到 /api/events）
export function localHost(h) {
  const host = String(h || '').toLowerCase().replace(/:\d+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
}
// 每次启动都换一个口令：页面从 index.html 里拿到，读写代码、终端这类最敏感的接口要带上它（X-Hola-Token）
export const PAGE_TOKEN = crypto.randomBytes(18).toString('base64url');

// 5.0 新页面：打包好的 public/web/index.html（还没打包时给一个说明页），口令放在 <meta name="hola-token">
export function sendWebIndex(res) {
  let html;
  try { html = fs.readFileSync(path.join(ROOT, 'public', 'web', 'index.html'), 'utf8'); }
  catch (_) { html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>HolaBot</title></head><body><p>新页面还没打包：在程序文件夹里运行 npm run build:web</p></body></html>'; }
  html = html.replace('<head>', '<head><meta name="hola-token" content="' + PAGE_TOKEN + '">');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}



// 数据去向：这个对话的内容发给过哪些服务商（谁在这个对话里干过活）
export function providersOf(c) {
  const seen = new Map();
  for (const m of c.messages) if (members[m.from] && !seen.has(m.from)) seen.set(m.from, providerOf(members[m.from]));
  return [...seen.entries()].map(([id, p]) => ({ id, name: members[id].name, provider: p, api: members[id].type === 'api' }));
}

// 最近一次有页面连着的时间（静默运行时：窗口全关、也没活在跑，30 分钟后自动退出）
export const state = { lastClientAt: Date.now() };
