// 给 tests/app-leak.test.js 用，不是单独的测试：故意启动应用、不关就失败，看 helpers.js 的收尾管不管用。
'use strict';
const { it } = require('node:test');
const fs = require('fs');
const path = require('path');
const { ROOT, freePort, launchApp } = require('../helpers');
const electronPath = require('electron');
const pw = require('playwright-core');

const dir = process.env.LEAK_DIR;
async function launch() {
  return launchApp(pw, {
    executablePath: electronPath, args: [ROOT], cwd: ROOT,
    env: { ...process.env, HOLA_DEMO: '1', HOLA_DEMO_FAST: '1', HOLA_TEST_HIDDEN: '1', PORT: String(await freePort()),
      HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace'), HOLA_USER_DATA: path.join(dir, 'userdata') },
  });
}

it('启动了应用，没关就失败', async () => {
  const app = await launch();
  await (await app.firstWindow()).waitForSelector('body[data-ready="1"]', { timeout: 30000 });
  // 两个进程号都记下来：Windows 上测试工具隔着一层 cmd 启动应用，app.process() 是那层 cmd
  fs.writeFileSync(path.join(dir, 'pids'), JSON.stringify([app.process().pid, await app.evaluate(() => process.pid)]));
  throw new Error('故意失败');
});
