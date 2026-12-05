// Hola · 网页服务：核对门牌和来源，把请求分给各组接口，启动（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import searchDb from '../db.js';
import recall from '../recall.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import office from '../../office.js';
import { spawn } from 'node:child_process';
import m97 from '../core.js';
const { EN, ATTACH_DIR, DATA_DIR, HIDDEN, IS_WIN, MEMORY_NAME, PORT, PROFILE_FIELDS, ROOT, T, WORKSPACE, avatarFile, broadcast, clients, fileExists, profile, publicProfile, saveProfile, saveSettings, settings, syncLang } = m97;
import m98 from '../members.js';
const { EFFORTS, MODEL_RE, ORDER, PALETTE, PARSERS, RELAY_PARSERS, buildMembers, checkAll, checkChanged, customMembers, members, modelChoices, publicMembers, relays, saveCustomMembers, saveRelays, splitArgs } = m98;
import m99 from '../convs.js';
const { folderProblem, childrenOf, ensureAllGroup, ensureDm, ensureHub, finishAttachment, broadcastConvList, broadcastProjects, broadcastState, convDir, homeDir, TEXT_DIR, convList, convSummary, convertOffice, convs, createConv, fileInfo, loadConvs, newMsg, projects, readMemory, rt, safeJoin, saveConv, saveProjects, saveTimers, uniqueName } = m99;
import m100 from '../run.js';
const { API_EFFORTS, remoteModels, testMember } = m100;
import m101 from '../skills.js';
const { SKILLS_DIR, broadcastSkills, importSkill, listSkills, saveSkillMeta, skillMeta, writeSkill } = m101;
import m102 from '../engine.js';
const { hubRunning, answerRuleHint, anyRunning, answerPlan, cancelItem, decide, escalate, onBossMessage, pendingDecision, pump, reassign, resumeWork, stopConv } = m102;
import m103 from '../wick-env.js';
const { startEnvProbe, envNotes, setEnvNote } = m103;
import m104 from '../wick-cards.js';
const { allCards, cardLine, recommendTeam, runHealth } = m104;
import m105 from '../core.js';
const { DEMO, wick, noFlush } = m105;
import m106 from '../wick-guard.js';
const { findTraps } = m106;
import m107 from '../wick-trace.js';
const { providerOf } = m107;
import m108 from '../wick-team.js';
const { callTeamTool } = m108;
import m109 from '../wick-api.js';
const { spentToday } = m109;
import m110 from '../library.js';
const { LIBRARY_DIR, PIN_BUDGET, attachFromLibrary, deleteFromLibrary, libraryFile, listLibrary, setPinned } = m110;
import m111 from '../build-check.js';
const { BUILD } = m111;
import m112 from '../browser.js';
const { answerAsk, browserState, callTool } = m112;
import mcp from '../mcp.js';
import officeCli from '../office-cli.js';
import account from '../account.js';
import * as code from '../code/routes.ts';
import * as create from '../create/routes.ts';
import * as im from '../im/routes.ts';
import * as ai from '../ai/routes.ts';
import * as feishu from '../im/bridge.ts';
import * as canvasChat from '../create/chat.ts';
import * as cardsMod from '../im/cards.ts';
import * as routinesMod from '../im/routines.ts';
import * as skillLinks from '../im/skilllink.ts';
import * as handover from '../im/handover.ts';
import { MIME, sendFile, readBody, readRaw, openPath, previewFile, delConv, providersOf, cloudVersions, sendWebIndex, localHost, PAGE_TOKEN, state } from './shared.ts';
import { handleGet } from './get.ts';
import { handleUpload } from './uploads.ts';
import * as postChat from './post-chat.ts';
import * as postTools from './post-tools.ts';
import * as postTeam from './post-team.ts';
account.setVersion(BUILD.version);
account.startHeartbeat();

export const server = http.createServer(async (req: any, res: any) => {
  if (!localHost(req.headers.host)) { res.writeHead(403); return res.end('forbidden'); }
  const url = new URL(req.url, 'http://localhost');
  const json = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  // 5.0 新页面（聊天、编程、创作都在里面）：首页就是它；index.html 每次现读，把这次启动的口令放进去
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/web' || url.pathname === '/web/' || url.pathname === '/web/index.html')) return sendWebIndex(res);
  if (req.method === 'GET' && /^\/web\/assets\/[\w.@-]+$/.test(url.pathname)) return sendFile(res, path.join(ROOT, 'public', 'web', 'assets', path.basename(url.pathname)), false, true, req, 'public, max-age=31536000, immutable');
  // 编程 / 创作的接口：比别的接口多核对一个口令（读写代码、开终端最敏感）
  if (/^\/api\/(code|create)\//.test(url.pathname)) {
    if (req.headers['x-hola-token'] !== PAGE_TOKEN && url.searchParams.get('t') !== PAGE_TOKEN) return json({ error: 'token' }, 403);
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if ((origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) || req.headers['x-hola'] !== '1') { res.writeHead(403); return res.end('forbidden'); }
      const locked = account.gate(url.pathname);
      if (locked) return json(locked, 401);
    }
    try {
      const ctx = { req, res, url, json, body: () => readBody(req), raw: (limit) => readRaw(req, limit), sendFile, openPath };
      if (url.pathname.startsWith('/api/code/') ? await code.handle(ctx) : await create.handle(ctx)) return;
    } catch (e) { return json({ error: e.message }, 500); }
    return json({ error: 'not found' }, 404);
  }

  if (req.method === 'GET') {
    // 各组接口：认得的就处理（随便返回什么都算处理了），不认得的明确返回 false
    if (await im.handleGet(url, json)) return;
    if (await ai.handleGet(url, json, res)) return;
    if ((await handleGet(req, res, url, json)) !== false) return;
    res.writeHead(404);
    return res.end('not found');
  }

  if (req.method === 'POST' && (url.pathname.startsWith('/api/'))) {
    // 只接受 Hola 自己页面发来的请求
    const origin = req.headers.origin;
    const okOrigin = !origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (!okOrigin || req.headers['x-hola'] !== '1') { res.writeHead(403); return res.end('forbidden'); }
    // 没登录 HolaBot：除了登录本身，别的都不让做（老板定的：不登录不能用）
    const locked = account.gate(url.pathname);
    if (locked) return json(locked, 401);

    if ((await handleUpload(req, res, url, json)) !== false) return;
    const body = await readBody(req);
    const c = body.conv ? convs.get(body.conv) : null;
    if (await im.handlePost(url, json, body)) return;
    if (await ai.handlePost(url, json, body)) return;
    for (const g of [postChat, postTools, postTeam]) if ((await g.handle(req, res, url, json, body, c)) !== false) return;
  }
  res.writeHead(404);
  res.end('not found');
});

