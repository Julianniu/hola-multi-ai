// Hola · 对话与干活的 POST（账号、建对话、群、文件夹、项目、发送、开会、开工、任务板、拍板）（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import office from '../../office.js';
import { spawn } from 'node:child_process';
import m49 from '../core.js';
const { EN, ATTACH_DIR, DATA_DIR, HIDDEN, IS_WIN, MEMORY_NAME, PORT, PROFILE_FIELDS, ROOT, T, WORKSPACE, avatarFile, broadcast, clients, fileExists, profile, publicProfile, saveProfile, saveSettings, settings, syncLang } = m49;
import m50 from '../members.js';
const { EFFORTS, MODEL_RE, ORDER, PALETTE, PARSERS, RELAY_PARSERS, buildMembers, checkAll, checkChanged, customMembers, members, modelChoices, publicMembers, relays, saveCustomMembers, saveRelays, splitArgs } = m50;
import m51 from '../convs.js';
const { folderProblem, childrenOf, ensureAllGroup, ensureDm, ensureHub, finishAttachment, broadcastConvList, broadcastProjects, broadcastState, convDir, homeDir, TEXT_DIR, convList, convSummary, convertOffice, convs, createConv, fileInfo, loadConvs, newMsg, projects, readMemory, rt, safeJoin, saveConv, saveProjects, saveTimers, uniqueName } = m51;
import m52 from '../run.js';
const { API_EFFORTS, remoteModels, testMember } = m52;
import m53 from '../skills.js';
const { SKILLS_DIR, broadcastSkills, importSkill, listSkills, saveSkillMeta, skillMeta, writeSkill } = m53;
import m54 from '../engine.js';
const { hubRunning, answerRuleHint, anyRunning, answerPlan, cancelItem, decide, escalate, onBossMessage, pendingDecision, pump, reassign, resumeWork, stopConv } = m54;
import m55 from '../wick-env.js';
const { startEnvProbe, envNotes, setEnvNote } = m55;
import m56 from '../wick-cards.js';
const { allCards, cardLine, recommendTeam, runHealth } = m56;
import m57 from '../core.js';
const { DEMO, wick } = m57;
import m58 from '../wick-guard.js';
const { findTraps } = m58;
import m59 from '../wick-trace.js';
const { providerOf } = m59;
import m60 from '../wick-team.js';
const { callTeamTool } = m60;
import m61 from '../wick-api.js';
const { spentToday } = m61;
import m62 from '../library.js';
const { LIBRARY_DIR, PIN_BUDGET, attachFromLibrary, deleteFromLibrary, libraryFile, listLibrary, setPinned } = m62;
import m63 from '../build-check.js';
const { BUILD } = m63;
import m64 from '../browser.js';
const { answerAsk, browserState, callTool } = m64;
import mcp from '../mcp.js';
import account from '../account.js';
import * as code from '../code/routes.ts';
import * as create from '../create/routes.ts';
import { MIME, sendFile, readBody, readRaw, openPath, previewFile, delConv, providersOf, cloudVersions, sendWebIndex, localHost, PAGE_TOKEN, state } from './shared.ts';

