// @ts-nocheck  老代码，类型检查还没覆盖（只是写法检查器看不懂，不是错误）
// Hola · 队友：内置 + 自己加的队友，权限 / 模型 / 思考深度参数，查找和启动命令行，检查在线
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { DATA_DIR, DEMO, EN, IS_WIN, T, WORKSPACE, broadcast, cfg, fileExists, settings, saveSettings } = require('./core');

// ---------------------------------------------------------------- 成员

// 内置队友来自 config.json；老板后来添加的队友（API 或命令行）存在 data/members.json
const MEMBERS_FILE = path.join(DATA_DIR, 'members.json');
const DEFAULT_COLORS = { claude: '#FF5A4E', codex: '#22D39A', gemini: '#3D7BFF', codebuddy: '#6C5CE7' };
const PALETTE = ['#A26BFA', '#F5A524', '#FF6FB5', '#2EC4D6', '#8BC34A', '#FF8A3D', '#7C8CFF', '#E2C044'];
const PARSERS = ['plain', 'claude-stream', 'codex-json', 'agy-json', 'codebuddy-stream'];
// CodeBuddy 的命令行照着 Claude Code 做的：参数、输出格式、续接会话都一样（实测 2026-11-03，2.179.3），大部分地方当 Claude 处理
const claudeLike = (p) => p === 'claude-stream' || p === 'codebuddy-stream';
let customMembers = [];
try { customMembers = JSON.parse(fs.readFileSync(MEMBERS_FILE, 'utf8')); } catch (_) {}
function saveCustomMembers() { fs.writeFileSync(MEMBERS_FILE, JSON.stringify(customMembers, null, 2)); }
// 内置队友（Claude / Codex / Gemini）也可以改走"中转站 API"：地址、Key、模型等存在 data/relays.json
// （Key 不能放进 settings：settings 会整个发给页面）
const RELAYS_FILE = path.join(DATA_DIR, 'relays.json');
let relays = {};
try { relays = JSON.parse(fs.readFileSync(RELAYS_FILE, 'utf8')) || {}; } catch (_) {}
function saveRelays() { fs.writeFileSync(RELAYS_FILE, JSON.stringify(relays, null, 2)); }
// API 队友的接口资料改了（比如试出"能不能用工具"）：两份都存一下
function saveApiState() { saveCustomMembers(); saveRelays(); }
const RELAY_PARSERS = ['claude-stream', 'codex-json', 'agy-json'];

// 权限：认得的三种命令行（Claude / Codex / Antigravity）可以在界面上一键切换"安全"和"完全权限"，
// 不用再手改 config.json。老板没切换过时，按 config.json 里写的参数判断当前是哪种。
// CodeBuddy 的完全权限（-y）遇到它认为高危的命令还是会拦下（文档原话：HIGH/CRITICAL still ask），后台运行时等于不做
const FULL_FLAG = { 'claude-stream': '--dangerously-skip-permissions', 'codex-json': '--dangerously-bypass-approvals-and-sandbox', 'agy-json': '--dangerously-skip-permissions', 'codebuddy-stream': '--dangerously-skip-permissions' };
const SAFE_CLAUDE = ['--permission-mode', 'acceptEdits', '--allowedTools', 'Read,Write,Edit,Glob,Grep,WebSearch,WebFetch'];
const SAFE_ARGS = { 'claude-stream': SAFE_CLAUDE, 'codex-json': ['--sandbox', 'workspace-write'], 'agy-json': [], 'codebuddy-stream': SAFE_CLAUDE };
const ACCESS_FLAGS = { 'claude-stream': ['--permission-mode', '--allowedTools', '--allowed-tools'], 'codex-json': ['--sandbox', '-s'], 'agy-json': [], 'codebuddy-stream': ['--permission-mode', '--allowedTools', '--allowed-tools'] };
function accessOf(def) {
  if (def.type === 'api' || !FULL_FLAG[def.parser]) return null;
  const a = def.args || [];
  const val = (f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : ''; };
  const full = a.includes(FULL_FLAG[def.parser]) || (claudeLike(def.parser) && val('--permission-mode') === 'bypassPermissions') ||
    (def.parser === 'codex-json' && /danger-full-access/.test(val('--sandbox') + val('-s')));
  return full ? 'full' : 'safe';
}
function withAccess(def, want) {
  const p = def.parser;
  let args = [];
  const src = def.args || [];
  for (let i = 0; i < src.length; i++) {
    if (src[i] === FULL_FLAG[p] || (p === 'codex-json' && src[i] === '--full-auto')) continue;
    if (ACCESS_FLAGS[p].includes(src[i])) { i++; continue; }
    args.push(src[i]);
  }
  const add = want === 'full' ? [FULL_FLAG[p]] : SAFE_ARGS[p];
  const at = p === 'codex-json' && args.includes('exec') ? args.indexOf('exec') + 1 : claudeLike(p) && args.includes('-p') ? args.indexOf('-p') + 1 : args.length;
  args = [...args.slice(0, at), ...add, ...args.slice(at)];
  // Antigravity 不加完全权限时没法在后台确认写文件，只能当只读队友
  return { args, readOnly: p === 'agy-json' ? want !== 'full' : want === 'full' ? false : !!def.readOnly };
}

