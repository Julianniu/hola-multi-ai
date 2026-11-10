// Hola · 上传类的 POST（头像、技能包、资料库、对话附件）（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import office from '../../office.js';
import { spawn } from 'node:child_process';
import m33 from '../core.js';
const { EN, ATTACH_DIR, DATA_DIR, HIDDEN, IS_WIN, MEMORY_NAME, PORT, PROFILE_FIELDS, ROOT, T, WORKSPACE, avatarFile, broadcast, clients, fileExists, profile, publicProfile, saveProfile, saveSettings, settings, syncLang } = m33;
import m34 from '../members.js';
const { EFFORTS, MODEL_RE, ORDER, PALETTE, PARSERS, RELAY_PARSERS, buildMembers, checkAll, checkChanged, customMembers, members, modelChoices, publicMembers, relays, saveCustomMembers, saveRelays, splitArgs } = m34;
import m35 from '../convs.js';
const { folderProblem, childrenOf, ensureAllGroup, ensureDm, ensureHub, finishAttachment, broadcastConvList, broadcastProjects, broadcastState, convDir, homeDir, TEXT_DIR, convList, convSummary, convertOffice, convs, createConv, fileInfo, loadConvs, newMsg, projects, readMemory, rt, safeJoin, saveConv, saveProjects, saveTimers, uniqueName } = m35;
import m36 from '../run.js';
const { API_EFFORTS, remoteModels, testMember } = m36;
import m37 from '../skills.js';
const { SKILLS_DIR, broadcastSkills, importSkill, listSkills, saveSkillMeta, skillMeta, writeSkill } = m37;
import m38 from '../engine.js';
const { hubRunning, answerRuleHint, anyRunning, answerPlan, cancelItem, decide, escalate, onBossMessage, pendingDecision, pump, reassign, resumeWork, stopConv } = m38;
import m39 from '../wick-env.js';
const { startEnvProbe, envNotes, setEnvNote } = m39;
import m40 from '../wick-cards.js';
const { allCards, cardLine, recommendTeam, runHealth } = m40;
import m41 from '../core.js';
const { DEMO, wick } = m41;
import m42 from '../wick-guard.js';
const { findTraps } = m42;
import m43 from '../wick-trace.js';
const { providerOf } = m43;
import m44 from '../wick-team.js';
const { callTeamTool } = m44;
import m45 from '../wick-api.js';
const { spentToday } = m45;
import m46 from '../library.js';
const { LIBRARY_DIR, PIN_BUDGET, attachFromLibrary, deleteFromLibrary, libraryFile, listLibrary, setPinned } = m46;
import m47 from '../build-check.js';
const { BUILD } = m47;
import m48 from '../browser.js';
const { answerAsk, browserState, callTool } = m48;
import mcp from '../mcp.js';
import account from '../account.js';
import * as code from '../code/routes.ts';
import * as create from '../create/routes.ts';
import { MIME, sendFile, readBody, readRaw, openPath, previewFile, delConv, providersOf, cloudVersions, sendWebIndex, localHost, PAGE_TOKEN, state } from './shared.ts';

export async function handleUpload(req: any, res: any, url: URL, json: (o: any, code?: number) => void): Promise<any> {
  const done = (o: any, code?: number) => { json(o, code); return true; };
    if (url.pathname === '/api/profile/avatar') {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[String(req.headers['content-type']).split(';')[0]];
      if (!ext) { res.writeHead(400); return res.end('only png/jpeg/webp'); }
      const chunks = []; let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 5e6) req.destroy(); else chunks.push(d); });
      req.on('end', () => {
        for (const e of ['png', 'jpg', 'webp']) { try { fs.unlinkSync(path.join(DATA_DIR, 'avatar.' + e)); } catch (_) {} }
        fs.writeFileSync(path.join(DATA_DIR, 'avatar.' + ext), Buffer.concat(chunks));
        broadcast({ type: 'profile', profile: publicProfile() });
        json({ ok: true, profile: publicProfile() });
      });
      return true;
    }

    // 外观 → 我的图片：放在压花玻璃后面的那张图，存在数据文件夹里（data/look/photo.*），只在这台电脑上
    if (url.pathname === '/api/look/photo') {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[String(req.headers['content-type']).split(';')[0]];
      if (!ext) { res.writeHead(400); return res.end('only png/jpeg/webp'); }
      const chunks = []; let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 12e6) req.destroy(); else chunks.push(d); });
      req.on('end', () => {
        const dir = path.join(DATA_DIR, 'look');
        fs.mkdirSync(dir, { recursive: true });
        for (const e of ['png', 'jpg', 'webp']) { try { fs.unlinkSync(path.join(dir, 'photo.' + e)); } catch (_) {} }
        fs.writeFileSync(path.join(dir, 'photo.' + ext), Buffer.concat(chunks));
        json({ ok: true, v: Date.now() });
      });
      return true;
    }

    if (url.pathname === '/api/skills/import') {
      const chunks = []; let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 20e6) req.destroy(); else chunks.push(d); });
      req.on('end', () => {
        try { const id = importSkill(Buffer.concat(chunks), url.searchParams.get('name') || 'SKILL.md'); broadcastSkills(); json({ ok: true, id }); }
        catch (e) { json({ error: e.message }, 400); }
      });
      return true;
    }

    if (url.pathname === '/api/library/upload') {
      fs.mkdirSync(LIBRARY_DIR, { recursive: true });
      const name = uniqueName(LIBRARY_DIR, url.searchParams.get('name') || 'file');
      const dest = path.join(LIBRARY_DIR, name);
      const ws = fs.createWriteStream(dest);
      let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 500e6) { req.destroy(); ws.destroy(); fs.rm(dest, () => {}); } });
      req.pipe(ws);
      ws.on('finish', () => { broadcast({ type: 'library' }); json({ ok: true, id: 'lib:' + name, name }); });
      ws.on('error', (e) => json({ error: e.message }, 500));
      return true;
    }

    if (url.pathname === '/api/upload') {
      const c = convs.get(url.searchParams.get('conv'));
      if (!c) return done({ error: 'no conv' }, 404);
      const dir = path.join(convDir(c), ATTACH_DIR);
      fs.mkdirSync(dir, { recursive: true });
      const name = uniqueName(dir, url.searchParams.get('name') || 'file');
      const dest = path.join(dir, name);
      const ws = fs.createWriteStream(dest);
      let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 500e6) { req.destroy(); ws.destroy(); fs.rm(dest, () => {}); } });
      req.pipe(ws);
      ws.on('finish', () => json(finishAttachment(c, `${ATTACH_DIR}/${name}`)));
      ws.on('error', (e) => json({ error: e.message }, 500));
      return true;
    }

  return false;
}