loadConvs();

// 同一份数据只能开一个 Hola（比如压缩包版和桌面版同时开着，会把对话记录写乱）：
// 数据目录里的 hola.lock 记下正在用它的端口；启动前先问一下那个端口，确实是用这份数据的 Hola 就不启动
const LOCK_FILE = path.join(DATA_DIR, 'hola.lock');
async function otherInstance() {
  try {
    const l = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
    if (!l.port || l.pid === process.pid) return 0;
    const j = await (await fetch(`http://127.0.0.1:${l.port}/api/ping`, { signal: AbortSignal.timeout(1500) })).json();
    return j.app === 'hola' && path.resolve(String(j.data || '')) === path.resolve(DATA_DIR) ? l.port : 0;
  } catch (_) { return 0; }
}
otherInstance().then((other) => {
  if (other) {
    console.error(`ANOTHER_INSTANCE：这份数据（${DATA_DIR}）已经有一个 Hola 在用了：http://localhost:${other}`);
    noFlush();
    process.exit(3);
  }
  server.listen(PORT, '127.0.0.1', onListening);
});
process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')).pid === process.pid) fs.unlinkSync(LOCK_FILE); } catch (_) {} });

function onListening() {
  try { fs.writeFileSync(LOCK_FILE, JSON.stringify({ pid: process.pid, port: PORT })); } catch (_) {}
  const link = `http://localhost:${PORT}`;
  console.log(`Hola 已启动：${link}  工作文件夹：${WORKSPACE}`);
  if (!HIDDEN) {
    console.log('\n  关掉这个窗口 Hola 就会停止。平时双击桌面的 Hola 图标更方便。\n');
    if (!process.env.NO_OPEN) {
      if (IS_WIN) spawn('cmd', ['/c', 'start', '', link], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      else if (process.platform === 'darwin') spawn('open', [link], { detached: true, stdio: 'ignore' }).unref();
    }
  }
  // 队友在线检查做完，再把重启前没做完的活接着做（wick resume）
  checkAll().then(() => { for (const cc of convs.values()) { try { resumeWork(cc); } catch (_) {} } }).catch(() => {});
  // 定期体检（wick health）：启动 1 分钟后一次，之后每 6 小时（演示模式不跑）
  if (wick('health') && !process.argv.includes('--demo')) { setTimeout(() => runHealth().catch(() => {}), 60000).unref(); setInterval(() => runHealth().catch(() => {}), 6 * 3600e3).unref(); }
  startEnvProbe();
  officeCli.startOfficeCli();
  // 搜索索引（本机数据库）：启动 3 秒后在后台对一遍，不拖慢打开
  setTimeout(() => searchDb.syncAll([...convs.values()]), 3000).unref();
  // 长期记忆的索引（本机小模型）：模型在就补索引，不在就在后台下载一次
  setTimeout(() => recall.start(() => [...convs.values()]), Number(process.env.HOLA_RECALL_START_MS) || 6000).unref();
  // 飞书桥和提醒（5.1）：开着就连上飞书；提醒到点由主脑在主脑私聊里说
  feishu.startBridge();
  // 创作画布旁边的 Hola 对话框（5.1）
  canvasChat.startCanvasChat();
  // 卡片式交互（5.1.3）：队友回复里的【卡片】画成能点的卡片
  cardsMod.startCards();
  // 定时任务和监控（5.1.4）：由 Hola 来跑，"动态"面板里看得见、停得掉
  routinesMod.startRoutines();
  skillLinks.startSkillLinks();
  handover.startHandover();
}

server.on('error', (e: any) => {
  if (e.code === 'EADDRINUSE') console.log(`端口 ${PORT} 已被占用：Hola 可能已经在运行了，直接打开 http://localhost:${PORT} 即可。`);
  else console.error(e);
  if (e.code === 'EADDRINUSE') noFlush();
  process.exit(e.code === 'EADDRINUSE' ? 0 : 1);
});

// 静默运行时：窗口全部关掉、也没有活在跑，30 分钟后自动退出
if (HIDDEN) {
  setInterval(() => {
    if (!clients.size && !anyRunning() && !feishu.isOn() && Date.now() - state.lastClientAt > 30 * 60 * 1000) process.exit(0);
  }, 60 * 1000);
}



export { MIME, sendFile, readBody, openPath };