// 模型：认得的三种命令行可以在界面上选模型，存在 settings.memberPrefs[id].model（空 = 用工具自己的默认设置）
const MODEL_FLAG = { 'claude-stream': '--model', 'codex-json': '-m', 'agy-json': '--model', 'codebuddy-stream': '--model' };
// 模型名会拼进命令行（.cmd 要经过 cmd.exe），只允许安全字符
const MODEL_RE = /^[A-Za-z0-9._:/\[\]-]{1,80}$/;
const isModelFlag = (a, parser) => a === '--model' || (parser === 'codex-json' && a === '-m');
function modelInArgs(args, parser) {
  const i = (args || []).findIndex((a) => isModelFlag(a, parser));
  return i >= 0 ? args[i + 1] || '' : '';
}
function withModel(args, parser, model) {
  const out = [];
  for (let i = 0; i < args.length; i++) { if (isModelFlag(args[i], parser)) { i++; continue; } out.push(args[i]); }
  const at = parser === 'codex-json' && out.includes('exec') ? out.indexOf('exec') + 1 : claudeLike(parser) && out.includes('-p') ? out.indexOf('-p') + 1 : out.length;
  return [...out.slice(0, at), MODEL_FLAG[parser], model, ...out.slice(at)];
}
// 思考深度：Claude / Antigravity / CodeBuddy 用 --effort，Codex 用 -c model_reasoning_effort=…；只接受下面这几个值
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const isEffortArg = (args, i, parser) => parser === 'codex-json'
  ? (args[i] === '-c' || args[i] === '--config') && /^model_reasoning_effort=/.test(args[i + 1] || '')
  : args[i] === '--effort';
function effortInArgs(args, parser) {
  const i = (args || []).findIndex((_, k) => isEffortArg(args, k, parser));
  return i >= 0 ? String(args[i + 1] || '').replace(/^model_reasoning_effort=/, '').replace(/"/g, '') : '';
}
function withEffort(args, parser, effort) {
  const out = [];
  for (let i = 0; i < args.length; i++) { if (isEffortArg(args, i, parser)) { i++; continue; } out.push(args[i]); }
  const add = parser === 'codex-json' ? ['-c', 'model_reasoning_effort=' + effort] : ['--effort', effort];
  const at = parser === 'codex-json' && out.includes('exec') ? out.indexOf('exec') + 1 : claudeLike(parser) && out.includes('-p') ? out.indexOf('-p') + 1 : out.length;
  return [...out.slice(0, at), ...add, ...out.slice(at)];
}
// Codex 没选模型 / 思考深度时，用的是它自己 config.toml 里的设置
function codexConfig(key) {
  try {
    const t = fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml'), 'utf8');
    const mt = t.match(new RegExp('^\\s*' + key + '\\s*=\\s*"([^"]+)"', 'm'));
    return mt ? mt[1] : '';
  } catch (_) { return ''; }
}
const codexDefaultModel = () => codexConfig('model');
// Codex：账号不让用的模型。ChatGPT 账号能用哪些模型是会变的（2026-11-10 下午老板的账号突然不能用 gpt-6-astra / gpt-6.1-sol 了，
// 报 model_not_found：The 'x' model is not supported when using Codex with a ChatGPT account），
// 所以被拒的模型记 6 小时，期间换成 Codex 自己列出来的第一个没被拒的。只在内存里记，不改用户存的选择。
const CODEX_GONE_RE = /not supported when using Codex|model_not_found/i;
const codexGone = new Map();
const codexKey = (model) => model || codexDefaultModel() || '';
function codexListed() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'models_cache.json'), 'utf8'));
    return (j.models || []).filter((x) => x && x.slug && x.visibility === 'list' && MODEL_RE.test(x.slug)).map((x) => ({ id: x.slug, efforts: (x.supported_reasoning_levels || []).map((e) => e.effort) }));
  } catch (_) { return []; }
}
function codexMarkGone(model) { codexGone.set(codexKey(model), Date.now()); }
function codexIsGone(model) { const t = codexGone.get(codexKey(model)); return !!t && Date.now() - t < 6 * 3600e3; }
// 这个模型没被拒过就原样返回（'' = 用 Codex 自己的默认）；被拒过就给列表里第一个没被拒的；都不行返回 null
function codexUsable(model) {
  if (!codexIsGone(model)) return model || '';
  for (const x of codexListed()) if (!codexIsGone(x.id)) return x.id;
  return null;
}

