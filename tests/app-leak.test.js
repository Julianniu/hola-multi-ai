// 桌面测试的收尾（tests/helpers.js 的 closeApps）：某条测试中途失败、没关应用时，这个测试文件也必须能结束、把失败报出来。
// 不收尾的后果见 helpers.js 里的说明：5.9.2 发版时 GitHub 上整轮测试空等了 28 分钟，日志里没有任何报错。
'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

let electronPath = null, pw = null;
try { electronPath = require('electron'); pw = require('playwright-core'); } catch (_) {}
const skip = !electronPath || !pw || !fs.existsSync(String(electronPath)) ? '没装 electron / playwright-core' : false;
// 在 GitHub 上发版时（HOLA_REQUIRE_APP=1）桌面版测试必须真的跑，不许跳过
if (skip && process.env.HOLA_REQUIRE_APP) it('桌面版测试必须能跑', () => { throw new Error(skip); });

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

describe('桌面测试收尾', { skip }, () => {
  it('某条测试没关应用就失败了：测试文件照样结束、报出失败，应用被关掉', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-app-leak-'));
    try {
      const env = { ...process.env, LEAK_DIR: dir };
      delete env.NODE_TEST_CONTEXT;   // 不然里面这个 node 以为自己是测试工具的子进程，输出的不是给人看的文字
      const child = spawn(process.execPath, ['--test-reporter=tap', path.join(__dirname, 'fixtures', 'leaky-app-case.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
      const code = await new Promise((resolve) => {
        const t = setTimeout(() => { child.kill('SIGKILL'); resolve('没有结束'); }, 120000);
        child.once('exit', (c) => { clearTimeout(t); resolve(c); });
      });
      let pids = [];
      try { pids = JSON.parse(fs.readFileSync(path.join(dir, 'pids'), 'utf8')); } catch (_) {}
      try {
        assert.equal(code, 1, '应该结束并且算失败：' + out.slice(-1500));
        assert.match(out, /故意失败/, '失败原因要报出来');
        assert.equal(pids.length, 2, '应用应该启动过：' + out.slice(-1500));
        assert.deepEqual(pids.filter(alive), [], '应用应该已经被关掉');
      } finally {
        // 万一没收尾成功，别把应用留在电脑上
        for (const p of pids) { try { if (alive(p)) { if (process.platform === 'win32') require('child_process').execFileSync('taskkill', ['/PID', String(p), '/T', '/F'], { stdio: 'ignore' }); else process.kill(p, 'SIGKILL'); } } catch (_) {} }
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); }
  });
});
