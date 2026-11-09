// @ts-nocheck  老代码，类型检查还没覆盖（只是写法检查器看不懂，不是错误）
// Hola · 外部工具连接（MCP）：老板在设置 → 连接里接上任意 MCP 服务（钉钉、飞书、数据库、公司内部系统……），
// 队友干活时就能用。服务只由 Hola 自己连（本机命令或远程网址），队友拿到的是 Hola 转过去的工具：
// 命令行队友（Claude / Codex）通过 tools/hola-mcp-proxy.js，API 队友在 Hola 里直接调用。
// 这样不管哪位队友用，发消息、改数据之前都能先问老板，也都记在进度里。
// 连接信息（含密钥）存在 data/mcp.json，不发给页面：页面只看到名字和"已填"。
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR, IS_WIN, PORT, ROOT, T, broadcast, wick } = require('./core');
const { addMcpConfig, claudeLike, cleanEnv, killTree, resolveCmd, spawnMember } = require('./members');
const { convDir } = require('./convs');
const { approve, dropAsks } = require('./browser');

const FILE = path.join(DATA_DIR, 'mcp.json');
const VERSION = '2025-06-18';
const CALL_MS = 120000;
const IDLE_MS = 10 * 60 * 1000; // 本机服务 10 分钟没人用就关掉，下次用再开

let store = { servers: [] };
try { store = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (!Array.isArray(store.servers)) store.servers = []; } catch (_) {}
function save() { fs.writeFileSync(FILE, JSON.stringify(store, null, 2)); }

