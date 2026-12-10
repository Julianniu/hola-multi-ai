// Hola · 资料库、团队工具、外部工具（MCP）、内置浏览器、叫停、个人资料、规矩、记忆的 POST（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import fs from 'node:fs';
import path from 'node:path';
import recall from '../recall.js';
import core from '../core.js';
const { DATA_DIR, PROFILE_FIELDS, T, WORKSPACE, broadcast, profile, publicProfile, saveProfile } = core;
import roster from '../members.js';
const { members } = roster;
import convStore from '../convs.js';
const { broadcastState, convDir, safeJoin, saveConv } = convStore;
import engine from '../engine.js';
const { answerRuleHint, stopConv } = engine;
import teamTools from '../wick-team.js';
const { callTeamTool } = teamTools;
import library from '../library.js';
const { LIBRARY_DIR, attachFromLibrary, deleteFromLibrary, setPinned } = library;
import browser from '../browser.js';
const { answerAsk, callTool } = browser;
import mcp from '../mcp.js';
import officeCli from '../office-cli.js';
import * as code from '../code/routes.ts';
import { openPath, revealPath, openWith, chooseApp, appOk, state } from './shared.ts';

export async function handle(req: any, res: any, url: URL, json: (o: any, code?: number) => void, body: any, c: any): Promise<any> {
  const done = (o: any, code?: number) => { json(o, code); return true; };
  switch (url.pathname) {
      // 长期记忆的索引：on / off（老板的开关）、download（再下一次模型）、cancel（停下载）、rebuild（全部重算）
      case '/api/recall': {
        const a = String(body.action || '');
        if (a === 'on' || a === 'off') recall.setOn(a === 'on');
        else if (a === 'download') { if (recall.enabled()) recall.download(); }
        else if (a === 'cancel') recall.cancel();
        else if (a === 'rebuild') { if (recall.enabled()) recall.start(); }
        else return done({ error: 'bad action' }, 400);
        return done(recall.pub());
      }
      case '/api/library/attach': {
        if (!c) return done({ error: 'no conv' }, 404);
        const info = attachFromLibrary(c, body.id);
        return info ? json(info) : json({ error: T('找不到这个文件了', 'That file no longer exists') }, 404);
      }
      case '/api/library/pin':
        if (!setPinned(body.id, !!body.on)) return done({ error: T('只有资料库里的文字类文件（Word、Excel、PPT、Markdown、文本、CSV）能设为常驻', 'Only text-type files you uploaded (Word, Excel, PowerPoint, Markdown, text, CSV) can be pinned') }, 400);
        broadcast({ type: 'library' });
        return done({ ok: true });
      case '/api/library/delete':
        if (!deleteFromLibrary(body.id)) return done({ error: T('只能删除自己上传到资料库的文件', 'Only files you uploaded to the library can be deleted here') }, 400);
        broadcast({ type: 'library' });
        return done({ ok: true });
      // 内置浏览器：队友的工具调用（凭这次运行的通行证），老板对"能不能点 / 输入"的回答
      // Hola 团队工具（命令行队友的 MCP 服务转过来的，凭这次运行的通行证）
      case '/api/team/tool':
        return done(await callTeamTool(String(body.token || ''), String(body.tool || ''), body.args));
      // 外部工具（MCP）：设置 → 连接里增删改、测试；命令行队友的转接服务来要清单和调用
      case '/api/mcp/save':
        try { const s = mcp.saveServer(body.server || {}); return done({ ok: true, server: (await mcp.testServer(s.id)) }); }
        catch (e) { return done({ error: e.message }, 400); }
      case '/api/mcp/test':
        return done({ ok: true, server: await mcp.testServer(String(body.id || '')).catch((e) => ({ error: e.message })) });
      case '/api/mcp/delete':
        mcp.removeServer(String(body.id || ''));
        return done({ ok: true });
      case '/api/mcp/toggle': {
        const all = mcp.publicMcp().servers, s = all.find((x) => x.id === body.id);
        if (!s) return done({ error: 'not found' }, 404);
        if (body.tool) return done({ ok: mcp.setTool(s.id, String(body.tool), body.patch || {}) });
        mcp.patchServer(s.id, body.patch || {});
        return done({ ok: true });
      }
      case '/api/mcp/import': {
        if (body.text) { const list = mcp.parseImport(String(body.text)); for (const s of list) mcp.saveServer(s); return done({ ok: true, added: list.length }); }
        return done({ ok: true, added: mcp.importServers(Array.isArray(body.names) ? body.names : []).length });
      }
      case '/api/mcp/tool':
        if (body.list) return done({ tools: mcp.proxyTools(String(body.token || '')) });
        return done(await mcp.callMcp(String(body.token || ''), String(body.tool || ''), body.args));
      // 飞书 CLI / 钉钉 dws：设置 → 连接里的按钮；队友运行时那道关
      case '/api/office-cli':
        try { officeCli.act(String(body.action || ''), String(body.id || ''), body); return done({ ok: true, state: officeCli.publicState() }); }
        catch (e) { return done({ error: e.message }, 400); }
      case '/api/office-cli/gate':
        return done(await officeCli.gateCall(String(body.token || ''), String(body.tool || ''), body.args));
      case '/api/browser/tool':
        return done(await callTool(String(body.token || ''), String(body.tool || ''), body.args));
      case '/api/browser/answer':
        return done({ ok: answerAsk(String(body.id || ''), body.answer) });
      case '/api/stop':
        if (c) stopConv(c, T('老板叫停了，大家先停手。', 'You stopped the team. Everyone has paused.'), true);
        return done({ ok: true });
      case '/api/profile': {
        const d = body.profile || {};
        for (const k of PROFILE_FIELDS) if (typeof d[k] === 'string') profile[k] = d[k].trim().slice(0, k === 'bio' || k === 'extra' ? 2000 : 100);
        if (body.removeAvatar) for (const e of ['png', 'jpg', 'webp']) { try { fs.unlinkSync(path.join(DATA_DIR, 'avatar.' + e)); } catch (_) {} }
        saveProfile();
        broadcast({ type: 'profile', profile: publicProfile() });
        return done({ ok: true, profile: publicProfile() });
      }
      // 规矩墙：老板亲手整理的规矩（一行一条），每一轮都原样告诉所有队友
      case '/api/rules':
        if (c && Array.isArray(body.rules)) {
          c.rules = body.rules.map((r) => String(r || '').trim().slice(0, 500)).filter(Boolean).slice(0, 50).map((text) => ({ text }));
          saveConv(c);
        }
        return done({ ok: true, rules: c ? c.rules || [] : [] });
      // 规矩候选：加进规矩墙 / 不用
      case '/api/rules/hint': {
        if (!c) return done({ error: 'no conv' }, 404);
        const err = answerRuleHint(c, String(body.text || ''), !!body.add);
        return err ? json({ error: err }, 400) : json({ ok: true, rules: c.rules || [], hints: c.ruleHints || [] });
      }
      case '/api/memory': {
        if (!c) return done({ error: 'no conv' }, 404);
        if (typeof body.text !== 'string') return done({ ok: true, ...convStore.memorySnapshot(c) });
        if (body.expectedRevision !== undefined && typeof body.expectedRevision !== 'string') return done({ error: 'invalid revision' }, 400);
        const result = convStore.writeMemory(c, body.text, { actor: 'user', expectedRevision: body.expectedRevision });
        const { memory, memoryRevision } = result;
        if (result.conflict) return done({ error: T('记忆已被更新，你的修改尚未保存。', 'Memory changed. Your edits have not been saved.'), code: 'memory_conflict', memory, memoryRevision }, 409);
        if (result.changed) {
          // A manual revision is authoritative as of the visible history. Do not replay that old backlog into the edit.
          c.memMark = c.seq;
          saveConv(c, true);
          broadcast({ type: 'memory', conv: c.id, memory, memoryRevision });
        }
        return done({ ok: true, memory, memoryRevision });
      }
      case '/api/open':
        if (body.library) { fs.mkdirSync(LIBRARY_DIR, { recursive: true }); openPath(LIBRARY_DIR); return done({ ok: true }); }
        {
          const target = c ? (body.file ? safeJoin(convDir(c), body.file) || convDir(c) : convDir(c)) : WORKSPACE;
          // 5.9.0 reveal：在文件夹里选中它；choose：让老板挑软件；app：用上次挑的软件；都没有 = 系统默认
          if (body.reveal) { revealPath(target); return done({ ok: true, did: 'reveal' }); }
          if (body.choose) { const r = await chooseApp(target); if (r.app) openWith(target, r.app); return done({ ok: true, did: 'choose', app: r.app || '', name: r.app ? path.basename(r.app).replace(/\.app$/, '') : '', cancelled: !!r.cancelled }); }
          if (body.app) { const ok = appOk(body.app); openWith(target, body.app); return done({ ok: true, did: ok ? 'app' : 'default', gone: !ok }); }
          openPath(target);
          return done({ ok: true, did: 'default' });
        }
      case '/api/conv/active':
        if (c && Array.isArray(body.active)) {
          c.active = body.active.filter((id) => members[id]);
          saveConv(c);
          broadcastState(c);
        }
        return done({ ok: true });
  }
  return false;
}
