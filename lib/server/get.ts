import taskMemory from '../memory/context-inspection.js';
import searchDb from '../db.js';
import recall from '../recall.js';
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
const { EN, DATA_DIR, ROOT, WORKSPACE, avatarFile, clients, fileExists, profile, publicProfile, settings } = core;
import roster from '../members.js';
const { members, publicMembers } = roster;
import convStore from '../convs.js';
const { childrenOf, convDir, convList, convSummary, convs, projects, safeJoin } = convStore;
import skillStore from '../skills.js';
const { listSkills } = skillStore;
import wickEnv from '../wick-env.js';
const { envNotes } = wickEnv;
import memberCards from '../wick-cards.js';
const { allCards, cardLine, recommendTeam } = memberCards;
import wickApi from '../wick-api.js';
const { spentToday, spendByDay } = wickApi;
import library from '../library.js';
const { LIBRARY_DIR, PIN_BUDGET, libraryFile, listLibrary } = library;
import buildInfo from '../build-check.js';
const { BUILD } = buildInfo;
import browser from '../browser.js';
const { browserState } = browser;
import mcp from '../mcp.js';
import officeCli from '../office-cli.js';
import account from '../account.js';
import * as code from '../code/routes.ts';
import { dingArrivals } from '../im/inbox.ts';
import { sendFile, previewFile, providersOf, cloudVersions, state, PAGE_TOKEN } from './shared.ts';

// Hola · GET 接口（页面、文件、预览、对话内容、事件推送）（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）

