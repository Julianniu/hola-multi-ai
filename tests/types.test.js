// 类型检查：后台（lib，含 5.0 的 TypeScript 模块）和新页面（web/）都要过 tsc。
// 需要 npm install（typescript 是开发依赖）；没装就跳过，发版检查（HOLA_RELEASE_CHECK=1）时必须装
'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT } = require('./helpers');

const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const have = fs.existsSync(TSC);
if (!have && process.env.HOLA_RELEASE_CHECK === '1') throw new Error('发版检查需要先 npm install（类型检查用的 typescript）');

function tsc(project) {
  try { execFileSync(process.execPath, [TSC, '-p', project], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); return ''; } catch (e) { return String(e.stdout || '') + String(e.stderr || '') || String(e.message); }
}

describe('类型检查', { skip: !have && '没装 typescript（npm install 之后才查）' }, () => {
  it('后台代码没有类型错误', { timeout: 300000 }, () => { assert.equal(tsc('tsconfig.json'), ''); });
  it('5.0 新页面没有类型错误', { timeout: 300000 }, () => { assert.equal(tsc('web'), ''); });
});
