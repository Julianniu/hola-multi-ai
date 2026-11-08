// HolaBot 5.2 · 设置 → 接入 AI（老板 2026-11-08："链接这个功能可以说是 hola 这个产品的重中之重"）。三类：
//   ① 命令行队友（自带 harness）：Claude Code、Codex、Antigravity（Gemini）、CodeBuddy 一键安装 / 登录；dsh、Qwen Code 等是第二期
//   ② 聚合平台（一个 Key 用很多家模型）：粘一次 Key → 读模型、余额 → 推荐一组不同家族的队友 → 每位先试通再加进团队
//   ③ 各家官方 API：同一套流程，一次加一位
// 平台的地址、链接、余额接口在 platforms.ts（按官方文档核过；没核实的不写，走通用路线：只读 /models、不显示余额和链接）。
// 平台 Key 存在 data/ai-keys.json，不发给页面（只给尾号），报错里也抹掉；只在同一个平台用。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import core from '../core.js';
import membersMod from '../members.js';
import run from '../run.js';
import { PLATFORMS, type Platform, chatModels, recommend, familyOf } from './platforms.ts';

const { DATA_DIR, T, broadcast, settings, saveSettings, IS_WIN, PORT, DEMO } = core;
const { members, ORDER, customMembers, saveCustomMembers, buildMembers, checkChanged, publicMembers, resolveCmd, cleanEnv, killTree, decodeOut, stripAnsi, PALETTE, keyHint } = membersMod;
const { testMember } = run;

const KEY_FILE = path.join(DATA_DIR, 'ai-keys.json');
type Saved = { key: string; at: number };
let keys: Record<string, Saved> = {};
try { keys = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) || {}; } catch (_) { keys = {}; }
function saveKeys() { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(KEY_FILE + '.tmp', JSON.stringify(keys, null, 1)); fs.renameSync(KEY_FILE + '.tmp', KEY_FILE); } catch (_) {} }
// 报错里出现 Key 就抹掉
export function scrub(s: any, ...more: string[]) {
  let t = String(s && s.message ? s.message : s || '');
  for (const k of [...Object.values(keys).map((x) => x.key), ...more]) if (k && k.length >= 6) t = t.split(k).join('***');
  return t.replace(/\b(sk|or|ak)-[A-Za-z0-9_-]{10,}/g, '***');
}

export const platformOf = (id: string): Platform | undefined => PLATFORMS.find((p) => p.id === id);
const host = (u: string) => { try { return new URL(u).host; } catch (_) { return ''; } };

// ---------------------------------------------------------------- 页面要的状态
// 已经接上的：看现有 API 队友的接口地址落在哪个平台
function teammatesOn(p: Platform) {
  return ORDER.filter((id: string) => { const m = members[id]; return m && m.type === 'api' && m.api && host(m.api.baseUrl) === host(p.base); }).map((id: string) => members[id].name);
}
export function state() {
  return {
    platforms: PLATFORMS.map((p) => ({ id: p.id, kind: p.kind, region: p.region, name: T(p.name, p.nameEn || p.name), desc: T(p.desc || '', p.descEn || p.desc || ''), mono: p.mono, color: p.color, rec: !!p.rec, oauth: !!p.oauth,
      links: (p.links || []).map(([zh, en, url]) => ({ text: T(zh, en), url })), hasBalance: !!p.balance, untested: !!p.untested,
      key: keys[p.id] ? keyHint(keys[p.id].key) : '', teammates: teammatesOn(p) })),
    clis: cliState(),
    main: settings.conclusionBy || '',
    mainOnline: !!(members[settings.conclusionBy] && members[settings.conclusionBy].online),
  };
}
const push = () => broadcast({ type: 'aiConnect', state: state() });

