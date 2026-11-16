// Hola · 飞书官方命令行 lark-cli（github.com/larksuite/cli，MIT）的薄封装：找到它、装它、配应用、发消息、长连接收消息。
// 钥匙和登录状态都由 lark-cli 自己存进系统钥匙串，Hola 不碰 App Secret（填的时候从标准输入交给它，不进命令行、不写盘）。
// 输出约定（官方 lark-shared 技能）：成功 = 退出码 0 + stdout {"ok":true,...}；失败 = stderr {"ok":false,"error":{type,subtype,message,hint}}
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import core from '../core.js';
import members from '../members.js';
import officeCli from '../office-cli.js';

const { IS_WIN, DATA_DIR, T } = core;
const { resolveCmd, winQuote, cleanEnv } = members;
// lark-cli 是 Go 程序，输出一律 UTF-8（不用 Hola 给老命令行准备的 GBK 兜底）
const decodeOut = (b: Buffer | string) => (typeof b === 'string' ? b : b.toString('utf8'));

export const WORK_DIR = path.join(DATA_DIR, 'feishu');
// 发消息的正文写成文件，用相对路径交给 lark-cli（它只收当前目录下的相对路径；也免得 Windows 命令行处理换行和引号）
fs.mkdirSync(WORK_DIR, { recursive: true });

type Cli = { file: string; pre: string[]; shell: boolean };
let cached: { at: number; cli: Cli | null } | null = null;

// 测试 / 开发可以用 HOLA_LARK_CLI 指向一个假的 lark-cli（.js 文件用 Node 跑）
export async function findCli(fresh?: boolean): Promise<Cli | null> {
  if (!fresh && cached && Date.now() - cached.at < 60000) return cached.cli;
  let cli: Cli | null = null;
  const env = process.env.HOLA_LARK_CLI;
  if (env) cli = /\.[cm]?js$/i.test(env) ? { file: process.execPath, pre: [env], shell: false } : { file: env, pre: [], shell: IS_WIN && /\.(cmd|bat)$/i.test(env) };
  else {
    const r = await resolveCmd('lark-cli');
    // Windows 上 npm 装的是 lark-cli.cmd 转接：直接找它背后的 lark-cli.exe，免得命令经过 cmd.exe（JSON 参数里的引号会被弄坏）
    const exe = r && r.shell ? path.join(path.dirname(r.file), 'node_modules', '@larksuite', 'cli', 'bin', 'lark-cli.exe') : '';
    if (exe && fs.existsSync(exe)) cli = { file: exe, pre: [], shell: false };
    else if (r) cli = { file: r.file, pre: [], shell: !!r.shell };
    // 电脑上没装：用安装包里自带的那一份（见 office-cli.js 的 bundled）
    else { const b = officeCli.bundledCli('lark'); if (b) cli = { file: b, pre: [], shell: false }; }
  }
  cached = { at: Date.now(), cli };
  return cli;
}

export type RunResult = { code: number; out: string; err: string; json: any; error: any };
function parse(s: string) { const t = s.trim(); if (!t) return null; try { return JSON.parse(t); } catch (_) {} const i = t.lastIndexOf('\n{'); if (i >= 0) { try { return JSON.parse(t.slice(i + 1)); } catch (_) {} } return null; }