const members = {};
const ORDER = [];
function buildMembers() {
  const prev = { ...members };
  for (const k of Object.keys(members)) delete members[k];
  const add = (id, def, builtin) => {
    const pref = settings.memberPrefs[id] || {};
    const old = prev[id];
    // 内置队友改走中转站：当成 API 队友来用（不需要装命令行工具、不需要订阅）
    const relay = builtin && pref.via === 'relay' && RELAY_PARSERS.includes(def.parser) ? (relays[id] || (relays[id] = {})) : null;
    const sig = JSON.stringify([def, relay ? 'relay' : '', relay ? { ...relay, toolsOk: undefined } : null]);
    const same = old && old.sig === sig;
    const m = members[id] = {
      ...def, id, def, sig, builtin, type: def.type === 'api' ? 'api' : 'cli',
      color: pref.color || def.color || DEFAULT_COLORS[id] || PALETTE[0],
      enabled: builtin ? pref.enabled !== false && def.enabled !== false : def.enabled !== false,
      online: same ? old.online : false, version: same ? old.version : '', problem: same ? old.problem : '检查中…',
      resolved: same ? old.resolved : null, changed: !same || (old && old.enabled !== (builtin ? pref.enabled !== false && def.enabled !== false : def.enabled !== false)),
    };
    if (relay) Object.assign(m, { type: 'api', via: 'relay', api: relay });
    if (m.type === 'api') m.readOnly = true;
    m.access = relay ? null : accessOf(def);
    if (m.access && (pref.access === 'full' || pref.access === 'safe') && pref.access !== m.access) {
      Object.assign(m, withAccess(def, pref.access));
      m.access = pref.access;
    }
    // API 队友的"完全权限"= 还能运行命令（存在队友资料里）
    if (m.type === 'api') { m.model = (m.api || {}).model || ''; m.effort = (m.api || {}).effort || ''; m.access = (m.api || {}).full ? 'full' : 'safe'; }
    else if (MODEL_FLAG[def.parser]) {
      if (pref.model && MODEL_RE.test(pref.model)) m.args = withModel(m.args || [], def.parser, pref.model);
      if (EFFORTS.includes(pref.effort)) m.args = withEffort(m.args || [], def.parser, pref.effort);
      m.model = modelInArgs(m.args, def.parser);
      m.effort = effortInArgs(m.args, def.parser);
    }
    // Codex 能直接看图片：用 --image= 把老板发的图片交给它
    if (m.cmd === 'codex' && !m.imageFlag) Object.assign(m, { imageFlag: '--image=', imageFlagAfter: 'exec' });
  };
  for (const [id, m] of Object.entries(cfg.members)) add(id, m, true);
  for (const m of customMembers) add(m.id, m, false);
  ORDER.splice(0, ORDER.length, ...Object.keys(members)); // 原地更新：别的模块拿到的是同一个数组
}
buildMembers();
const STRENGTHS_EN = {
  claude: 'Planning and breaking down work, writing and strategy, reasoning, quality review',
  codex: 'Writing code, running scripts, spreadsheets and data, file conversion, small tools',
  gemini: 'Reading and summarising long material, images and video, web research',
  codebuddy: 'Works from China without a VPN: Hunyuan, DeepSeek, GLM, Kimi and more; documents, spreadsheets, research, commands',
};
// 角色：大脑参与开会讨论；帮手不参与讨论，只接活（由主脑或老板交给它）
const isHelper = (id) => (settings.memberPrefs[id] || {}).role === 'helper';
const strengthsOf = (m) => settings.strengths[m.id] || (EN() && m.builtin && STRENGTHS_EN[m.id]) || m.strengths || '';
const enabledIds = () => ORDER.filter((id) => members[id].enabled);

function whereAll(cmd) {
  return new Promise((res) =>
    execFile('where', [cmd], { windowsHide: true }, (err, out) =>
      res(err ? [] : String(out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean))));
}

