// Hola · 队友、模型、设置、技能库、退出的 POST（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import office from '../../office.js';
import { spawn } from 'node:child_process';
import m81 from '../core.js';
const { EN, ATTACH_DIR, DATA_DIR, HIDDEN, IS_WIN, MEMORY_NAME, PORT, PROFILE_FIELDS, ROOT, T, WORKSPACE, avatarFile, broadcast, clients, fileExists, flushAll, profile, publicProfile, saveProfile, saveSettings, settings, syncLang } = m81;
import m82 from '../members.js';
const { EFFORTS, MODEL_RE, ORDER, PALETTE, PARSERS, RELAY_PARSERS, buildMembers, checkAll, checkChanged, customMembers, members, modelChoices, publicMembers, relays, saveCustomMembers, saveRelays, splitArgs } = m82;
import m83 from '../convs.js';
const { folderProblem, childrenOf, ensureAllGroup, ensureDm, ensureHub, finishAttachment, broadcastConvList, broadcastProjects, broadcastState, convDir, homeDir, TEXT_DIR, convList, convSummary, convertOffice, convs, createConv, fileInfo, loadConvs, newMsg, projects, readMemory, rt, safeJoin, saveConv, saveProjects, saveTimers, uniqueName } = m83;
import m84 from '../run.js';
const { API_EFFORTS, remoteModels, testMember } = m84;
import m85 from '../skills.js';
const { SKILLS_DIR, broadcastSkills, importSkill, listSkills, saveSkillMeta, skillMeta, writeSkill } = m85;
import m86 from '../engine.js';
const { hubRunning, answerRuleHint, anyRunning, answerPlan, cancelItem, decide, escalate, onBossMessage, pendingDecision, pump, reassign, resumeWork, stopConv } = m86;
import m87 from '../wick-env.js';
const { startEnvProbe, envNotes, setEnvNote } = m87;
import m88 from '../wick-cards.js';
const { allCards, cardLine, recommendTeam, runHealth } = m88;
import m89 from '../core.js';
const { DEMO, wick } = m89;
import m90 from '../wick-guard.js';
const { findTraps } = m90;
import m91 from '../wick-trace.js';
const { providerOf } = m91;
import m92 from '../wick-team.js';
const { callTeamTool } = m92;
import m93 from '../wick-api.js';
const { spentToday } = m93;
import m94 from '../library.js';
const { LIBRARY_DIR, PIN_BUDGET, attachFromLibrary, deleteFromLibrary, libraryFile, listLibrary, setPinned } = m94;
import m95 from '../build-check.js';
const { BUILD } = m95;
import m96 from '../browser.js';
const { answerAsk, browserState, callTool } = m96;
import mcp from '../mcp.js';
import officeCli from '../office-cli.js';
import account from '../account.js';
import * as code from '../code/routes.ts';
import * as create from '../create/routes.ts';
import { MIME, sendFile, readBody, readRaw, openPath, previewFile, delConv, providersOf, cloudVersions, sendWebIndex, localHost, PAGE_TOKEN, state } from './shared.ts';