// ---------------------------------------------------------------- 读模型、余额、推荐
async function getJson(url: string, key: string, extra: Record<string, string> = {}) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + key, 'x-api-key': key, ...extra }, signal: AbortSignal.timeout(20000) });
  const t = await r.text();
  let j: any = null; try { j = JSON.parse(t); } catch (_) {}
  return { ok: r.ok, status: r.status, j, t };
}
function keyFor(p: Platform, given: string) {
  const k = String(given || '').trim();
  if (k) return k;
  return keys[p.id] ? keys[p.id].key : '';
}
export async function models(platformId: string, given: string) {
  const p = platformOf(platformId);
  if (!p) return { error: T('不认识这个平台', 'Unknown platform') };
  const key = keyFor(p, given);
  if (!key) return { error: T('请先粘贴 API Key', 'Paste the API key first') };
  try {
    const r = await getJson(p.modelsUrl || p.base.replace(/\/+$/, '') + '/models', key, p.headers || {});
    if (r.status === 401 || r.status === 403) return { error: T('Key 不对，或者没有权限（平台返回 ' + r.status + '）', 'The key was refused (' + r.status + ')') };
    let list = r.ok && r.j ? chatModels(p, r.j) : [];
    // 这家不给模型列表（或列表是空的）：用照官方文档预置的常用型号，Key 对不对到"加入团队"试第一句话时才知道
    const fromCatalog = !list.length && !!(p.catalog && p.catalog.length);
    if (fromCatalog) list = p.catalog!.map((id) => ({ id }));
    if (!list.length && (!r.ok || !r.j)) return { error: scrub(T('没读到模型列表：', "Couldn't load the model list: ") + `HTTP ${r.status} ${String(r.t).slice(0, 160)}`, key) };
    if (!list.length) return { error: T('这把 Key 能用的模型里没有聊天模型', 'No chat models are available with this key') };
    let balance = null;
    if (p.balance) { try { balance = await p.balance(key, getJson); } catch (_) { balance = null; } }
    return { ok: true, count: list.length, models: list, balance, catalog: fromCatalog, picks: recommend(p, list, takenNames()) };
  } catch (e: any) {
    return { error: scrub(T('连不上平台：', "Can't reach the platform: ") + ((e.cause && (e.cause.code || e.cause.message)) || e.message), key) };
  }
}