async function resolveCmd(cmd) {
  if (!IS_WIN) {
    if (cmd.includes('/')) return fileExists(cmd) ? { file: cmd, shell: false } : null;
    const hit = String(process.env.PATH || '').split(':').filter(Boolean).map((d) => path.join(d, cmd)).find(fileExists);
    return hit ? { file: hit, shell: false } : null;
  }
  if (/[\\/]/.test(cmd)) return fileExists(cmd) ? { file: cmd, shell: /\.(cmd|bat)$/i.test(cmd) } : null;
  // 自己按 PATH 查找，避免 where 的 GBK 输出把中文路径弄成乱码
  const found = [];
  for (const dir of String(process.env.PATH || process.env.Path || '').split(';')) {
    const d = dir.trim().replace(/^"|"$/g, '');
    if (!d) continue;
    for (const ext of ['.exe', '.cmd', '.bat']) {
      const f = path.join(d, cmd + ext);
      if (fileExists(f)) found.push(f);
    }
  }
  const home = os.homedir();
  found.push(...[
    path.join(home, '.local', 'bin', cmd + '.exe'),
    path.join(process.env.APPDATA || '', 'npm', cmd + '.cmd'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', cmd, cmd + '.exe'),
    path.join(process.env.LOCALAPPDATA || '', cmd, 'bin', cmd + '.exe'),
  ].filter(fileExists));
  if (!found.length) found.push(...(await whereAll(cmd)).filter(fileExists));
  const pick = found.find((p) => /\.exe$/i.test(p)) || found.find((p) => /\.(cmd|bat)$/i.test(p));
  return pick ? { file: pick, shell: /\.(cmd|bat)$/i.test(pick) } : null;
}

function winQuote(a) {
  if (/^[A-Za-z0-9_\-./:\\=]+$/.test(a)) return a;
  return '"' + String(a).replace(/"/g, '\\"') + '"';
}

function spawnMember(m, args, opts) {
  let file = m.resolved.file;
  let finalArgs = args;
  const o = { windowsHide: true, ...opts };
  // Mac / Linux：让它自成一个进程组，叫停时能连同它启动的子进程一起结束
  if (!IS_WIN) o.detached = true;
  if (m.resolved.shell) {
    // 整条命令自己拼好再交给系统的命令解释器。以前是"命令 + 参数数组 + shell"，Node 本来也是用空格拼起来，结果一样，
    // 但 Node 24 每次启动都为这个写法报一条 DEP0190 警告，记在 hola.log 里像是出了错。
    file = ['"' + file + '"', ...args.map(winQuote)].join(' ');
    finalArgs = [];
    o.shell = true;
  }
  return spawn(file, finalArgs, o);
}

function decodeOut(buf) {
  const u = buf.toString('utf8');
  if (!u.includes('�')) return u;
  try { return new TextDecoder('gbk').decode(buf); } catch (_) { return u; }
}

function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
}

function cleanEnv() {
  const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', TERM: 'dumb' };
  if (cfg.useSubscriptionOnly !== false) delete env.ANTHROPIC_API_KEY; // Claude 只用订阅登录
  delete env.HOLA_HIDDEN;
  return env;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (IS_WIN) { try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch (_) {} }
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch (_) { try { child.kill('SIGTERM'); } catch (_) {} } }
}

async function checkMember(m) {
  m.online = false;
  m.changed = false;
  if (!m.enabled) { m.problem = T('已停用', 'Disabled'); return; }
  m.problem = T('检查中…', 'Checking…');
  if (m.type === 'api') {
    const a = m.api || {};
    const local = /localhost|127\.0\.0\.1/.test(a.baseUrl || '');
    if (!a.baseUrl || !a.model || (!a.apiKey && !local)) { m.problem = T('还没填完整：需要接口地址、模型名和 API Key', 'Incomplete: needs an API address, model name and API key'); return; }
    m.online = true; m.problem = ''; m.version = a.model;
    return;
  }
  if (!m.cmd) { m.problem = T('还没填命令', 'No command set'); return; }
  const r = await resolveCmd(m.cmd);
  if (!r) { m.problem = T(`没找到 ${m.cmd} 命令：还没安装，或装完后要重新打开 Hola`, `Can't find the ${m.cmd} command: not installed yet, or Hola needs a restart after installing`); return; }
  m.resolved = r;
  if (m.versionCheck === false) { m.online = true; m.problem = ''; m.version = path.basename(r.file); return; }
  await new Promise((resolve) => {
    const chunks = [];
    let child;
    try { child = spawnMember(m, ['--version'], { cwd: WORKSPACE, env: cleanEnv() }); }
    catch (e) { m.problem = T('无法启动：', 'Failed to start: ') + e.message; return resolve(); }
    const t = setTimeout(() => killTree(child), 30000);
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    child.on('error', (e) => { m.problem = T('无法启动：', 'Failed to start: ') + e.message; });
    child.on('close', (code) => {
      clearTimeout(t);
      const out = stripAnsi(decodeOut(Buffer.concat(chunks))).trim();
      if (code === 0) { m.online = true; m.problem = ''; m.version = out.split(/\r?\n/).pop().slice(0, 60); }
      else if (/^(检查中…|Checking…)$/.test(m.problem)) m.problem = T(`${m.cmd} --version 运行失败：`, `${m.cmd} --version failed: `) + out.slice(0, 200);
      resolve();
    });
  });
}

