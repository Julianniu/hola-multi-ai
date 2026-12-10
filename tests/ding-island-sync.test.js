// Use a private data directory, synthetic CLI input and the same HTTP snapshots the native island reads.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { startHola } = require('./helpers');
const pause = ms => new Promise(r=>setTimeout(r,ms));
// After the test server exits, its simulated stream consumers finish on stdin EOF.
// Windows can hold their working directory open briefly. A lasting lock still fails the test.
const removeFixture = dir => fs.promises.rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
async function until(fn, label) {
  for (let i=0;i<160;i++) { const v=await fn(); if (v) return v; await pause(50); }
  throw Error('Not observed: '+label);
}
test('源端本人私聊/精确群引用会撤下匹配项，重启乱序、同毫秒和同名他人不会误清', async t => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hola-island-sync-')), data=path.join(tmp,'data'), cli=path.join(tmp,'cli');
  fs.mkdirSync(data);fs.mkdirSync(cli);fs.writeFileSync(path.join(cli,'login'),'1');
  const base=Date.now()-20000;
  const row=(id,kind,chatId,ts,status,src='dingtalk')=>({id,n:0,src,kind,chat:chatId,chatId,chatType:kind==='at'?'group':'p2p',fromName:'合成同事',fromId:'person-test',text:'测试 '+id,ts,msgId:id,status,draft:status==='draft'?'合成草稿':'',dingOwner:'u_boss',shape:'plain'});
  const rows=[
    {...row('business','at','group',base,'fyi'),shape:'approval'},
    row('old-dm','dm','room',base,'draft'),row('old-fyi','dm','room',base+1,'fyi'),row('old-failure','dm','room',base+2,'failed'),
    row('group-q','at','group',base,'fyi'),row('group-keep','at','group',base,'fyi'),row('other','dm','room2',base,'fyi'),
    row('feishu','dm','room',base,'draft','feishu'),row('same-ms','dm','room',base+5,'fyi'),
  ].map((x,i)=>({...x,n:i+1}));
  const file=path.join(data,'inbox.json'), db=()=>JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({seq:rows.length,items:rows,seen:[],cfg:{dingtalk:true,ding:false,autoReply:false},autoLog:[],moved:1}));
  const env={HOLA_DATA_DIR:data,HOLA_WORKSPACE:path.join(tmp,'workspace'),HOLA_DWS_CLI:path.join(__dirname,'fixtures','fake-dws.js'),HOLA_FAKE_DWS_DIR:cli,HOLA_INBOX_POLL_MS:'1200',HOLA_INBOX_BATCH_MS:'30000'};
  let h;
  t.after(async()=>{if(h)await h.stop();await removeFixture(tmp);});
  const start=async()=>{h=await startHola({env,settings:{autoMemory:false}});await until(async()=>{const r=await h.api('inbox');return r.dingtalk?.streams?.['all-direct']?.ready;},'streams');};
  const event=(stream,rec)=>fs.appendFileSync(path.join(cli,stream+'.ndjson'),JSON.stringify({type:stream==='all-direct'?'user_im_message_receive_o2o_all':'user_im_message_receive_at',message_id:'e'+Math.random(),sender:'同名',content:'合成回复',create_time:base+5,...rec})+'\n');
  const displayed=async()=>new Set((await h.api('alerts')).inbox.map(x=>x.id));
  await start();
  await until(async()=>(await displayed()).has('old-fyi'),'first snapshot');
  event('all-direct',{conversation_id:'room',sender:'老板',sender_user_id:'not-boss',message_id:'namesake'});
  await until(()=>db().items.some(x=>x.msgId==='namesake'),'other sender');
  assert(!db().items.find(i=>i.id==='old-fyi').handledInDing,'same display name is insufficient');
  event('all-direct',{conversation_id:'room',sender_user_id:'u_boss',type:'user_im_message_receive_at',create_time:base+10});
  await pause(200);
  assert(!db().items.find(i=>i.id==='old-fyi').handledInDing,'wrong source stream type cannot close a card');
  event('all-direct',{conversation_id:'room',sender_user_id:'u_boss'});
  await until(()=>db().items.find(i=>i.id==='old-dm').handledInDing,'older items handled');
  for (const id of ['old-dm','old-fyi','old-failure']) assert(!(await displayed()).has(id));
  assert((await displayed()).has('same-ms'));assert((await displayed()).has('feishu'));
  assert.equal((await h.post('inbox/act',{id:'old-dm',act:'send',text:'旧页面的陈旧草稿'})).status,400);
  event('at-me',{conversation_id:'group',sender_user_id:'u_boss'});
  event('at-me',{conversation_id:'group',sender_user_id:'u_boss',quoted_message:{message_id:'business',conversation_id:'group'}});
  event('at-me',{conversation_id:'group',sender_user_id:'u_boss',quoted_message:{message_id:'group-q',conversation_id:'group'}});
  await until(()=>db().items.find(i=>i.id==='group-q').handledInDing,'exact quote');
  for(const id of ['same-ms','group-keep','other','feishu','business']) assert(!db().items.find(i=>i.id===id).handledInDing,id);
  await h.stop();h=null;
  for(const name of ['at-me','all-direct'])fs.writeFileSync(path.join(cli,name+'.ndjson'),'');
  await start();
  event('all-direct',{message_id:'late-replay',conversation_id:'room',sender_user_id:'visitor',create_time:base-1});
  event('all-direct',{message_id:'newer',conversation_id:'room',sender_user_id:'visitor',create_time:base+6});
  await until(()=>db().items.find(i=>i.msgId==='late-replay')?.handledInDing,'durable reply watermark');
  const next=await until(()=>db().items.find(i=>i.msgId==='newer'),'new message');
  await until(async()=>(await displayed()).has(next.id),'newer visible');
  assert(!fs.existsSync(path.join(cli,'sent.ndjson')),'nothing sent to the provider');
});