export async function handle(req: any, res: any, url: URL, json: (o: any, code?: number) => void, body: any, c: any): Promise<any> {
  const done = (o: any, code?: number) => { json(o, code); return true; };
  switch (url.pathname) {
      // HolaBot 账号：邮箱收验证码登录（走 hola-ai.app），登录一次一直保持，直到退出
      case '/api/account/start': return done(await account.start(String(body.email || '')));
      case '/api/account/verify': {
        const r = await account.verify(String(body.email || ''), String(body.code || ''), body.agree === true);
        // 5.2.2 首次使用指引：这台电脑上第一次登录，而且是新注册的账号或者还没有能干活的队友 → 登录后先走三步指引
        // （只在这里打开；演示版、测试、早就登录着的老用户都不会弹）
        if (r && r.ok && settings.guide === undefined && (r.isNew || !Object.values(members).some((m: any) => m.online))) {
          settings.guide = 'pending'; saveSettings();
          broadcast({ type: 'settings', settings, members: publicMembers() });
        }
        return done(r);
      }
      case '/api/account/profile': return done(await account.setName(String(body.name || '')));
      case '/api/account/delete': return done(await account.remove());
      case '/api/account/logout': return done(await account.logout());
      case '/api/account/revoke': return done(await account.revoke(String(body.id || '')));
      // 新开一个任务（5.8）：必须在某个项目里。project = 项目编号；projectName = 按名字找，没有就新建；都不给 = 「新建」项目。
      // 没起名字的先叫"新建"，老板说第一句话后用那句话当名字
      case '/api/conv/new': {
        const pj = body.projectName ? m51.projectByName(String(body.projectName), true) : null;
        const t = createConv(String(body.title || '').trim().slice(0, 40) || T('新建', 'New'), pj ? pj.id : body.project);
        broadcastConvList();
        return done({ id: t.id, project: m51.projectIdOf(t) });
      }
      // 聊天模式（4.0）：主脑私聊和全员讨论组（第一次打开新界面时才建）、队友私聊、自己拉的群
      case '/api/hub': return done({ hub: ensureHub().id, group: ensureAllGroup().id, assist: Object.fromEntries(m51.CHANNELS.map((ch: string) => [ch, (m51.findAssist(ch) || {}).id || ''])) });
      case '/api/dm/open': {
        const id = String(body.member || '');
        if (!members[id]) return done({ error: 'no member' }, 404);
        return done({ id: ensureDm(id).id });
      }
      case '/api/group/new': {
        const ids = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].filter((id) => members[id]);
        if (!ids.length) return done({ error: T('至少拉一位队友', 'Pick at least one teammate') }, 400);
        const title = String(body.title || '').trim().slice(0, 40) || ids.map((id) => members[id].name).join('、').slice(0, 40);
        return done({ id: createConv(title, null, { kind: 'group', members: ids }).id });
      }
      case '/api/group/members': {
        if (!c || c.kind !== 'group') return done({ error: T('这个群不能改成员', "This group's members can't be changed") }, 400);
        const ids = [...new Set((Array.isArray(body.members) ? body.members : []).map(String))].filter((id) => members[id]);
        if (!ids.length) return done({ error: T('至少留一位队友', 'Keep at least one teammate') }, 400);
        c.members = ids; saveConv(c); broadcastConvList();
        return done({ ok: true });
      }
      // 这个对话的工作文件夹（3.2）：选自己电脑上的一个文件夹，队友就在那里读写；folder 为空 = 回到 Hola 默认的位置
      case '/api/conv/folder': {
        if (!c) return done({ error: 'no conv' }, 404);
        if (rt(c).running) return done({ error: T('队友正在干活，等这一轮做完再换文件夹', 'Teammates are working; change the folder after this round') }, 409);
        const raw = String(body.folder || '').trim().replace(/^["']|["']$/g, '');
        if (!raw) {
          delete c.folder; delete c.folderKeep;
          fs.mkdirSync(homeDir(c), { recursive: true });
          saveConv(c); broadcastConvList(); broadcastState(c);
          return done({ ok: true, folder: '', dir: convDir(c) });
        }
        const abs = path.resolve(raw);
        const bad = (zh, en) => json({ error: T(zh, en) }, 400);
        const why = folderProblem(raw);
        if (why) return bad(why[0], why[1]);
        const lower = abs.toLowerCase();
        for (const o of convs.values()) if (o !== c && o.folder && path.resolve(o.folder).toLowerCase() === lower) return bad(`这个文件夹已经给对话"${o.title}"用了，一个文件夹只能给一个对话`, `This folder is already used by "${o.title}"; one folder per chat`);
        try { fs.mkdirSync(path.join(abs, '.hola'), { recursive: true }); } catch (e) { return bad('这个文件夹写不进去：' + e.message, "Can't write to this folder: " + e.message); }
        c.folder = abs;
        c.folderKeep = findTraps(abs, 6); // 老板自己原有的 CLAUDE.md、AGENTS.md 这类配置，安全检查不去动它
        saveConv(c); broadcastConvList(); broadcastState(c);
        return done({ ok: true, folder: abs, dir: abs });
      }
      case '/api/conv/project':
        if (c) { const pj = body.projectName ? m51.projectByName(String(body.projectName), true) : null; m51.setProject(c, pj ? pj.id : body.project); }
        return done({ ok: true });
      case '/api/conv/status':
        if (c && (body.status === 'done' || body.status === 'doing')) { c.status = body.status; saveConv(c); broadcastConvList(); }
        return done({ ok: true });
      case '/api/projects/save': {
        const d = body.project || {};
        const name = String(d.name || '').trim().slice(0, 40);
        if (!name) return done({ error: T('请填写项目名称', 'Please enter a project name') }, 400);
        let p = projects.find((x) => x.id === d.id);
        if (p && p.fixed) return done({ error: T('「新建」是放还没归类的任务的地方，不能改名', 'The default project cannot be renamed') }, 400);
        let nextFolder: string | undefined;
        if (d.folder !== undefined) {
          const raw = String(d.folder || '').trim().replace(/^["']|["']$/g, '');
          if (raw) {
            const why = folderProblem(raw);
            if (why) return done({ error: T(why[0], why[1]) }, 400);
            nextFolder = path.resolve(raw);
          } else {
            nextFolder = '';
          }
        }
        if (!p) { p = { id: 'p' + crypto.randomBytes(4).toString('hex'), createdAt: Date.now() }; projects.push(p); }
        p.name = name;
        p.brief = String(d.brief || '').trim().slice(0, 3000);
        if (nextFolder !== undefined) p.folder = nextFolder;
        saveProjects(); broadcastProjects();
        return done({ ok: true, id: p.id, folder: p.folder || '' });
      }
      case '/api/projects/delete': {
        const i = projects.findIndex((x) => x.id === body.id && !x.fixed);   // 「新建」这个固定的项目删不掉
        if (i >= 0) {
          projects.splice(i, 1); saveProjects();
          for (const x of convs.values()) if (x.project === body.id) { x.project = null; saveConv(x); }
          broadcastProjects(); broadcastConvList();
        }
        return done({ ok: true });
      }
      case '/api/conv/rename':
        if (c && body.title) { c.title = String(body.title).slice(0, 60); saveConv(c); broadcastConvList(); }
        return done({ ok: true });
      case '/api/conv/delete':
        if (c && c.kind === 'hub') return done({ error: T('主脑私聊不能删除', "The main brain's chat can't be deleted") }, 400);
        if (c) for (const x of childrenOf(c)) delConv(x);
        if (c) {
          try { delConv(c); } catch (e) { return done({ error: '有文件正被占用，没删干净：' + e.message }, 500); }
          broadcastConvList();
        }
        return done({ ok: true });
      case '/api/send': {
        if (!c) return done({ error: 'no conv' }, 404);
        const text = String(body.text || '').trim();
        const atts = (Array.isArray(body.attachments) ? body.attachments : [])
          .filter((a) => a && a.path && safeJoin(convDir(c), a.path)).map((a) => fileInfo(c, a.path));
        // 引用（5.7.4）：老板点了某条消息的"引用"再说话
        const quote = body.quote ? m51.quoteOf(c, body.quote) : null;
        if (text || atts.length) onBossMessage(c, text, atts, body.mode === 'discuss' ? 'discuss' : '', quote ? { quote } : undefined);
        return done({ ok: true, ...(body.quote && !quote ? { quoteLost: true } : {}) });
      }
      // 在主脑的回答下面点"让大家讨论一下"
      case '/api/discuss': {
        if (!c) return done({ error: 'no conv' }, 404);
        const err = escalate(c, String(body.msg || ''));
        return err ? json({ error: err }, 400) : json({ ok: true });
      }
      // 开工确认：go = 开工，否则 = 先不做
      // 套用推荐的团队配置：主脑 + 每位队友是大脑还是帮手
      // 本机经验：加入（以后告诉每个干活的队友）/ 不用
      case '/api/envnotes':
        return setEnvNote(String(body.sig || ''), body.status) ? json({ ok: true, notes: envNotes() }) : json({ error: 'bad note' }, 400);
      case '/api/team/apply': {
        const rec = recommendTeam(EN());
        if (!rec) return done({ error: 'no members' }, 400);
        settings.conclusionBy = rec.conclusionBy;
        settings.policy = rec.policy;
        for (const [id, role] of Object.entries(rec.roles)) {
          const p = { ...(settings.memberPrefs[id] || {}) };
          if (role === 'helper') p.role = 'helper'; else delete p.role;
          settings.memberPrefs[id] = p;
        }
        saveSettings();
        buildMembers();
        broadcast({ type: 'settings', settings, members: publicMembers() });
        return done({ ok: true, ...rec });
      }
      case '/api/plan': {
        if (!c) return done({ error: 'no conv' }, 404);
        const err = answerPlan(c, String(body.msg || ''), body.action === 'go');
        return err ? json({ error: err }, 400) : json({ ok: true });
      }
      // 任务板：改派还没开始的一项 / 取消一项
      case '/api/board/reassign': {
        if (!c) return done({ error: 'no conv' }, 404);
        const err = reassign(c, String(body.item || ''), String(body.member || ''));
        return err ? json({ error: err }, 400) : json({ ok: true });
      }
      case '/api/board/cancel': {
        if (!c) return done({ error: 'no conv' }, 404);
        const err = cancelItem(c, String(body.item || ''));
        return err ? json({ error: err }, 400) : json({ ok: true });
      }
      case '/api/decide': {
        if (!c) return done({ error: 'no conv' }, 404);
        const concl = c.messages.find((m) => m.id === body.msg);
        if (!concl || concl !== pendingDecision(c)) return done({ error: T('这条结论已经拍过板了', 'This has already been decided') }, 400);
        const opt = (concl.options || []).find((o) => o.key === body.option);
        if (!opt) return done({ error: 'no option' }, 400);
        const what = opt.text.replace(/\s*[（(]\s*(支持|support)[^）)]*[）)]\s*$/i, '') || opt.text;
        newMsg(c, 'boss', T(`拍板：选方案${opt.key}（${what}）`, `Decision: option ${opt.key} (${what})`), { reason: 'decision' });
        decide(c, concl, opt.key);
        return done({ ok: true });
      }
  }
  return false;
}
