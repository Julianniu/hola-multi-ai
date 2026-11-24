// Hola · 钉钉官方命令行 dws（github.com/DingTalk-Real-AI/dingtalk-workspace-cli，Apache-2.0）的薄封装：
// 找到它、扫码登录（你本人的身份）、实时收"@我"和"私聊我"、查未读 DING、以你本人的身份回消息。
// 登录凭据由 dws 自己存进系统钥匙串，Hola 不碰。组织要先由管理员在开发者后台打开"CLI 访问管理"（官方共创阶段的要求）。
// 输出约定按官方 dingtalk-event / dingtalk-chat 技能：--flatten -f ndjson 一行一个事件，stderr 出现 "[event] ready" 才算连上。
// 2026-11-07 照文档写成。2026-11-08 在老板电脑上实测（dws 1.0.67）：`event +listen-im` 不认 --flatten（一启动就报 unknown flag 退出，
// 所以 5.1.0–5.1.13 从来没收到过钉钉消息），改用文档里的底层写法 `event consume <EventKey> --flatten`，@我 和全部单聊都能连上。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import core from '../core.js';
import members from '../members.js';
import officeCli from '../office-cli.js';

const { IS_WIN, DATA_DIR, T } = core;
const { resolveCmd, winQuote, cleanEnv } = members;

const WORK_DIR = path.join(DATA_DIR, 'dingtalk');
fs.mkdirSync(WORK_DIR, { recursive: true });

type Cli = { file: string; pre: string[]; shell: boolean };
let cached: { at: number; cli: Cli | null } | null = null;
export async function findCli(fresh?: boolean): Promise<Cli | null> {
  if (!fresh && cached && Date.now() - cached.at < 60000) return cached.cli;
  let cli: Cli | null = null;
  const env = process.env.HOLA_DWS_CLI;
  if (env) cli = /\.[cm]?js$/i.test(env) ? { file: process.execPath, pre: [env], shell: false } : { file: env, pre: [], shell: IS_WIN && /\.(cmd|bat)$/i.test(env) };
  else {
    const r = await resolveCmd('dws');
    // Windows 上 npm 装的是 dws.cmd 转接（cmd → node bin/dws.js → vendor/dws.exe）：直接用它背后的 dws.exe。
    // 经过 cmd.exe 时，多行文字会在第一个换行处把整条命令切断（2026-11-16 老板那张四行的草稿：后面的 --yes 丢了，钉钉报"需要用户确认"）
    const exe = r && r.shell ? path.join(path.dirname(r.file), 'node_modules', 'dingtalk-workspace-cli', 'vendor', 'dws.exe') : '';
    if (r) cli = exe && fs.existsSync(exe) ? { file: exe, pre: [], shell: false } : { file: r.file, pre: [], shell: !!r.shell };
    // 电脑上没装：用安装包里自带的那一份（见 office-cli.js 的 bundled）
    else { const b = officeCli.bundledCli('dws'); if (b) cli = { file: b, pre: [], shell: false }; }
  }
  cached = { at: Date.now(), cli };
  return cli;
}
const childEnv = () => ({ ...cleanEnv(), ...(process.env.HOLA_FAKE_DWS_DIR ? { HOLA_FAKE_DWS_DIR: process.env.HOLA_FAKE_DWS_DIR } : {}) });
function spawnCli(cli: Cli, args: string[], o: any) {
  const all = [...cli.pre, ...args];
  if (cli.shell) return spawn(`"${cli.file}" ${all.map(winQuote).join(' ')}`, [], { ...o, shell: true, windowsHide: true });
  return spawn(cli.file, all, { ...o, windowsHide: true, detached: !IS_WIN });
}
function parse(s: string) { const t = s.trim(); if (!t) return null; try { return JSON.parse(t); } catch (_) {} const i = t.lastIndexOf('\n{'); if (i >= 0) { try { return JSON.parse(t.slice(i + 1)); } catch (_) {} } return null; }

