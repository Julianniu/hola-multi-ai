// Local throughput is not the DingTalk service's delivery SLA. This compares two Hola source trees
// using the same simulated official event stream, real server, assistant logic and SSE endpoint.
'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const assert=require('node:assert/strict');
const {startHola}=require('../tests/helpers');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,timeout,label) {
  const deadline=performance.now()+timeout;
  while (performance.now()<deadline) {const value=await fn(); if(value) return value; await sleep(25);}
  throw Error('Timeout: '+(typeof label==='function'?label():label));
}
async function measure({root,count=3,historyMs=650,waitMs=135000,includeGroup=false}={}) {
  if(!Number.isInteger(count)||count<1||count>7) throw Error('Expected 1–7 test messages');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hola-latency-'));
  const boxRead=new AbortController(), rows=[], observations=new Map(), events=[];
  const fixture=path.join(__dirname,'../tests/fixtures/fake-dws.js');
  let h, readerTask;
  try {
    fs.writeFileSync(path.join(tmp,'login'),'fixture');
    fs.writeFileSync(path.join(tmp,'actor.json'),JSON.stringify({corp_id:'corp-test',user_id:'u_boss',user_name:'老板',open_dingtalk_id:'od_boss'}));
    fs.writeFileSync(path.join(tmp,'slow-history-ms'),String(historyMs));
    h=await startHola({root,env:{HOLA_DWS_CLI:fixture,HOLA_FAKE_DWS_DIR:tmp,HOLA_LARK_CLI:path.join(__dirname,'../tests/fixtures/fake-lark.js'),HOLA_FAKE_LARK_DIR:tmp,
      HOLA_INBOX_BATCH_MS:undefined,HOLA_INBOX_POLL_MS:undefined,HOLA_DING_FIRST_CHECK_MS:undefined},settings:{autoMemory:false}});
    const cfg=await h.post('inbox/set',{dingtalk:true,autoReply:false}); assert.equal(cfg.ok,true);
    await until(async()=>{ const s=(await h.api('inbox')).dingtalk?.streams||{}; return ['all-direct','at-me','sent-by-me'].every(k=>s[k]?.ready); },10000,'ready');
    const channelId=(await h.post('hub')).assist.dingtalk;
    const resp=await fetch(h.base+'/api/events',{signal:boxRead.signal});
    assert.equal(resp.status,200);
    readerTask=(async()=>{
      let buf='', dec=new TextDecoder();
      for await(const part of resp.body) {
        buf+=dec.decode(part,{stream:true});
        let pos;
        while ((pos=buf.indexOf('\n\n'))!==-1) {
          const line=buf.slice(0,pos);buf=buf.slice(pos+2);
          if(!line.startsWith('data: ')) continue;
          const e=JSON.parse(line.slice(6));
          const feeds = e.type==='inboxItems' ? [['island',e.items],['chat', e.dingArrivals]] :
            e.type==='msg' && e.conv===channelId ? [['chat', e.msg?.inbox], ['sorted',e.msg?.inbox]] : [];
          for(const [feed,items] of feeds) for(const item of items||[]) {
            if(item.text===lateText && !['skipped','replied'].includes(item.status)) events.push('late-visible-'+feed);
            const row=observations.get(item.text);
            if(!row || item.status==='skipped') continue;
            const ms=Math.round(performance.now()-row.start);
            row[feed+'Ms']??=ms;
            if(item.status==='draft') row.draftMs??=ms;
          }
        }
      }
    })().catch(e=>{if(!boxRead.signal.aborted) throw e;});
    // A fresh process schedules startup recovery after five seconds. Measure a warm subscription,
    // without the recovery job accidentally flushing the first sample ahead of its normal cadence.
    await sleep(5500);
    function emit(id,chat,sender,content,ts,group=false) {
      const evt={type:group?'user_im_message_receive_at':'user_im_message_receive_o2o_all',message_id:id,conversation_id:chat,sender_user_id:sender,sender_open_dingtalk_id:'od_'+sender,sender,content,create_time:ts};
      fs.appendFileSync(path.join(tmp,group?'at-me.ndjson':'all-direct.ndjson'),JSON.stringify(evt)+'\n');
    }
    const earlier=Date.now()-1000;
    emit('prior-reply','late-chat','u_boss','确认',earlier);
    emit('old','late-chat','old-peer',lateText,earlier-100);
    for(let i=0;i<count;i++) {
      const text='测试方案什么时候能给？（样本'+(i+1)+'）', row={n:i+1,start:performance.now()};
      rows.push(row); observations.set(text,row);
      emit('m'+i,'chat'+i,'peer'+i,text,Date.now(),includeGroup && i===count-1);
      await sleep(150);
    }
    await until(()=>rows.every(r=>r.islandMs!=null&&r.chatMs!=null&&r.sortedMs!=null&&r.draftMs!=null),waitMs,()=>'island, chat and mocked assistant draft: '+JSON.stringify(rows));
    const snapshot=await h.api('alerts'), conv=await h.conv(channelId);
    for(const [text] of observations) {
      assert.equal(snapshot.inbox.filter(x=>x.text===text).length,1,'one island item');
      assert.equal(conv.messages.flatMap(m=>m.inbox||[]).filter(x=>x.text===text).length,1,'one persisted assistant card per source');
    }
    assert.equal(events.length,0,'handled replay never resurfaced');
    assert.equal(fs.existsSync(path.join(tmp,'sent.ndjson')),false,'no external replies');
    return {samples:rows.map(({start,...r})=>r),simulatedHistoryReadMs:historyMs,unit:'milliseconds from local fixture append to server SSE consumer'};
  }finally{
    boxRead.abort(); try{await readerTask;} finally {if(h)await h.stop();fs.rmSync(tmp,{recursive:true,force:true});}
  }
}
// Wait for the second empty raw read: the first can be the special startup poll. Inject
// immediately after the next read to exercise a nearly full steady-state poll interval.
async function measureDing({root}={}) {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'hola-latency-ding-'));
  let h;
  try {
    const file=n=>path.join(tmp,n);
    fs.writeFileSync(file('login'),'fixture'); fs.writeFileSync(file('trace-poll'),'1');
    h=await startHola({root,env:{HOLA_DWS_CLI:path.join(__dirname,'../tests/fixtures/fake-dws.js'),
      HOLA_LARK_CLI:path.join(__dirname,'../tests/fixtures/fake-lark.js'),HOLA_FAKE_DWS_DIR:tmp,HOLA_FAKE_LARK_DIR:tmp,
      HOLA_DING_POLL_MS:undefined,HOLA_INBOX_POLL_MS:undefined},settings:{autoMemory:false}});
    assert.equal((await h.post('inbox/set',{dingtalk:true,ding:true,autoReply:false})).ok,true);
    const trace=()=>{try{return fs.readFileSync(file('poll-trace.ndjson'),'utf8').trim().split('\n').map(JSON.parse);}catch{return [];}};
    const phase=await until(()=>{const p=trace();return p.length>=2&&p.at(-1);},75000,'second empty poll');
    assert.equal(phase.count,0);
    const text='合成 DING 收件计时';
    const start=Date.now();
    fs.writeFileSync(file('dings.json'),JSON.stringify([{openDingId:'timing',dingContent:text,createTime:start,sender:'fixture'}]));
    await until(async()=>(await h.api('alerts')).inbox.some(x=>x.text===text),75000,'DING card');
    const cardAt=Date.now(),read=trace().find(x=>x.count===1);
    assert.ok(read);
    return {phaseMs:start-phase.at,sourcePollMs:read.at-start,islandSnapshotMs:cardAt-start,samples:1,observation:'25 ms local HTTP polling for the snapshot'};
  }finally{if(h)await h.stop();fs.rmSync(tmp,{recursive:true,force:true});}
}
const lateText='已处理的迟到旧消息';
module.exports={measure,measureDing};
if(require.main===module) (process.argv.includes('--ding')?measureDing:measure)({root:process.argv.slice(2).find(a=>!a.startsWith('--'))||undefined}).then(r=>console.log(JSON.stringify(r,null,2)),err=>{console.error(err);process.exitCode=1;});
