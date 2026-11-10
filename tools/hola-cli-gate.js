#!/usr/bin/env node
// Hola · 队友运行 lark-cli / dws 时实际跑的是这个（data/office-cli/bin 里的同名小脚本叫它）。
// 先问 Hola 这条命令能不能跑（只读的放行，会改东西的先问老板），能跑再运行真正的程序。
// 不依赖任何东西，用 Hola 自己（Electron 当 Node 跑）或电脑上的 node 都行。
'use strict';
const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const [tool, ...given] = process.argv.slice(2);
const fail = (msg) => { process.stderr.write(`[Hola] ${msg}\n`); process.exit(1); };
const base = process.env.HOLA_URL, pass = process.env.HOLA_CLI_PASS;
if (!base || !pass) fail('这个命令只能在 Hola 的运行里用。');

// PowerShell 叫 .cmd 小脚本时，%* 经过 cmd 这一道：多行文字只剩第一行，%变量% 被展开，a&b 被切开。
// 发出去的内容不能这样被悄悄改掉，所以到父进程 cmd.exe 的命令行原文里取参数；取不到、对不上就用 %* 的
function splitArgv(s) { // Windows 命令行的切分规则
  const out = [];
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[ \t]/.test(s[i])) i++;
    if (i >= s.length) break;
    let cur = '', q = false;
    for (; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\') {
        let n = 0;
        while (s[i + n] === '\\') n++;
        if (s[i + n] === '"') { cur += '\\'.repeat(Math.floor(n / 2)); i += n; if (n % 2) { cur += '"'; continue; } i--; continue; }
        cur += '\\'.repeat(n); i += n - 1;
      } else if (ch === '"') q = !q;
      else if (!q && /[ \t]/.test(ch)) break;
      else cur += ch;
    }
    out.push(cur);
  }
  return out;
}
function rawArgs() {
  if (process.env.HOLA_CLI_VIA !== 'cmd' || process.platform !== 'win32') return null;
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter "ProcessId=${process.ppid}").CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
    let line = String(r.stdout || '').replace(/\r?\n$/, '');
    const m = /\/[cCdDsS\s/]*?\/?[cC]\s+([\s\S]*)$/.exec(line);
    if (!m) return null;
    line = m[1].trim();
    if (/^"/.test(line) && /"$/.test(line) && !/^"[^"]*"$/.test(line)) { const inner = line.slice(1, -1); if (/^"/.test(inner) || !/\s/.test(inner.split('"')[0])) line = inner; }
    const list = splitArgv(line);
    if (!list.length || path.basename(list[0]).replace(/\.cmd$/i, '').toLowerCase() !== tool) return null; // 复合命令之类的，不猜
    const rest = list.slice(1);
    return rest.length >= given.length || rest.join(' ').length >= given.join(' ').length ? rest : null;
  } catch (_) { return null; }
}
const args = rawArgs() || given;

function ask() {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify({ token: pass, tool: tool === 'lark-cli' ? 'lark' : tool, args }));
    const req = http.request(base + '/api/office-cli/gate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hola': '1', 'Content-Length': body.length } }, (res) => {
      const out = [];
      res.on('data', (d) => out.push(d));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(out).toString('utf8'))); } catch (_) { reject(new Error('Hola 的回答看不懂')); } });
    });
    req.setTimeout(0); // 等老板点同意，最多几分钟
    req.on('error', reject);
    req.end(body);
  });
}
const quote = (a) => (/^[A-Za-z0-9_\-./:\\=@+]+$/.test(a) ? a : '"' + String(a).replace(/"/g, '\\"') + '"');

ask().then((r) => {
  if (!r.go) fail(r.message || r.error || '不能运行');
  const env = { ...process.env, ...(r.env || {}) };
  // 真正的程序不需要这些；PATH 里去掉小脚本那一层，它自己再叫自己时不会绕回来
  for (const k of ['HOLA_CLI_PASS', 'HOLA_CLI_NODE', 'HOLA_CLI_GATE', 'HOLA_CLI_VIA', 'HOLA_URL']) delete env[k];
  if (!(r.env || {}).ELECTRON_RUN_AS_NODE) delete env.ELECTRON_RUN_AS_NODE;
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const here = path.dirname(process.argv[1]);
  if (key) env[key] = env[key].split(path.delimiter).filter((d) => path.basename(path.dirname(d)) !== 'office-cli' && d !== here).join(path.delimiter);
  const list = [...(r.pre || []), ...(r.args || [])];
  const child = r.shell ? spawn(['"' + r.file + '"', ...list.map(quote)].join(' '), [], { stdio: 'inherit', env, shell: true, windowsHide: true }) : spawn(r.file, list, { stdio: 'inherit', env, windowsHide: true });
  child.on('error', (e) => fail('运行失败：' + e.message));
  child.on('close', (code) => process.exit(code == null ? 1 : code));
}).catch((e) => fail('连不上 Hola：' + e.message));