// 有没有登录（5.0 编程模式：电脑上登录了 Claude Code / Codex / Gemini / CodeBuddy，就直接用它们干活）。
// Claude、Codex 有现成的查询命令；Gemini（agy）、CodeBuddy 没有，看它们登录后留在用户目录里的文件。认不出来的当 unknown
function runQuick(m, args, ms = 10000) {
  return new Promise((resolve) => {
    let out = '', child;
    try { child = spawnMember(m, args, { cwd: WORKSPACE, env: cleanEnv() }); } catch (_) { return resolve({ code: -1, out: '' }); }
    const t = setTimeout(() => killTree(child), ms);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', () => {});
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out: stripAnsi(out) }); });
  });
}
async function probeLogin(m) {
  if (m.type === 'api') return null;
  if (DEMO) return 'yes';
  const home = os.homedir();
  switch (m.parser) {
    case 'claude-stream': {
      const r = await runQuick(m, ['auth', 'status']);
      try { return JSON.parse(r.out.slice(r.out.indexOf('{'))).loggedIn ? 'yes' : 'no'; } catch (_) { return r.code === 0 ? 'unknown' : 'no'; }
    }
    case 'codex-json': {
      const r = await runQuick(m, ['login', 'status']);
      if (/not logged in/i.test(r.out)) return 'no';
      return /logged in/i.test(r.out) ? 'yes' : 'unknown';
    }
    case 'agy-json': return fileExists(path.join(home, '.gemini', 'oauth_creds.json')) ? 'yes' : 'no';
    case 'codebuddy-stream': try { return fs.readdirSync(path.join(home, '.codebuddy', 'local_storage')).some((x) => x.endsWith('.info')) ? 'yes' : 'no'; } catch (_) { return 'no'; }
    default: return 'unknown';
  }
}

async function checkAll() {
  broadcast({ type: 'members', members: publicMembers() });
  await Promise.all(Object.values(members).map(checkMember));
  broadcast({ type: 'members', members: publicMembers() });
  // 登录状态慢一点（要跑命令），查完再推一次，不耽误启动
  Promise.all(Object.values(members).filter((m) => m.online).map(async (m) => { m.login = await probeLogin(m); })).then(() => broadcast({ type: 'members', members: publicMembers() })).catch(() => {});
}