const childEnv = () => ({ ...cleanEnv(), LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1', ...(process.env.HOLA_FAKE_LARK_DIR ? { HOLA_FAKE_LARK_DIR: process.env.HOLA_FAKE_LARK_DIR } : {}) });
function spawnCli(cli: Cli, args: string[], o: any) {
  const all = [...cli.pre, ...args];
  if (cli.shell) return spawn(`"${cli.file}" ${all.map(winQuote).join(' ')}`, [], { ...o, shell: true, windowsHide: true });
  return spawn(cli.file, all, { ...o, windowsHide: true, detached: !IS_WIN });
}

// 跑一条命令，等它结束。input = 写进标准输入的内容（App Secret 走这里）
export async function run(args: string[], o: { input?: string; timeout?: number } = {}): Promise<RunResult> {
  const cli = await findCli();
  if (!cli) return { code: -1, out: '', err: '', json: null, error: { type: 'not_installed', message: T('这台电脑还没装飞书命令行（lark-cli）', 'The Feishu CLI (lark-cli) is not installed') } };
  return new Promise((resolve) => {
    const child = spawnCli(cli, args, { cwd: WORK_DIR, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, o.timeout || 60000);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: '', err: String(e.message), json: null, error: { type: 'spawn', message: e.message } }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const so = decodeOut(Buffer.concat(out)), se = decodeOut(Buffer.concat(err));
      const json = parse(so), ej = parse(se);
      const ok = code === 0 && (!json || json.ok !== false);
      resolve({ code: code ?? -1, out: so, err: se, json, error: ok ? null : ((ej && ej.error) || (json && json.error) || { type: 'exit', message: (se || so).trim().split('\n').slice(-3).join(' ').slice(0, 400) || `exit ${code}` }) });
    });
    if (o.input != null) child.stdin.end(o.input + '\n'); else child.stdin.end();
  });
}

// 现在的应用配置：{ appId, brand } 或 null（没配）
export async function appConfig(): Promise<{ appId: string; brand: string } | null> {
  const r = await run(['config', 'show'], { timeout: 20000 });
  const j = r.json && (r.json.data || r.json);
  return !r.error && j && j.appId ? { appId: String(j.appId), brand: String(j.brand || 'feishu') } : null;
}

// 老板自己填 App ID / App Secret（Secret 从标准输入交过去）
export async function configWithKeys(appId: string, secret: string, brand = 'feishu') {
  if (!/^cli_[A-Za-z0-9]+$/.test(appId)) return { error: T('App ID 一般是 cli_ 开头的一串字母数字', 'An App ID usually looks like cli_ followed by letters and digits') };
  if (!secret || /\s/.test(secret)) return { error: T('App Secret 不对', 'The App Secret looks wrong') };
  const r = await run(['config', 'init', '--app-id', appId, '--app-secret-stdin', '--brand', brand === 'lark' ? 'lark' : 'feishu'], { input: secret, timeout: 60000 });
  return r.error ? { error: errText(r.error) } : { ok: true };
}

