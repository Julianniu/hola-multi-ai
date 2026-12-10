// Offline CPU and prompt-size benchmark. Usage: node evals/session-cost.js [checkout]
// Run against each checkout in a separate process. Timings cover prompt selection/build + receipt IO,
// exclude provider time, retrieval/embedding, application startup and synthetic fixture preparation.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-context-cost-'));
process.env.HOLA_DATA_DIR = path.join(temp, 'data');
process.env.HOLA_WORKSPACE = path.join(temp, 'workspace');
const { settings, MEMORY_NAME } = require(path.join(root, 'lib/core'));
const prompts = require(path.join(root, 'lib/prompts'));
const sessions = require(path.join(root, 'lib/wick-session'));
const v2 = typeof sessions.observeLine === 'function';
const m = { id:'codex', name:'Codex', strengths:'复核', type:'cli', parser:'codex-json', online:true, enabled:true };
const starts = 2, samples = 7, additions = 3;
const bench = [];
settings.wick = { ...settings.wick, sessions:true, leanContext:true, rulesWall:true, taskContext:true, envCard:false };

function add(c, from, text, extra = {}) {
  const seq = ++c.seq, record = { id:'m-'+seq, from, text, ts:1700000000000+seq, status:'done', process:[], ...extra };
  c.messages.push(record); return record;
}
function fixture(n, rep) {
  const id='synthetic-'+n+'-'+rep, d = path.join(process.env.HOLA_WORKSPACE, id);
  fs.mkdirSync(path.join(d,'.hola'),{recursive:true});
  fs.writeFileSync(path.join(d,MEMORY_NAME),'项目只使用线下样本。');
  fs.writeFileSync(path.join(d,'预算.md'),'三十五万元\n');
  const c={id,title:'预算复核',kind:'task',active:['claude','codex'],seq:0,messages:[],board:{items:[],log:[]}};
  let goal;
  for(let i=0;i<n;i++) {
    if (i === 0 || i === Math.floor(n * .7)) { goal=add(c,'boss',i===0?'梳理第一批材料与发票':'复核第二批预算，硬性上限为三十五万元'); continue; }
    if (i%19===0) add(c,'boss','核对第 '+i+' 批采购，运输和布展费必须分列，不得重复计入。',{supplementOf:goal.id});
    else if (i%11===0) add(c,'system','进度更新');
    else if (i%7===0) add(c,'boss','谢谢',{supplementOf:goal.id});
    else if (i%5===0) add(c,'codex','第 '+i+' 批的发票已做初步复核，仍需核对负责人。',{reason:'review'});
    else add(c,'claude','预算清单第 '+i+' 批列有物料、数量、单价及运输方式。待收到原始凭证后复核。',{reason:'handoff',...(i%17===0?{files:[{path:'预算.md'}]}:{})});
  }
  c.board.items.push({id:'j-review',member:'codex',reason:'review',source:goal.id,status:'running',title:'复核预算'});
  return {c,goal};
}
const ms = (a,b) => ((b.user-a.user)+(b.system-a.system))/1000;
function turn(c, goal, k) {
  if (k) add(c,'boss','补充 '+k+'，请按预算逐项说明差额。',{supplementOf:goal.id});
  const output=add(c,'codex','',{status:'running',reason:'mention'});
  const t={reason:'mention'};
  const start=process.cpuUsage(), w0=performance.now();
  let sess=sessions.current(c,m), pr=sess ? prompts.sessionPrompt(c,m,t,sess) : null;
  const existed=!!sess;
  if(pr && v2 && !sessions.begin(c,m,sess)) pr=null;
  const cold=!pr;
  if(cold) {
    sess=sessions.fresh(c,m);
    pr=v2 ? prompts.fullPromptMeta(c,m,t,true) : {text:prompts.agentPrompt(c,m,t),...prompts.fullPromptMeta(c,m,t)};
  }
  const w1=performance.now(), built=process.cpuUsage();
  output.text='本轮已完成第 '+k+' 次复核。'; output.status='done';
  if(v2) {
    pr.receipt.delivered[output.id]=sessions.observeLine(c,output.id,prompts.msgLine(output));
    assert.ok(sessions.commit(c,m,sess,{sid:'synthetic',receipt:pr.receipt,hashes:pr.hashes,ctx:1000}));
  } else sessions.commit(c,m,sess,{sid:'synthetic',sent:[...pr.sent,output.id],hashes:pr.hashes,ctx:1000});
  const w2=performance.now(), end=process.cpuUsage();
  return {kind:cold ? existed?'rebuild':'cold':'resume', build:ms(start,built),commit:ms(built,end),cpu:ms(start,end),wall:w2-w0,buildWall:w1-w0, chars:pr.text.length};
}
const median = input => { const xs=input.slice().sort((a,b)=>a-b); return xs.length%2 ? xs[xs.length>>1] : (xs[xs.length/2-1]+xs[xs.length/2])/2; };
function summarize(rows) {
  const get=key=>+median(rows.map(x=>x[key])).toFixed(3);
  return { count:rows.length, paths:rows.reduce((o,x)=>(o[x.kind]=(o[x.kind]||0)+1,o),{}),
    buildCPUms:get('build'),commitCPUms:get('commit'),totalCPUms:get('cpu'),totalWallMs:get('wall'),chars:get('chars') };
}
try {
  for(const n of [250,1000,5000]) {
    const initial=[], follow=[];
    for(let rep=0;rep<starts+samples;rep++) {
      const {c,goal}=fixture(n,rep);
      for(let k=0;k<=additions;k++) {
        const out=turn(c,goal,k);
        if(rep>=starts) (k?follow:initial).push(out);
      }
    }
    bench.push({messages:n,initial:summarize(initial),follow:summarize(follow)});
  }
  process.stdout.write(JSON.stringify({node:process.version,arch:process.arch,hardware:os.cpus()[0]?.model,cache:v2?'v2':'legacy',warmup:starts,bench},null,2)+'\n');
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