function joinArgs(args) { return (args || []).map((a) => (/[\s"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a)).join(' '); }
function splitArgs(str) {
  const out = []; let cur = ''; let q = null; let has = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (q) { if (ch === '\\' && str[i + 1] === q) { cur += q; i++; } else if (ch === q) q = null; else cur += ch; }
    else if (ch === '"' || ch === "'") { q = ch; has = true; }
    else if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ''; has = false; }
    else cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}
// 给命令行加一份 MCP 配置文件（file 已经写好，dir = 运行时的当前目录）。Claude 的 --mcp-config 后面能跟好几个文件，
// 放在最后，免得把别的参数吃进去；CodeBuddy 的 --mcp-config 只认一个（再写一个就把前一个顶掉，多出来的还会被当成提示词），
// 所以把新的工具服务合并进前一份文件里
function addMcpConfig(args, dir, file, parser) {
  const out = [...args];
  const rel = path.relative(dir, file);
  const at = out.lastIndexOf('--mcp-config');
  if (parser === 'codebuddy-stream' && at >= 0 && /\.json$/i.test(out[at + 1] || '')) {
    try {
      const prev = path.resolve(dir, out[at + 1]);
      const a = JSON.parse(fs.readFileSync(prev, 'utf8'));
      Object.assign(a.mcpServers || (a.mcpServers = {}), JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers || {});
      fs.writeFileSync(prev, JSON.stringify(a));
      return out;
    } catch (_) {}
  }
  if (at >= 0 && at < out.length - 1 && out.slice(at + 1).every((x) => /\.json$/i.test(x))) out.push(rel);
  else out.push('--mcp-config', rel);
  return out;
}
function keyHint(k) { return k ? (k.length > 10 ? k.slice(0, 3) + '…' + k.slice(-4) : '已填写') : ''; }

// 编辑队友时的模型下拉：Claude 用别名；Codex 读它自己的模型列表；Antigravity 运行 agy models（联网，缓存 10 分钟）；
// CodeBuddy 没有列模型的命令，它的 --help 里 --model 那行写着"Currently supported: (…)"，从那里读（缓存 10 分钟）
let agyModels = { at: 0, list: [] };
let cbModels = { at: 0, list: [] };
const CB_LABELS = { 'fast-model': ['快速', 'Fast'], 'balanced-model': ['均衡', 'Balanced'], 'primary-model': ['主力', 'Primary'], 'deep-model': ['深度思考', 'Deep'] };
// 跑一个查询用的小命令（--help、models）；命令本身带的前置参数（第一个 - 开头的参数之前的，比如某个脚本路径）照带
function runQuiet(m, args) {
  return new Promise((resolve) => {
    const chunks = [];
    const own = m.args || [];
    const pre = own.slice(0, Math.max(0, own.findIndex((a) => /^-/.test(a))));
    let child;
    try { child = spawnMember(m, [...pre, ...args], { cwd: WORKSPACE, env: cleanEnv() }); } catch (_) { return resolve(''); }
    const t = setTimeout(() => killTree(child), 20000);
    child.stdout.on('data', (d) => chunks.push(d));
    child.on('error', () => resolve(''));
    child.on('close', () => { clearTimeout(t); resolve(stripAnsi(decodeOut(Buffer.concat(chunks)))); });
  });
}
async function modelChoices(m) {
  const r = await modelChoicesRaw(m);
  const pref = settings.memberPrefs[m.id] || {};
  // 思考深度：Codex 每个模型支持的档位不同（efforts 按模型给），其他两家固定这几档
  const base = EFFORTS.slice(0, 5);
  return { ...r, current: pref.model || '', effort: pref.effort || '', efforts: r.efforts || { '': base }, effortHint: r.effortHint || '' };
}
async function modelChoicesRaw(m) {
  if (m.parser === 'claude-stream') return { defaultHint: '', choices: ['fable', 'opus', 'sonnet'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) })) };
  if (m.parser === 'codebuddy-stream') {
    if (Date.now() - cbModels.at > 600000 && m.resolved) {
      const mt = (await runQuiet(m, ['--help'])).replace(/\s+/g, ' ').match(/Currently supported:\s*\(([^)]*)\)/);
      const ids = mt ? mt[1].split(',').map((x) => x.trim()).filter((x) => MODEL_RE.test(x) && x !== 'default-model') : [];
      if (ids.length) cbModels = { at: Date.now(), list: ids.map((id) => ({ id, label: CB_LABELS[id] ? T(...CB_LABELS[id]) + ' · ' + id : id })) };
    }
    return { defaultHint: '', choices: cbModels.list };
  }
  if (m.parser === 'codex-json') {
    let choices = [];
    const efforts = {};
    try {
      const j = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'models_cache.json'), 'utf8'));
      const list = (j.models || []).filter((x) => x && x.slug && x.visibility === 'list');
      choices = list.map((x) => ({ id: x.slug, label: x.display_name || x.slug }));
      for (const x of list) efforts[x.slug] = (x.supported_reasoning_levels || []).map((e) => e.effort).filter((e) => EFFORTS.includes(e));
    } catch (_) {}
    efforts[''] = efforts[codexDefaultModel()] || EFFORTS.slice(0, 5);
    return { defaultHint: codexDefaultModel(), choices, efforts, effortHint: codexConfig('model_reasoning_effort') };
  }
  if (m.parser === 'agy-json') {
    if (Date.now() - agyModels.at > 600000 && m.resolved) {
      const out = await runQuiet(m, ['models']);
      const list = out.split(/\r?\n/).map((l) => l.split('\t')).filter((p) => p.length >= 2 && MODEL_RE.test(p[0].trim()))
        .map(([id, label]) => ({ id: id.trim(), label: label.trim(), other: !/^gemini/i.test(id.trim()) }));
      if (list.length) agyModels = { at: Date.now(), list };
    }
    return { defaultHint: '', choices: agyModels.list };
  }
  return { defaultHint: '', choices: [] };
}

