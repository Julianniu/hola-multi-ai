// Wick · Hola 团队工具（wick teamMcp，第 4 阶段的"Hola MCP"最小版）：干活的队友能看任务板、看队友、交活。
// 命令行队友（Claude / Codex）通过 tools/hola-team-mcp.js 调用，API 队友在 Hola 里直接调用（tools.js）。
// 这里只管通行证和怎么把工具服务挂到命令行上；工具具体做什么由 engine 注册（setTeamHandler），
// 交活和写"@名字"走同一条路：开工确认、接力上限、花费上限都照旧管着。Gemini（agy）还没接 MCP。
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PORT, ROOT, wick } = require('./core');
const { convDir } = require('./convs');
const { addMcpConfig, claudeLike } = require('./members');

const passes = new Map(); // token → { conv, member, msg }
let handler = null;
function setTeamHandler(fn) { handler = fn; }
// 5.0 编程模式：关掉"放手干"时，Claude / CodeBuddy 要运行命令会先通过 approve 工具问 Hola（--permission-prompt-tool），由 lib/code 注册怎么问用户
let approveHandler = null;
function setApproveHandler(fn) { approveHandler = fn; }
// 5.1.5 邮箱：老板绑了邮箱时，队友多两个只读工具 mail_list / mail_read（由 lib/im/mail.ts 注册怎么做）
let mailHook = null; // { on(): boolean, run(name, args): Promise<string> }
function setMailHook(h) { mailHook = h; }
const mailOn = () => !!(mailHook && mailHook.on());
// 命令行队友（Claude / Codex / CodeBuddy）在哪几种回合挂团队工具（含邮箱）和老板接的 MCP。提示词里的【邮箱】一句也看这份名单，
// 免得"告诉队友能查邮件、手里却没有工具"（2026-11-08 老板的 10:00 邮箱早间检查就是这么没查成的：routine 不在名单里）。
// inbox 回合处理的是别人发来的消息，故意不挂（别人的一句话不该拿到读邮箱、交活的工具）；canvas 两边都不挂。
const TEAM_TURNS = ['main', 'mention', 'handoff', 'decided', 'review', 'fix', 'replan', 'routine', 'route'];
const teamTurn = (reason) => TEAM_TURNS.includes(reason);
function issueTeamPass(c, m, msg) { const token = crypto.randomBytes(24).toString('hex'); passes.set(token, { conv: c.id, member: m.id, msg: msg.id }); return token; }
function revokeTeamPass(token) { passes.delete(token); }
function revokeTeamConv(convId) { for (const [t, p] of passes) if (p.conv === convId) passes.delete(t); }

// MCP 调用（命令行队友）：凭通行证找到是哪个对话、哪位队友、哪条消息
async function callTeamTool(token, tool, args) {
  const p = passes.get(token);
  const text = (t, isError) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
  if (p && tool === 'approve' && approveHandler) { try { return text(JSON.stringify(await approveHandler(p, args || {}))); } catch (e) { return text(JSON.stringify({ behavior: 'deny', message: String(e.message || e) })); } }
  if (!p || !handler) return text('通行证无效或已过期（这一回合已经结束）。', true);
  if (/^mail_/.test(tool)) { if (!mailOn()) return text('老板还没绑邮箱。', true); try { return text(await mailHook.run(tool, args || {})); } catch (e) { return text(String(e.message || e), true); } }
  try { return text(await handler(p, tool, args || {})); } catch (e) { return text(String(e.message || e), true); }
}
// API 队友在 Hola 里直接调用（不用通行证）
async function callTeamDirect(c, m, msg, tool, args) {
  if (/^mail_/.test(tool)) return mailOn() ? mailHook.run(tool, args || {}) : '老板还没绑邮箱。';
  if (!handler) return '团队工具还没准备好。';
  return handler({ conv: c.id, member: m.id, msg: msg.id }, tool, args || {});
}

// 给 Claude / Codex 的命令行挂上团队工具。返回新的参数、环境变量和运行结束时的 done()
const TIMEOUT_SEC = 60;
function withTeam(c, m, msg, args, work) {
  if (!wick('teamMcp') || !work || !(claudeLike(m.parser) || m.parser === 'codex-json')) return null;
  const exe = process.execPath, script = path.join(ROOT, 'tools', 'hola-team-mcp.js');
  const url = `http://127.0.0.1:${PORT}`;
  const token = issueTeamPass(c, m, msg);
  if (m.parser === 'codex-json') {
    // Codex 安全模式下调用 MCP 工具要人批准，后台运行（exec）批不了，挂上也用不了还拖慢启动：只在完全权限时挂（实测 2026-10-24）
    if (!args.includes('--dangerously-bypass-approvals-and-sandbox') || [exe, script].some((p) => p.includes("'"))) { revokeTeamPass(token); return null; }
    const k = 'mcp_servers.hola_team.';
    const cfg = ['-c', `${k}command='${exe}'`, '-c', `${k}args=['${script}']`, '-c', `${k}env={ELECTRON_RUN_AS_NODE='1',HOLA_URL='${url}',HOLA_TEAM_TOKEN='${token}'${mailOn() ? ",HOLA_TEAM_MAIL='1'" : ''}}`,
      '-c', `${k}startup_timeout_sec=30`, '-c', `${k}tool_timeout_sec=${TIMEOUT_SEC}`];
    // -c 要放在子命令 exec 前面（codex -c … exec …）
    const at = args.indexOf('exec');
    return {
      args: at >= 0 ? [...args.slice(0, at), ...cfg, ...args.slice(at)] : [...cfg, ...args],
      env: {},
      done() { revokeTeamPass(token); },
    };
  }
  const file = path.join(convDir(c), '.hola', `team-${m.id}-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { 'hola-team': { command: exe, args: [script], env: { ELECTRON_RUN_AS_NODE: '1', HOLA_URL: url, HOLA_TEAM_TOKEN: token, ...(mailOn() ? { HOLA_TEAM_MAIL: '1' } : {}) } } } }));
  const out = addMcpConfig(args, convDir(c), file, m.parser);
  const i = out.findIndex((x) => x === '--allowedTools' || x === '--allowed-tools');
  if (i >= 0 && out[i + 1] && !/mcp__hola-team/.test(out[i + 1])) out[i + 1] += ',mcp__hola-team';
  return { args: out, env: {}, done() { revokeTeamPass(token); try { fs.unlinkSync(file); } catch (_) {} } };
}

module.exports = { TEAM_TURNS, teamTurn, setMailHook, mailOn,setApproveHandler, setTeamHandler, issueTeamPass, revokeTeamPass, revokeTeamConv, callTeamTool, callTeamDirect, withTeam };
