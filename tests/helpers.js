// 自动测试的公用工具：在临时文件夹里启动一个 Hola（演示模式，假队友秒回），像用户一样通过接口操作它，测完删掉。
// 只用 Node 自带的东西，不需要安装任何依赖。运行全部测试：node --test tests/
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { makeZip } = require('../tools/zip');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch 不许连的几个端口（IRC 等）：系统随机给到它们时，测试会报 bad port、等不到 Hola 启动，换一个
const BAD_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => (BAD_PORTS.has(p) ? freePort().then(resolve, reject) : resolve(p))); });
  });
}

// opts.root：从哪份 Hola 启动（默认就是这份代码）；opts.config：自定义队友配置；opts.settings：预置设置；opts.env：额外环境变量
async function startHola(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-test-'));
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NO_OPEN: '1', HOLA_DEMO_FAST: '1',
    // 记忆在后台整理：真实使用时等对话停下 3 分钟才整理，测试里一停下就整理（waitIdle 会等它整理完）
    HOLA_MEMORY_IDLE_MS: '0',
    HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), ...(opts.env || {}),
  };
  delete env.HOLA_HIDDEN;
  delete env.TEAM_CONFIG;
  fs.mkdirSync(env.HOLA_DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(env.HOLA_DATA_DIR, 'settings.json'), JSON.stringify({ uiLang: 'zh', ...(opts.settings || {}) }));
  if (opts.config) {
    const f = path.join(dir, 'config.json');
    fs.writeFileSync(f, JSON.stringify(opts.config));
    env.TEAM_CONFIG = f;
  }
  const child = spawn(process.execPath, ['server.js', '--demo'], { cwd: opts.root || ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  let closed = false;
  child.once('close', () => { closed = true; });
  const base = `http://127.0.0.1:${port}`;
  // 平时 0.2 秒就起来，等 15 秒。只有一种情况多等（最多 60 秒）：进程还活着、一个字都还没输出，也就是还没轮到它跑。
  // GitHub 的 Mac 上出过一次：同一时刻在跑的两个测试文件各卡了五十多秒（其余三百多条和平时一样快），是那台机器整个顿住了，不是 Hola 的事。
  // 起不来时把等了多久、进程还在不在、退出码都写出来，下次不用猜
  const t0 = Date.now();
  for (;;) {
    try { const r = await fetch(base + '/api/ping', { signal: AbortSignal.timeout(5000) }); if (r.ok) break; } catch (_) {}
    const dead = child.exitCode !== null || child.signalCode !== null;
    const waited = Date.now() - t0;
    if (dead || waited > (log ? 15000 : 60000)) {
      const how = dead ? `进程已经退出（退出码 ${child.exitCode}，信号 ${child.signalCode}）` : '进程还在，但一直不应答';
      if (!dead) child.kill();
      // 等它的输出收完再报（刚退出那一下，最后几行可能还没读到）
      if (!closed) await Promise.race([new Promise((r) => child.once('close', r)), sleep(2000)]);
      throw new Error(`Hola 没能启动：等了 ${waited} 毫秒，${how}，端口 ${port}。它的输出：\n` + (log || '（一个字都没有）'));
    }
    await sleep(100);
  }

  const post = async (p, body, headers = {}) => {
    const r = await fetch(base + '/api/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1', ...headers }, body: JSON.stringify(body || {}) });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch (_) { j = { raw: t }; }
    return { status: r.status, ...j };
  };
  const conv = async (id) => { const r = await fetch(base + '/api/conv/' + id); return r.ok ? r.json() : { status: r.status }; };
  const newConv = async (project) => (await post('conv/new', project ? { project } : {})).id;
  // 等这个对话里所有人都干完（连续几次查到"没在跑"才算）
  async function waitIdle(id, timeout = 60000) {
    const t0 = Date.now();
    let idle = 0;
    while (Date.now() - t0 < timeout) {
      const c = await conv(id);
      if (!c.running && !c.memBusy) { if (++idle >= 3) return c; } else idle = 0;
      await sleep(80);
    }
    throw new Error('等太久了，对话还没结束：' + id + '\n' + log.slice(-2000));
  }
  // 发一条消息并等大家做完，返回这次新增的消息
  // extra：比如 { mode: 'discuss' } = 点"开会讨论"
  // extra.go：遇到开工确认卡就点"开工"（像老板一样），等全部做完
  async function ask(id, text, extra = {}) {
    const { go: autoGo, ...rest } = extra;
    const before = (await conv(id)).messages.length;
    const r = await post('send', { conv: id, text, ...rest });
    if (r.status !== 200) throw new Error('发送失败：' + JSON.stringify(r));
    let c = await waitIdle(id);
    if (autoGo) c = await go(id);
    return { conv: c, added: c.messages.slice(before) };
  }
  // 开工确认：把在等老板开工的方案点"开工"，等这一轮做完（确认一次之后，接力、验收、返工都不再问）
  async function go(id, max = 5) {
    let c = await conv(id);
    for (let i = 0; i < max; i++) {
      const p = [...c.messages].reverse().find((m) => m.plan && m.plan.status === 'proposed');
      if (!p) break;
      const r = await post('plan', { conv: id, msg: p.id, action: 'go' });
      if (r.status !== 200) throw new Error('开工失败：' + JSON.stringify(r));
      c = await waitIdle(id);
    }
    return c;
  }
  // 页面一打开收到的第一条推送（队友、设置、版本标识等）
  async function init() {
    const ctrl = new AbortController();
    const r = await fetch(base + '/api/events', { signal: ctrl.signal });
    const reader = r.body.getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += Buffer.from(value).toString('utf8');
      const i = buf.indexOf('\n\n');
      if (i >= 0) { ctrl.abort(); return JSON.parse(buf.slice(0, i).replace(/^data: /, '')); }
    }
    throw new Error('没收到 init');
  }
  async function upload(id, name, data) {
    const r = await fetch(`${base}/api/upload?conv=${id}&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Hola': '1' }, body: data });
    return r.json();
  }
  // 刚启动时队友还在"检查中"，等检查完再开始测
  for (let i = 0; ; i++) {
    const m = (await init()).members;
    if (!m.some((x) => x.enabled && /检查中|Checking/.test(x.problem || ''))) break;
    if (i > 100) throw new Error('队友一直在检查中：' + JSON.stringify(m.map((x) => x.problem)));
    await sleep(100);
  }
  // 5.0 编程 / 创作的接口要带这次启动的口令（新页面从 /web/ 里拿）
  const token = ((await (await fetch(base + '/web/')).text()).match(/name="hola-token" content="([^"]+)"/) || [])[1] || '';
  const api = async (p, body) => {
    const r = await fetch(base + '/api/' + p, body === undefined ? { headers: { 'X-Hola-Token': token } } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1', 'X-Hola-Token': token }, body: JSON.stringify(body) });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch (_) { j = { raw: t }; }
    return { status: r.status, ...j };
  };
  // 只结束进程、不删数据（测重启后接着做）
  async function kill() { if (child.exitCode === null && child.signalCode === null) { child.kill(); await new Promise((r) => child.once('exit', r)); } }
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await new Promise((r) => child.once('exit', r)); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  return { token, api, base, port, dir, workspace: env.HOLA_WORKSPACE, dataDir: env.HOLA_DATA_DIR, post, conv, newConv, waitIdle, ask, go, init, upload, stop, kill, log: () => log };
}

// 还没退出的应用。某条测试中途失败、没走到 app.close() 时，应用会一直开着：
// 1) 这个测试文件的进程就永远不退出（它还连着那个应用），整轮测试停在那儿不动，也不报是哪条失败——
//    5.9.2 发版时 GitHub 的 Windows 那一轮就这样空等了 28 分钟，日志里一个错字都没有；
// 2) 同一个文件里后面的测试再启动应用会被"只开一个 Hola"挡回去，一条失败变成一串失败。
// 所以：每个测试文件跑完都收尾一次（下面的 after，写在最外层，对所有 require 了这个文件的测试都生效）；
// 一个文件里要多次启动应用的（app-update），每条测试后也收一次（afterEach(closeApps)）。
const liveApps = new Set();
async function closeApps() {
  for (const app of [...liveApps]) {
    const proc = app.process();
    const gone = new Promise((r) => { if (proc.exitCode !== null || proc.signalCode !== null) r(true); else proc.once('exit', () => r(true)); });
    // 等它退出，最多等 ms 毫秒；等到了要把计时器撤掉，不然这个计时器自己又会让测试文件的进程多活这么久
    const within = (ms) => { let t; return Promise.race([gone, new Promise((r) => { t = setTimeout(() => r(false), ms); })]).finally(() => clearTimeout(t)); };
    app.close().catch(() => {});   // 先让它正常退出
    if (await within(15000)) continue;
    // 不肯退：整棵进程树强行结束（Windows 上测试工具是隔着一层 cmd 启动的，只杀这一个进程杀不到应用本身）
    try {
      if (process.platform === 'win32') require('child_process').execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      else proc.kill('SIGKILL');
    } catch (_) {}
    await within(5000);
    liveApps.delete(app);
  }
}
require('node:test').after(closeApps);

// 启动桌面版（真的 Electron），桌面测试都从这里启动。pw 是 playwright-core，options 原样交给它。
// 平时窗口不露面（HOLA_TEST_HIDDEN），免得打扰正在用电脑的人。但在 GitHub 的 Windows 云电脑上，不露面的窗口每秒只出一帧画面
// （2026-12-05 量的：出 10 帧要 9.7 秒，自己电脑上 0.06 秒），每点一下要等两帧也就是 2 秒，整套桌面测试要跑七八分钟，
// 等 30 秒的地方正好卡在边上：5.9.2 发版时"点让大家讨论一下再开会"那条就是这么挂的，而同一次里服务端开完会只用了 0.4 秒，程序本身不慢。
// Chromium 那几个"在后台也不降速"的开关试过都没用；把窗口亮出来（不抢焦点）就正常了：10 帧 0.15 秒，整套 86 秒。
// 所以只在发版的云电脑上亮出来（HOLA_TEST_SHOW=1，写在 .github/workflows/release.yml 里）；自己电脑上跑测试，窗口照旧不露面。
async function launchApp(pw, options) {
  const app = await pw._electron.launch(options);
  liveApps.add(app);
  app.process().once('exit', () => liveApps.delete(app));
  if (process.env.HOLA_TEST_SHOW) {
    // 已经建好的窗口马上亮出来，之后才建的窗口一建好就亮出来；应用正好在退出（更新测试里会自己重启）就算了，亮不出来只是慢，不影响对错
    await app.evaluate(({ BrowserWindow, app }) => {
      const show = (w) => { try { if (!w.isDestroyed() && !w.isVisible()) w.showInactive(); } catch (_) {} };
      BrowserWindow.getAllWindows().forEach(show);
      app.on('browser-window-created', (_e, w) => show(w));
    }).catch(() => {});
  }
  return app;
}

// Word 测试文件：zip 里装 XML（zip 打包用 tools/zip.js）
function makeDocx(paragraphs) {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('');
  return makeZip({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}

// New feature checks can target the checkout or the exact binary produced by CI.
function desktopFixture() {
  let pw, executablePath = process.env.HOLA_APP_EXE;
  try { pw = require('playwright-core'); } catch (_) {}
  if (!executablePath) { try { executablePath = require('electron'); } catch (_) {} }
  const available = pw && typeof executablePath === 'string' && fs.existsSync(executablePath);
  const required = process.env.HOLA_REQUIRE_APP || process.env.HOLA_APP_EXE;
  return {
    skip: !available && !required ? '缺少 Electron 或 Playwright' : false,
    async start(args, env) {
      if (!available) throw new Error('Cannot launch the requested Hola executable and Playwright');
      const packaged = !!process.env.HOLA_APP_EXE;
      const app = await launchApp(pw, { executablePath, args: packaged ? args : [ROOT, ...args],
        cwd: packaged ? path.dirname(executablePath) : ROOT, env });
      if (packaged && !await app.evaluate(({ app }) => app.isPackaged)) throw new Error('Expected the packaged Hola application');
      return app;
    },
  };
}

function cliShim(root, name) {
  const win = process.platform === 'win32';
  const cli = path.join(root, 'fixture-bin-' + name + (win ? '.cmd' : ''));
  const fixture = path.join(__dirname, 'fixtures', 'fake-' + name + '.js');
  const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
  fs.writeFileSync(cli, win ? '@echo off\r\n"' + process.execPath + '" "' + fixture + '" %*\r\n'
    : '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(fixture) + ' "$@"\n', { mode: 0o755 });
  return cli;
}

module.exports = { ROOT, sleep, startHola, makeZip, makeDocx, freePort, launchApp, closeApps, cliShim, desktopFixture };
