'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const id = 'customer-private-name';
const original = { id, title:'客户原文', messages:[{id:'m-1',from:'boss',ts:1,text:'更正后金额 20 万',status:'done'}], legacyField:{keep:true} };
const revoked = '撤回的金额与客户名称';
const backup = JSON.stringify({...original, messages:[{id:'m-1', from:'boss',text:revoked}]});
function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'hola-chat-durability-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const workspace = path.join(tmp,'private-workspace');
  const dir = path.join(workspace,id,'.hola');
  fs.mkdirSync(dir,{recursive:true});
  const file = path.join(dir,'chat.json');
  fs.writeFileSync(file,JSON.stringify(original)); fs.writeFileSync(file + '.bak',backup);
  const env = {...process.env, TEAM_CONFIG:path.join(root,'demo','config.json'), HOLA_NO_SQLITE:'1', HOLA_NO_GUIDE_ROUND:'1', HOLA_WORKSPACE:workspace,HOLA_DATA_DIR:path.join(tmp,'data'),HOLA_HIDDEN:'0'};
  const run = (src, expectStatus=0) => {
    const child = spawnSync(process.execPath, ['--no-warnings','-e',
      "const fs=require('node:fs'), path=require('node:path'), s=require('./lib/convs'), id="+JSON.stringify(id)+";\n"+
      src], {env, cwd:root, encoding:'utf8', timeout:10000});
    assert.ifError(child.error); assert.equal(child.status,expectStatus,child.stderr); return child;
  };
  const reopen = () => run("s.loadConvs(); const c=s.convs.get(id); console.log(JSON.stringify(c ? c.messages : null));");
  return {workspace,dir,file,run,reopen};
}