// input：从 stdin 交给 dws 的正文（见 replyAsUser）
export async function run(args: string[], timeout = 60000, input?: string): Promise<{ code: number; json: any; error: string }> {
  const cli = await findCli();
  if (!cli) return { code: -1, json: null, error: T('这台电脑还没装钉钉命令行（dws）', 'The DingTalk CLI (dws) is not installed') };
  return new Promise((resolve) => {
    const child = spawnCli(cli, args, { cwd: WORK_DIR, env: childEnv(), stdio: [input != null ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    if (input != null) { child.stdin.on('error', () => {}); child.stdin.end(input, 'utf8'); }
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, timeout);
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, json: null, error: e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const so = Buffer.concat(out).toString('utf8'), se = Buffer.concat(err).toString('utf8');
      const json = parse(so), ej = parse(se);
      const e = code === 0 ? '' : String((ej && (ej.error && (ej.error.message || ej.error))) || (json && json.error && (json.error.message || json.error)) || se.trim().split('\n').slice(-2).join(' ') || `exit ${code}`).slice(0, 300);
      resolve({ code: code ?? -1, json, error: e });
    });
  });
}

// 登录了没有：dws auth status 成功 = 已登录
export async function loggedIn() { const r = await run(['auth', 'status', '-f', 'json'], 20000); return r.code === 0 && !(r.json && r.json.loggedIn === false); }