test('6.1.5 的未读 DING 正向重放后复用原卡，未知归属的旧 DING 保留', async t => {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hola-legacy-ding-')), data=path.join(tmp,'data'), cli=path.join(tmp,'cli');
  fs.mkdirSync(data); fs.mkdirSync(cli); fs.writeFileSync(path.join(cli,'login'),'1');
  const ts=Date.now()-30000, file=path.join(data,'inbox.json'), source=path.join(cli,'dings.json');
  const old={id:'legacy-card',n:1,src:'dingtalk',kind:'ding',chatId:'',chat:'',chatType:'p2p',fromName:'合成同事',fromId:'od_person',text:'请留意合成通知',ts,msgId:'open-test',status:'fyi',urgent:true,shape:'plain'};
  const unknown={...old,id:'unknown',n:2,msgId:'other-ding',text:'未获正向确认'};
  fs.writeFileSync(file,JSON.stringify({seq:2,items:[old,unknown],seen:['dingtalk:open-test','dingtalk:other-ding'],cfg:{dingtalk:true,ding:true,autoReply:false},autoLog:[],moved:1}));
  fs.writeFileSync(source,JSON.stringify([{openDingId:old.msgId,dingContent:old.text,senderNick:old.fromName,senderOpenDingTalkId:old.fromId,sendTime:ts}]));
  const env={HOLA_DATA_DIR:data,HOLA_WORKSPACE:path.join(tmp,'workspace'),HOLA_DWS_CLI:path.join(__dirname,'fixtures','fake-dws.js'),HOLA_FAKE_DWS_DIR:cli,HOLA_INBOX_POLL_MS:'250',HOLA_INBOX_BATCH_MS:'30000'};
  const h=await startHola({env,settings:{autoMemory:false}});
  t.after(async()=>{await h.stop();await removeFixture(tmp);});
  const rows=()=>JSON.parse(fs.readFileSync(file,'utf8')).items;
  await until(()=>rows().find(x=>x.id===old.id && x.dingOwner==='u_boss'),'legacy DING ownership');
  assert.equal(rows().length,2);
  fs.writeFileSync(source,'[]');
  await until(()=>rows().find(x=>x.id===old.id && x.handledInDing),'upgraded DING handled');
  const items=(await h.api('alerts')).inbox;
  assert(!items.some(x=>x.id===old.id));
  assert(items.some(x=>x.id===unknown.id));
});