// ---------------------------------------------------------------- 加进团队（每位先试一句话，通了才留下）
const NAME_RE = /^[A-Za-z0-9一-龥._-]{1,20}$/;
const takenNames = () => new Set(ORDER.map((id: string) => members[id].name.toLowerCase()));
export function uniqueName(want: string, suffix: string) {
  const clean = (s: string) => String(s || '').replace(/[^A-Za-z0-9一-龥._-]/g, '').slice(0, 20);
  const taken = takenNames();
  let base = clean(want) || 'AI';
  if (!taken.has(base.toLowerCase())) return base;
  const tries = [`${base}-${clean(suffix)}`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}${n}`)];
  for (const t of tries) { const n = t.slice(0, 20); if (NAME_RE.test(n) && !taken.has(n.toLowerCase())) return n; }
  return base.slice(0, 14) + '-' + crypto.randomBytes(2).toString('hex');
}

type Pick = { model: string; name: string; role: 'main' | 'brain' | 'helper'; strengths?: string; vision?: boolean };
export async function join(platformId: string, given: string, picks: Pick[], makeMain: boolean) {
  const p = platformOf(platformId);
  if (!p) return { error: T('不认识这个平台', 'Unknown platform') };
  const key = keyFor(p, given);
  if (!key) return { error: T('请先粘贴 API Key', 'Paste the API key first') };
  const list = (Array.isArray(picks) ? picks : []).filter((x) => x && x.model).slice(0, 6);
  if (!list.length) return { error: T('至少选一位', 'Pick at least one') };
  const results: any[] = [];
  let mainId = '';
  for (const pk of list) {
    const name = uniqueName(pk.name || familyOf(pk.model) || 'AI', p.short || p.name);
    const cm: any = { id: 'm' + crypto.randomBytes(3).toString('hex'), color: PALETTE[customMembers.length % PALETTE.length], name, type: 'api', enabled: true,
      strengths: String(pk.strengths || '').slice(0, 300),
      api: { baseUrl: p.base, model: String(pk.model).slice(0, 120), apiKey: key, temperature: '',
        // 平台说了能不能看图就听平台的（2026-11-08 实测：deepseek-v4-pro 列表里写着不能看图，发图却不报错，试出来会误判）；没说的先当能看，试的时候看不了会自动取消
        vision: pk.vision !== false, hands: true, full: false, effort: '', price: null, via: 'ai-connect', platform: p.id } };
    customMembers.push(cm);
    saveCustomMembers();
    if (pk.role === 'helper') { settings.memberPrefs[cm.id] = { ...(settings.memberPrefs[cm.id] || {}), role: 'helper' }; saveSettings(); }
    buildMembers();
    const m = members[cm.id];
    let out: any;
    try { out = await testMember(m); } catch (e: any) { out = { ok: false, error: e.message }; }
    if (!out.ok) {
      // 没试通：不留一个坏掉的队友
      const i = customMembers.findIndex((x: any) => x.id === cm.id);
      if (i >= 0) customMembers.splice(i, 1);
      delete settings.memberPrefs[cm.id];
      saveCustomMembers(); saveSettings(); buildMembers();
      results.push({ model: pk.model, name, ok: false, error: scrub(out.error, key) });
      continue;
    }
    if (pk.role === 'main' && !mainId) mainId = cm.id;
    results.push({ id: cm.id, model: pk.model, name, ok: true, tools: out.hands !== false, vision: !!(m.api && m.api.vision) });
  }
  const anyOk = results.some((r) => r.ok);
  if (anyOk) { keys[p.id] = { key, at: Date.now() }; saveKeys(); }
  // 主脑：老板说换才换；现在没有在线的主脑时，自动用这次的"主脑"
  const curOk = !!(members[settings.conclusionBy] && members[settings.conclusionBy].online);
  let mainChanged = false;
  if (mainId && (makeMain || !curOk)) { settings.conclusionBy = mainId; saveSettings(); mainChanged = true; }
  checkChanged();
  broadcast({ type: 'members', members: publicMembers() });
  push();
  return { ok: anyOk, results, mainChanged, main: settings.conclusionBy };
}
export function forget(platformId: string) { delete keys[platformId]; saveKeys(); push(); return { ok: true }; }

// ---------------------------------------------------------------- OpenRouter：浏览器里一键登录（OAuth PKCE，回调回到本机 Hola）
let pending: { verifier: string; state: string; at: number; platform: string } | null = null;
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function oauthStart(platformId: string, port: number) {
  const p = platformOf(platformId);
  if (!p || !p.oauth) return { error: T('这个平台不支持浏览器登录', "This platform doesn't support browser sign-in") };
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const st = b64url(crypto.randomBytes(12));
  pending = { verifier, state: st, at: Date.now(), platform: p.id };
  const cb = `http://localhost:${port || PORT}/api/ai/oauth/callback?state=${st}`;
  return { url: p.oauth.authorize(cb, challenge) };
}
export async function oauthCallback(code: string, st: string) {
  const pd = pending;
  if (!pd || pd.state !== st || Date.now() - pd.at > 10 * 60000) return { error: T('这次登录已经过期了，回到 HolaBot 再点一次', 'This sign-in expired; start again in HolaBot') };
  pending = null; // 只用一次
  const p = platformOf(pd.platform);
  if (!p || !p.oauth) return { error: 'no platform' };
  try {
    const key = await p.oauth.exchange(String(code || ''), pd.verifier);
    if (!key) return { error: T('平台没给回 Key', 'The platform returned no key') };
    keys[p.id] = { key, at: Date.now() };
    saveKeys();
    push();
    broadcast({ type: 'aiConnect', signedIn: p.id, state: state() });
    return { ok: true, platform: p.id };
  } catch (e: any) { return { error: scrub(e.message) }; }
}

