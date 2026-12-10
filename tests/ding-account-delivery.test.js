'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {startHola}=require('./helpers');

test('当前钉钉账号才能整理和发送自己的消息；未绑定的旧消息不自动发送', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hola-ding-identity-')),cli=path.join(dir,'cli'),data=path.join(dir,'data');
  fs.mkdirSync(cli);fs.mkdirSync(data);
  const actor=org=>{
    fs.writeFileSync(path.join(cli,'actor.json'),JSON.stringify({corp_id:org,user_id:'same-id',user_name:'同名账号'}));
    fs.writeFileSync(path.join(cli,'expected-profile.json'),JSON.stringify(org+':same-id'));
  };
  actor('org-a'); fs.writeFileSync(path.join(cli,'login'),'ok');
  const file=path.join(data,'inbox.json'),sentFile=path.join(cli,'sent.ndjson');
  const mk=(id,n,corp,status)=>({id,n,src:'dingtalk',kind:'dm',chat:'',chatId:'chat-'+id,chatType:'p2p',fromName:'同事',fromId:'peer-'+id,
    text:'附件收到吗？',ts:Date.now()-20000,msgId:id,status,draft:status==='draft'?'已经收到':'',...(corp?{dingCorp:corp,dingOwner:'same-id'}:{})});
  fs.writeFileSync(file,JSON.stringify({seq:4,items:[mk('own',1,'org-a','new'),mk('foreign',2,'org-b','new'),mk('legacy',3,'','new'),mk('existing-draft',4,'org-a','draft')],
    cfg:{dingtalk:true,autoReply:true,ding:false},seen:[],moved:1}));
  let h;
  t.after(async()=>{if(h)await h.stop();fs.rmSync(dir,{force:true,recursive:true});});
  h=await startHola({env:{HOLA_DATA_DIR:data,HOLA_DWS_CLI:path.join(__dirname,'fixtures','fake-dws.js'),HOLA_FAKE_DWS_DIR:cli,HOLA_INBOX_BATCH_MS:'200',HOLA_DEMO_FAST:''}});
  const rows=()=>JSON.parse(fs.readFileSync(file)).items;
  const deadline=Date.now()+15000;
  while (!rows().find(i=>i.id==='own' && i.status==='replied') || !rows().find(i=>i.id==='legacy' && i.status==='draft')) {
    assert.ok(Date.now()<deadline,'本账号自动发，旧消息留草稿');await new Promise(r=>setTimeout(r,70));
  }
  assert.equal(rows().find(i=>i.id==='foreign').status,'new');
  const sent=()=>fs.readFileSync(sentFile,'utf8').trim().split('\n').map(s=>JSON.parse(s));
  assert.deepEqual(sent().map(x=>x.openId),['peer-own']);
  // The old draft is still in the window. The CLI now defaults to a different company with the same staff ID.
  actor('org-b');
  const blocked=await h.post('inbox/act',{id:'existing-draft',act:'send'});
  assert.equal(blocked.status,400);
  assert.deepEqual(sent().map(x=>x.openId),['peer-own']);
  actor('org-a');
  const again=await h.post('inbox/act',{id:'existing-draft',act:'send'});
  assert.equal(again.status,200);
  assert.deepEqual(sent().map(x=>x.openId),['peer-own','peer-existing-draft']);
  // Switch after a *legitimate* sort has begun. A late automatic result cannot
  // deliver into B even though it was queued while A owned the connection.
  fs.appendFileSync(path.join(cli,'all-direct.ndjson'),JSON.stringify({type:'user_im_message_receive_o2o_all',
    message_id:'racing-reply',conversation_id:'room-race',sender_id:'peer-race',sender_open_dingtalk_id:'peer-race',
    sender:'同事',content:'附件收到吗？',create_time:Date.now()})+'\n');
  const wait=async status=>{
    const end=Date.now()+12000;
    while (!rows().find(i=>i.msgId==='racing-reply' && i.status===status)) {
      assert.ok(Date.now()<end,'racing-reply '+status);await new Promise(r=>setTimeout(r,30));
    }
  };
  await wait('sorting');actor('org-b');await wait('draft');
  assert.match(rows().find(i=>i.msgId==='racing-reply').note,/未发送/);
  assert.deepEqual(sent().map(x=>x.openId),['peer-own','peer-existing-draft']);
});
