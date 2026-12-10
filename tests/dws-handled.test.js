'use strict';
const {test,after}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hola-dws-status-'));
process.env.HOLA_DATA_DIR=path.join(tmp,'data');
process.env.HOLA_WORKSPACE=path.join(tmp,'workspace');
process.env.HOLA_DWS_CLI=path.join(__dirname,'fixtures','fake-dws.js');
process.env.HOLA_FAKE_DWS_DIR=tmp;
const provider=require('../lib/im/dws.ts');
const owner={id:'u_boss',name:'老板',corpId:'org1'};
const stamp=Date.parse('2026-12-10T02:15:00.000Z');
const base={id:'ib-1',src:'dingtalk',kind:'dm',chatType:'p2p',chatId:'c1',fromId:'od_visitor',msgId:'m1',ts:stamp-100,dingOwner:'u_boss',dingCorp:'org1'};
const ok = data=>({code:0,error:'',json:{ok:true,data}});
after(async()=>{
  provider.stop();
  // The fake dws listener exits on stdin EOF. Windows may briefly retain its cwd.
  await fs.promises.rm(tmp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
});

test('官方用户订阅和精确身份优先，不接受重名、跨账号或角色读回执',async()=>{
  assert(!await provider.isOwnMessage({sender:'老板'},owner));
  assert(!await provider.isOwnMessage({sender:'老板',sender_user_id:'coworker'},owner));
  fs.writeFileSync(path.join(tmp,'expected-profile.json'),JSON.stringify('org1:u_boss'));
  assert(await provider.isOwnMessage({sender_open_dingtalk_id:'od_boss'},owner));
  assert(!await provider.isOwnMessage({_subscriberCorp:'org2',sender_user_id:'u_boss'},owner));
  assert(!await provider.isOwnMessage({sender:'老板',_kind:'sent-by-me',type:provider.EVENT_KEYS['sent-by-me'],_subscriberId:'old'},owner));
  assert(await provider.isOwnMessage({_kind:'sent-by-me',type:provider.EVENT_KEYS['sent-by-me'],_subscriberId:'u_boss'},owner));
  assert.equal(provider.handledFromMessage({_kind:'all-direct',type:'user_im_message_read_o2o',conversation_id:'c1',timestamp:stamp},true),null);
});
test('本人仅在私聊有时间才更新水位，引用只匹配同群原消息，转发与普通群发言不算',()=>{
  const e={_kind:'all-direct',conversation_id:'c1',create_time:new Date(stamp).toISOString()};
  assert.deepEqual(provider.handledFromMessage(e,true),{kind:'dm',chatId:'c1',ts:stamp});
  assert.equal(provider.handledFromMessage({...e,create_time:'not a date'},true),null);
  assert.equal(provider.handledFromMessage({...e,create_time:stamp*1000},true),null);
  const q={message_id:'m1',conversation_id:'c1'};
  assert.deepEqual(provider.handledFromMessage({...e,quoted_message:q},true),{kind:'quote',chatId:'c1',msgId:'m1'});
  assert.equal(provider.handledFromMessage({...e,quoted_message:{...q,conversation_id:'other'}},true),null);
  assert.equal(provider.handledFromMessage({...e,_kind:'sent-by-me',forward_messages:[q]},true),null);
});
test('审批只认可信链接和当前账号的特定任务事件',()=>{
  const href='https://aflow.dingtalk.com/query?procInstId=p1&taskId=t1&corpid=org1';
  const a={taskId:'t1',instanceId:'p1',corpId:'org1'};
  assert.deepEqual(provider.approvalRef([{k:'approve',url:'dingtalk://dingtalkclient/action/open_platform_link?pcLink='+encodeURIComponent(href)}]),a);
  assert.equal(provider.approvalRef([{k:'approve',url:href.replace('aflow.dingtalk.com','example.org')}]),null);
  const e={type:'user_oa_approval_task_finished',_kind:'approval-finished',_subscriberId:owner.id,task_id:'t1',process_instance_id:'p1',corp_id:'org1'};
  assert.deepEqual(provider.handledApproval(e,owner),{kind:'approval',...a});
  for (const patch of [{type:'user_oa_approval_instance_finished'},{staff_id:'other'},{corp_id:'other'},{task_id:''},{_subscriberId:''},{_subscriberCorp:'org2'}])
    assert.equal(provider.handledApproval({...e,...patch},owner),null);
});
test('只读目标会话，复核回复者、会话和原消息；同会话多条只查询一次',async()=>{
  const calls=[],q=(id,chatId,from,quoted)=>({messageId:id,conversationId:chatId,senderId:from,createTime:stamp,quotedMessage:quoted});
  const rows=[q('a','c1','other'),q('b','c2','u_boss'),q('c','c1','od_self')];
  const deps={actor:async()=>owner,query:async args=>{
    calls.push(args);
    if(args.includes('c-group'))return ok({messages:[q('a','c-group','u_boss'),q('b','c-group','u_boss',{messageId:'m2'})]});
    return ok({messages:rows,resolvedFilters:{senders:[{query:owner.id,selected:{userId:owner.id,openDingTalkId:'od_self'}}]}});
  }};
  const rowsIn=[base,{...base,id:'sibling',msgId:'another'},{...base,id:'g',chatType:'group',kind:'at',chatId:'c-group',msgId:'m2'},
    {...base,id:'x',dingOwner:'other',chatId:'foreign'},{...base,id:'f',src:'feishu',chatId:'other'}];
  const got=await provider.findHandled(rowsIn,deps);
  assert.deepEqual(got.map(x=>x.kind).sort(),['dm','quote']);
  assert.ok(got.find(x=>x.kind==='dm'&&x.ts===stamp&&x.chatId==='c1'));
  assert.ok(got.find(x=>x.kind==='quote'&&x.msgId==='m2'&&x.chatId==='c-group'));
  assert.equal(calls.length,2);
  for (const c of calls){assert(c.includes('--sender')&&c.includes('u_boss'));assert(!c.includes('foreign'));assert.equal(c[c.indexOf('--profile')+1],'org1:u_boss');}
});
test('DING 最多查四页；只有完整无后续的同账号未读列表可以撤掉缺失项',async()=>{
  const item={...base,kind:'ding',msgId:'D1'};
  const check=async(responses,items=[item])=>{let n=0;const got=await provider.findHandled(items,{actor:async()=>owner,query:async()=>responses[n++]});return {n,got}};
  assert.deepEqual((await check([ok({complete:true,count:1,messages:[{openDingId:'D1'}]})])).got,[]);
  for(const r of [{code:-1,json:null},{code:0,json:{ok:false,data:{complete:true,count:0,messages:[]}}},ok({complete:false,count:0,messages:[]}),ok({complete:true,count:1,messages:[]}),ok({complete:true,count:0,messages:[],hasMore:true})])
    assert.deepEqual((await check([r])).got,[]);
  const page=[{code:0,json:{ok:true,data:{complete:false,count:1,messages:[{openDingId:'D2'}]},meta:{pagination:{next_token:'5',endpoint_exhausted:false}}}},ok({complete:true,count:0,messages:[]})];
  assert.deepEqual(await check(page),{n:2,got:[{kind:'ding',msgId:'D1'}]});
  assert.deepEqual(await check(page,[{...item,dingOwner:''}]),{n:0,got:[]});
});
test('只按自己的审批步骤与本人日程处理，不按整个流程、其他审批人或其他步骤误撤',async()=>{
  const link={k:'approve',url:'https://aflow.dingtalk.com/query?procInstId=p1&taskId=t1&corpid=org1'};
  const a={...base,chatId:'',shape:'approval',links:[link]},m={...base,chatId:'',id:'ib-2',shape:'meeting',meeting:{eventId:'event-1'}};
  const event={mine:'accepted',cancelled:false};
  const check=async tasks=>provider.findHandled([a,m],{actor:async()=>owner,calendar:async()=>({event}),query:async()=>ok({processInstanceId:'p1',status:'COMPLETED',tasks})});
  assert.deepEqual((await check([{taskId:'t2',userId:owner.id,status:'COMPLETED'},{taskId:'t1',userId:'other',status:'FINISHED'}])),[{kind:'item',id:m.id,event}]);
  assert.deepEqual((await check([{taskId:'t1',userId:owner.id,status:'COMPLETED'}])).map(x=>x.id).sort(),[a.id,m.id]);
});

test('DING 收件与事件订阅绑定同一账号、企业，并向事件带回实际订阅身份',async()=>{
  const write=(name,v)=>fs.writeFileSync(path.join(tmp,name),v);
  write('login','yes');
  write('actor.json',JSON.stringify({user_id:owner.id,user_name:owner.name,corp_id:owner.corpId}));
  write('expected-profile.json',JSON.stringify('org1:u_boss'));
  write('dings.json',JSON.stringify([{openDingId:'D1',dingContent:'fixture'}]));
  assert.deepEqual(await provider.unreadDings(owner),[{openDingId:'D1',dingContent:'fixture'}]);
  assert.deepEqual(await provider.unreadDings({...owner,corpId:'other'}),[]);
  assert.deepEqual(await provider.unreadDings(null),[]);
  let timer, ready=false;
  const closed=Promise.withResolvers();
  try {
    const event=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(Error('timed out waiting for bound event')),3000);
      provider.listen('all-direct',resolve,()=>{
        const stream=provider.streamState()['all-direct'];
        if (stream?.ready && !ready) {
          ready=true;
          write('all-direct.ndjson',JSON.stringify({type:provider.EVENT_KEYS['all-direct'],conversation_id:'only-this-org'})+'\n');
        }
        if (!stream) closed.resolve();
      }).catch(reject);
    });
    assert.equal(event._subscriberId,owner.id);
    assert.equal(event._subscriberCorp,owner.corpId);
    assert.equal(event.conversation_id,'only-this-org');
  } finally {
    clearTimeout(timer);
    provider.stop();
    if (ready) {
      const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('dws listener did not close')),7000);});
      try { await Promise.race([closed.promise,timeout]); } finally { clearTimeout(timer); }
    }
  }
});