// API 接口资料给页面看的样子：Key 只给"已填写"之类的提示
/** @returns {Record<string, any>} */
const apiPublic = (a) => ({ baseUrl: (a || {}).baseUrl || '', model: (a || {}).model || '', keyHint: keyHint((a || {}).apiKey), temperature: (a || {}).temperature ?? '', vision: !!(a || {}).vision,
  hands: (a || {}).hands !== false, toolsOk: (a || {}).toolsOk ?? null, effort: (a || {}).effort || '', full: !!(a || {}).full, price: (a || {}).price || null });
function publicMembers() {
  return ORDER.map((id) => members[id]).map((m) => ({
    id: m.id, name: m.name, color: m.color, strengths: strengthsOf(m), persona: m.persona || '', readOnly: !!m.readOnly, role: isHelper(m.id) ? 'helper' : 'brain',
    online: m.online, login: m.type === 'api' ? null : m.login || null, parser: m.type === 'api' ? 'api' : m.parser || 'plain', version: m.version, problem: m.problem, type: m.type, builtin: !!m.builtin, enabled: m.enabled, access: m.access,
    model: m.model || '', effort: m.effort || '', modelPick: m.type !== 'api' && !!MODEL_FLAG[m.parser],
    // 内置的 Claude / Codex / Gemini 能选接入方式：sub = 订阅登录（命令行），relay = 中转站 API
    via: m.builtin && RELAY_PARSERS.includes((m.def || {}).parser) ? (m.via || 'sub') : null,
    relay: m.builtin && RELAY_PARSERS.includes((m.def || {}).parser) ? apiPublic(relays[m.id]) : null,
    cliAccess: m.builtin && RELAY_PARSERS.includes((m.def || {}).parser) ? ((settings.memberPrefs[m.id] || {}).access || accessOf(m.def)) : null,
    edit: m.type === 'api'
      ? apiPublic(m.api)
      : { cmd: m.cmd || '', argsText: joinArgs(m.args), parser: m.parser || 'plain', readOnly: !!m.readOnly, versionCheck: m.versionCheck !== false },
  }));
}

function checkChanged() {
  const list = Object.values(members).filter((m) => m.changed);
  broadcast({ type: 'members', members: publicMembers() });
  Promise.all(list.map(checkMember)).then(() => broadcast({ type: 'members', members: publicMembers() }));
}

// ---------------------------------------------------------------- 主脑按老板的话新建队友（4.0）
// "给我新建一个以 DeepSeek 为底座、角色是营销专家的 bot"：底座 = 一位已经接好的队友，照抄它的连接方式（命令行 / API、模型、权限），
// 换上新名字和角色设定（persona，写进它自己的提示词）。新队友不进任何群（群里有谁只由老板定）。
const BASE_HINTS = [['deepseek', /deepseek/i], ['codebuddy', /codebuddy|workbuddy|腾讯|tencent|混元|hunyuan/i], ['claude', /claude|anthropic/i], ['codex', /codex|openai|gpt/i], ['gemini', /gemini|agy|antigravity/i], ['qwen', /qwen|通义|千问|dashscope/i], ['kimi', /kimi|moonshot/i], ['glm', /glm|智谱|zhipu|bigmodel/i], ['doubao', /doubao|豆包|volc/i]];
function findBase(word) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) return null;
  const ids = enabledIds();
  const hit = ids.find((id) => id.toLowerCase() === w || members[id].name.toLowerCase() === w);
  if (hit) return hit;
  const hint = BASE_HINTS.find(([, re]) => re.test(w));
  const txt = (id) => { const m = members[id]; return [m.name, id, m.model, m.cmd, m.parser, (m.api || {}).baseUrl, (m.api || {}).model].join(' '); };
  return (hint && ids.find((id) => hint[1].test(txt(id)))) || ids.find((id) => txt(id).toLowerCase().includes(w)) || null;
}
function cloneMember(baseId, name, persona) {
  const b = members[baseId];
  if (!b) throw new Error(T('没有这个底座', 'No such base'));
  let n = String(name || '').replace(/[^A-Za-z0-9一-龥._-]/g, '').slice(0, 16) || T('新队友', 'Newbie');
  const taken = (x) => ORDER.some((id) => members[id].name.toLowerCase() === x.toLowerCase());
  for (let i = 2; taken(n); i++) n = n.replace(/\d+$/, '') + i;
  const cm = { id: 'm' + require('crypto').randomBytes(3).toString('hex'), name: n, color: PALETTE[customMembers.length % PALETTE.length], persona: String(persona || '').trim().slice(0, 400), strengths: String(persona || '').trim().slice(0, 60), base: baseId };
  if (b.type === 'api') Object.assign(cm, { type: 'api', api: { ...(b.api || {}) } });
  else {
    const def = { ...(b.def || {}) };
    for (const k of ['name', 'strengths', 'color', 'enabled', 'id']) delete def[k];
    Object.assign(cm, def, { type: 'cli' });
  }
  customMembers.push(cm);
  saveCustomMembers();
  // 用法照抄底座：权限、模型、思考深度（角色是大脑还是帮手不抄，默认大脑；开不开会看老板把它拉进哪个群）
  const p = settings.memberPrefs[baseId] || {};
  const keep = {};
  for (const k of ['access', 'model', 'effort']) if (p[k]) keep[k] = p[k];
  if (Object.keys(keep).length) { settings.memberPrefs[cm.id] = keep; saveSettings(); }
  buildMembers();
  // 和底座用的是同一个命令 / 接口：在线状态照搬，建好马上能聊（不用等一轮检查）
  Object.assign(members[cm.id], { online: b.online, version: b.version, resolved: b.resolved, problem: b.problem, changed: false });
  checkChanged();
  return members[cm.id];
}