// 处理了就返回 true；不认得的交回去（最后统一回 404）
export async function handleGet(req: any, res: any, url: URL, json: (o: any, code?: number) => void): Promise<any> {
  const done = (o: any, code?: number) => { json(o, code); return true; };
    // 老的聊天页（4.x）：换到新页面以后再留一个版本，出问题时还能打开
    if (url.pathname === '/classic' || url.pathname === '/classic/') return sendFile(res, path.join(ROOT, 'public', 'index.html'), false, true);
    if (url.pathname === '/api/ping') return done({ ok: true, app: 'hola', data: DATA_DIR });
    if (url.pathname === '/api/look/photo') {
      const f = ['png', 'jpg', 'webp'].map((e) => path.join(DATA_DIR, 'look', 'photo.' + e)).find((x) => fs.existsSync(x));
      if (!f) { res.writeHead(404); return res.end(); }
      return sendFile(res, f, false, true);
    }
    if (url.pathname === '/avatar') { const f = avatarFile(); if (!f) { res.writeHead(404); return res.end(); } return sendFile(res, f, false, true); }
    if (/^\/(logo\.svg|favicon\.png|icon-192\.png|i18n\.js|app\.js|memory-panel\.js|app\.css|mercury\.js)$/.test(url.pathname)) return sendFile(res, path.join(ROOT, 'public', url.pathname.slice(1)), false, true);
    // 界面字体：思源黑体（Noto Sans SC，OFL）裁成常用字，可以缓存
    if (/^\/apps\/[a-z0-9]+\.png$/.test(url.pathname)) return sendFile(res, path.join(ROOT, 'public', url.pathname.slice(1)), false, false, req, 'no-cache');
    if (/^\/fonts\/(HolaSansSC\.woff2|HolaSerif\.woff2|HolaLetterSC\.woff2|OFL\.txt)$/.test(url.pathname)) return sendFile(res, path.join(ROOT, 'public', url.pathname.slice(1)), false, false, req, 'no-cache');
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('data: ' + JSON.stringify({ type: 'init', convs: convList(), tasks: convStore.taskList(), members: publicMembers(), settings, profile: publicProfile(), skills: listSkills(), projects, workspace: WORKSPACE, build: BUILD, browser: browserState(), account: account.publicAccount(), dingArrivals: dingArrivals() }) + '\n\n');
      clients.add(res);
      state.lastClientAt = Date.now();
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); state.lastClientAt = Date.now(); });
      return true;
    }
    const taskContext = url.pathname.match(/^\/api\/conv\/([\w-]+)\/context$/);
    if (taskContext) {
      const c = convs.get(taskContext[1]);
      if (c && ['code', 'canvas'].includes(c.kind) && req.headers['x-hola-token'] !== PAGE_TOKEN) return done({ error: 'token' }, 403);
      return c ? done(taskMemory.inspectContext(c)) : done({ error: 'not found' }, 404);
    }
    let mt = url.pathname.match(/^\/api\/conv\/([\w-]+)$/);
    if (mt) {
      const c = convs.get(mt[1]);
      if (!c) return done({ error: 'not found' }, 404);
      const kids = c.kind === 'group' || c.kind === 'hub' ? childrenOf(c).sort((a, b) => a.created - b.created).map((x) => ({ ...convSummary(x), ...(x.kind === 'meeting' ? { messages: x.messages } : {}), board: x.board || null })) : null;
      return done({ ...convSummary(c), messages: c.messages, ...convStore.memoryView(c), rules: c.rules || [], cost: c.cost || 0, board: c.board || null, providers: providersOf(c), ruleHints: c.ruleHints || [], ...(kids ? { children: kids } : {}) });
    }
    mt = url.pathname.match(/^\/preview\/([\w-]+)\/(.+)$/);
    if (mt) {
      const c = convs.get(mt[1]);
      const rel = decodeURIComponent(mt[2]);
      const p = c && safeJoin(convDir(c), rel);
      if (!p || p.includes(path.sep + '.hola') || !fileExists(p)) { res.writeHead(404); return res.end('not found'); }
      return previewFile(res, p, `/files/${c.id}/${rel.split('/').map(encodeURIComponent).join('/')}`, url.searchParams.get('theme'));
    }
    // 资料库里自己上传的文件：看原文件 / 预览
    mt = url.pathname.match(/^\/library(-preview)?\/(.+)$/);
    if (mt) {
      const name = decodeURIComponent(mt[2]);
      const p = !name.includes('/') && libraryFile('lib:' + name);
      if (!p) { res.writeHead(404); return res.end('not found'); }
      if (mt[1]) return previewFile(res, p, '/library/' + encodeURIComponent(name), url.searchParams.get('theme'));
      return sendFile(res, p, url.searchParams.has('download'), false, req);
    }
    if (url.pathname === '/api/dm/work') {
      const who = url.searchParams.get('member') || '';
      const tasks = [...convs.values()].filter((t) => t.kind === 'task' && (t.active || []).includes(who) && t.messages.some((x) => x.from === who)).sort((a, b) => a.created - b.created);
      return done({ tasks: tasks.map((t) => {
        const open = ((t.board && t.board.items) || []).filter((x) => x.status === 'queued' || x.status === 'running');
        const mine = open.find((x) => x.member === who);
        return { ...convSummary(t), state: mine ? (mine.status === 'running' ? 'working' : 'waiting') : open.length ? 'review' : 'done', messages: t.messages.filter((x) => x.from !== 'system' && x.from !== 'boss' && (x.from === who || x.reason === 'review' || x.copiedFrom || x.by === who)) };
      }) });
    }
    if (url.pathname === '/api/library') return done({ items: listLibrary(), dir: LIBRARY_DIR, pinBudget: PIN_BUDGET });
    // 花了多少钱：今天、这个对话（API 队友，订阅制的命令行队友不算）
    // 能力卡（每位队友一句话的实际表现）、推荐的团队配置
    if (url.pathname === '/api/cards') { const out = {}; for (const id of Object.keys(members)) { const c = allCards()[id]; out[id] = { line: cardLine(id, EN()), health: (c && c.health) || null }; } return done({ cards: out }); }
    if (url.pathname === '/api/envnotes') return done({ notes: envNotes() });
    // 5.1 每个 Bot 自己的记忆（规矩和偏好 + 工作记录）
    if (url.pathname === '/api/bot/memory') { const id = url.searchParams.get('member') || ''; return members[id] ? done(roster.readBot(id)) : done({ error: 'no member' }, 404); }
    if (url.pathname === '/api/team/recommend') return done(recommendTeam(EN()) || { error: 'no members' });
    if (url.pathname === '/api/cloud/versions') return done(await cloudVersions());
    if (url.pathname === '/api/account') return done(account.publicAccount());
    if (url.pathname === '/api/account/devices') return done(await account.devices());
    if (url.pathname === '/api/mcp') return done(mcp.publicMcp());
    if (url.pathname === '/api/office-cli') return done(officeCli.publicState());
    if (url.pathname === '/api/mcp/import') return done({ servers: mcp.importCandidates() });
    // 电脑上别的 AI 工具（Claude Code、Codex……）已经装好的技能
    if (url.pathname === '/api/skills/local') return done(skillStore.localSkills());
    // 长期记忆的索引（本机小模型）：开没开、模型下没下、索引建到哪了
    if (url.pathname === '/api/recall') return done(recall.pub());
    // 搜索所有对话（本机数据库里的索引）；available:false = 这份 HolaBot 用不了数据库，页面就不显示搜索
    if (url.pathname === '/api/search') {
      const hits = searchDb.search(url.searchParams.get('q') || '', +(url.searchParams.get('limit') || 30));
      if (hits === null) return done({ available: false, results: [] });
      return done({ available: true, results: hits.map((h) => { const c = convs.get(h.conv); return c ? { ...h, title: c.title, kind: c.kind || '', parent: c.parent || '', peer: c.peer || '', channel: c.channel || '' } : null; }).filter(Boolean) });
    }
    // 5.1.12 设置 → 用量：每天每位队友用了多少 token、花了多少钱（从所有对话的消息里现算，含派出去的活和会议）
    if (url.pathname === '/api/usage') {
      const days = Math.max(1, Math.min(90, Number(url.searchParams.get('days')) || 14));
      const key = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
      const list: string[] = [];
      const now = new Date(); now.setHours(12, 0, 0, 0);
      for (let i = days - 1; i >= 0; i--) list.push(key(now.getTime() - i * 864e5));
      const want = new Set(list);
      const by: Record<string, Record<string, any>> = {};
      for (const c of convs.values()) for (const m of (c.messages || [])) {
        if (!m || m.from === 'boss' || m.from === 'system' || !(m.usage || m.cost)) continue;
        const k = key(m.endedAt || m.ts || 0); if (!want.has(k)) continue;
        const d = by[k] || (by[k] = {}); const x = d[m.from] || (d[m.from] = { input: 0, output: 0, cached: 0, cost: 0 });
        if (m.usage) { x.input += m.usage.input || 0; x.output += m.usage.output || 0; x.cached += m.usage.cached || 0; }
        if (m.cost) x.cost += m.cost;
      }
      const sp = spendByDay();
      return done({ days: list.map((d) => ({ day: d, by: by[d] || {}, spend: sp[d] || 0 })), today: spentToday(), budget: settings.budget || {} });
    }
    if (url.pathname === '/api/spend') { const c = convs.get(url.searchParams.get('conv') || ''); return done({ today: spentToday(), conv: c ? c.cost || 0 : null, budget: settings.budget || {} }); }
    mt = url.pathname.match(/^\/files\/([\w-]+)\/(.+)$/);
    if (mt) {
      const c = convs.get(mt[1]);
      const p = c && safeJoin(convDir(c), decodeURIComponent(mt[2]));
      if (!p || p.includes(path.sep + '.hola')) { res.writeHead(404); return res.end(); }
      return sendFile(res, p, url.searchParams.has('download'), false, req);
    }
  return false;
}