export async function handle(req: any, res: any, url: URL, json: (o: any, code?: number) => void, body: any, c: any): Promise<any> {
  const done = (o: any, code?: number) => { json(o, code); return true; };
  switch (url.pathname) {
      case '/api/members/save': {
        const d = body.member || {};
        const name = String(d.name || '').trim();
        if (!/^[A-Za-z0-9一-龥._-]{1,20}$/.test(name)) return done({ error: '名字只能用中英文、数字和 . _ -，不能有空格，最多 20 个字' }, 400);
        if (ORDER.some((id) => id !== d.id && members[id].name.toLowerCase() === name.toLowerCase())) return done({ error: '已经有同名的队友了' }, 400);
        const color = /^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : null;
        let savedId = d.id;
        const access = d.access === 'full' || d.access === 'safe' ? d.access : null;
        const model = typeof d.cliModel === 'string' ? d.cliModel.trim() : null;
        if (model && !MODEL_RE.test(model)) return done({ error: T('模型名只能用英文字母、数字和 . _ - : /', 'Model names can only use letters, digits and . _ - : /') }, 400);
        const effort = typeof d.cliEffort === 'string' ? d.cliEffort : null;
        if (effort && !EFFORTS.includes(effort)) return done({ error: 'bad effort' }, 400);
        const setPrefs = (id) => {
          const p = { ...(settings.memberPrefs[id] || {}), ...(access ? { access } : {}) };
          if (model !== null) { if (model) p.model = model; else delete p.model; }
          if (effort !== null) { if (effort) p.effort = effort; else delete p.effort; }
          settings.memberPrefs[id] = p;
        };
        // 填进来的 API 接口资料（自己加的 API 队友、改走中转站的内置队友共用）；Key 留空 = 沿用原来的
        const apiFrom = (old) => {
          const a: Record<string, any> = { baseUrl: String(d.baseUrl || '').trim(), model: String(d.model || '').trim(), apiKey: d.apiKey ? String(d.apiKey).trim() : old.apiKey || '', temperature: d.temperature ?? '', vision: !!d.vision,
            hands: typeof d.hands === 'boolean' ? d.hands : old.hands !== false, full: access ? access === 'full' : !!old.full, effort: API_EFFORTS.includes(d.apiEffort) ? d.apiEffort : '',
            // 单价（元 / 百万 token），用来算花费；不填就用内置的（DeepSeek）或不计价
            price: d.price === null ? null : d.price && Number(d.price.input) >= 0 && Number(d.price.output) >= 0 ? { input: +d.price.input, cached: Number(d.price.cached ?? d.price.input), output: +d.price.output } : old.price || null };
          // 接口、模型、Key 都没变：沿用上次试出来的"能不能用工具"；变了就等"保存并测试"重新试
          if (old.baseUrl === a.baseUrl && old.model === a.model && !d.apiKey && old.toolsOk !== undefined) a.toolsOk = old.toolsOk;
          return a;
        };
        if (d.id && members[d.id] && members[d.id].builtin) {
          const relayable = RELAY_PARSERS.includes((members[d.id].def || {}).parser);
          const via = relayable && d.via === 'relay' ? 'relay' : relayable && d.via === 'sub' ? 'sub' : null;
          if (via === 'relay') {
            const a = apiFrom(relays[d.id] || {});
            if (!a.baseUrl || !a.model) return done({ error: T('请填写中转站的接口地址和模型名', 'Fill in the relay address and model name') }, 400);
            if (!a.apiKey) return done({ error: T('请填写 API Key', 'Fill in the API key') }, 400);
            relays[d.id] = a;
            saveRelays();
          }
          settings.memberPrefs[d.id] = { ...(settings.memberPrefs[d.id] || {}), ...(color ? { color } : {}), ...(typeof d.enabled === 'boolean' ? { enabled: d.enabled } : {}), ...(via ? { via } : {}) };
          // 走中转站时，"完全权限"指的是 API 队友能不能运行命令（存在中转站资料里），不动命令行的权限设置
          if (via === 'relay') { if (model !== null || effort !== null) setPrefs(d.id); } else setPrefs(d.id);
          if (typeof d.strengths === 'string') settings.strengths[d.id] = d.strengths.slice(0, 300);
          saveSettings();
        } else {
          let cm = customMembers.find((x) => x.id === d.id);
          if (!cm) {
            if (d.type === 'api' && !d.apiKey && !/localhost|127\.0\.0\.1/.test(d.baseUrl || '')) return done({ error: '请填写 API Key' }, 400);
            cm = { id: 'm' + crypto.randomBytes(3).toString('hex'), color: color || PALETTE[customMembers.length % PALETTE.length] };
            customMembers.push(cm);
          }
          savedId = cm.id;
          cm.name = name;
          if (color) cm.color = color;
          if (typeof d.strengths === 'string') cm.strengths = d.strengths.slice(0, 300);
          if (typeof d.persona === 'string') { if (d.persona.trim()) cm.persona = d.persona.trim().slice(0, 400); else delete cm.persona; }
          if (typeof d.enabled === 'boolean') cm.enabled = d.enabled;
          delete settings.strengths[cm.id];
          if (d.type === 'api') {
            cm.type = 'api';
            cm.api = apiFrom(cm.api || {});
            delete cm.cmd; delete cm.args; delete cm.parser; delete cm.readOnly; delete cm.versionCheck;
          } else if (d.type === 'cli') {
            cm.type = 'cli';
            cm.cmd = String(d.cmd || '').trim();
            cm.args = splitArgs(String(d.argsText || ''));
            cm.parser = PARSERS.includes(d.parser) ? d.parser : 'plain';
            cm.readOnly = !!d.readOnly;
            cm.versionCheck = d.versionCheck !== false;
            delete cm.api;
          }
          saveCustomMembers();
          if ((access && cm.type !== 'api') || model !== null || effort !== null) { setPrefs(cm.id); saveSettings(); }
        }
        if (d.role === 'helper' || d.role === 'brain') {
          settings.memberPrefs[savedId] = { ...(settings.memberPrefs[savedId] || {}), role: d.role };
          if (d.role === 'brain') delete settings.memberPrefs[savedId].role;
          saveSettings();
        }
        buildMembers();
        checkChanged();
        return done({ ok: true, id: savedId });
      }
      // 5.1 老板改某个 Bot 记住的规矩（一行一条；工作记录不让改）
      case '/api/bot/memory': {
        const id = String(body.member || '');
        if (!members[id]) return done({ error: 'no member' }, 404);
        m82.setBotRules(id, Array.isArray(body.rules) ? body.rules : String(body.rules || '').split('\n'));
        return done({ ok: true, ...m82.readBot(id) });
      }
      case '/api/members/delete': {
        const i = customMembers.findIndex((x) => x.id === body.id);
        if (i >= 0) { customMembers.splice(i, 1); saveCustomMembers(); buildMembers(); checkChanged(); m82.dropBot(String(body.id || '')); }
        return done({ ok: true });
      }
      // 读出这把 Key 能用的模型。Key 留空时用已保存的（只在地址没换的情况下，免得把 Key 发到别的网站）
      case '/api/members/remote-models': {
        let key = String(body.apiKey || '').trim();
        if (!key && body.id) {
          const saved = (customMembers.find((x) => x.id === body.id) || {}).api || relays[body.id] || {};
          const host = (u) => { try { return new URL(u).host; } catch (_) { return ''; } };
          if (saved.apiKey && host(saved.baseUrl) && host(saved.baseUrl) === host(body.baseUrl)) key = saved.apiKey;
        }
        try { return done(await remoteModels(body.baseUrl, key)); }
        catch (e) { return done({ error: e.message }); }
      }
      case '/api/models': {
        const m = members[body.id];
        if (!m) return done({ error: T('找不到这位队友', 'Teammate not found') }, 404);
        return done(await modelChoices(m));
      }
      case '/api/members/test': {
        const m = members[body.id];
        if (!m) return done({ ok: false, error: '找不到这位队友' });
        const out = await testMember(m);
        broadcast({ type: 'members', members: publicMembers() });
        return done(out);
      }
      case '/api/recheck':
        checkAll();
        return done({ ok: true });
      case '/api/settings':
        if (body.maxDiscussRounds) settings.maxDiscussRounds = Math.max(1, Math.min(6, Number(body.maxDiscussRounds) || 3));
        if (body.conclusionBy && members[body.conclusionBy]) settings.conclusionBy = body.conclusionBy;
        if (typeof body.autoMemory === 'boolean') settings.autoMemory = body.autoMemory;
        if (typeof body.showProcess === 'boolean') settings.showProcess = body.showProcess;
        if (typeof body.browserAsk === 'boolean') settings.browserAsk = body.browserAsk;
        if (typeof body.planConfirm === 'boolean') settings.planConfirm = body.planConfirm;
        if (body.workMode === 'do' || body.workMode === 'confirm') settings.workMode = body.workMode;
        if (['auto', 'quality', 'balanced', 'saving'].includes(body.policy)) settings.policy = body.policy;
        // 聊天模式：主脑在界面上叫什么（默认 Hola）
        if (typeof body.mainName === 'string') settings.mainName = body.mainName.trim().slice(0, 20);
        // 首次使用指引：看完 / 跳过 = done；设置里"再看一遍" = pending
        if (body.guide === 'done' || body.guide === 'pending') settings.guide = body.guide;
        // 主脑：沿用原来"团队结论由谁整理"这一项（mainBrain 是新名字，两个都认）
        if (body.mainBrain && members[body.mainBrain]) settings.conclusionBy = body.mainBrain;
        if (body.uiLang === 'zh' || body.uiLang === 'en') { settings.uiLang = body.uiLang; syncLang(); checkAll(); }
        if (body.maxAutoTurns) settings.maxAutoTurns = Math.max(0, Math.min(50, Number(body.maxAutoTurns) || 10));
        // 花费上限（元，0 = 不限）：每个对话、每天
        if (body.budget && typeof body.budget === 'object') settings.budget = { perConv: Math.max(0, Number(body.budget.perConv) || 0), perDay: Math.max(0, Number(body.budget.perDay) || 0) };
        if (body.strengths && typeof body.strengths === 'object') {
          for (const [k, v] of Object.entries(body.strengths)) if (members[k]) settings.strengths[k] = String(v).slice(0, 300);
        }
        saveSettings();
        broadcast({ type: 'settings', settings, members: publicMembers() });
        return done({ ok: true });
      case '/api/skills/save':
        try { const id = writeSkill(body.skill || {}, (body.skill || {}).id ? {} : { source: 'manual' }); broadcastSkills(); return done({ ok: true, id }); }
        catch (e) { return done({ error: e.message }, 400); }
      case '/api/skills/toggle':
        if (body.id && fs.existsSync(path.join(SKILLS_DIR, String(body.id)))) { skillMeta[body.id] = { ...(skillMeta[body.id] || {}), enabled: !!body.enabled }; saveSkillMeta(); broadcastSkills(); }
        return done({ ok: true });
      case '/api/skills/delete': {
        const dir = body.id && safeJoin(SKILLS_DIR, String(body.id));
        if (dir && dir !== SKILLS_DIR && !String(body.id).startsWith('.')) { fs.rmSync(dir, { recursive: true, force: true }); delete skillMeta[body.id]; saveSkillMeta(); broadcastSkills(); }
        return done({ ok: true });
      }
      // 从文件夹导入技能（电脑上已装的，或老板选的文件夹）：整个文件夹连脚本一起复制进技能库
      case '/api/skills/import-dir':
        return done({ ok: true, ...m85.importSkillDirs(body.dirs, String(body.from || '').slice(0, 40)) });
      // 5.3.0 从链接装技能：先下载到临时文件夹、列出里面的技能（老板勾选后照样走 import-dir）
      case '/api/skills/fetch-url':
        return m85.fetchSkillUrl(String(body.url || '')).then((r: any) => done({ ok: true, ...r }), (e: any) => done({ error: e.message }, e.status || 502));
      case '/api/skills/open': {
        const dir = body.id ? safeJoin(SKILLS_DIR, String(body.id)) : SKILLS_DIR;
        fs.mkdirSync(dir || SKILLS_DIR, { recursive: true });
        openPath(dir || SKILLS_DIR);
        return done({ ok: true });
      }
      case '/api/skills/distill':
        if (!c) return done({ error: 'no conv' }, 404);
        rt(c).jobs.push({ type: 'skill', fromMsg: body.msg || null });
        pump(c);
        return done({ ok: true });
      case '/api/quit':
        json({ ok: true });
        try { code.shutdown(); } catch (_) {}
        try { create.shutdown(); } catch (_) {}
        for (const cc of convs.values()) if (cc.rt && cc.rt.running) stopConv(cc);
        mcp.closeAll();
        officeCli.shutdownOfficeCli();
        // 走之前把还没存盘的对话、外部消息存掉（刚停下来的队友、刚说的话都在这零点几秒里）
        setTimeout(() => { flushAll(); process.exit(0); }, 300);
        return true;
  }
  return false;
}
