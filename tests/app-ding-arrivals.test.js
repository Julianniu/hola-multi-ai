// Raw messages should reach both assistant windows before a batched model turn begins.
'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {freePort,cliShim,desktopFixture}=require('./helpers');
const desktop=desktopFixture();

test('钉钉助手先显示全部新收件；新旧窗口重连、切会话、源端回复及最终整理不会重复', {skip:desktop.skip, timeout:60000}, async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hola-arrivals-ui-'));
  const data=path.join(dir,'data'),cli=path.join(dir,'cli'),ud=path.join(dir,'desktop');
  for (const p of [data,cli,ud]) fs.mkdirSync(p);
  fs.writeFileSync(path.join(data,'settings.json'),JSON.stringify({uiLang:'zh',autoMemory:false,onboarded:true}));
  fs.writeFileSync(path.join(cli,'login'),'1');
  let app;
  t.after(async()=>{ if(app) await app.close(); fs.rmSync(dir,{recursive:true,force:true,maxRetries:6}); });
  app=await desktop.start(['--demo','--user-data-dir='+ud],{
    ...process.env,HOLA_DEMO_FAST:'1',HOLA_TEST_HIDDEN:'1',HOLA_NO_UPDATE:'1',HOLA_CLOUD:'off',PORT:String(await freePort()),
    HOLA_DWS_CLI:cliShim(dir,'dws'),HOLA_FAKE_DWS_DIR:cli,HOLA_LARK_CLI:cliShim(dir,'lark'),HOLA_FAKE_LARK_DIR:cli,
    HOLA_USER_DATA:ud,HOLA_DATA_DIR:data,HOLA_WORKSPACE:path.join(dir,'work'),HOLA_INBOX_BATCH_MS:'600000'});
  const appDir=await app.evaluate(({app})=>app.getAppPath());
  const page=await app.firstWindow();
  await page.waitForSelector('body[data-ready="1"]');
  const box=await page.evaluate(async()=>{
    const post=(name,body)=>fetch('/api/'+name,{method:'POST',headers:{'X-Hola':'1','Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
    await post('inbox/set',{dingtalk:true,ding:false,autoReply:false});
    return (await post('hub',{})).assist.dingtalk;
  });
  await page.click('[data-channel=dingtalk]');
  await page.waitForFunction(async()=>(await fetch('/api/inbox').then(r=>r.json())).dingtalk?.streams?.['all-direct']?.ready);
  const stamp=Date.now();
  const file=path.join(cli,'all-direct.ndjson');
  const row=(id,chat,from,ts,text)=>JSON.stringify({type:'user_im_message_receive_o2o_all',message_id:id,conversation_id:chat,
    sender_user_id:from,sender:'合成联系人',content:text,create_time:ts})+'\n';
  fs.appendFileSync(file,Array.from({length:10},(_,i)=>row('a'+i,'c'+i,'u'+i,stamp,'第一批合成原文 '+i)).join(''));
  const visible = n=>page.waitForFunction(n=>document.querySelectorAll('#dingArrivals li').length===n,n);
  await visible(10);
  assert.ok(await page.locator('#dingArrivals').isVisible());
  assert.equal(await page.locator('#feed .ibrow').count(),0,'未调用模型也可见，尚无历史卡');
  const texts=await page.locator('#dingArrivals li span').allTextContents();
  assert.equal(new Set(texts).size,10);
  await page.click('#hubCard'); await visible(0);
  await page.click('[data-channel=dingtalk]'); await visible(10);

  // Disconnect the live window. A receipt arrives while its EventSource is down.
  await app.evaluate((_,file)=>{ const req=process.mainModule?.require || globalThis.require;
    for(const client of req(file).clients) client.destroy();
  },path.join(appDir,'lib/core.js'));
  fs.appendFileSync(file,row('offline','c9','u_boss',stamp+1,'离线时回复'));
  await visible(9);
  assert.ok(!(await page.locator('#dingArrivals').innerText()).includes('合成原文 9'));
  fs.appendFileSync(file,row('after-reconnect','c9','u9',stamp+2,'重连之后的新收件'));
  await visible(10);
  // A freshly opened window obtains the same pending items without a new source event.
  await page.reload(); await visible(10);
  await page.goto(new URL('/classic',page.url()).href); await visible(10);
  assert.ok(await page.locator('#dingArrivals').isVisible());
  fs.appendFileSync(file,row('own','c0','u_boss',stamp+1,'本人已回复'));
  await visible(9);
  assert.ok(!(await page.locator('#dingArrivals').innerText()).includes('合成原文 0'));
  await page.reload(); await visible(9);
  await page.goto(new URL('/web/#chat',page.url()).href); await visible(9);
  await app.evaluate((_,file)=>{const req=process.mainModule?.require || globalThis.require; req(file).sortNew('dingtalk');},path.join(appDir,'lib/im/inbox.ts'));
  await visible(0);
  await page.waitForFunction(()=>document.querySelectorAll('#feed .ibrow').length===9);
  const ids=await page.evaluate(async id=>(await (await fetch('/api/conv/'+id)).json()).messages.flatMap(m=>(m.inbox||[]).map(x=>x.id)),box);
  assert.equal(new Set(ids).size,9);assert.equal(ids.length,9);
  assert.equal(fs.existsSync(path.join(cli,'sent.ndjson')),false);
});