// 扫码登录（设备码，不用开浏览器回调）：读出授权网址给页面，等 dws 自己结束
let login: { child: any; url: string; error: string; done: boolean; ok: boolean } | null = null;
export const loginState = () => (login ? { url: login.url, error: login.error, done: login.done, ok: login.ok } : null);
export async function startLogin(onDone: (ok: boolean) => void) {
  if (login && !login.done) return { url: login.url };
  const cli = await findCli();
  if (!cli) return { error: T('这台电脑还没装钉钉命令行（dws）', 'The DingTalk CLI (dws) is not installed') };
  const st = { child: null as any, url: '', error: '', done: false, ok: false };
  login = st;
  const child = spawnCli(cli, ['auth', 'login', '--device'], { cwd: WORK_DIR, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  st.child = child;
  let all = '';
  const grab = (d: Buffer) => { all += d.toString('utf8'); const m = all.match(/https:\/\/[^\s"'<>]+/); if (m && !st.url) st.url = m[0]; };
  child.stdout.on('data', grab);
  child.stderr.on('data', grab);
  const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 15 * 60 * 1000);
  child.on('error', (e) => { st.error = e.message; });
  child.on('close', (code) => {
    clearTimeout(timer);
    st.done = true;
    st.ok = code === 0;
    if (!st.ok && !st.error) st.error = /CLI\s*访问|未开启|admin|管理员/i.test(all) ? T('你们组织还没开通钉钉 CLI：请管理员在钉钉开发者后台"CLI 访问管理"里打开，或者在登录页点"立即申请"', 'Your organization has not enabled the DingTalk CLI yet: ask an admin to turn on "CLI access" in the developer console, or apply on the sign-in page') : T('没有登录成功（超时或取消了）', 'Sign-in did not finish (timed out or cancelled)');
    onDone(st.ok);
  });
  for (let i = 0; i < 50 && !st.url && !st.done; i++) await new Promise((r) => setTimeout(r, 100));
  return st.url ? { url: st.url } : { error: st.error || T('钉钉命令行没有给出登录网址', 'The DingTalk CLI gave no sign-in link') };
}

// ---------------------------------------------------------------- 实时收消息（@我 / 私聊我）
type Stream = { kind: string; child: any; ready: boolean; stopped: boolean; retry: number; error: string; timer: any };
const streams = new Map<string, Stream>();
export const streamState = () => Object.fromEntries([...streams].map(([k, s]) => [k, { ready: s.ready, error: s.error }]));
// 官方 IM EventKey（dingtalk-event 技能 references/event-im-keys.md）
export const EVENT_KEYS = { 'at-me': 'user_im_message_receive_at', 'all-direct': 'user_im_message_receive_o2o_all' } as const;
export async function listen(kind: 'at-me' | 'all-direct', onEvent: (e: any) => void, onState: () => void) {
  stop(kind);
  const S: Stream = { kind, child: null, ready: false, stopped: false, retry: 0, error: '', timer: null };
  streams.set(kind, S);
  const start = async () => {
    if (S.stopped) return;
    const cli = await findCli();
    if (!cli) { S.error = T('没装钉钉命令行', 'DingTalk CLI not installed'); onState(); return; }
    const child = spawnCli(cli, ['event', 'consume', EVENT_KEYS[kind], '--flatten', '-f', 'ndjson'], { cwd: WORK_DIR, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    S.child = child;
    let buf = '', ebuf = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) { try { onEvent({ ...JSON.parse(line), _kind: kind }); } catch (_) {} }
      }
    });
    child.stderr.on('data', (d) => {
      ebuf = (ebuf + d).slice(-8000);
      if (!S.ready && /\[event\]\s*ready/.test(ebuf)) { S.ready = true; S.error = ''; S.retry = 0; onState(); }
    });
    child.on('error', (e) => { S.error = e.message; });
    child.on('close', (code) => {
      S.child = null;
      const was = S.ready;
      S.ready = false;
      if (S.stopped) { onState(); return; }
      if (code !== 0) S.error = (ebuf.trim().split('\n').pop() || T(`钉钉连接断了（${code}）`, `DingTalk connection closed (${code})`)).slice(0, 300);
      onState();
      const wait = Math.min(300000, 5000 * 2 ** (was ? 0 : S.retry++));
      S.timer = setTimeout(start, Number(process.env.HOLA_FEISHU_RETRY_MS) || wait);
      if (S.timer.unref) S.timer.unref();
    });
  };
  await start();
}
export function stop(kind?: string) {
  for (const [k, S] of [...streams]) {
    if (kind && k !== kind) continue;
    S.stopped = true;
    clearTimeout(S.timer);
    if (S.child) { try { S.child.stdin.end(); } catch (_) {} const c = S.child; setTimeout(() => { if (c.exitCode === null) { try { c.kill('SIGTERM'); } catch (_) {} } }, 5000).unref(); }
    streams.delete(k);
  }
}

// 未读的 DING（没有实时事件，隔一会儿查一次）
export async function unreadDings(): Promise<any[]> {
  const r = await run(['ding', 'message', 'list', '--type', 'UNREAD', '--cursor', '0', '--format', 'json'], 30000);
  if (r.code !== 0 || !r.json) return [];
  const d = r.json.data || r.json.result || r.json;
  return Array.isArray(d) ? d : (d.list || d.items || d.dingList || []);
}

// 以你本人的身份回：群用 conversation_id，单聊用对方的 open_dingtalk_id（官方"事件驱动回复的精确 ID 映射"）
export async function replyAsUser(target: { group?: string; openId?: string }, text: string) {
  const to = target.group ? ['--group', target.group] : target.openId ? ['--open-dingtalk-id', target.openId] : null;
  if (!to) return { error: T('不知道回到哪里', 'No reply target') };
  // --yes：dws 把"以本人身份发消息"标成 confirmation=user_required，不带就报"需要用户确认，当前环境无法交互"（2026-11-09 老板实测发不出去）。
  // 走到这里的都已经确认过了：老板点了"发送"、在主脑私聊里说了"就这么回"，或者老板自己打开了"简单的直接回"。
  // 只能经 cmd 的转接脚本运行时（没找到程序本体）：正文不能放在命令行上（换行会把命令切断，引号、% 也会被 cmd 改掉），改从 stdin 给
  const cli = await findCli();
  const piped = !!(cli && cli.shell);
  const body = piped ? ['--text', '-', '--body-stdin'] : ['--text', text];
  const r = await run(['chat', '+messages-send', '--as', 'user', ...to, ...body, '--yes', '--format', 'json'], 30000, piped ? text : undefined);
  return r.code === 0 ? { ok: true } : { error: r.error };
}

// 当前登录的是谁（auth status 给 user_id / user_name，没有 openDingTalkId）：用来认出"私聊里老板自己发的"
let meCache: { at: number; me: { id: string; name: string } | null } | null = null;
export async function me(): Promise<{ id: string; name: string } | null> {
  if (meCache && Date.now() - meCache.at < 10 * 60000) return meCache.me;
  const r = await run(['auth', 'status', '-f', 'json'], 20000);
  const j = r.json || {};
  const v = r.code === 0 && (j.user_id || j.user_name) ? { id: String(j.user_id || ''), name: String(j.user_name || '') } : null;
  meCache = { at: Date.now(), me: v };
  return v;
}

// 聊天消息里的图片 / 视频 / 语音 / 文件：消息正文只给 mediaId，要用 download-media 下载（需要消息 ID 和会话 ID）
export async function downloadMedia(o: { mediaId: string; msgId: string; chatId: string; dir: string }): Promise<{ file?: string; error?: string }> {
  try { fs.mkdirSync(o.dir, { recursive: true }); } catch (_) {}
  const before = new Set(fs.readdirSync(o.dir));
  const r = await run(['chat', 'message', 'download-media', '--type', 'mediaId', '--resource-id', o.mediaId, '--message-id', o.msgId, '--open-conversation-id', o.chatId, '--output', o.dir + path.sep, '-f', 'json'], 120000);
  const got = fs.readdirSync(o.dir).filter((f) => !before.has(f));
  const named = r.json && r.json.output ? path.basename(String(r.json.output)) : '';
  const file = got.includes(named) ? named : got[0];
  if (r.code === 0 && file) return { file: path.join(o.dir, file) };
  return { error: r.error || T('没下载下来', 'Download failed') };
}

// 聊天里发来的文件（钉盘里的）：dws drive download --node <fileId> --output <目录>/，回 { savedPath, success }（2026-11-10 用真的 dws 试过）
export async function downloadFile(o: { node: string; dir: string }): Promise<{ file?: string; error?: string }> {
  if (!/^[\w-]{6,80}$/.test(o.node)) return { error: 'bad file id' };
  try { fs.mkdirSync(o.dir, { recursive: true }); } catch (_) {}
  const before = new Set(fs.readdirSync(o.dir));
  const r = await run(['drive', 'download', '--node', o.node, '--output', o.dir + path.sep, '-f', 'json'], 300000);
  const got = fs.readdirSync(o.dir).filter((f) => !before.has(f));
  const named = r.json && (r.json.savedPath || r.json.output) ? path.basename(String(r.json.savedPath || r.json.output)) : '';
  const file = got.includes(named) ? named : got[0];
  if (r.code === 0 && file) return { file: path.join(o.dir, file) };
  return { error: r.error || T('没下载下来', 'Download failed') };
}

// 一场日程的详情（日程邀请里带着"日程ID"）：标题、起止时间、组织人、老板自己接没接受、入会链接。
// 2026-11-24 用真的 dws 1.0.69 和安装包里带的 1.0.67 试过：`calendar event get --id` 回 { result: { summary, start.dateTime, end.dateTime,
// organizer.displayName, attendees[{ self, responseStatus: accepted|declined|tentative|needsAction }], status, onlineMeetingInfo.url } }
export type CalEvent = { title: string; start: number; end: number; organizer: string; mine: string; cancelled: boolean; join: string };
export async function calendarEvent(id: string): Promise<{ event?: CalEvent; error?: string }> {
  if (!id || !/^[\w+/=.-]{4,200}$/.test(id)) return { error: 'bad event id' };
  const r = await run(['calendar', 'event', 'get', '--id', id, '-f', 'json'], 30000);
  const e = r.json && (r.json.result || (r.json.data && (r.json.data.result || r.json.data)) || r.json);
  if (r.code !== 0 || !e || !(e.start || e.summary)) return { error: r.error || T('没查到这场日程', 'Event not found') };
  const at = (v: any) => { const t = Date.parse(String((v && (v.dateTime || v.date)) || '')); return isNaN(t) ? 0 : t; };
  const self = (e.attendees || []).find((a: any) => a && a.self);
  return { event: { title: String(e.summary || ''), start: at(e.start), end: at(e.end), organizer: String((e.organizer && e.organizer.displayName) || ''),
    mine: e.organizer && e.organizer.self ? 'accepted' : String((self && self.responseStatus) || ''), cancelled: /cancel/i.test(String(e.status || '')), join: String((e.onlineMeetingInfo && e.onlineMeetingInfo.url) || '') } };
}

// 一场会的 AI 听记：钉钉自己的摘要、逐字稿（谁说了什么）、它抽出来的待办。听记通知里的 minutesId 就是这里要的 taskUuid。
// 2026-11-24 用真的 dws 试过（1.0.69，安装包里带的 1.0.67 也有这条命令）：`minutes +detail --id <taskUuid> --artifacts basic,summary,transcript,todos`
// 回 { basic.result{title,duration,startTime}, summary.result.fullSummary, transcript.paragraphList[{nickName,paragraph}], todos.result.items[{title}] }。
// 有一样没取到时 dws 回非 0，但已经取到的照样在输出里：逐字稿和摘要有一样就算读到了。
export type MinutesDoc = { title: string; duration: number; summary: string; transcript: string; todos: string[] };
export async function minutesDetail(id: string): Promise<{ doc?: MinutesDoc; error?: string }> {
  if (!id || !/^[\w+/=.~-]{6,200}$/.test(id)) return { error: 'bad minutes id' };
  const r = await run(['minutes', '+detail', '--id', id, '--artifacts', 'basic,summary,transcript,todos', '-f', 'json'], 120000);
  const j = r.json && (r.json.data && (r.json.data.transcript || r.json.data.summary || r.json.data.basic) ? r.json.data : r.json);
  if (!j || typeof j !== 'object') return { error: r.error || T('没读到听记', 'Could not read the minutes') };
  const res = (x: any) => (x && x.result) || x || {};
  const basic = res(j.basic), sum = res(j.summary), tr = j.transcript || {}, td = res(j.todos);
  const paras: any[] = tr.paragraphList || (tr.result && tr.result.paragraphList) || [];
  const transcript = paras.map((p) => { const who = String(p.nickName || (p.speakerDisplay && p.speakerDisplay.nickName) || '').trim(), say = String(p.paragraph || (p.sentenceList || []).map((s: any) => s.sentence || s.text || '').join('') || '').trim(); return say ? `${who || '?'}：${say}` : ''; }).filter(Boolean).join('\n');
  const summary = String(sum.fullSummary || sum.summary || '').trim();
  const todos = (td.items || td.dingtalkTodoList || []).map((x: any) => String((x && x.title) || '').trim()).filter(Boolean).slice(0, 30);
  if (!transcript && !summary) return { error: r.error || T('这条听记还没有文字（可能还在生成，或者没有权限看）', 'These minutes have no text yet (still generating, or no permission)') };
  return { doc: { title: String(basic.title || ''), duration: Number(basic.duration) || 0, summary, transcript, todos } };
}

// 安装：有 npm 就用 npm 装官方包（Mac 装到 ~/.hola-tools，不用管理员密码）
let installing: Promise<any> | null = null;
export const isInstalling = () => !!installing;
export function install(): Promise<{ ok?: boolean; error?: string }> {
  if (installing) return installing;
  installing = (async () => {
    const npm = await resolveCmd('npm');
    if (!npm) return { error: T('要先装 Node.js（nodejs.org 下载安装包，装好后重开 HolaBot）', 'Install Node.js first (nodejs.org), then reopen HolaBot') };
    const args = ['install', '-g', ...(IS_WIN ? [] : ['--prefix', path.join(os.homedir(), '.hola-tools')]), 'dingtalk-workspace-cli@latest'];
    return new Promise((resolve) => {
      const env = { ...cleanEnv(), DWS_NO_SKILLS: '1' };
      const child = npm.shell ? spawn(`"${npm.file}" ${args.map(winQuote).join(' ')}`, [], { shell: true, windowsHide: true, env }) : spawn(npm.file, args, { windowsHide: true, env });
      let log = '';
      child.stdout.on('data', (d) => { log = (log + d).slice(-4000); });
      child.stderr.on('data', (d) => { log = (log + d).slice(-4000); });
      const timer = setTimeout(() => { try { child.kill(); } catch (_) {} }, 10 * 60 * 1000);
      child.on('error', (e) => { clearTimeout(timer); resolve({ error: e.message }); });
      child.on('close', async (code) => { clearTimeout(timer); const cli = await findCli(true); resolve(code === 0 && cli ? { ok: true } : { error: T('没装上：', 'Install failed: ') + log.trim().split('\n').slice(-3).join(' ').slice(0, 300) }); });
    });
  })().finally(() => { installing = null; });
  return installing;
}
