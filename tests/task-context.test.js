'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { inspectTask, renderTask, buildTask } = require('../lib/memory/task-context');
const { startHola, sleep } = require('./helpers');
const message = (id, from, text, extra) => ({ id, from, text, status: 'done', ...extra });

describe('任务依据', () => {
  it('从旧消息、明确的关联和任务板重建；原位更正改变版本，新的独立任务隔离', () => {
    const messages = [
      message('m-1','boss','单独的报价，标记 BLACKBERRY'),
      message('m-2','codex','上一件事已经完成'),
      message('m-3','boss','本次上限 50 万'),
      message('m-4','claude','我猜预算有 70 万'),
      message('m-5','boss','明确选择第一版', { reason:'decision' }),
      message('m-6','boss','上限改为35万', { supplementOf:'m-3' }),
      message('m-7','system','内部摘要', { reason:'memory' }),
    ];
    const c = { id:'test', messages, board:{ items:[{ id:'j1', source:'m-3', status:'queued', member:'codex', title:'复核' }] } };
    const view = inspectTask(c);
    assert.equal(view.taskId,'test/m-3'); assert.deepEqual(view.instructions.map(e=>e.source), ['m-6']);
    assert.deepEqual(view.decisions.map(e=>e.source), ['m-5']);
    assert.deepEqual(view.steps.map(e=>e.id), ['j1']); assert.equal(view.progress[0].source,'m-4');
    const t = renderTask(view);
    assert.ok(t.indexOf('明确选择第一版') < t.indexOf('上限改为35万'));
    assert.doesNotMatch(t,/BLACKBERRY|内部摘要/); assert.match(t,/队友自述 claude/);
    assert.deepEqual(inspectTask(JSON.parse(JSON.stringify(c))),view);
    messages[5].text='上限改为32万';
    assert.notEqual(inspectTask(c).revision,view.revision);
    messages.push(message('m-8','boss','独立的新任务'));
    assert.deepEqual(inspectTask(c).steps,[]); assert.doesNotMatch(JSON.stringify(inspectTask(c)), /上限|第一版/);
    assert.equal(inspectTask(c,{goalId:'不存在'}).goal,null);
    assert.equal(inspectTask(c,{goalId:'m-3',through:'不存在'}).goal,null);
    assert.equal(inspectTask({id:'x',messages:[message('m-1','boss','你好')]}).goal,null);
  });
  it('新增依据只使用可核验的本地引用，缺失、陈旧、外部或隐藏的引用不能借快照透出', () => {
    const orig=message('old','claude','可引用的当前片段'), user=message('u','boss','请校对这一段',
      {quote:{id:'old',from:'claude',text:orig.text}}), c={id:'x',messages:[orig,user]};
    let receipt;
    const build=(opts={})=>buildTask(c,{reason:'review',collect:r=>{receipt=r;},...opts});
    assert.match(build(),/引用 old：可引用的当前片段/);
    assert.deepEqual(new Set(receipt.sources),new Set(['u','old']));
    for (const opts of [{hide:['old']},{}]) {
      if (!opts.hide) orig.text='新版内容';
      assert.doesNotMatch(build(opts),/可引用的当前片段/);
      assert.deepEqual(receipt.sources,['u']);
    }
    orig.text=user.quote.text;user.quote.conv='other';
    assert.doesNotMatch(build(),/可引用的当前片段/);
    delete user.quote.conv; c.messages.shift();
    assert.doesNotMatch(build(),/可引用的当前片段/);
  });

  it('点击开工的分工有卡片来源，自动派工和队友提案不会被当作用户拍板', () => {
    const c={id:'x',messages:[message('u','boss','整理报价'),
      message('plan','claude','报价一定会通过',{plan:{status:'approved',at:100,steps:[{member:'codex',task:'校对报价单'}]}})],
      board:{plan:{status:'approved'},items:[]}};
    const v=inspectTask(c);
    assert.deepEqual(v.decisions.map(e=>[e.source,e.text]),[['plan','已确认开工 · codex 校对报价单']]);
    c.messages[1].plan.status='proposed'; assert.equal(inspectTask(c).decisions.length,0);
  });
  it('只核对本项文件，过期和已删除的交付不当作可用；不读取文件内容', t => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hola-evidence-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    fs.writeFileSync(path.join(dir,'a.txt'),'secret body'); fs.writeFileSync(path.join(dir,'b.txt'),'x'); fs.writeFileSync(path.join(dir,'c.txt'),'a');
    const c={id:'x',folder:dir,messages:[
      message('m-1','boss','编写方案'),
      message('m-2','codex','文件已整理',{files:[{path:'a.txt',size:11},{path:'b.txt',size:100},{path:'c.txt',size:1,mtimeMs:1},{path:'gone.txt',size:2},{path:'../unrelated'},{path:'other.txt',conv:'other'}]}),
    ]};
    const v=inspectTask(c);
    assert.deepEqual(v.files.map(f=>[f.path,f.status]),[['a.txt','available'],['b.txt','changed'],['c.txt','changed'],['gone.txt','missing']]);
    assert.doesNotMatch(JSON.stringify(v),/secret body|unrelated|other\.txt/);
    assert.ok(v.omitted.files); assert.deepEqual(inspectTask(c,{through:'m-1'}).files,[]);
  });
  it('任务记录有篇幅上限，并保留最新改动；历史复核只读当时已有的要求', () => {
    const c={id:'code',kind:'code',messages:[message('m-1','boss','项目 A')]};
    for(let i=2;i<=251;i++) c.messages.push(message('m-'+i,'boss','预算改为 '+i+' 万。' + 'x'.repeat(700),{supplementOf:'m-1'}));
    c.messages.push(message('m-252','codex','完成',{codeInputs:['m-1','m-251']}));
    c.messages.push(message('m-253','boss','独立任务 蓝莓'));
    const v=inspectTask(c,{through:'m-252',goalId:'m-1'});
    assert.ok(v.omitted.instructions && v.omitted.excerpts); assert.ok(renderTask(v).length<8000);
    assert.match(renderTask(v),/预算改为 251 万/); assert.doesNotMatch(renderTask(v),/蓝莓/);
    assert.equal(buildTask(c,{reason:'code'}),'');
  });
  it('主脑引用早先的工作派给队友，交接包括真实文件和来源，不复制另一项工作的材料', async t => {
    const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'hola-evidence-hub-')), id='hub-source';
    t.after(()=>fs.rmSync(workspace,{recursive:true,force:true}));
    const dir=path.join(workspace,id,'.hola'); fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(workspace,id,'estimate.txt'),'budget sheet');
    const messages=[message('m-1','boss','季度预算 50 万'),message('m-2','boss','只允许动用35万',{supplementOf:'m-1'}),
      message('m-3','claude','上轮交付预算草案供复核',{files:[{path:'estimate.txt',size:12}]}),
      message('m-4','boss','无关的莓果营销计划 SECRET-BERRY'),message('m-5','claude','另一项结果')];
    fs.writeFileSync(path.join(dir,'chat.json'),JSON.stringify({id,title:'主脑',kind:'hub',created:100,updated:100,messages}));
    const h=await startHola({settings:{autoMemory:false,memberPrefs:{codex:{role:'helper'}},wick:{sessions:false,recall:false}},
      env:{HOLA_WORKSPACE:workspace,HOLA_DEMO_DUMP:'1'}});
    try {
      const {conv}=await h.ask(id,'帮我把推广要点做成表格',{quote:{msg:'m-3'}});
      const child=conv.children.find(c=>c.kind==='task'); assert.ok(child);
      const c=await h.waitIdle(child.id), v=inspectTask(c,{dir:path.join(workspace,child.id)});
      assert.match(v.goal.text,/季度预算/);
      assert.equal(v.goal.origin.msg,'m-1');
      assert.ok(v.instructions.some(e=>e.text==='只允许动用35万'));
      assert.ok(v.files.some(f=>f.path.includes('estimate.txt') && f.status==='available'));
      assert.doesNotMatch(JSON.stringify(c.messages),/SECRET-BERRY/);
      const pr=fs.readFileSync(path.join(workspace,child.id,'.hola','prompt-Codex.txt'),'utf8');
      assert.match(pr,/【当前任务记录】/); assert.match(pr,/35万/); assert.match(pr,/上轮交付预算草案/);
      assert.doesNotMatch(pr,/SECRET-BERRY/);
    } finally { await h.stop(); }
  });
  it('编程和创作在无会话缓存时接着上一步，工作原文不会在两个模式之间混用', async () => {
    const h=await startHola({settings:{autoMemory:false,wick:{sessions:false,recall:false}},env:{HOLA_DEMO_DUMP:'all'}});
    try {
      const proj=fs.mkdtempSync(path.join(h.dir,'code-')), p=await h.api('code/open',{path:proj});
      const task=(await h.api('code/task/new',{project:p.project.id})).id;
      const sendCode=(text,mate)=>h.api('code/send',{task,text,mate});
      const waitCode=async n=>{
        for(let i=0;i<150;i++){const c=await h.api('code/task?id='+task);if (!c.running && c.messages.filter(m=>m.reason==='code' && m.status==='done').length>=n)return;await sleep(50);}
        assert.fail('等待编程队友完成');
      };
      await sendCode('核对函数名 COBALT_CODE','claude'); await waitCode(1);
      await sendCode('继续','codex'); await waitCode(2);
      const canvas=(await h.api('create/new',{title:'画布'})).id;
      const id=(await h.api('create/chat?canvas='+canvas)).conv;
      const ask=async text=>{await h.api('create/chat/send',{canvas,text});return h.waitIdle(id);};
      await ask('文案关键词 VIOLET_CANVAS'); const cv=await ask('继续');
      const last=d=>fs.readFileSync(path.join(d,'.hola','prompts.log'),'utf8').split(/\n<<<<<PROMPT [^\n]*>>>>>\n/).pop();
      const code=last(proj), creation=last(cv.folder);
      assert.match(code,/【当前任务记录】/); assert.match(code,/COBALT_CODE/); assert.doesNotMatch(code,/VIOLET_CANVAS/);
      assert.match(creation,/【当前任务记录】/); assert.match(creation,/VIOLET_CANVAS/); assert.doesNotMatch(creation,/COBALT_CODE/);
    } finally {await h.stop();}
  });
  it('重启旧对话、长历史和无底层会话时，接手队友实际收到原任务、最新决定和交付文件状态', async t => {
    const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'hola-evidence-legacy-')), id='legacy-budget';
    const write=c=>{const d=path.join(workspace,c.id,'.hola'); fs.mkdirSync(d,{recursive:true}); fs.writeFileSync(path.join(d,'chat.json'),JSON.stringify(c));};
    t.after(()=>fs.rmSync(workspace,{recursive:true,force:true}));
    const msgs=[message('m-1','boss','客户本期预算起始上限50万'),message('m-2','claude','请以预算草案为起点',{files:[{path:'draft.txt',size:4}]})];
    for(let i=3;i<253;i++) msgs.push(message('m-'+i,'system','过程'+i));
    msgs.push(message('m-253','boss','选择按季度编制',{reason:'decision'}),message('m-254','boss','更正为35万，不再使用50万',{supplementOf:'m-1'}));
    write({id,title:'资金规划',kind:'task',active:['claude','codex'],created:100,updated:100,messages:msgs,board:{items:[{id:'j1',reason:'handoff',member:'codex',status:'queued',job:{type:'turn',reason:'handoff',by:'claude',member:'codex',task:'复核本期预算'}}],log:[]}});
    write({id:'other-tenant',title:'无关客户',created:100,updated:100,messages:[message('m-1','boss','客户标识 BLUEBERRY-CANARY')]});
    fs.writeFileSync(path.join(workspace,id,'draft.txt'),'data');
    const h=await startHola({settings:{autoMemory:false,wick:{sessions:false, recall:false}},env:{HOLA_WORKSPACE:workspace,HOLA_DEMO_DUMP:'1'}});
    try {
      let content=''; const log=path.join(workspace,id,'.hola','prompt-Codex.txt');
      for(let i=0;i<120 && !content;i++){ if(fs.existsSync(log))content=fs.readFileSync(log,'utf8'); else await sleep(100); }
      assert.match(content,/【当前任务记录】编号 legacy-budget\/m-1/);
      assert.match(content,/用户决定 \[m-253\] 选择按季度编制/);
      assert.match(content,/用户补充 \[m-254\] 更正为35万/);
      assert.match(content,/文件 \[m-2\] draft\.txt \(available\)/);
      assert.doesNotMatch(content,/BLUEBERRY-CANARY/);
      const conv=await h.waitIdle(id); assert.equal(conv.board.items[0].status,'done');
    } finally {await h.stop();}
  });
});