// ---------------------------------------------------------------- ① 命令行队友：状态、一键安装、登录
type Cli = { id: string; name: string; maker: string; makerEn: string; pay: string; payEn: string; cmd: string; mono: string; color: string; npm?: string; script?: string; phase2?: boolean; login: string[] };
export const CLIS: Cli[] = [
  { id: 'claude', name: 'Claude Code', maker: 'Anthropic', makerEn: 'Anthropic', pay: 'Claude 订阅', payEn: 'Claude subscription', cmd: 'claude', mono: 'C', color: '#C2410C', npm: '@anthropic-ai/claude-code',
    login: ['先输入 /login 回车，选 Claude account with subscription（订阅账号）。', '在浏览器里用你平时的 Claude 账号授权。', '回到这里输入 /exit 回车退出。'] },
  { id: 'codex', name: 'Codex', maker: 'OpenAI', makerEn: 'OpenAI', pay: 'ChatGPT 订阅', payEn: 'ChatGPT subscription', cmd: 'codex', mono: 'X', color: '#111827', npm: '@openai/codex',
    login: ['浏览器会打开，用你的 ChatGPT 账号登录。', '看到登录成功就可以关掉这个窗口。'] },
  { id: 'gemini', name: 'Gemini（Antigravity）', maker: 'Google', makerEn: 'Google', pay: 'Google 账号', payEn: 'Google account', cmd: 'agy', mono: 'G', color: '#1D4ED8',
    script: 'irm https://antigravity.google/cli/install.ps1 | iex',
    login: ['浏览器会打开，用订阅了 Google AI Pro 的 Google 账号登录。', '看到输入界面后，输入 /quit 回车退出。'] },
  { id: 'codebuddy', name: 'CodeBuddy', maker: '腾讯', makerEn: 'Tencent', pay: '腾讯账号额度', payEn: 'Tencent account credits', cmd: 'codebuddy', mono: 'B', color: '#6D28D9', npm: '@tencent-ai/codebuddy-code',
    login: ['按提示用腾讯账号登录（选中国站）。', '看到输入界面后，输入 /exit 回车退出。'] },
];
// 第二期：先在设置里列出来，标"即将支持"，按钮不可点（老板 2026-11-08 要的几位；要先核实怎么在后台调用、输出什么格式）
// 2026-11-08 查过：iFlow CLI 已于 2026-04-17 停服（官方让改用 Qoder CLI）；旧 Kimi CLI 已归档，现在是 Kimi Code；xAI 有官方的 Grok Build（grok）
// 厂家名在用的时候按界面语言取（模块加载时界面语言还没定）
export const LATER = () => [
  { name: 'Qwen Code', maker: T('阿里', 'Alibaba'), mono: 'Q', color: '#7C3AED' },
  { name: 'Grok Build', maker: 'xAI', mono: 'X', color: '#000000' },
  { name: 'Kimi Code', maker: T('月之暗面', 'Moonshot AI'), mono: 'K', color: '#0F172A' },
  { name: 'DeepSeek Harness（dsh）', maker: 'DeepSeek', mono: 'D', color: '#1E40AF' },
];
const jobs: Record<string, { busy: string; log: string; error: string; child?: any }> = {};
function cliState() {
  return {
    ready: CLIS.map((c) => {
      const m = members[c.id];
      const j = jobs[c.id] || { busy: '', log: '', error: '' };
      const installed = !!(m && (m.online || (m.problem && !/找不到|not found|没装|not installed/i.test(m.problem))));
      return { id: c.id, name: c.name, maker: T(c.maker, c.makerEn), pay: T(c.pay, c.payEn), mono: c.mono, color: c.color,
        enabled: !!(m && m.enabled), online: !!(m && m.online), installed, problem: m && !m.online ? String(m.problem || '').split('\n')[0].slice(0, 160) : '',
        version: m && m.online ? m.version || '' : '', isMain: settings.conclusionBy === c.id, canInstall: !!(c.npm || (c.script && IS_WIN)), busy: j.busy, log: j.log, error: j.error };
    }),
    later: LATER(),
  };
}
const MIRROR = 'https://registry.npmmirror.com';
function runCmd(file: string, args: string[], opts: any, onLine: (s: string) => void, ms: number): Promise<number> {
  return new Promise((resolve) => {
    let child: any;
    try { child = spawn(file, args, { windowsHide: true, env: cleanEnv(), cwd: os.tmpdir(), ...opts }); } catch (e: any) { onLine(e.message); return resolve(-1); }
    const timer = setTimeout(() => killTree(child), ms);
    const take = (d: any) => { const line = stripAnsi(decodeOut(d)).trim().split('\n').pop(); if (line) onLine(line.slice(0, 300)); };
    child.stdout.on('data', take); child.stderr.on('data', take);
    child.on('error', (e: any) => { onLine(e.message); clearTimeout(timer); resolve(-1); });
    child.on('close', (c: number) => { clearTimeout(timer); resolve(c); });
  });
}
export async function install(id: string) {
  const c = CLIS.find((x) => x.id === id);
  if (!c) return { error: T('不认识这个工具', 'Unknown tool') };
  if (DEMO) return { error: T('演示模式不安装', 'Not in demo mode') };
  if (jobs[id] && jobs[id].busy) return { ok: true };
  const j = jobs[id] = { busy: 'install', log: T('正在下载，第一次可能要几分钟…', 'Downloading; the first time can take a few minutes…'), error: '' };
  push();
  const line = (s: string) => { j.log = s; push(); };
  try {
    if (c.npm) {
      const npm = await resolveCmd('npm');
      if (!npm) throw new Error(T('这台电脑没有 Node.js（里面带 npm）。到 nodejs.org 下载安装，重启 HolaBot 后再试。', 'Node.js (which includes npm) is not on this PC. Install it from nodejs.org, restart HolaBot and try again.'));
      const base = ['install', '-g', '--no-fund', '--no-audit', c.npm];
      let ok = false;
      for (const args of [[...base, `--registry=${MIRROR}`], base]) {
        const code = npm.shell ? await runCmd('"' + npm.file + '"', args, { shell: true }, line, 15 * 60000) : await runCmd(npm.file, args, {}, line, 15 * 60000);
        if (code === 0) { ok = true; break; }
      }
      if (!ok) throw new Error(T('安装没成功：', 'Install failed: ') + j.log);
    } else if (c.script && IS_WIN) {
      const code = await runCmd('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', c.script], {}, line, 15 * 60000);
      if (code !== 0) throw new Error(T('安装没成功：', 'Install failed: ') + j.log);
    } else throw new Error(T('这台电脑上要手动安装', 'Install it manually on this computer'));
    j.busy = ''; j.log = T('装好了，接下来点「登录」', 'Installed. Next, click Sign in');
    membersMod.checkAll();
  } catch (e: any) { j.busy = ''; j.error = String(e.message || e).slice(0, 300); }
  push();
  return { ok: !j.error, error: j.error || undefined };
}
// 登录：开一个看得见的命令行窗口跑它自己的登录（桌面版没有 Login-*.bat，2026-11-08 查到，所以这里现写一个）
export function login(id: string) {
  const c = CLIS.find((x) => x.id === id);
  if (!c) return { error: T('不认识这个工具', 'Unknown tool') };
  if (DEMO) return { ok: true, demo: true };
  const dir = path.join(DATA_DIR, 'ai');
  fs.mkdirSync(dir, { recursive: true });
  if (IS_WIN) {
    const steps = c.login.map((s, i) => `echo  ${i + 1}. ${s}`).join('\r\n');
    const paths = 'set "PATH=%APPDATA%\\npm;%USERPROFILE%\\.local\\bin;%LOCALAPPDATA%\\agy\\bin;%PATH%"';
    const bat = ['@echo off', 'chcp 65001 >nul', `title 登录 ${c.name}`, paths, c.id === 'claude' ? 'set "ANTHROPIC_API_KEY="' : '', 'echo.', steps, 'echo.', c.id === 'codex' ? 'call codex login' : `call ${c.cmd}`, 'echo.', 'echo 好了，可以关掉这个窗口，回到 HolaBot。', 'pause'].filter(Boolean).join('\r\n');
    const f = path.join(dir, `login-${c.id}.bat`);
    fs.writeFileSync(f, bat);
    spawn('cmd.exe', ['/c', 'start', '""', 'cmd', '/c', f], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  } else {
    const cmd = c.id === 'codex' ? 'codex login' : c.cmd;
    spawn('osascript', ['-e', `tell application "Terminal" to do script "${cmd}"`, '-e', 'tell application "Terminal" to activate'], { detached: true, stdio: 'ignore' }).unref();
  }
  // 登录完一般几十秒，过一会儿重新检查一遍
  setTimeout(() => { membersMod.checkAll(); setTimeout(push, 8000); }, 45000).unref();
  return { ok: true };
}
