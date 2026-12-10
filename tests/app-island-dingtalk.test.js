// The fixture writes only the native DingTalk event stream. All inbox persistence, SSE and rendering are real.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { freePort, cliShim, desktopFixture } = require('./helpers');
const desktop = desktopFixture();

async function until(check, reason, timeout=12000) {
  const end=Date.now()+timeout;
  while (!await check()) { assert.ok(Date.now()<end, reason); await new Promise(r=>setTimeout(r,80)); }
}

test('从钉钉私聊到真实桌面岛：本人源端回复后只撤下该对话，重启重放不再出现', {skip:desktop.skip, timeout:60000}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-island-dingtalk-'));
  const ud = path.join(dir,'ud'), dd = path.join(dir,'ding'), ld = path.join(dir,'lark');
  let app;
  t.after(async () => {
    if (app) await app.close().catch(()=>{});
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  });
  for (const p of [ud, dd, ld]) fs.mkdirSync(p);
  fs.writeFileSync(path.join(dd,'login'),'fixture');
  const dws = cliShim(dir,'dws'), lark = cliShim(dir,'lark');
  async function start() {
    const port = await freePort();
    app = await desktop.start(['--demo','--user-data-dir='+ud],{
      ...process.env, PORT:String(port), HOLA_TEST_HIDDEN:'1', HOLA_TEST_ISLAND:'1', HOLA_NO_UPDATE:'1', HOLA_CLOUD:'off',
      HOLA_USER_DATA:ud, HOLA_DATA_DIR:path.join(dir,'data'), HOLA_WORKSPACE:path.join(dir,'workspace'), HOLA_DEMO_FAST:'1',
      HOLA_DWS_CLI:dws, HOLA_FAKE_DWS_DIR:dd, HOLA_LARK_CLI:lark, HOLA_FAKE_LARK_DIR:ld,
      HOLA_INBOX_BATCH_MS:'600000', HOLA_INBOX_POLL_MS:'600',
    });
    const appDir = await app.evaluate(({app}) => app.getAppPath());
    const deadline = Date.now()+20000;
    let page;
    while (!(page = app.windows().find(p=>p.url().includes('#island')))) {
      assert.ok(Date.now()<deadline,'灵动岛没有启动');
      await new Promise(r=>setTimeout(r,100));
    }
    await page.waitForSelector('#nativeIsland');
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find(w=>!w.webContents.getURL().includes('#island'));
      main?.blur(); main?.hide();
    });
    await app.evaluate((_, file) => {
      const req=process.mainModule ? process.mainModule.require : globalThis.require;
      globalThis.__e2eInboxPushes = [];
      req(file).tapBroadcast(ev => { if (ev.type==='inboxItems') globalThis.__e2eInboxPushes.push(ev.items.map(x=>[x.text,x.id,x.status])); });
    }, path.join(appDir,'lib','core.js'));
    if (!await page.evaluate(async ()=>(await fetch('/api/inbox').then(r=>r.json())).cfg.dingtalk)) {
      const set = await page.evaluate(()=>fetch('/api/inbox/set',{method:'POST',headers:{'X-Hola':'1','Content-Type':'application/json'},body:JSON.stringify({dingtalk:true,autoReply:false})}).then(r=>r.json()));
      assert.ok(set.ok, '模拟钉钉账号已启用');
    }
    await until(()=>page.evaluate(async ()=>(await fetch('/api/inbox').then(r=>r.json())).dingtalk?.streams?.['all-direct']?.ready), '钉钉私聊事件流没有就绪');
    if (!await page.locator('#nativeIsland.ni-is-open').count()) await page.locator('.ni-compact').click();
    return page;
  }
  function writeMessage(id,chat,sender,content,ts) {
    const e = {type:'user_im_message_receive_o2o_all',event_id:'evt-'+id,message_id:id,conversation_id:chat,sender_user_id:sender,
      sender:sender==='u_boss'?'老板':'合成联系人',content,create_time:ts};
    fs.appendFileSync(path.join(dd,'all-direct.ndjson'),JSON.stringify(e)+'\n');
  }
  const old='甲会话的合成私聊', other='乙会话仍待处理', t0=Date.now();
  let page=await start();
  // 回复回执先于原消息到达时，不能先弹一帧再撤下。
  await page.evaluate(() => {
    window.__lateItemShown = false;
    new MutationObserver(() => {
      if (document.body.textContent.includes('已在钉钉处理的迟到消息')) window.__lateItemShown = true;
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
  });
  writeMessage('prior-reply','fixture-answered','u_boss','已经回复',t0-100);
  writeMessage('late-arrival','fixture-answered','peer-late','已在钉钉处理的迟到消息',t0-200);
  writeMessage('msg-B','fixture-B','peer-B',other,t0);
  await page.waitForFunction(text=>document.querySelector('.ni-card.im .ni-card-desc')?.textContent===text, other);
  writeMessage('msg-A','fixture-A','peer-A',old,t0+5);
  await page.waitForFunction(text=>document.querySelector('.ni-card.im .ni-card-desc')?.textContent===text, old);
  // 我在官方客户端回复甲；两个会话的发件人显示名刻意相同。
  writeMessage('my-reply-A','fixture-A','u_boss','我已在钉钉回复此事',t0+100);
  const onlyB = async () => {
    await until(()=>page.evaluate(async wanted=>{
      const j = await fetch('/api/alerts').then(r=>r.json());
      return j.inbox.length===1 && j.inbox[0].text===wanted
        && document.querySelector('.ni-card.im .ni-card-desc')?.textContent===wanted && !document.querySelector('.ni-pager');
    },other),'甲会话处理后应仅剩乙会话');
  };
  await onlyB();
  function storedItems() {
    const f=path.join(dir,'data','inbox.json');
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)).items.map(x=>[x.id,x.msgId,x.status,!!x.handledInDing,x.dingOwner]) : [];
  }
  const beforeShutdown=storedItems();
  assert.ok(beforeShutdown.some(x=>x[1]==='msg-A'&&x[3]), '退出前的源端回执已落盘 '+JSON.stringify(beforeShutdown));
  assert.equal(await page.evaluate(()=>window.__lateItemShown), false, '此前已处理的迟到消息从未出现在岛上');
  assert.equal(await app.evaluate(()=>globalThis.__e2eInboxPushes.some(list=>list.some(([text])=>text==='已在钉钉处理的迟到消息'))),
    false, '此前已处理的迟到消息也没有通过快照加入展示队列');
  await app.close(); app=null;
  page=await start();
  // The fixture CLI reads its NDJSON stream from the beginning at restart. A fresh
  // item after the restarted stream's replay confirms the source has caught up.
  writeMessage('msg-marker','fixture-C','peer-C','重放完成标记',t0+200);
  await until(()=>page.evaluate(async ([wanted,marker])=>{
    const j=await fetch('/api/alerts').then(r=>r.json());
    return j.inbox.length===2 && j.inbox.some(x=>x.text===wanted) && j.inbox.some(x=>x.text===marker)
      && [wanted,marker].includes(document.querySelector('.ni-card.im .ni-card-desc')?.textContent) && /\/2$/.test(document.querySelector('.ni-pager span')?.textContent||'');
  },[other,'重放完成标记']),'后台与桌面重启后不应重新显示已处理的甲会话');
  async function noOldCard() {
    const text=await page.locator('.ni-card.im').innerText();
    if (text.includes(old)) assert.fail(JSON.stringify({text,beforeShutdown,afterRestart:storedItems(), pushes:await app.evaluate(()=>globalThis.__e2eInboxPushes)}));
  }
  await noOldCard();
  await page.locator('.ni-pager button').first().click();
  await noOldCard();
  const replayed = await app.evaluate(()=>globalThis.__e2eInboxPushes.flat().map(([text])=>text));
  assert.ok(!replayed.includes(old) && !replayed.includes('已在钉钉处理的迟到消息'), '重启后的快照不含旧消息 '+JSON.stringify(replayed));
  assert.ok(!fs.existsSync(path.join(dd,'sent.ndjson')),'Hola 未额外代发任何回复');
});