// ---------------------------------------------------------------- 每个 Bot 自己的记忆（5.1，学 Grok Bot）
// 规矩和偏好（Bot 在回复里写【记住】…，或老板在队友设置里改）+ 带日期的工作记录，跟着这位队友走：换个群、换个事项都记得。
// 文件 data/bots/<id>.md，纯文本，删掉队友时一起删（删除就是删除）
const BOT_DIR = path.join(DATA_DIR, 'bots');
const botFile = (id) => path.join(BOT_DIR, String(id).replace(/[^\w-]/g, '_') + '.md');
const BOT_RULES = 40, BOT_LOG = 30;
function readBot(id) {
  let t = '';
  try { t = fs.readFileSync(botFile(id), 'utf8'); } catch (_) { return { rules: [], log: [] }; }
  const sec = (h) => { const m = t.match(new RegExp('## ' + h + '\\n([\\s\\S]*?)(?=\\n## |$)')); return m ? m[1].split('\n').map((l) => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean) : []; };
  return { rules: sec('规矩和偏好'), log: sec('工作记录') };
}
function writeBot(id, b) {
  fs.mkdirSync(BOT_DIR, { recursive: true });
  const name = (members[id] || {}).name || id;
  const body = `# ${name} 的记忆\n\n## 规矩和偏好\n${b.rules.slice(-BOT_RULES).map((x) => '- ' + x).join('\n')}\n\n## 工作记录\n${b.log.slice(-BOT_LOG).map((x) => '- ' + x).join('\n')}\n`;
  fs.writeFileSync(botFile(id) + '.tmp', body);
  fs.renameSync(botFile(id) + '.tmp', botFile(id));
}
function addBotRule(id, text) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) return;
  const b = readBot(id);
  if (b.rules.includes(text)) return;
  b.rules.push(text);
  writeBot(id, b);
}
function setBotRules(id, rules) { const b = readBot(id); b.rules = rules.map((x) => String(x).replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean); writeBot(id, b); }
function addBotLog(id, line) {
  line = String(line || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!line) return;
  const b = readBot(id);
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  b.log.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${line}`);
  writeBot(id, b);
}
function dropBot(id) { try { fs.unlinkSync(botFile(id)); } catch (_) {} }

module.exports = { readBot, addBotRule, setBotRules, addBotLog, dropBot, findBase, cloneMember, isHelper, MEMBERS_FILE, DEFAULT_COLORS, PALETTE, PARSERS, claudeLike, customMembers, saveCustomMembers, relays, saveRelays, saveApiState, RELAY_PARSERS, FULL_FLAG, SAFE_ARGS, ACCESS_FLAGS, accessOf, withAccess, MODEL_FLAG, MODEL_RE, isModelFlag, modelInArgs, withModel, EFFORTS, isEffortArg, effortInArgs, withEffort, codexConfig, codexDefaultModel, CODEX_GONE_RE, codexListed, codexMarkGone, codexIsGone, codexUsable, members, ORDER, buildMembers, STRENGTHS_EN, strengthsOf, enabledIds, whereAll, resolveCmd, winQuote, spawnMember, decodeOut, stripAnsi, cleanEnv, killTree, checkMember, checkAll, joinArgs, splitArgs, addMcpConfig, keyHint, agyModels, cbModels, modelChoices, modelChoicesRaw, publicMembers, checkChanged };