for (const fault of ['short-write','sync','rename','abrupt-exit']) {
  it(`原子保存遇到 ${fault}，新进程仍读到上一次完整原文`, t => {
    const {dir,file,run,reopen} = setup(t);
    const originalBytes = fs.readFileSync(file);
    const {stderr}=run(`s.loadConvs(); const c=s.convs.get(id); c.messages[0].text='临时未提交的正文';
      const stage=${JSON.stringify(fault)}; let temporary, descriptor;
      const open=fs.openSync, write=fs.writeFileSync, sync=fs.fsyncSync, rename=fs.renameSync;
      const fail=(code)=>{ throw Object.assign(new Error('不能记录的内部路径 /private/customer'), {code}); };
      fs.openSync=(name,...args)=>{const fd=open(name,...args); if(typeof name==='string' && path.basename(name).startsWith('.hola-chat-')){temporary=name; descriptor=fd;} return fd;};
      fs.writeFileSync=(target,bytes,...args)=>{if(target===descriptor && stage==='short-write'){write(target,'{',...args); fail('ENOSPC');} return write(target,bytes,...args);};
      fs.fsyncSync=(target)=>{if(target===descriptor && stage==='sync') fail('EIO'); return sync(target);};
      fs.renameSync=(a,b)=>{if(a===temporary && b===s.metaFile(c)){
        if(stage==='rename') fail('EACCES'); if(stage==='abrupt-exit') process.exit(43);
      }return rename(a,b);}; s.saveConv(c,true);`,fault==='abrupt-exit'?43:0);
    if (fault!=='abrupt-exit') {
      assert.match(stderr,/保存对话记录失败 chat#[\da-f]{12} (ENOSPC|EIO|EACCES)/);
      assert.doesNotMatch(stderr,/customer|未提交|内部路径/);
    }
    assert.deepEqual(fs.readFileSync(file),originalBytes);
    assert.equal(fs.readdirSync(dir).filter(x=>x.startsWith('.hola-chat-')).length,fault==='abrupt-exit'?1:0);
    assert.deepEqual(JSON.parse(reopen().stdout),original.messages);
    assert.equal(fs.readdirSync(dir).filter(x=>x.startsWith('.hola-chat-')).length,0);
    assert.equal(fs.readFileSync(file+'.bak','utf8'),backup);
  });
}

it('完整保存可以重新打开，老版本未知字段原样保留，临时字段不落盘', t => {
  const {dir,file,run,reopen}=setup(t);
  const out=run("s.loadConvs(); const c=s.convs.get(id); c.messages.push({id:'m-2',from:'boss',ts:2,text:'更新后的交付',status:'done'}); s.saveConv(c,true);");
  assert.equal(out.stderr,''); const data=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.deepEqual(data.legacyField,original.legacyField); assert.ok(!('seq' in data) && !('rt' in data));
  assert.equal(data.messages[1].text,'更新后的交付'); assert.deepEqual(JSON.parse(reopen().stdout),data.messages);
  assert.deepEqual(fs.readdirSync(dir).sort(),['chat.json','chat.json.bak','聊天记录.md'].sort());
});

it('损坏、无读取权限或丢失主记录时，不从过期文件重建，也不在诊断中打印聊天原文和路径', t => {
  const {workspace,dir,file,run,reopen}=setup(t);
  fs.mkdirSync(path.join(workspace,'无关目录')); fs.writeFileSync(path.join(workspace,'plain-file'),'x');
  fs.writeFileSync(path.join(dir,'聊天记录.md'),revoked);
  fs.writeFileSync(file,'wrong-json '+revoked); let result=reopen();
  assert.equal(result.stdout.trim(),'null'); assert.match(result.stderr,/INVALID_JSON/);
  assert.doesNotMatch(result.stderr,/撤回|customer|private-workspace|wrong-json|无关目录/);
  fs.writeFileSync(file,JSON.stringify({messages:[null],name:revoked})); result=reopen();
  assert.match(result.stderr,/INVALID_RECORD/); assert.equal(result.stdout.trim(),'null');
  const denied=run("const read=fs.readFileSync; fs.readFileSync=(file,...args)=>{if(path.basename(file)==='chat.json' && String(file).includes(id)) throw Object.assign(new Error('/private/绝密内容'),{code:'EACCES'}); return read(file,...args);}; s.loadConvs(); console.log(s.convs.size);");
  assert.equal(denied.stdout.trim(),'0'); assert.match(denied.stderr,/读取对话记录失败 chat#[\da-f]{12} EACCES/); assert.doesNotMatch(denied.stderr,/private|绝密内容|customer/);
  fs.unlinkSync(file); result=reopen(); assert.equal(result.stdout.trim(),'null'); assert.match(result.stderr,/ENOENT/);
  const knownDir=path.join(workspace,'20261102-112300-beef','.hola'); fs.mkdirSync(knownDir,{recursive:true});
  fs.writeFileSync(path.join(knownDir,'chat.json.bak'),backup); result=reopen();
  assert.match(result.stderr,/chat#20261102-112300-beef ENOENT/); assert.ok(!fs.existsSync(path.join(knownDir,'chat.json')));
});


it('登记损坏时只推迟归属待定的导入，修复后可重试，当前私有文件可读且保留外部原件', t => {
  const {workspace,dir,file,run}=setup(t);
  const ordinary=path.join(workspace,'ordinary-folder'); fs.mkdirSync(ordinary); fs.writeFileSync(path.join(ordinary,'.hola'),'plain file');
  const external=path.join(path.dirname(workspace),'shared'); fs.mkdirSync(external);
  const oldFile=path.join(external,'对话记忆.md'); fs.writeFileSync(oldFile,'共享目录的旧记忆');
  fs.writeFileSync(file,JSON.stringify({...original,folder:external}));
  const broken=path.join(workspace,'other-owner','.hola'); fs.mkdirSync(broken,{recursive:true});
  const brokenFile=path.join(broken,'chat.json'); fs.writeFileSync(brokenFile,'bad-json');
  const privateHome=path.join(workspace,'private'); fs.mkdirSync(path.join(privateHome,'.hola'),{recursive:true});
  fs.writeFileSync(path.join(privateHome,'.hola','chat.json'),JSON.stringify({memoryStorage:1,folder:external+'2',messages:[]}));
  fs.writeFileSync(path.join(privateHome,'对话记忆.md'),'独立私有资料');
  const observe="s.loadConvs(); const c=s.convs.get(id); console.log(JSON.stringify([s.memoryView(c),s.memoryView(s.convs.get('private')).memory]));";
  let views=JSON.parse(run(observe).stdout); assert.ok(views[0].memoryUnavailable); assert.equal(views[1],'独立私有资料');
  const marker=path.join(dir,'memory-layout-v1.json'); assert.ok(!fs.existsSync(marker));
  fs.writeFileSync(brokenFile,JSON.stringify({messages:[]}));
  views=JSON.parse(run(observe).stdout); assert.equal(views[0].memory,'共享目录的旧记忆');
  assert.equal(JSON.parse(fs.readFileSync(marker,'utf8')).status,'imported');
  fs.writeFileSync(brokenFile,'broken again');
  const cleanup=run("s.loadConvs(); const c=s.convs.get(id); console.log(JSON.stringify([s.memoryView(c).memory,s.cleanupLegacyMemory(c)]));");
  assert.deepEqual(JSON.parse(cleanup.stdout),['共享目录的旧记忆',false]); assert.ok(fs.existsSync(oldFile));
});
