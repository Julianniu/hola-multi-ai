'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { freePort, desktopFixture } = require('./helpers');
const desktop = desktopFixture();
it('两个客户端可查看任务依据；并发记忆编辑保留草稿，核对合并后落盘', {skip:desktop.skip,timeout:90000}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'hola-memory-ui-')); let app;
  try {
    const data = path.join(dir,'data'); fs.mkdirSync(data); fs.writeFileSync(path.join(data,'settings.json'), JSON.stringify({uiLang:'zh',autoMemory:false}));
    app = await desktop.start([],{...process.env,HOLA_NO_UPDATE:'1',HOLA_CLOUD:'off',PORT:String(await freePort()),HOLA_DEMO:'1',HOLA_DEMO_FAST:'1',HOLA_TEST_HIDDEN:'1',HOLA_DATA_DIR:data,HOLA_WORKSPACE:path.join(dir,'workspace'),HOLA_USER_DATA:path.join(dir,'userdata')});
    const page = await app.firstWindow();
    // Exercise the same small desktop viewport on every runner, including taller Mac screens.
    const win = await app.browserWindow(page);
    await win.evaluate(w => w.setContentSize(900,540));
    await page.waitForFunction(() => innerHeight <= 540 && innerWidth <= 900);
    for(const variant of ['web','classic']) {
      if (variant === 'classic') await page.goto(new URL('/classic', page.url()).href);
      await page.waitForSelector('body[data-ready="1"]');
      await page.click('#hubCard');
      await page.waitForFunction(() => !!S.cur && !!S.conv && S.conv.kind === 'hub');
      const goal = '列出交班清单 ' + variant, latest = '人工版本 35 万 '+variant, own = '合并稿，预算 35 万，周五交付 '+variant;
      await page.fill('#input',goal); await page.click('#sendBtn');
      await page.waitForFunction(async g => (await (await fetch('/api/conv/'+S.cur)).json()).messages.some(m=>m.text===g),goal);
      await page.click('#memBtn');
      await page.waitForFunction(() => !document.querySelector('#memSave').disabled);
      await page.click('#taskContext summary');
      await page.waitForFunction(g => document.querySelector('#taskContextList').textContent.includes(g), goal);
      await page.fill('#memText', '尚未保存的本地草稿');
      const saved = await page.evaluate(async text => {
        const cv = await (await fetch('/api/conv/'+S.cur)).json();
        return await (await fetch('/api/memory',{method:'POST',headers:{'Content-Type':'application/json','X-Hola':'1'},body:JSON.stringify({conv:cv.id,text,expectedRevision:cv.memoryRevision})})).json();
      },latest);
      assert.ok(saved.memoryRevision);
      await page.waitForFunction(v=>document.querySelector('#memIncoming').textContent===v,latest);
      assert.equal(await page.inputValue('#memText'),'尚未保存的本地草稿');
      const save = page.locator('#memSave');
      await save.scrollIntoViewIfNeeded();
      assert.ok(await save.evaluate(button => {
        const b = button.getBoundingClientRect(), d = document.querySelector('#drawer').getBoundingClientRect();
        return b.top >= Math.max(0,d.top) && b.bottom <= Math.min(innerHeight,d.bottom)+1;
      }),variant+' 保存按钮必须可滚入记忆面板的可视范围');
      await page.click('#memSave'); // old revision cannot overwrite the other writer
      await page.waitForFunction(()=>document.querySelector('#memSaved').textContent.includes('核对'));
      await page.fill('#memText',own);
      await page.click('#memMerge');
      await page.waitForFunction(async v=>(await (await fetch('/api/conv/'+S.cur)).json()).memory===v,own);
    }
  } finally { if(app) await app.close(); fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}); }
});
