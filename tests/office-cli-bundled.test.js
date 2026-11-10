// 安装包里自带的飞书 lark-cli / 钉钉 dws（外壳 Resources/office-cli，测试里用 HOLA_OFFICE_CLI_DIR 指到一个假文件夹）：
// 电脑上没装时用自带的；电脑上装了的优先用装的（那一份能在线更新）；没有自带文件夹时和以前一样。
// 不运行任何程序，只看"找到的是哪一个"。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const EXE = process.platform === 'win32' ? '.exe' : '';
const PIECES = { lark: ['lark', 'bin', 'lark-cli' + EXE], dws: ['dws', 'vendor', 'dws' + EXE] };

// 在一个干净的进程里问：自带的在哪、PATH 上有没有、飞书桥 / 钉钉收件箱最后用的是哪个
function probe(tmp, extra) {
  const code = `
    const officeCli = require('./lib/office-cli.js');
    const members = require('./lib/members.js');
    (async () => {
      const mods = { lark: await import('./lib/im/lark.ts'), dws: await import('./lib/im/dws.ts') };
      const out = {};
      for (const [id, cmd] of [['lark', 'lark-cli'], ['dws', 'dws']]) {
        const onPath = await members.resolveCmd(cmd), found = await mods[id].findCli(true);
        out[id] = { bundled: officeCli.bundledCli(id), onPath: onPath ? onPath.file : '', found: found ? found.file : '' };
      }
      console.log('RESULT' + JSON.stringify(out));
      process.exit(0);
    })().catch((e) => { console.error(e); process.exit(1); });`;
  const env = { ...process.env, HOLA_DATA_DIR: path.join(tmp, 'data'), HOLA_WORKSPACE: path.join(tmp, 'ws'), HOME: path.join(tmp, 'home'), USERPROFILE: path.join(tmp, 'home'), ...extra };
  for (const k of ['HOLA_LARK_CLI', 'HOLA_DWS_CLI', 'HOLA_OFFICE_CLI_DIR']) if (!(k in extra)) delete env[k];
  const r = spawnSync(process.execPath, ['-e', code], { cwd: ROOT, env, encoding: 'utf8', timeout: 60000 });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RESULT'));
  assert.ok(line, '探测进程没给结果：' + String(r.stderr || '').slice(-600));
  return JSON.parse(line.slice(6));
}

describe('安装包自带的飞书 / 钉钉命令行', () => {
  let tmp, dir;
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-bundled-'));
    dir = path.join(tmp, 'office-cli');
    fs.mkdirSync(path.join(tmp, 'home'), { recursive: true });
    for (const p of Object.values(PIECES)) { const f = path.join(dir, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); }
  });
  after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  it('电脑上没装：用自带的；装了：用装的', () => {
    const r = probe(tmp, { HOLA_OFFICE_CLI_DIR: dir });
    for (const id of ['lark', 'dws']) {
      assert.equal(r[id].bundled, path.join(dir, ...PIECES[id]), '自带的那一份找得到');
      if (r[id].onPath) assert.notEqual(r[id].found, r[id].bundled, '这台电脑上装了的，优先用装的');
      else assert.equal(r[id].found, r[id].bundled, '这台电脑上没装，用自带的');
    }
  });

  it('没有自带文件夹（源码运行、老外壳）：和以前一样，没装就是没装', () => {
    const r = probe(tmp, { HOLA_OFFICE_CLI_DIR: path.join(tmp, 'nothing-here') });
    for (const id of ['lark', 'dws']) {
      assert.equal(r[id].bundled, '');
      // Windows 上真装了的话，找到的是 npm 那个 .cmd 旁边的真程序（.cmd 只是个转接），所以比的是"在不在同一个安装位置"
      const same = r[id].found === r[id].onPath || (!!r[id].onPath && String(r[id].found).toLowerCase().startsWith(path.dirname(r[id].onPath).toLowerCase() + path.sep));
      assert.ok(same, '只认电脑上装的：' + JSON.stringify(r[id]));
    }
  });

  it('自带的只缺一个：缺的那个不算', () => {
    const half = path.join(tmp, 'half');
    const f = path.join(half, ...PIECES.lark);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '');
    const r = probe(tmp, { HOLA_OFFICE_CLI_DIR: half });
    assert.equal(r.lark.bundled, f);
    assert.equal(r.dws.bundled, '');
  });
});
