'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {startHola} = require('./helpers');

test('灵动岛独立核实各会话，新消息不等慢会话，源端已回复的旧消息仍不会入岛', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-live-check-'));
  const cli = path.join(dir,'cli'), data = path.join(dir,'data');
  fs.mkdirSync(cli); fs.mkdirSync(data);
  const put = (f,v) => fs.writeFileSync(path.join(cli,f),JSON.stringify(v));
  put('login',true); put('actor.json',{corp_id:'org1',user_id:'owner',user_name:'合成测试用户'});
  put('trace-lookups',true); put('hold-history.json',['peer-slow']);
  const stamp = Date.now();
  put('history.json',{'peer-slow':[{conversationId:'slow',senderId:'owner',createTime:stamp+500}]});
  const h=await startHola({env:{HOLA_DATA_DIR:data,HOLA_WORKSPACE:path.join(dir,'workspace'),
    HOLA_DWS_CLI:path.join(__dirname,'fixtures','fake-dws.js'), HOLA_FAKE_DWS_DIR:cli, HOLA_INBOX_BATCH_MS:'600000',
    HOLA_DING_FIRST_CHECK_MS:'15000', HOLA_INBOX_POLL_MS:'600000'},settings:{autoMemory:false}});
  t.after(async()=>{put('hold-history.json',[]); await h.stop(); fs.rmSync(dir,{recursive:true,force:true});});
  async function until(fn,label,ms=5000) {
    const end=Date.now()+ms;
    do { const v=await fn(); if(v)return v; await new Promise(r=>setTimeout(r,15)); } while(Date.now()<end);
    assert.fail(label);
  }
  await h.post('inbox/set',{dingtalk:true,ding:false,autoReply:false});
  await until(async()=>{const s=(await h.api('inbox')).dingtalk.streams; return s['all-direct']?.ready && s['sent-by-me']?.ready;},'模拟订阅已建立');
  const emit=(kind,event)=>fs.appendFileSync(path.join(cli,kind+'.ndjson'),JSON.stringify(event)+'\n');
  // Official self-scoped subscriber carries our stable open ID. Other senders should now need no contact lookup.
  const seed={type:'user_im_message_receive_user',conversation_id:'seed',message_id:'self-proof',sender_open_dingtalk_id:'open-owner',
    quoted_message:{message_id:'seed-original'},create_time:stamp,content:'已处理'};
  emit('sent-by-me',seed);
  const state = ()=>{try{return JSON.parse(fs.readFileSync(path.join(data,'inbox.json'),'utf8'));}catch{return {};}};
  await until(()=>Object.keys(state().dingReceipts||{}).some(k=>k.includes('seed-original')),'已在专属订阅核实本人身份');
  function dm(id,peer,chat,when) { emit('all-direct',{type:'user_im_message_receive_o2o_all',message_id:id,
    conversation_id:chat,sender_open_dingtalk_id:peer,sender:'同名联系人',create_time:when,content:id}); }
  dm('slow-msg','peer-slow','slow',stamp);
  await until(()=>fs.existsSync(path.join(cli,'held-history.ndjson')),'慢会话开始查证');
  const start=performance.now();
  dm('fast-msg','peer-fast','fast',stamp+50);
  const visible=async()=> (await h.api('alerts')).inbox.map(it=>it.text);
  await until(async()=>{const now=await visible();assert(!now.includes('slow-msg'));return now.includes('fast-msg');},'慢会话未释放时，新会话已在岛上');
  t.diagnostic('独立会话从写入模拟推送到 /api/alerts 可见 '+Math.round(performance.now()-start)+' ms');
  assert(!fs.existsSync(path.join(cli,'lookups.ndjson')),'已经知道自己的开放 ID，未再查通讯录');
  put('hold-history.json',[]);
  await until(()=>state().items?.find(x=>x.msgId==='slow-msg'&&x.handledInDing),'只读补查识别真实源端回复');
  assert.deepEqual(await visible(),['fast-msg']);
  assert(!fs.existsSync(path.join(cli,'sent.ndjson')));
});
