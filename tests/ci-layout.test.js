// 发版时的测试排法（.github/workflows/release.yml）靠文件名分两段：
// tests/app*.test.js = 会真的打开 Hola 窗口的桌面测试，一个文件一个文件地跑；其余的几个文件一起跑。
// 为什么：GitHub 的 Windows 云电脑只有 2 个处理器核、没有显卡，三个窗口同时开会把处理器占满，等待超时，整轮卡住（2026-12-05 量的，见 CLAUDE.md）。
// 这里看住两件事：打开窗口的测试文件都叫 app*.test.js；发版流程里桌面那一段确实是一个一个跑的，另一段也没丢。
'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

describe('发版测试的排法', () => {
  it('会打开 Hola 窗口的测试文件，名字都以 app 开头', () => {
    const opensApp = /launchApp\s*\(|\b_electron\b|require\(['"]electron['"]\)|playwright-core/;
    const wrong = fs.readdirSync(__dirname)
      .filter((f) => f.endsWith('.test.js') && !f.startsWith('app') && f !== path.basename(__filename))
      .filter((f) => opensApp.test(fs.readFileSync(path.join(__dirname, f), 'utf8')));
    assert.deepEqual(wrong, [], '这些文件会打开 Hola 窗口，文件名要以 app 开头，发版时才会排进"一个一个跑"的那一段');
  });

  it('发版流程：桌面测试一个文件一个文件地跑，其余的另跑一段', () => {
    const lines = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8').split(/\r?\n/).filter((l) => /^\s*(run: )?node --test /.test(l));
    const rest = lines.filter((l) => l.includes("grep -v '^tests/app'"));
    const desktop = lines.filter((l) => l.includes('tests/app') && !rest.includes(l));
    assert.equal(lines.some((l) => l.includes('"tests/*.test.js"')), false, '不再有"所有测试文件一起跑"的写法');
    assert.ok(desktop.length >= 3, '桌面测试：Windows 一段、安装版一段、Mac 一段');
    for (const l of desktop) assert.match(l, /--test-concurrency=1(\s|$)/, l.trim());
    assert.equal(rest.length, 2, '其余的测试：Windows、Mac 各一段');
    for (const l of rest) assert.match(l, /\$\(ls tests\/\*\.test\.js \| grep -v '\^tests\/app'\)/, l.trim());
  });
});