// 扫码一键建应用（lark-cli config init --new）：它会一直等老板用飞书扫码确认。
// 我们读它的输出拿到网址交给页面画二维码；等它结束再报告结果。同一时间只跑一个
let creating: { child: any; url: string; error: string; done: boolean; ok: boolean; at: number } | null = null;
export function createState() { return creating ? { url: creating.url, error: creating.error, done: creating.done, ok: creating.ok } : null; }
export async function startCreate(onDone: (ok: boolean) => void) {
  if (creating && !creating.done) return { url: creating.url };
  const cli = await findCli();
  if (!cli) return { error: T('这台电脑还没装飞书命令行（lark-cli）', 'The Feishu CLI (lark-cli) is not installed') };
  const st = { child: null as any, url: '', error: '', done: false, ok: false, at: Date.now() };
  creating = st;
  const child = spawnCli(cli, ['config', 'init', '--new', '--brand', 'feishu'], { cwd: WORK_DIR, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  st.child = child;
  let all = '';
  const grab = (d: Buffer) => {
    all += decodeOut(d);
    const m = all.match(/https:\/\/[^\s"'<>]+/);
    if (m && !st.url) st.url = m[0];
  };
  child.stdout.on('data', grab);
  child.stderr.on('data', grab);
  const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 15 * 60 * 1000);
  child.on('error', (e) => { st.error = e.message; });
  child.on('close', (code) => {
    clearTimeout(timer);
    st.done = true;
    st.ok = code === 0;
    if (!st.ok && !st.error) { const ej = parse(all.slice(all.lastIndexOf('{"ok"') >= 0 ? all.lastIndexOf('{"ok"') : all.length)); st.error = ej && ej.error ? errText(ej.error) : T('没有建成（扫码超时或取消了）', 'Not created (the scan timed out or was cancelled)'); }
    onDone(st.ok);
  });
  // 网址一般一两秒就出来
  for (let i = 0; i < 50 && !st.url && !st.done; i++) await new Promise((r) => setTimeout(r, 100));
  return st.url ? { url: st.url } : { error: st.error || T('飞书命令行没有给出扫码网址', 'The Feishu CLI gave no link to scan') };
}
export function cancelCreate() { if (creating && !creating.done) { try { creating.child.kill(); } catch (_) {} } }

// 给老板（按 open_id）发一条 Markdown 消息，返回 message_id
let fileSeq = 0;
export async function sendMarkdown(openId: string, md: string): Promise<{ id?: string; error?: string }> {
  const name = `out-${process.pid}-${++fileSeq % 50}.md`;
  fs.writeFileSync(path.join(WORK_DIR, name), md);
  try {
    const r = await run(['im', '+messages-send', '--as', 'bot', '--user-id', openId, '--markdown', '@./' + name], { timeout: 30000 });
    if (r.error) return { error: errText(r.error) };
    const d = (r.json && (r.json.data || r.json)) || {};
    return { id: d.message_id || d.messageId || '' };
  } finally { try { fs.unlinkSync(path.join(WORK_DIR, name)); } catch (_) {} }
}

// 给老板发来的消息点个"收到"（OnIt），让他知道 Hola 在处理（失败不要紧）
export function ack(messageId: string) {
  if (!/^om_[\w-]+$/.test(messageId)) return;
  run(['im', 'reactions', 'create', '--as', 'bot', '--params', JSON.stringify({ message_id: messageId }), '--data', JSON.stringify({ reaction_type: { emoji_type: 'OnIt' } })], { timeout: 20000 }).catch(() => {});
}

export function errText(e: any) {
  if (!e) return '';
  if (typeof e === 'string') return e;
  const hint = e.hint ? `（${e.hint}）` : '';
  return String(e.message || e.type || 'error').slice(0, 300) + hint;
}

// ---------------------------------------------------------------- 长连接收消息
// lark-cli event consume im.message.receive_v1 --as bot：一行一个事件（NDJSON）。
// 约定：stderr 出现 "[event] ready" 才算连上；标准输入关闭 = 正常退出（所以一直开着不关）；不要 kill -9。
// 断了就隔一会儿重连（5 秒起，翻倍，最多 5 分钟）；登录 / 权限问题（退出码 3）不重连，等老板处理
type Listener = { child: any; ready: boolean; stopped: boolean; retry: number; error: string; timer: any };
// 收消息一条长连接；5.1.9 卡片按钮的点击（card.action.trigger）另开一条，互不影响
const listeners = new Map<string, Listener>();
const MSG_KEY = 'im.message.receive_v1', CARD_KEY = 'card.action.trigger';
const stateOf = (L?: Listener | null) => (L ? { ready: L.ready, error: L.error, running: !!L.child } : { ready: false, error: '', running: false });
export function listenState() { return stateOf(listeners.get(MSG_KEY)); }
export function cardListenState() { return stateOf(listeners.get(CARD_KEY)); }
export function listen(onEvent: (e: any) => void, onState: () => void) { return listenKey(MSG_KEY, onEvent, onState); }
export function listenCards(onEvent: (e: any) => void, onState: () => void) { return listenKey(CARD_KEY, onEvent, onState); }
async function listenKey(key: string, onEvent: (e: any) => void, onState: () => void) {
  stopKey(key);
  const L: Listener = { child: null, ready: false, stopped: false, retry: 0, error: '', timer: null };
  listeners.set(key, L);
  const start = async () => {
    if (L.stopped) return;
    const cli = await findCli();
    if (!cli) { L.error = T('没装飞书命令行', 'Feishu CLI not installed'); onState(); return; }
    const child = spawnCli(cli, ['event', 'consume', key, '--as', 'bot'], { cwd: WORK_DIR, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    L.child = child;
    let buf = '', ebuf = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try { onEvent(JSON.parse(line)); } catch (_) {}
      }
    });
    child.stderr.on('data', (d) => {
      ebuf = (ebuf + d).slice(-8000);
      if (!L.ready && /\[event\]\s*ready/.test(ebuf)) { L.ready = true; L.error = ''; L.retry = 0; onState(); }
    });
    child.on('error', (e) => { L.error = e.message; });
    child.on('close', (code) => {
      L.child = null;
      const was = L.ready;
      L.ready = false;
      if (L.stopped) { onState(); return; }
      const ej = parse(ebuf.slice(Math.max(0, ebuf.lastIndexOf('{"ok"'))));
      if (code !== 0) L.error = ej && ej.error ? errText(ej.error) : T(`飞书连接断了（${code}）`, `Feishu connection closed (${code})`);
      onState();
      // 登录 / 权限 / 参数问题：重连也没用。卡片按钮那条例外：老板在飞书里扫码开通"卡片回传交互"后要自己连上，所以每分钟再试一次
      if ((code === 3 || code === 2) && key !== CARD_KEY) return;
      if (key === CARD_KEY && /not subscribed|requires callbacks/i.test(L.error)) { L.timer = setTimeout(start, Number(process.env.HOLA_FEISHU_RETRY_MS) || 60000); if (L.timer.unref) L.timer.unref(); return; }
      const wait = Math.min(300000, 5000 * 2 ** (was ? 0 : L.retry++));
      L.timer = setTimeout(start, Number(process.env.HOLA_FEISHU_RETRY_MS) || wait);
      if (L.timer.unref) L.timer.unref();
    });
  };
  await start();
}
function stopKey(key: string) {
  const L = listeners.get(key);
  if (!L) return;
  L.stopped = true;
  clearTimeout(L.timer);
  // 关掉标准输入 = 让它自己正常退出（会顺带注销订阅）；5 秒还不走再结束它
  if (L.child) { try { L.child.stdin.end(); } catch (_) {} const c = L.child; setTimeout(() => { if (c.exitCode === null) { try { c.kill('SIGTERM'); } catch (_) {} } }, 5000).unref(); }
  listeners.delete(key);
}
export function stopListen() { for (const k of [...listeners.keys()]) stopKey(k); }

// ---------------------------------------------------------------- 5.1.9 交互卡片（带按钮）：发一张、改一张
// 内容写成文件交给 lark-cli（不走命令行，免得 Windows 弄坏引号和换行）
async function withFile<X>(obj: any, fn: (rel: string) => Promise<X>): Promise<X> {
  const name = `card-${process.pid}-${++fileSeq % 50}.json`;
  fs.writeFileSync(path.join(WORK_DIR, name), JSON.stringify(obj));
  try { return await fn('@./' + name); } finally { try { fs.unlinkSync(path.join(WORK_DIR, name)); } catch (_) {} }
}
export async function sendCard(openId: string, card: any): Promise<{ id?: string; error?: string }> {
  return withFile(card, async (f) => {
    const r = await run(['im', '+messages-send', '--as', 'bot', '--user-id', openId, '--msg-type', 'interactive', '--content', f], { timeout: 30000 });
    if (r.error) return { error: errText(r.error) };
    const d = (r.json && (r.json.data || r.json)) || {};
    return { id: d.message_id || d.messageId || '' };
  });
}
// 机器人发过的卡片换成新内容（卡片要带 config.update_multi）
export async function patchCard(messageId: string, card: any): Promise<{ ok?: boolean; error?: string }> {
  if (!/^om_[\w-]+$/.test(messageId)) return { error: 'bad message id' };
  return withFile({ content: JSON.stringify(card) }, async (f) => {
    const r = await run(['api', 'PATCH', `/open-apis/im/v1/messages/${messageId}`, '--as', 'bot', '--data', f], { timeout: 30000 });
    return r.error ? { error: errText(r.error) } : { ok: true };
  });
}

// ---------------------------------------------------------------- 安装
// 有 npm 就用 npm 装官方包（@larksuite/cli，安装时它自己下载对应系统的程序并校验）。Mac 装到 ~/.hola-tools（和 SETUP.command 一样，不用管理员密码）
let installing: Promise<any> | null = null;
export function install(): Promise<{ ok?: boolean; error?: string }> {
  if (installing) return installing;
  installing = (async () => {
    const npm = await resolveCmd('npm');
    if (!npm) return { error: T('要先装 Node.js（nodejs.org 下载安装包，装好后重开 HolaBot）', 'Install Node.js first (nodejs.org), then reopen HolaBot') };
    const args = ['install', '-g', ...(IS_WIN ? [] : ['--prefix', path.join(os.homedir(), '.hola-tools')]), '@larksuite/cli@latest'];
    return new Promise((resolve) => {
      const child = npm.shell ? spawn(`"${npm.file}" ${args.map(winQuote).join(' ')}`, [], { shell: true, windowsHide: true, env: cleanEnv() }) : spawn(npm.file, args, { windowsHide: true, env: cleanEnv() });
      let log = '';
      child.stdout.on('data', (d) => { log = (log + decodeOut(d)).slice(-4000); });
      child.stderr.on('data', (d) => { log = (log + decodeOut(d)).slice(-4000); });
      const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 10 * 60 * 1000);
      child.on('error', (e) => { clearTimeout(timer); resolve({ error: e.message }); });
      child.on('close', async (code) => {
        clearTimeout(timer);
        const cli = await findCli(true);
        resolve(code === 0 && cli ? { ok: true } : { error: T('没装上：', 'Install failed: ') + log.trim().split('\n').slice(-3).join(' ').slice(0, 300) });
      });
    });
  })().finally(() => { installing = null; });
  return installing;
}
export const isInstalling = () => !!installing;

// ---------------------------------------------------------------- 你本人的身份（5.1：@我、私聊我的消息转给 Hola，Hola 替你回）
// 机器人只看得到它在的群，所以"有人 @我"要以你本人的身份去搜。授权走设备码：拿到网址给页面，后台等你在飞书里点确认
export const USER_SCOPES = 'search:message im:message im:message.send_as_user';
let uauth: { url: string; error: string; done: boolean; ok: boolean; child: any } | null = null;
export const userAuthState = () => (uauth ? { url: uauth.url, error: uauth.error, done: uauth.done, ok: uauth.ok } : null);
export async function startUserAuth(onDone: (ok: boolean) => void) {
  if (uauth && !uauth.done) return { url: uauth.url };
  const r = await run(['auth', 'login', '--scope', USER_SCOPES, '--no-wait', '--json'], { timeout: 30000 });
  const d = (r.json && (r.json.data || r.json)) || {};
  const url = d.verification_url || d.verification_uri_complete || '';
  if (r.error || !url || !d.device_code) return { error: r.error ? errText(r.error) : T('飞书命令行没有给出授权网址', 'The Feishu CLI gave no authorization link') };
  const cli = await findCli();
  const st = { url, error: '', done: false, ok: false, child: null as any };
  uauth = st;
  const child = spawnCli(cli!, ['auth', 'login', '--device-code', String(d.device_code)], { cwd: WORK_DIR, env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  st.child = child;
  let all = '';
  child.stdout.on('data', (x) => { all += x; });
  child.stderr.on('data', (x) => { all += x; });
  const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 15 * 60 * 1000);
  child.on('close', (code) => {
    clearTimeout(timer);
    st.done = true;
    st.ok = code === 0;
    if (!st.ok) { const ej = parse(all.slice(Math.max(0, all.lastIndexOf('{"ok"')))); st.error = ej && ej.error ? errText(ej.error) : T('没有授权成功（超时或取消了）', 'Authorization did not finish (timed out or cancelled)'); }
    onDone(st.ok);
  });
  return { url };
}
// 你本人：{ openId, name } 或 null（没授权 / 过期）
// needs_refresh 不是过期：短的那张票（2 小时）到点了，长的那张（7 天）还在，下一次用你的身份调用时 lark-cli 自己会续上。
// 2026-11-10 老板电脑：关机一晚后状态是 needs_refresh，这里当成过期，"@我、私聊我"就再也不查了（一直显示"授权过期"），
// 而不查就永远续不上。认 available（lark-cli 自己说能不能用），没有这个字段的老版本再看 status。
export async function me(): Promise<{ openId: string; name: string } | null> {
  const r = await run(['auth', 'status', '--json'], { timeout: 20000 });
  const d = (r.json && (r.json.data || r.json)) || {};
  const u = (d.identities && d.identities.user) || d.user || null;
  if (r.error || !u || !u.openId) return null;
  const usable = typeof u.available === 'boolean' ? u.available : !u.status || /valid|ok|active|ready|needs_refresh/i.test(String(u.status));
  if (!usable) return null;
  return { openId: String(u.openId), name: String(u.userName || u.name || '') };
}
const iso = (ms: number) => { const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0'); const off = -d.getTimezoneOffset(); const s = off >= 0 ? '+' : '-'; return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${s}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`; };
// 从 since 起：@我 的消息，加上别人私聊我的消息（不含我自己发的、不含机器人发的）
export async function searchMine(since: number): Promise<any[]> {
  const base = ['im', '+messages-search', '--as', 'user', '--start', iso(since), '--page-size', '50', '--no-reactions', '--format', 'json'];
  const out: any[] = [];
  for (const extra of [['--is-at-me'], ['--chat-type', 'p2p', '--exclude-sender-type', 'bot']]) {
    const r = await run([...base, ...extra], { timeout: 40000 });
    if (r.error) throw new Error(errText(r.error));
    const d = (r.json && (r.json.data || r.json)) || {};
    const list = Array.isArray(d) ? d : (d.messages || d.items || []);
    for (const m of list) out.push({ ...m, _kind: extra[0] === '--is-at-me' ? 'at' : 'dm' });
  }
  return out;
}
// 以机器人的身份回复群里那条消息（5.7.3 群里 @机器人：回在那条消息下面，大家都看得到）
export async function replyAsBot(messageId: string, md: string): Promise<{ ok?: boolean; error?: string }> {
  if (!/^om_[\w-]+$/.test(messageId)) return { error: 'bad message id' };
  const name = `breply-${process.pid}-${++fileSeq % 50}.md`;
  fs.writeFileSync(path.join(WORK_DIR, name), md);
  try {
    const r = await run(['im', '+messages-reply', '--as', 'bot', '--message-id', messageId, '--markdown', '@./' + name], { timeout: 30000 });
    return r.error ? { error: errText(r.error) } : { ok: true };
  } finally { try { fs.unlinkSync(path.join(WORK_DIR, name)); } catch (_) {} }
}
// 以你本人的身份回复那条消息（引用回复，回到原来的群或私聊）
export async function replyAsUser(messageId: string, md: string): Promise<{ ok?: boolean; error?: string }> {
  if (!/^om_[\w-]+$/.test(messageId)) return { error: 'bad message id' };
  const name = `reply-${process.pid}-${++fileSeq % 50}.md`;
  fs.writeFileSync(path.join(WORK_DIR, name), md);
  try {
    const r = await run(['im', '+messages-reply', '--as', 'user', '--message-id', messageId, '--markdown', '@./' + name], { timeout: 30000 });
    return r.error ? { error: errText(r.error) } : { ok: true };
  } finally { try { fs.unlinkSync(path.join(WORK_DIR, name)); } catch (_) {} }
}
