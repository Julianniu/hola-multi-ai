'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startHola, sleep } = require('./helpers');
const config = { workspace:'workspace', timeoutMinutes:2, members:{
  claude:{name:'Claude',strengths:'代码',cmd:'node',parser:'claude-stream',args:[path.join(__dirname,'fixtures','fake-cli.js'),'claude-stream','-p','--output-format','stream-json','--verbose']},
} };
const settings={autoMemory:false,wick:{sessions:true,taskContext:true}};
it('编程的同一任务续接；另开任务、更正历史来源或关闭任务上下文时重建会话', async ()=>{
  const h=await startHola({config,settings}); let next, legacy;
  try {
    const dir=fs.mkdtempSync(path.join(h.dir,'project-')), project=(await h.api('code/open',{path:dir})).project.id;
    const task=(await h.api('code/task/new',{project})).id;
    async function send(host,text) {
      const before=(await host.api('code/task?id='+task)).messages.length;
      const response=await host.api('code/send',{task,text,mate:'claude'}); assert.equal(response.status,200);
      for(let i=0;i<150;i++){const c=await host.api('code/task?id='+task); const m=c.messages.slice(before).find(m=>m.reason==='code');
        if(!c.running && m){assert.equal(m.status,'done',m.text); return m;} await sleep(50);}
      assert.fail('waiting for code turn');
    }
    assert.equal((await send(h,'项目第一项保留 COBALT_OLD')).resumed,false);
    assert.equal((await send(h,'继续')).resumed,true);
    assert.equal((await send(h,'独立的第二项预算 AMBER_OLD')).resumed,false);
    assert.equal((await send(h,'继续')).resumed,true);
    const meta=path.join(h.workspace,task,'.hola','chat.json');
    async function waitPersist(n) {
      for (let i=0;i<80;i++) {
        if (JSON.parse(fs.readFileSync(meta,'utf8')).messages.filter(m=>m.reason==='code' && m.status==='done').length===n) return;
        await sleep(50);
      }
      assert.fail('waiting for persisted code turns');
    }
    await waitPersist(4); await h.kill();
    const c=JSON.parse(fs.readFileSync(meta,'utf8'));
    c.messages.find(m=>m.from==='boss' && m.text.includes('AMBER_OLD')).text='独立的第二项预算 AMBER_NEW';
    fs.writeFileSync(meta,JSON.stringify(c));
    next=await startHola({config,settings,env:{HOLA_WORKSPACE:h.workspace,HOLA_DATA_DIR:h.dataDir}});
    const corrected=await send(next,'继续');
    assert.equal(corrected.resumed,false,'不能续接仍含旧上限的模型会话');
    const pr=fs.readFileSync(path.join(dir,'.hola','prompt-claude-stream.txt'),'utf8');
    assert.match(pr,/AMBER_NEW/); assert.doesNotMatch(pr,/AMBER_OLD|COBALT_OLD/);
    assert.equal((await send(next,'继续')).resumed,true);
    await waitPersist(6); await next.kill();
    legacy=await startHola({config,settings:{...settings,wick:{sessions:true,taskContext:false}},
      env:{HOLA_WORKSPACE:h.workspace,HOLA_DATA_DIR:h.dataDir}});
    assert.equal((await send(legacy,'继续')).resumed,false,'关闭后不能续接已经发送该上下文的会话');
  } finally { if(legacy) await legacy.stop(); if(next) await next.stop(); await h.stop(); }
});
