// Windows：电脑禁止运行脚本（PowerShell 默认就是这样）时，终端和队友跑 npm / npx 也不能报"禁止运行脚本"。
// 不改电脑的安全设置，靠 lib/tools.js 的 psShims() 换成同名的 .cmd；这里用最严的设置（Restricted）开 PowerShell 来验
'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { psShims } = require('../lib/tools.js');
const PS_SHIMS = psShims();

const run = (cmd) => { try { return { ok: true, out: execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Restricted', '-Command', cmd], { encoding: 'utf8', timeout: 60000 }) }; } catch (e) { return { ok: false, out: String(e.stdout || '') + String(e.stderr || '') }; } };

describe('PowerShell 里跑 npm', { skip: process.platform !== 'win32' && '只在 Windows 上有这个问题' }, () => {
  it('禁止运行脚本时，npm / npx 照样能用', () => {
    const r = run(PS_SHIMS + 'npm --version; npx --version');
    assert.ok(r.ok, r.out);
    assert.match(r.out, /^\d+\.\d+\.\d+\s+\d+\.\d+\.\d+\s*$/);
  });
  it('只换有 .ps1 又有 .cmd 的命令：npm 换成了，没装的命令照旧找不到', () => {
    const r = run(PS_SHIMS + "(Get-Command npm).CommandType; [bool](Get-Command hola-no-such-tool -ErrorAction SilentlyContinue)");
    assert.ok(r.ok, r.out);
    assert.deepEqual(r.out.trim().split(/\s+/), ['Function', 'False']);
  });
});