test('已证实的本人开放ID只用于同一企业和账号，未解析的占位符不会被误认',async()=>{
  const scoped={...owner,corpId:'identity-org'};
  const self=(open,corp=scoped.corpId)=>({_kind:'sent-by-me',type:provider.EVENT_KEYS['sent-by-me'],
    _subscriberId:scoped.id,_subscriberCorp:corp,sender_open_dingtalk_id:open});
  assert(await provider.isOwnMessage(self('null'),scoped));
  assert.equal(await provider.isOwnMessage({sender_open_dingtalk_id:'null'},scoped),false);
  assert(await provider.isOwnMessage(self('open-verified'),scoped));
  fs.writeFileSync(path.join(tmp,'trace-lookups'),'1');
  const receive=open=>({sender_open_dingtalk_id:open});
  assert(await provider.isOwnMessage(receive('open-verified'),scoped));
  assert.equal(await provider.isOwnMessage(receive('new-peer'),scoped),false);
  assert(!fs.existsSync(path.join(tmp,'lookups.ndjson')));
  const other={...scoped,corpId:'other-org'};
  fs.writeFileSync(path.join(tmp,'expected-profile.json'),JSON.stringify('other-org:'+owner.id));
  fs.writeFileSync(path.join(tmp,'contacts.json'),JSON.stringify({'open-verified':'not-me'}));
  const results=await Promise.all([1,2,3].map(()=>provider.isOwnMessage(receive('open-verified'),other)));
  assert.deepEqual(results,[false,false,false]);
  assert.equal(fs.readFileSync(path.join(tmp,'lookups.ndjson'),'utf8').trim().split('\n').length,1);
});
