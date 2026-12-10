'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { startHola, freePort } = require('./helpers');
it('记忆写盘失败会返回错误，原会话仍可读取，也不会阻断其他对话', async () => {
  const h = await startHola({settings:{autoMemory:false}});
  try {
    const cid = await h.newConv(), c = await h.conv(cid);
    const dir = path.join(h.workspace,cid);
    const file = path.join(dir,fs.readdirSync(dir).find(f => f.endsWith('.md') && fs.readFileSync(path.join(dir,f),'utf8')===c.memory));
    fs.renameSync(file,file+'.backup'); fs.mkdirSync(file);
    const r = await h.post('memory',{conv:cid,text:'不能写入的变更',expectedRevision:c.memoryRevision});
    assert.equal(r.status,500); assert.ok(r.error);
    assert.equal((await h.conv(cid)).memoryUnavailable,true);
    assert.ok((await h.post('conv/new')).id);
    assert.equal(fs.readFileSync(file+'.backup','utf8'),c.memory);
  } finally { await h.stop(); }
});

it('整个历史目录不可读时，服务退出，不发布空工作区或冲刷其他数据', async t => {
  const { execFile } = require('node:child_process'), os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'hola-unreadable-archive-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const workspace = path.join(dir,'private-workspace-name'), data = path.join(dir,'data'), preload=path.join(dir,'test-fs.cjs');
  fs.mkdirSync(workspace); fs.mkdirSync(data);
  fs.writeFileSync(preload, `const fs=require('node:fs'),read=fs.readdirSync;fs.readdirSync=function(dir,opts){if(dir===process.env.HOLA_WORKSPACE && opts?.withFileTypes)throw Object.assign(Error('private diagnostic'),{code:'EACCES'});return read.apply(this,arguments)}`);
  const awaitPort = await freePort();
  const result = await new Promise(resolve=>execFile(process.execPath, ['--require',preload,'server.js','--demo'],{
    cwd:path.resolve(__dirname,'..'),env:{...process.env,HOLA_WORKSPACE:workspace,HOLA_DATA_DIR:data,NO_OPEN:'1',PORT:String(awaitPort)},timeout:8000
  },(error,stdout,stderr)=>resolve({error,stdout,stderr})));
  assert.equal(result.error?.code,1);
  assert.match(result.stderr,/无法列出对话目录 \(EACCES\)/);
  assert.doesNotMatch(result.stderr,/private-workspace-name|private diagnostic/);
  assert.doesNotMatch(result.stdout,/Hola 已启动/);
  assert.equal(fs.existsSync(path.join(data,'hola.lock')),false);
});