const SLUG = /[^a-z0-9_]+/g;
const slug = (s) => String(s || '').toLowerCase().replace(SLUG, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'mcp';

// 常用服务的模板：设置 → 连接的"应用市场"里直接选，填几个空就能用。
// cat = 分类，logo = public/apps/<logo>.png，get = 去哪儿拿密钥 / 网址，expires = 授权几天后要重新拿，
// wholeUrl = 网址本身就是钥匙（钉钉广场、企业微信、魔搭、飞书个人网址），页面上整段遮住
const presets = () => [
  { key: 'dingtalk_url', cat: 'office', logo: 'dingtalk', name: T('钉钉 MCP 广场', 'DingTalk MCP Hub'), desc: T('文档、AI 表格、日历、待办、机器人发消息', 'Docs, AI tables, calendar, to-dos, robot messages'),
    kind: 'http', url: '', headers: {}, wholeUrl: true,
    help: T('打开钉钉 MCP 广场，选一个服务（文档、AI 表格、日历、待办、机器人消息……），在它的页面上复制 Streamable HTTP 网址，整段贴到"网址"里。每个服务一个网址，要几个就加几次。网址里带着你的钥匙，别发给别人。',
      'Open the DingTalk MCP hub, pick a service (docs, AI tables, calendar, to-dos, robot messages…), copy its Streamable HTTP URL and paste the whole thing into URL. One URL per service; add as many as you need. The URL contains your key, so keep it private.'),
    get: 'https://mcp.dingtalk.com' },
  { key: 'dingtalk', cat: 'office', logo: 'dingtalk', name: T('钉钉（企业应用）', 'DingTalk (internal app)'), desc: T('通讯录、机器人消息、待办、日程，用自己建的企业应用', 'Contacts, robot messages, tasks, calendar via your own app'),
    kind: 'stdio', command: 'npx', args: ['-y', 'dingtalk-mcp@latest'],
    env: { DINGTALK_Client_ID: '', DINGTALK_Client_Secret: '', ACTIVE_PROFILES: 'dingtalk-contacts,dingtalk-robot-send-message,dingtalk-tasks,dingtalk-calendar', ROBOT_CODE: '', DINGTALK_AGENT_ID: '' },
    secret: ['DINGTALK_Client_Secret'],
    help: T('在钉钉开放平台建一个企业内部应用，"凭证与基础信息"里有 Client ID 和 Client Secret；ACTIVE_PROFILES 选要开的功能（通讯录、机器人发消息、待办、日程……，写 ALL 全开），每项都要在应用里加对应权限。发消息要填 ROBOT_CODE，发工作通知要填 DINGTALK_AGENT_ID。需要电脑装有 Node.js。',
      'Create an internal app on the DingTalk open platform; its Client ID and Client Secret are under "Credentials". ACTIVE_PROFILES picks the features (contacts, robot messages, tasks, calendar…, ALL for everything); each needs the matching permission in the app. Sending messages needs ROBOT_CODE, work notifications need DINGTALK_AGENT_ID. Needs Node.js on this PC.'),
    link: 'https://open.dingtalk.com/document/ai-dev/dingtalk-server-api-mcp-overview', get: 'https://open-dev.dingtalk.com' },
  { key: 'feishu', cat: 'office', logo: 'feishu', name: T('飞书（企业自建应用）', 'Feishu / Lark (custom app)'), desc: T('消息、群、云文档、多维表格、日历', 'Messages, chats, docs, Base, calendar'),
    kind: 'stdio', command: 'npx', args: ['-y', '@larksuiteoapi/lark-mcp', 'mcp'], env: { APP_ID: '', APP_SECRET: '' }, secret: ['APP_SECRET'],
    help: T('在飞书开放平台"创建企业自建应用"，"凭证与基础信息"里有 App ID 和 App Secret；在"权限管理"里开要用的权限（消息、云文档、多维表格……），再"创建版本并发布"（可能要管理员审批）。需要电脑装有 Node.js 20 以上。',
      'On the Feishu open platform, create a custom app; App ID and App Secret are under "Credentials & Basic Info". Turn on the permissions you need (messages, docs, Base…) and publish a version (an admin may need to approve). Needs Node.js 20 or newer on this PC.'),
    link: 'https://github.com/larksuite/lark-openapi-mcp', get: 'https://open.feishu.cn/app' },
  { key: 'feishu_url', cat: 'office', logo: 'feishu', name: T('飞书（个人 MCP 网址）', 'Feishu (personal MCP URL)'), desc: T('飞书在逐步停用，新网址只能用 7 天；推荐改用上面的飞书 CLI', 'Being phased out by Feishu, new URLs last 7 days; the Feishu CLI above is recommended'),
    kind: 'http', url: '', headers: {}, wholeUrl: true, expires: 7,
    help: T('在飞书 MCP 页面选要开放的能力，生成网址，整段贴进来。网址 7 天后失效，到时 Hola 会提醒你重新生成。飞书在逐步停用这种方式（2026 年 2 月 24 日起新网址只能用 7 天），推荐改用应用市场里的"飞书 CLI"。',
      'On the Feishu MCP page, pick what to allow, generate a URL and paste it here. It stops working after 7 days; Hola reminds you to make a new one. Feishu is phasing this out (new URLs last 7 days since 2026-02-24); the Feishu CLI in the market is recommended.'),
    get: 'https://open.feishu.cn/page/mcp' },
  { key: 'wecom', cat: 'office', logo: 'wecom', name: T('企业微信 · 智能机器人', 'WeCom smart bot'), desc: T('文档、日程、待办等，用机器人的 MCP 网址', 'Docs, schedules, to-dos via the bot\'s MCP URL'),
    kind: 'http', url: '', headers: {}, wholeUrl: true, expires: 7,
    help: T('在企业微信里创建智能机器人，在机器人设置里打开 MCP，复制 Streamable HTTP 网址整段贴进来。授权 7 天有效，到时 Hola 会提醒你重新授权。',
      'Create a smart bot in WeCom, turn on MCP in its settings and paste its Streamable HTTP URL here. The authorization lasts 7 days; Hola reminds you to renew it.'),
    get: 'https://work.weixin.qq.com' },
  { key: 'tencent_docs', cat: 'office', logo: 'tdocs', name: T('腾讯文档', 'Tencent Docs'), desc: T('读写在线文档、表格', 'Read and write online docs and sheets'),
    kind: 'http', url: 'https://docs.qq.com/openapi/mcp', headers: { Authorization: '' }, secret: ['Authorization'],
    help: T('打开"去拿密钥"，登录腾讯文档后复制 Token，直接贴到 Authorization（前面不要加 Bearer）。', 'Open "Get key", sign in to Tencent Docs, copy the token and paste it into Authorization as is (no "Bearer").'),
    get: 'https://docs.qq.com/open/auth/mcp.html' },
  { key: 'modelscope', cat: 'data', logo: 'modelscope', name: T('魔搭 MCP 广场', 'ModelScope MCP hub'), desc: T('上千个托管好的服务，挑一个生成网址', 'Thousands of hosted servers; pick one and get a URL'),
    kind: 'http', url: '', headers: {}, wholeUrl: true,
    help: T('在魔搭 MCP 广场选一个服务，点"连接"生成专属网址（选 Streamable HTTP，选 SSE 也行），整段贴进来。托管网址会过期，连不上时回去重新生成。',
      'On the ModelScope MCP hub, pick a server and click Connect to get your own URL (Streamable HTTP or SSE), then paste it here. Hosted URLs expire; make a new one when it stops working.'),
    get: 'https://modelscope.cn/mcp' },
  { key: 'amap', cat: 'data', logo: 'amap', name: T('高德地图', 'Amap'), desc: T('地点搜索、路线规划、天气', 'Places, routes, weather'),
    kind: 'http', url: 'https://mcp.amap.com/mcp?key=', headers: {},
    help: T('在高德开放平台创建应用，添加"Web 服务"类型的 Key，贴在网址最后的 key= 后面。', 'Create an app on the Amap open platform, add a "Web service" key and paste it after key= at the end of the URL.'),
    get: 'https://console.amap.com/dev/key/app' },
  { key: 'baidu_map', cat: 'data', logo: 'bmap', name: T('百度地图', 'Baidu Maps'), desc: T('地点、路线、天气、坐标', 'Places, routes, weather, geocoding'),
    kind: 'http', url: 'https://mcp.map.baidu.com/mcp?ak=', headers: {},
    help: T('在百度地图开放平台控制台创建应用拿到 AK，贴在网址最后的 ak= 后面。', 'Create an app in the Baidu Maps console and paste its AK after ak= at the end of the URL.'),
    get: 'https://lbsyun.baidu.com/apiconsole/key' },
  { key: 'bailian_search', cat: 'data', logo: 'bailian', name: T('百炼 · 联网搜索', 'Alibaba Bailian web search'), desc: T('阿里云的中文网页搜索', 'Chinese web search by Alibaba Cloud'),
    kind: 'http', url: 'https://dashscope.aliyuncs.com/api/v1/mcps/EnhancedSearch/mcp', headers: { Authorization: 'Bearer ' }, secret: ['Authorization'],
    help: T('在阿里云百炼控制台拿 API Key（sk- 开头），填在 Authorization 的 "Bearer " 后面；先在百炼的 MCP 页面开通这个服务。', 'Get an API key (starts with sk-) in the Bailian console and put it after "Bearer " in Authorization; enable this server on Bailian\'s MCP page first.'),
    get: 'https://bailian.console.aliyun.com/?tab=mcp' },
  { key: 'zhipu_search', cat: 'data', logo: 'zhipu', name: T('智谱 · 联网搜索', 'Zhipu web search'), desc: T('智谱开放平台的网页搜索', 'Web search by Zhipu'),
    kind: 'http', url: 'https://open.bigmodel.cn/api/mcp/web_search_prime/mcp', headers: { Authorization: 'Bearer ' }, secret: ['Authorization'],
    help: T('在智谱开放平台拿 API Key，填在 Authorization 的 "Bearer " 后面。', 'Get an API key on the Zhipu open platform and put it after "Bearer " in Authorization.'),
    get: 'https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys' },
  { key: 'qcc', cat: 'data', logo: 'qcc', name: T('企查查', 'Qichacha'), desc: T('企业工商、风险、知识产权信息', 'Company registry, risk and IP data'),
    kind: 'http', url: '', headers: { Authorization: 'Bearer ' }, secret: ['Authorization'],
    help: T('在企查查智能体平台拿 MCP 网址和 Key：网址贴到"网址"，Key 填在 Authorization 的 "Bearer " 后面。按次收费，看清价格。', 'Get the MCP URL and key on the Qichacha agent platform: URL into URL, key after "Bearer " in Authorization. Charged per call.'),
    get: 'https://agent.qcc.com' },
  { key: 'variflight', cat: 'data', logo: 'variflight', name: T('飞常准 · 航班', 'VariFlight flights'), desc: T('航班动态、机场、中转', 'Flight status, airports, transfers'),
    kind: 'http', url: 'https://ai.variflight.com/servers/aviation/mcp', headers: { 'X-API-Key': '' },
    help: T('在飞常准 MCP 页面申请 API Key，填在 X-API-Key。', 'Apply for an API key on the VariFlight MCP page and put it in X-API-Key.'),
    get: 'https://mcp.variflight.com' },
  { key: 'baidu_pan', cat: 'files', logo: 'bdpan', name: T('百度网盘', 'Baidu Netdisk'), desc: T('网盘文件的查找、上传、分享', 'Find, upload and share Netdisk files'),
    kind: 'sse', url: 'https://mcp-pan.baidu.com/sse?access_token=', headers: {},
    help: T('在百度网盘开放平台创建应用并授权，拿到 access_token，贴在网址最后的 access_token= 后面。token 会过期，连不上时重新拿。', 'Create an app on the Baidu Netdisk open platform, authorize it and paste the access_token after access_token= at the end of the URL. Tokens expire; get a new one when it stops working.'),
    get: 'https://pan.baidu.com/union' },
  { key: 'wenyan', cat: 'market', logo: 'mp', name: T('公众号排版发布（文颜）', 'WeChat Official Account publishing (Wenyan)'), desc: T('把 Markdown 排版好发到公众号草稿箱', 'Format Markdown and send it to your drafts'),
    kind: 'stdio', command: 'npx', args: ['-y', '@wenyan-md/mcp'], env: { WECHAT_APP_ID: '', WECHAT_APP_SECRET: '' }, secret: ['WECHAT_APP_SECRET'],
    help: T('开源的文颜 MCP。公众号后台"设置与开发 → 基本配置"里有 AppID 和 AppSecret，还要把这台电脑的公网 IP 加进 IP 白名单。只发到草稿箱，正式发布你自己点。需要 Node.js。',
      'The open-source Wenyan MCP. AppID and AppSecret are in your Official Account settings (Basic configuration); add this PC\'s public IP to the IP whitelist. It only saves drafts; you publish yourself. Needs Node.js.'),
    link: 'https://github.com/caol64/wenyan-mcp', get: 'https://mp.weixin.qq.com' },
  { key: 'xiaohongshu', cat: 'market', logo: '', name: T('小红书（本机服务）', 'Xiaohongshu (local server)'), desc: T('搜笔记、看评论、发笔记，用你自己的账号', 'Search, read comments, post with your own account'),
    kind: 'http', url: 'http://localhost:18060/mcp', headers: {},
    help: T('先在这台电脑上运行开源的 xiaohongshu-mcp 并扫码登录，它开着时这里才连得上。它用你自己的账号模拟操作，小红书可能限流或封号，发笔记前务必自己看一遍。',
      'First run the open-source xiaohongshu-mcp on this PC and scan to log in; this only connects while it runs. It drives your own account, which Xiaohongshu may throttle or ban; check every post yourself.'),
    get: 'https://github.com/xpzouying/xiaohongshu-mcp' },
  { key: 'remote', cat: 'custom', logo: '', name: T('远程 MCP（网址）', 'Remote MCP (URL)'), desc: T('服务商给你一个网址', 'Your provider gives you a URL'), kind: 'http', url: '', headers: { Authorization: '' }, secret: ['Authorization'],
    help: T('服务商给的 MCP 网址（一般以 /mcp 结尾，老式的以 /sse 结尾）；需要密钥时填在 Authorization，比如 "Bearer 你的密钥"。', 'The MCP URL your provider gives you (usually ends in /mcp, older ones in /sse); put a key in Authorization, e.g. "Bearer your-key".') },
  { key: 'local', cat: 'custom', logo: '', name: T('本机命令', 'Local command'), desc: T('按服务说明填命令，比如 npx -y 某个包', 'A command from the server\'s docs, e.g. npx -y a-package'), kind: 'stdio', command: 'npx', args: [], env: {},
    help: T('按服务说明填命令和参数，比如 npx -y 某个包名。密钥尽量填在环境变量里（页面上会遮住）。', 'Fill in the command and arguments from the server\'s docs, e.g. npx -y some-package. Put keys in environment variables where possible (they are hidden on this page).') },
];
const CATS = () => [['office', T('办公协作', 'Office')], ['market', T('电商营销', 'Marketing')], ['data', T('搜索与数据', 'Search & data')], ['files', T('文件', 'Files')], ['custom', T('自己填', 'Custom')]];

// ---------------------------------------------------------------- 给页面看的样子（不含密钥）

const isSecretKey = (k) => /secret|token|key|password|passwd|authorization|cookie/i.test(k);
const hint = (v) => (v ? '••••' + String(v).slice(-4) : '');
// 网址里的钥匙：?key= ?ak= ?access_token= 之类的值，和 user:密码@ 里的密码；wholeUrl = 整个网址就是钥匙
const URL_KEY = /^(key|ak|sk|apikey|api_key|api-key|token|access_token|accesstoken|secret|password|auth|sign|signature|code)$/i;
const secretParam = (k) => URL_KEY.test(k) || isSecretKey(k);
function maskUrl(u, whole) {
  u = String(u || '');
  if (!u) return '';
  if (whole) { const m = /^(https?:\/\/[^/?#@]+)/i.exec(u.replace(/\/\/[^/@]*@/, '//')); return (m ? m[1] : '') + '/' + hint(u); }
  return u.replace(/\/\/([^/:@]+):([^/@]+)@/, (x, a, b) => `//${a}:${hint(b)}@`)
    .replace(/([?&])([^=&#]+)=([^&#]*)/g, (x, p, k, v) => (v && secretParam(decodeURIComponentSafe(k)) ? `${p}${k}=${hint(v)}` : x));
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch (_) { return s; } }
// 命令参数里的钥匙：-s / --app-secret / --token 后面那个，--api-key=xxx，KEY=VALUE，参数里的网址
const SECRET_FLAG = /^(-s|-k|--?[a-z0-9_-]*(secret|token|key|password|passwd|auth)[a-z0-9_-]*)$/i;
function argSecrets(args) {
  const out = [];
  (args || []).forEach((a, i) => {
    a = String(a);
    const eq = /^(--?[^=]+|[A-Za-z_][A-Za-z0-9_]*)=(.+)$/.exec(a);
    if (eq && (SECRET_FLAG.test(eq[1]) || isSecretKey(eq[1]))) out.push([i, eq[1] + '=', eq[2]]);
    else if (i > 0 && SECRET_FLAG.test(String(args[i - 1])) && !/^-/.test(a)) out.push([i, '', a]);
  });
  return out;
}
function maskArgs(args) {
  const out = (args || []).map((a) => (/^https?:\/\//i.test(a) ? maskUrl(a) : String(a)));
  for (const [i, pre, v] of argSecrets(args)) out[i] = pre + hint(v);
  return out;
}
// 这个连接的所有钥匙原文（出错信息里出现就换掉，免得显示到页面上）
function secretsOf(s) {
  const out = [];
  for (const o of [s.env, s.headers]) for (const [k, v] of Object.entries(o || {})) if (v && isSecretKey(k)) out.push(String(v).replace(/^bearer\s+/i, ''));
  for (const [, , v] of argSecrets(s.args)) out.push(v);
  for (const u of [s.url, ...(s.args || [])].filter((x) => /^https?:\/\//i.test(x || ''))) {
    if (s.wholeUrl && u === s.url) out.push(u, u.replace(/^https?:\/\/[^/?#]+/i, ''));
    for (const [, , k, v] of String(u).matchAll(/([?&])([^=&#]+)=([^&#]*)/g)) if (v && secretParam(decodeURIComponentSafe(k))) out.push(v, decodeURIComponentSafe(v));
    const pw = /\/\/[^/:@]+:([^/@]+)@/.exec(u); if (pw) out.push(pw[1]);
  }
  return [...new Set(out.filter((v) => v && v.length >= 4))].sort((a, b) => b.length - a.length);
}
const scrub = (text, s) => secretsOf(s).reduce((t, v) => t.split(v).join('••••'), String(text || ''));
const DAY = 24 * 3600 * 1000;
function publicServer(s) {
  const mask = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, isSecretKey(k) ? { set: !!v, hint: hint(v) } : v]));
  const url = maskUrl(s.url, s.wholeUrl), args = maskArgs(s.args);
  const expiresAt = s.expires && s.authAt ? s.authAt + s.expires * DAY : 0;
  const p = presets().find((x) => x.key === s.preset) || {};
  return {
    id: s.id, name: s.name, kind: s.kind, preset: s.preset || '', on: s.on !== false, who: s.who || 'all', ask: s.ask || 'write',
    command: s.command || '', args, argsMasked: JSON.stringify(args) !== JSON.stringify(s.args || []),
    url, urlMasked: url !== (s.url || ''), env: mask(s.env), headers: mask(s.headers),
    tools: (s.tools || []).map((t) => ({ name: t.name, description: t.description || '', write: !!t.write, off: !!t.off })),
    toolsAt: s.toolsAt || 0, error: scrub(s.error, s), state: conns.has(s.id) ? 'running' : 'idle',
    logo: p.logo || '', get: p.get || '', expiresAt, reauth: !!((expiresAt && Date.now() > expiresAt) || s.authFail),
  };
}
const PRESET_KEYS = ['key', 'name', 'cat', 'logo', 'desc', 'kind', 'command', 'args', 'url', 'env', 'headers', 'help', 'link', 'get', 'expires', 'wholeUrl'];
const publicMcp = () => ({ servers: store.servers.map(publicServer), cats: CATS(), presets: presets().map((p) => Object.fromEntries(PRESET_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]))) });
function broadcastMcp() { broadcast({ type: 'mcp', mcp: publicMcp() }); }

// 保存：页面拿不到密钥原值，没改的密钥发回来是 {keep:true}（环境变量、请求头的单项，以及被遮住的网址、参数整段），就保持原来的值
const isKeep = (v) => !!(v && typeof v === 'object' && !Array.isArray(v));
function saveServer(input) {
  const prev = store.servers.find((s) => s.id === input.id);
  const preset = presets().find((p) => p.key === (input.preset || (prev && prev.preset))) || {};
  const keep = (o, old) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => k.trim()).map(([k, v]) => [k.trim(), isKeep(v) ? (old || {})[k] || '' : String(v == null ? '' : v)]));
  const url = isKeep(input.url) ? (prev ? prev.url : '') : String(input.url || '').trim();
  const kind = input.kind === 'sse' || (input.kind === 'http' && /\/sse\/?(\?|#|$)/i.test(url)) ? 'sse' : input.kind === 'http' ? 'http' : 'stdio';
  const s = {
    id: prev ? prev.id : (slug(['local', 'remote', ''].includes(input.preset || '') ? input.name : input.preset) + '_' + crypto.randomBytes(2).toString('hex')),
    name: String(input.name || '').trim().slice(0, 40) || 'MCP',
    preset: String(input.preset || (prev && prev.preset) || ''),
    kind,
    command: String(input.command || '').trim(), args: isKeep(input.args) ? (prev ? prev.args || [] : []) : Array.isArray(input.args) ? input.args.map(String) : [],
    url,
    env: keep(input.env, prev && prev.env), headers: keep(input.headers, prev && prev.headers),
    on: input.on !== false, who: Array.isArray(input.who) ? input.who.map(String) : 'all',
    ask: ['write', 'always', 'never'].includes(input.ask) ? input.ask : 'write',
  };
  if (preset.wholeUrl || (prev && prev.wholeUrl)) s.wholeUrl = true;
  if (preset.expires || (prev && prev.expires)) s.expires = preset.expires || prev.expires;
  if (s.kind !== 'stdio' && !/^https?:\/\/[^/?#]/i.test(s.url)) throw new Error(T('网址要以 http:// 或 https:// 开头', 'The URL must start with http:// or https://'));
  if (/[?&](key|ak|access_token|token)=(&|$)/i.test(s.url)) throw new Error(T('网址最后的钥匙还没填（key= / ak= / access_token= 后面是空的）', 'The key at the end of the URL is still empty (nothing after key= / ak= / access_token=)'));
  if (s.kind === 'stdio' && !s.command) throw new Error(T('请填写命令', 'Please fill in the command'));
  const same = prev && JSON.stringify([prev.kind, prev.command, prev.args, prev.url, prev.env, prev.headers]) === JSON.stringify([s.kind, s.command, s.args, s.url, s.env, s.headers]);
  // 钥匙变了才算重新授权（开关、谁能用这些不算）
  const creds = (x) => JSON.stringify([x.url, x.args, x.env, x.headers]);
  s.authAt = prev && prev.authAt && creds(prev) === creds(s) ? prev.authAt : Date.now();
  if (same) { s.tools = prev.tools; s.toolsAt = prev.toolsAt; s.error = prev.error; s.authFail = prev.authFail; }
  else { if (prev && prev.tools) s.tools = prev.tools.map((t) => ({ ...t })), s.toolsAt = 0; s.authFail = false; }
  if (prev) Object.assign(prev, s); else store.servers.push(s);
  if (!same) close(s.id);
  save();
  broadcastMcp();
  return s;
}
// 开关、谁能用、动手前问不问：不碰连接信息
function patchServer(id, patch) {
  const s = store.servers.find((x) => x.id === id);
  if (!s) return false;
  if ('on' in patch) s.on = patch.on !== false;
  if ('who' in patch) s.who = Array.isArray(patch.who) ? patch.who.map(String) : 'all';
  if ('ask' in patch && ['write', 'always', 'never'].includes(patch.ask)) s.ask = patch.ask;
  if ('name' in patch && String(patch.name).trim()) s.name = String(patch.name).trim().slice(0, 40);
  save();
  broadcastMcp();
  return true;
}
function removeServer(id) {
  close(id);
  store.servers = store.servers.filter((s) => s.id !== id);
  save();
  broadcastMcp();
}
function setTool(id, tool, patch) {
  const s = store.servers.find((x) => x.id === id);
  const t = s && (s.tools || []).find((x) => x.name === tool);
  if (!t) return false;
  if ('off' in patch) t.off = !!patch.off;
  if ('write' in patch) t.write = !!patch.write, t.writeSet = true;
  save();
  broadcastMcp();
  return true;
}

// 从 Claude 桌面版 / Cursor / 粘贴的配置里导入（{ mcpServers: { 名字: { command, args, env } 或 { url, headers } } }）
function parseImport(text) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch (_) { throw new Error(T('不是有效的 JSON', 'Not valid JSON')); }
  const list = (j && (j.mcpServers || j.servers || (j.mcp && j.mcp.servers))) || j;
  if (!list || typeof list !== 'object') return [];
  return Object.entries(list).filter(([, v]) => v && typeof v === 'object' && v.disabled !== true && (v.command || v.url || v.serverUrl || v.httpUrl)).map(([name, v]) => (v.command
    ? { name, kind: 'stdio', command: String(v.command), args: (v.args || []).map(String), env: v.env || {} }
    : { name, kind: v.type === 'sse' || v.transport === 'sse' ? 'sse' : 'http', url: String(v.url || v.serverUrl || v.httpUrl), headers: v.headers || {} }));
}

// 最小的 TOML 读取（只为 Codex 的 config.toml：[表头]、键 = 值、字符串 / 数组 / 内联表 / 数字 / 布尔、注释）
function parseToml(text) {
  const root = {};
  let cur = root, i = 0;
  const s = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const ws = () => { while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++; };
  const wsnl = () => { for (;;) { while (i < s.length && /[ \t\n]/.test(s[i])) i++; if (s[i] === '#') { while (i < s.length && s[i] !== '\n') i++; } else break; } };
  const bad = () => { throw new Error('toml: bad syntax at ' + i); };
  function basic() { // 已经越过开头的 "
    let out = '';
    for (; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"') { i++; return out; }
      if (ch === '\n') bad();
      if (ch !== '\\') { out += ch; continue; }
      const e = s[++i];
      if (e === 'u' || e === 'U') { const n = e === 'u' ? 4 : 8; out += String.fromCodePoint(parseInt(s.slice(i + 1, i + 1 + n), 16)); i += n; }
      else out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\' }[e] ?? e;
    }
    return bad();
  }
  function str() {
    if (s.startsWith('"""', i) || s.startsWith("'''", i)) {
      const q = s.slice(i, i + 3); i += 3; if (s[i] === '\n') i++;
      const end = s.indexOf(q, i); if (end < 0) bad();
      let v = s.slice(i, end); i = end + 3;
      if (q === '"""') v = v.replace(/\\\n\s*/g, '').replace(/\\(["\\ntr])/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' }[c] || c));
      return v;
    }
    if (s[i] === '"') { i++; return basic(); }
    if (s[i] === "'") { const end = s.indexOf("'", i + 1); if (end < 0) bad(); const v = s.slice(i + 1, end); i = end + 1; return v; }
    return bad();
  }
  function key() {
    const parts = [];
    for (;;) {
      ws();
      if (s[i] === '"' || s[i] === "'") parts.push(str());
      else { const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i)); if (!m) bad(); parts.push(m[0]); i += m[0].length; }
      ws();
      if (s[i] !== '.') return parts;
      i++;
    }
  }
  function value() {
    ws();
    const ch = s[i];
    if (ch === '"' || ch === "'") return str();
    if (ch === '[') {
      i++; const arr = [];
      for (;;) { wsnl(); if (s[i] === ']') { i++; return arr; } arr.push(value()); wsnl(); if (s[i] === ',') i++; else if (s[i] !== ']') bad(); }
    }
    if (ch === '{') {
      i++; const obj = {};
      for (;;) { ws(); if (s[i] === '}') { i++; return obj; } const k = key(); if (s[i] !== '=') bad(); i++; setIn(obj, k, value()); ws(); if (s[i] === ',') i++; }
    }
    const m = /^[^\s,\]}#]+/.exec(s.slice(i)); if (!m) bad();
    i += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    const n = Number(m[0].replace(/_/g, ''));
    return Number.isNaN(n) ? m[0] : n;
  }
  function setIn(obj, parts, v) {
    let o = obj;
    for (const p of parts.slice(0, -1)) o = o[p] && typeof o[p] === 'object' && !Array.isArray(o[p]) ? o[p] : (o[p] = {});
    o[parts[parts.length - 1]] = v;
  }
  function table(parts) {
    let o = root;
    for (const p of parts) o = o[p] && typeof o[p] === 'object' && !Array.isArray(o[p]) ? o[p] : (o[p] = {});
    return o;
  }
  for (;;) {
    wsnl();
    if (i >= s.length) return root;
    if (s.startsWith('[[', i)) { i += 2; key(); if (!s.startsWith(']]', i)) bad(); i += 2; cur = {}; } // 表数组：Codex 的 MCP 用不到，跳过
    else if (s[i] === '[') { i++; const k = key(); if (s[i] !== ']') bad(); i++; cur = table(k); }
    else { const k = key(); if (s[i] !== '=') bad(); i++; setIn(cur, k, value()); }
    ws();
    if (s[i] === '#') while (i < s.length && s[i] !== '\n') i++;
    if (i < s.length && s[i] !== '\n') bad();
  }
}
// Codex：[mcp_servers.名字] command / args / env / env_vars，或 url / http_headers / bearer_token_env_var
function parseCodex(text) {
  const list = (parseToml(text).mcp_servers) || {};
  const out = [];
  for (const [name, v] of Object.entries(list)) {
    if (!v || typeof v !== 'object' || v.enabled === false) continue;
    // Codex 桌面版自带的服务（装在它自己的运行时文件夹里），别的应用用不了
    if (v.command && /[\\/]OpenAI[\\/]Codex[\\/]runtimes[\\/]/i.test(String(v.command))) continue;
    const fromEnv = (names) => Object.fromEntries((Array.isArray(names) ? names : []).filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
    if (v.command) out.push({ name, kind: 'stdio', command: String(v.command), args: (v.args || []).map(String), env: { ...fromEnv(v.env_vars), ...(v.env || {}) } });
    else if (v.url) {
      const headers = { ...(v.http_headers || {}) };
      if (v.bearer_token_env_var && process.env[v.bearer_token_env_var]) headers.Authorization = 'Bearer ' + process.env[v.bearer_token_env_var];
      out.push({ name, kind: 'http', url: String(v.url), headers });
    }
  }
  return out;
}
// 别的应用的 MCP 配置放在哪（HOLA_SCAN_HOME 给测试用）
function importSources() {
  const home = process.env.HOLA_SCAN_HOME || require('os').homedir();
  const appData = process.env.HOLA_SCAN_HOME ? path.join(home, 'AppData', 'Roaming') : process.env.APPDATA || '';
  const codexHome = (!process.env.HOLA_SCAN_HOME && process.env.CODEX_HOME) || path.join(home, '.codex');
  return [
    ['Claude', IS_WIN ? path.join(appData, 'Claude', 'claude_desktop_config.json') : path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')],
    ['Cursor', path.join(home, '.cursor', 'mcp.json')],
    ['Claude Code', path.join(home, '.claude.json')],
    ['Codex', path.join(codexHome, 'config.toml'), parseCodex],
    ['Gemini', path.join(home, '.gemini', 'settings.json')],
    ['Windsurf', path.join(home, '.codeium', 'windsurf', 'mcp_config.json')],
    ['VS Code', IS_WIN ? path.join(appData, 'Code', 'User', 'mcp.json') : path.join(home, process.platform === 'darwin' ? 'Library/Application Support' : '.config', 'Code', 'User', 'mcp.json')],
  ];
}
function readSources() {
  const out = [];
  for (const [from, f, parse] of importSources()) {
    try { for (const s of (parse || parseImport)(fs.readFileSync(f, 'utf8'))) out.push({ ...s, from }); } catch (_) {}
  }
  return out;
}
function importCandidates() {
  const have = new Set(store.servers.map((s) => s.name));
  const seen = new Set();
  return readSources().filter((s) => !have.has(s.name) && !seen.has(s.name) && seen.add(s.name)).map((s) => ({ ...s, url: maskUrl(s.url), args: maskArgs(s.args), env: Object.fromEntries(Object.entries(s.env || {}).map(([k, v]) => [k, isSecretKey(k) ? { set: !!v, hint: hint(v) } : v])), headers: Object.fromEntries(Object.entries(s.headers || {}).map(([k, v]) => [k, { set: !!v, hint: hint(v) }])) }));
}
// 导入时密钥要从原文件里取（页面只看到"已填"）
function importServers(names) {
  const all = readSources();
  const added = [];
  for (const n of names || []) { const s = all.find((x) => x.name === n); if (s && !store.servers.some((x) => x.name === n)) added.push(saveServer(s)); }
  return added;
}

// ---------------------------------------------------------------- 连接（本机命令走标准输入输出，网址走 Streamable HTTP）

const conns = new Map(); // id → Conn

const REFUSED = (st) => new Error(T(`服务拒绝了（HTTP ${st}）：密钥不对、过期了或没有权限`, `Refused (HTTP ${st}): wrong or expired key, or no permission`));
class Conn {
  constructor(s) { this.s = s; this.mode = s.kind; this.seq = 0; this.wait = new Map(); this.child = null; this.session = ''; this.used = Date.now(); this.err = ''; }
  hdrs(extra) { const h = { ...extra, ...(this.s.headers || {}) }; for (const k of Object.keys(h)) if (!h[k]) delete h[k]; return h; }
  async start() {
    if (this.mode === 'sse') return this.startSse();
    if (this.mode === 'http') {
      // 网址以 /sse 结尾、新式连接被拒（404 / 405）：退回老式 SSE 再试一次
      try { return await this.init(); } catch (e) { if (!/\/sse\b/i.test(this.s.url) || !/HTTP (400|404|405)/.test(e.message)) throw e; }
      this.mode = 'sse'; this.session = '';
      return this.startSse();
    }
    let cmd = this.s.command, env = { ...cleanEnv(), ...(this.s.env || {}) };
    // 命令是 node 但电脑上没装：桌面版用 Hola 自己（Electron 当 Node 跑）
    let r = await resolveCmd(cmd);
    if (!r && cmd === 'node') { r = { file: process.execPath, shell: false }; env.ELECTRON_RUN_AS_NODE = '1'; }
    if (!r) throw new Error(/^(npx|node|npm)$/.test(cmd) ? T(`找不到 ${cmd}：这个服务需要电脑装有 Node.js（nodejs.org 下载，装完重启 Hola）。`, `${cmd} not found: this server needs Node.js on this PC (download from nodejs.org, then restart Hola).`) : T(`找不到命令 ${cmd}`, `Command not found: ${cmd}`));
    const child = spawnMember({ resolved: r }, this.s.args || [], { cwd: DATA_DIR, env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) this.onMsg(line); }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { this.err = (this.err + d).slice(-2000); });
    child.on('error', (e) => this.fail(e.message));
    child.on('exit', (code) => this.fail(T(`服务退出了（代码 ${code}）`, `The server exited (code ${code})`) + (this.err ? '：' + this.err.trim().split('\n').slice(-3).join(' ') : '')));
    return this.init();
  }
  onMsg(line) {
    let m;
    try { m = JSON.parse(line); } catch (_) { return; }
    if (m.id !== undefined && this.wait.has(m.id)) { const w = this.wait.get(m.id); this.wait.delete(m.id); clearTimeout(w.timer); m.error ? w.no(new Error(m.error.message || 'MCP error')) : w.ok(m.result); }
    else if (m.method && m.id !== undefined) this.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not supported' } }); // 服务反过来问（采样等）：不支持
  }
  fail(why) {
    for (const w of this.wait.values()) { clearTimeout(w.timer); w.no(new Error(why)); }
    this.wait.clear();
    if (conns.get(this.s.id) === this) conns.delete(this.s.id);
  }
  write(o) {
    if (this.mode === 'sse') return this.postSse(o);
    if (this.child && this.child.stdin.writable) this.child.stdin.write(JSON.stringify(o) + '\n');
  }
  // 老式 SSE（2024-11 版协议）：先 GET 一条一直开着的事件流，服务在 endpoint 事件里告诉往哪儿 POST；回答都从事件流里回来
  async startSse() {
    this.ac = new AbortController();
    const r = await fetch(this.s.url, { headers: this.hdrs({ Accept: 'text/event-stream' }), signal: this.ac.signal });
    if (r.status === 401 || r.status === 403) throw REFUSED(r.status);
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 300)}`);
    let gotEp, noEp;
    const ep = new Promise((a, b) => { gotEp = a; noEp = b; });
    const timer = setTimeout(() => noEp(new Error(T('服务没有给出消息地址（不是 SSE 服务？）', 'The server sent no message endpoint (not an SSE server?)'))), 30000);
    (async () => {
      const dec = new TextDecoder();
      let buf = '';
      try {
        for await (const chunk of r.body) {
          buf = (buf + dec.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
            let name = 'message';
            const data = [];
            for (const l of ev.split('\n')) { if (l.startsWith('event:')) name = l.slice(6).trim(); else if (l.startsWith('data:')) data.push(l.slice(5).replace(/^ /, '')); }
            if (!data.length) continue;
            if (name === 'endpoint') { try { gotEp(new URL(data.join('\n').trim(), this.s.url).href); } catch (e) { noEp(e); } }
            else this.onMsg(data.join('\n'));
          }
        }
      } catch (_) {}
      noEp(new Error(T('连接断开了', 'The connection closed')));
      this.fail(T('连接断开了', 'The connection closed'));
    })();
    try { this.endpoint = await ep; } finally { clearTimeout(timer); }
    return this.init();
  }
  postSse(o) {
    fetch(this.endpoint, { method: 'POST', headers: this.hdrs({ 'Content-Type': 'application/json' }), body: JSON.stringify(o), signal: AbortSignal.timeout(CALL_MS) })
      .then(async (r) => {
        const body = await r.text().catch(() => '');
        const w = o.id !== undefined && this.wait.get(o.id);
        if (r.status === 401 || r.status === 403) { if (w) { this.wait.delete(o.id); clearTimeout(w.timer); w.no(REFUSED(r.status)); } return; }
        if (!r.ok) { if (w) { this.wait.delete(o.id); clearTimeout(w.timer); w.no(new Error(`HTTP ${r.status}: ${body.slice(0, 300)}`)); } return; }
        // 有的服务直接在 POST 的回答里给结果
        if (body.trim().startsWith('{')) this.onMsg(body.trim());
      })
      .catch((e) => { const w = o.id !== undefined && this.wait.get(o.id); if (w) { this.wait.delete(o.id); clearTimeout(w.timer); w.no(e); } });
  }
  async post(o) {
    const h = this.hdrs({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': VERSION });
    if (this.session) h['Mcp-Session-Id'] = this.session;
    const r = await fetch(this.s.url, { method: 'POST', headers: h, body: JSON.stringify(o), signal: AbortSignal.timeout(CALL_MS) });
    const sid = r.headers.get('mcp-session-id');
    if (sid) this.session = sid;
    if (o.id === undefined) return null;
    if (r.status === 401 || r.status === 403) throw REFUSED(r.status);
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const body = await r.text();
    let msg = null;
    if (/text\/event-stream/i.test(r.headers.get('content-type') || '')) {
      for (const ev of body.split(/\r?\n\r?\n/)) {
        const data = ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
        if (!data) continue;
        try { const m = JSON.parse(data); if (m.id === o.id) msg = m; } catch (_) {}
      }
    } else { try { msg = JSON.parse(body); } catch (_) {} }
    if (Array.isArray(msg)) msg = msg.find((m) => m.id === o.id);
    if (!msg) throw new Error(T('服务的回答看不懂', 'Could not read the server\'s answer'));
    if (msg.error) throw new Error(msg.error.message || 'MCP error');
    return msg.result;
  }
  request(method, params) {
    this.used = Date.now();
    const id = ++this.seq;
    if (this.mode === 'http') return this.post({ jsonrpc: '2.0', id, method, params });
    return new Promise((ok, no) => {
      // 第一次用 npx 要先下载，国内网络可能要好几分钟
      const timer = setTimeout(() => { this.wait.delete(id); no(new Error(T('服务太久没回答', 'The server took too long to answer'))); }, method === 'initialize' ? 180000 : CALL_MS);
      this.wait.set(id, { ok, no, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }
  notify(method, params) { return this.mode === 'http' ? this.post({ jsonrpc: '2.0', method, params }).catch(() => {}) : this.write({ jsonrpc: '2.0', method, params }); }
  async init() {
    // npx 第一次要下载，给足时间
    const r = await this.request('initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'hola', version: '1' } });
    this.info = r || {};
    await this.notify('notifications/initialized', {});
    return this;
  }
  async listTools() {
    const out = [];
    let cursor;
    for (let i = 0; i < 20; i++) {
      const r = await this.request('tools/list', cursor ? { cursor } : {});
      out.push(...((r && r.tools) || []));
      cursor = r && r.nextCursor;
      if (!cursor) break;
    }
    return out;
  }
  stop() { this.fail(T('已关闭', 'Closed')); if (this.child) killTree(this.child); this.child = null; if (this.ac) this.ac.abort(); if (this.mode === 'http' && this.session) fetch(this.s.url, { method: 'DELETE', headers: { 'Mcp-Session-Id': this.session, ...(this.s.headers || {}) } }).catch(() => {}); }
}

const starting = new Map();
async function conn(s) {
  const have = conns.get(s.id);
  if (have) return have;
  if (starting.has(s.id)) return starting.get(s.id);
  const p = (async () => {
    const c = new Conn(s);
    conns.set(s.id, c);
    try { await c.start(); return c; } catch (e) { c.stop(); conns.delete(s.id); throw e; }
  })();
  starting.set(s.id, p);
  try { return await p; } finally { starting.delete(s.id); broadcastMcp(); }
}
function close(id) { const c = conns.get(id); if (c) { conns.delete(id); c.stop(); } }
function closeAll() { for (const id of [...conns.keys()]) close(id); }
setInterval(() => { for (const [id, c] of conns) if (c.mode !== 'http' && Date.now() - c.used > IDLE_MS) close(id); }, 60000).unref();

// 只读还是会动东西：服务自己标了就听它的，没标就看名字
const READ_NAME = /^(get|list|search|query|read|fetch|find|describe|show|view|check|count|lookup|retrieve|download|export)[_A-Z-]|^(get|list|search|query|read)$/i;
const isWrite = (t) => { const a = t.annotations || {}; if (a.readOnlyHint === true) return false; if (a.readOnlyHint === false || a.destructiveHint) return true; return !READ_NAME.test(t.name); };

// 测试连接：连上 → 列出工具 → 记下来（老板之前手动改过的"只读 / 会改动"和停用的保留）
async function testServer(id) {
  const s = store.servers.find((x) => x.id === id);
  if (!s) throw new Error('not found');
  close(id);
  try {
    const c = await conn(s);
    const tools = await c.listTools();
    const old = new Map((s.tools || []).map((t) => [t.name, t]));
    s.tools = tools.map((t) => { const o = old.get(t.name) || {}; return { name: t.name, description: String(t.description || '').slice(0, 1000), inputSchema: t.inputSchema || { type: 'object', properties: {} }, write: o.writeSet ? o.write : isWrite(t), writeSet: !!o.writeSet, off: !!o.off }; });
    s.toolsAt = Date.now();
    s.error = '';
    s.authFail = false;
    s.serverName = (c.info && c.info.serverInfo && c.info.serverInfo.name) || '';
  } catch (e) {
    const msg = String(e && e.message || e);
    s.error = scrub(msg, s).slice(0, 600);
    s.authFail = /HTTP 40[13]\b|unauthori[sz]ed|expired|过期|invalid[ _-]?(token|key)/i.test(msg);
  }
  save();
  broadcastMcp();
  return publicServer(s);
}

// ---------------------------------------------------------------- 队友能用哪些

function serversFor(m) {
  if (!wick('mcp')) return [];
  return store.servers.filter((s) => s.on !== false && (s.tools || []).some((t) => !t.off) && (s.who === 'all' || (Array.isArray(s.who) && s.who.includes(m.id))));
}
const mcpNames = (m) => serversFor(m).map((s) => s.name);
// 工具名 = 连接的编号 + 两个下划线 + 服务里的名字（两个服务有同名工具也分得开）；只能是字母数字下划线，最长 64
const toolName = (s, t) => `${s.id}__${t.name}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
function toolsFor(m) {
  const out = [];
  for (const s of serversFor(m)) for (const t of s.tools) if (!t.off) out.push({ name: toolName(s, t), server: s, tool: t, description: `【${s.name}】${t.description || t.name}${t.write ? T('（会改动外部数据，Hola 会先问老板）', ' (changes outside data; Hola asks the boss first)') : ''}`, inputSchema: t.inputSchema });
  return out;
}

// 每次运行一张一次性通行证
const passes = new Map(); // token → { conv, member, name, msg }
function issueMcpPass(c, m) {
  if (!toolsFor(m).length) return null;
  const token = crypto.randomBytes(24).toString('hex');
  passes.set(token, { conv: c.id, member: m.id, name: m.name });
  return token;
}
function revokeMcpPass(token) { if (passes.delete(token)) dropAsks(token); }
function revokeMcpConv(id) { for (const [t, p] of passes) if (p.conv === id) revokeMcpPass(t); }

const text = (t, isError) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
const short = (a) => { const s = JSON.stringify(a || {}); return s.length > 300 ? s.slice(0, 300) + '…' : s; };
async function callMcp(token, name, args) {
  const who = passes.get(token);
  if (!who) return text(T('这次运行已经结束，外部工具不能再用了。', 'This run has ended; outside tools are no longer available.'), true);
  const m = { id: who.member };
  const hit = toolsFor(m).find((x) => x.name === name);
  if (!hit) return text(T('没有这个工具：', 'No such tool: ') + name, true);
  const { server: s, tool: t } = hit;
  const mustAsk = s.ask === 'always' || (s.ask !== 'never' && t.write);
  if (mustAsk) {
    const detail = T(`用「${s.name}」的 ${t.name}：${short(args)}`, `Use ${t.name} on "${s.name}": ${short(args)}`);
    if (!(await approve(token, who, detail, false, 'mcp', s.ask === 'always'))) return text(T('老板没有同意这次操作。', 'The boss did not allow this.'), true);
    if (!passes.has(token)) return text(T('这次运行已经结束。', 'This run has ended.'), true);
  }
  try {
    const c = await conn(s);
    const r = await c.request('tools/call', { name: t.name, arguments: args || {} });
    return { content: (r && r.content) || [], ...(r && r.isError ? { isError: true } : {}) };
  } catch (e) {
    return text(T(`「${s.name}」出错了：`, `"${s.name}" failed: `) + scrub(e && e.message || e, s), true);
  }
}

// 命令行队友：挂上 Hola 的转接服务（tools/hola-mcp-proxy.js），它只列出这位队友能用的工具，调用都转回 Hola
function withMcp(c, m, args, work) {
  if (!work || !(claudeLike(m.parser) || m.parser === 'codex-json')) return null;
  const token = issueMcpPass(c, m);
  if (!token) return null;
  const exe = process.execPath, script = path.join(ROOT, 'tools', 'hola-mcp-proxy.js');
  const env = { ELECTRON_RUN_AS_NODE: '1', HOLA_URL: `http://127.0.0.1:${PORT}`, HOLA_MCP_TOKEN: token };
  if (m.parser === 'codex-json') {
    // 和团队工具一样：Codex 安全模式下 MCP 工具要人批准，后台运行批不了，只在完全权限时挂
    if (!args.includes('--dangerously-bypass-approvals-and-sandbox') || [exe, script].some((p) => p.includes("'"))) { revokeMcpPass(token); return null; }
    const k = 'mcp_servers.hola_mcp.';
    const cfg = ['-c', `${k}command='${exe}'`, '-c', `${k}args=['${script}']`, '-c', `${k}env={${Object.entries(env).map(([a, b]) => `${a}='${b}'`).join(',')}}`, '-c', `${k}startup_timeout_sec=30`, '-c', `${k}tool_timeout_sec=600`];
    const at = args.indexOf('exec');
    return { args: at >= 0 ? [...args.slice(0, at), ...cfg, ...args.slice(at)] : [...cfg, ...args], env: {}, done() { revokeMcpPass(token); } };
  }
  const file = path.join(convDir(c), '.hola', `mcp-${m.id}-${Date.now()}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { 'hola-mcp': { command: exe, args: [script], env } } }));
  const out = addMcpConfig(args, convDir(c), file, m.parser);
  const i = out.findIndex((x) => x === '--allowedTools' || x === '--allowed-tools');
  if (i >= 0 && out[i + 1] && !/mcp__hola-mcp/.test(out[i + 1])) out[i + 1] += ',mcp__hola-mcp';
  return { args: out, env: {}, done() { revokeMcpPass(token); try { fs.unlinkSync(file); } catch (_) {} } };
}
// 转接服务来要工具清单
function proxyTools(token) {
  const who = passes.get(token);
  if (!who) return [];
  return toolsFor({ id: who.member }).map((x) => ({ name: x.name, description: x.description, inputSchema: x.inputSchema && typeof x.inputSchema === 'object' ? x.inputSchema : { type: 'object', properties: {} } }));
}

module.exports = { presets, publicMcp, broadcastMcp, saveServer, patchServer, removeServer, setTool, testServer, parseImport, importCandidates, parseToml, parseCodex, importServers, closeAll, mcpNames, toolsFor, issueMcpPass, revokeMcpPass, revokeMcpConv, callMcp, withMcp, proxyTools };
