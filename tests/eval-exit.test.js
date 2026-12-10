// Run the real evaluation CLI and report writer against tiny offline tasks.
'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

it('显式发布验收要求执行且全部通过，保留每次报告；普通运行沿用原退出行为', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-eval-exit-')), ev = path.join(root, 'evals');
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  fs.mkdirSync(path.join(ev, 'tasks'), {recursive:true});
  for (const file of ['run.js','report.js']) fs.copyFileSync(path.join(__dirname,'../evals',file), path.join(ev,file));
  fs.writeFileSync(path.join(root,'package.json'), '{"version":"test"}');
  fs.writeFileSync(path.join(ev,'metrics.js'), 'exports.metricsOf = () => ({});');
  fs.writeFileSync(path.join(ev,'harness.js'), `
    exports.ROOT = require('path').dirname(__dirname);
    exports.sleep = async () => {};
    exports.startEval = async () => ({
      newConv:async ()=>'demo', setActive:async()=>{}, convDir:()=>'.', close:async()=>{},
      conv:async()=>({messages: process.env.TEST_EVAL_STATUS === 'infra'
        ? [{from:'claude',status:'error',text:'错误信息：quota'}] : []})
    });
  `);
  fs.writeFileSync(path.join(ev,'tasks','single.js'), 'module.exports = [];');
  fs.writeFileSync(path.join(ev,'tasks','team.js'), `
    module.exports = [{id:'T',title:'fixture',suites:[],team:['claude'],run(ctx) {
      const status = process.env.TEST_EVAL_STATUS;
      if (status === 'na') ctx.na('fixture skipped');
      else if (status === 'error') throw Error('fixture error');
      else ctx.check('fixture', status === 'pass');
    }}];
  `);
  for (const [i,[tasks, strict, status, code]] of [
    ['T',true,'pass',0], ['T',true,'fail',1], ['T',true,'error',1], ['T',true,'infra',1],
    ['T',true,'na',1], ['unknown',true,'empty',1], ['T,unknown',true,'pass',1],
    ['T',false,'fail',0], ['unknown',false,'empty',0],
  ].entries()) {
    const label = 'case'+i;
    const res = spawnSync(process.execPath,[path.join(ev,'run.js'),'--fake','--tasks',tasks,'--label',label,...(strict?['--require-pass']:[])],
      {cwd:root,env:{...process.env,TEST_EVAL_STATUS:status},encoding:'utf8',timeout:10000});
    assert.equal(res.status,code, res.stderr || res.stdout);
    const dir = path.join(ev,'results',fs.readdirSync(path.join(ev,'results')).find(n=>n.endsWith('-'+label+'-fake')));
    const text = fs.readFileSync(path.join(dir,'report.md'),'utf8');
    const {meta,results} = JSON.parse(fs.readFileSync(path.join(dir,'results.json'),'utf8'));
    assert.equal(results[0]?.status,status==='empty'?undefined:status);
    if (strict) {
      assert.equal(meta.acceptance.passed,code===0);
      assert.deepEqual(meta.acceptance.notRun,tasks.includes('unknown')?['unknown']:[]);
      assert.match(text,code===0?/整体验收通过/:/整体验收未通过/);
      if (tasks.includes('unknown')) assert.match(text,/未运行的任务为 unknown/);
    } else {
      assert.equal(meta.acceptance,undefined);
      assert.doesNotMatch(text,/整体验收/);
    }
  }
});
