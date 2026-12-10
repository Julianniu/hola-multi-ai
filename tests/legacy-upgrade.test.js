// CI replays a synthetic chat actually saved by v5.9.2. Point HOLA_LEGACY_ROOT at
// an unpacked v5.9.2 checkout to run both real server versions on the same directories.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { startHola } = require('./helpers');

const archive = path.join(__dirname, 'fixtures', 'legacy-5.9.2-memory.json');
const goal = '@Claude 请核对季度预算，项目代号青岚七五，原始明细在附件。';
const markdown = '# 对话记忆\n\n## 已经定下的结论\n人工校正后上限为 35 万元。\n';
const csv = '地区,额度\n北区,350000\n';
const config = { workspace:'workspace', timeoutMinutes:2, members:{
  claude:{name:'Claude',cmd:'node',parser:'claude-stream',args:[path.join(__dirname,'fixtures','fake-cli.js'),'claude-stream','-p','--output-format','stream-json','--verbose']},
  codex:{name:'Codex',cmd:'node',parser:'codex-json',args:[path.join(__dirname,'fixtures','fake-cli.js'),'codex-json','exec','--json','--sandbox','workspace-write','--skip-git-repo-check','-o','{OUTFILE}','-']},
}};
const settings = {autoMemory:false, wick:{ sessions:true, teamMcp:false, envCard:false }};
function location(root) {
  return { workspace:path.join(root,'workspace'), folder:path.join(root,'custom-folder'),
    env:{ HOLA_WORKSPACE:path.join(root,'workspace'), HOLA_DATA_DIR:path.join(root,'data'), CODEX_HOME:path.join(root,'test-codex-home') } };
}

async function withOldData(oldRoot, dirs) {
  assert.equal(JSON.parse(fs.readFileSync(path.join(oldRoot,'package.json'),'utf8')).version, '5.9.2', 'use the v5.9.2 source tree');
  fs.mkdirSync(dirs.folder, {recursive:true});
  const h = await startHola({root:oldRoot, env:dirs.env, config, settings});
  let id, attachment;
  try {
    id = await h.newConv();
    assert.equal((await h.post('conv/folder',{conv:id,folder:dirs.folder})).status,200);
    attachment = await h.upload(id, '季度明细.csv', Buffer.from(csv));
    const { added } = await h.ask(id, goal, {attachments:[attachment]});
    assert.ok(added.some(m => m.from === 'claude' && m.status === 'done'), JSON.stringify(added.map(m => [m.from,m.status,m.text])));
    assert.equal((await h.post('memory',{conv:id,text:markdown})).status,200);
    assert.equal((await h.conv(id)).memory, markdown);
    const disk = path.join(dirs.workspace,id,'.hola','chat.json');
    const deadline = Date.now()+5000;
    while (!JSON.parse(fs.readFileSync(disk,'utf8')).messages.some(m=>m.from==='claude' && m.status==='done')) {
      assert.ok(Date.now()<deadline,'5.9.2 must flush the completed dialogue before upgrade');
      await new Promise(r=>setTimeout(r,50));
    }
  } finally { await h.stop(); }
  return snapshot(dirs, id, attachment.path);
}

function snapshot(dirs,id,file) {
  const read = (p) => fs.readFileSync(p, 'utf8');
  const chat = JSON.parse(read(path.join(dirs.workspace,id,'.hola','chat.json')));
  const session = JSON.parse(read(path.join(dirs.folder,'.hola','wick-sessions.json')));
  assert.ok(chat.messages.some(m => m.from === 'claude' && m.status === 'done'));
  assert.ok(Object.keys(session).length, '5.9.2 wrote a real session receipt');
  assert.equal(chat.memoryStorage, undefined);
  return { version:'5.9.2', id, file, text:read(path.join(dirs.folder,file)), markdown:read(path.join(dirs.folder,'对话记忆.md')), chat, session };
}

function restore(dirs, seed) {
  const json = (p,v) => fs.writeFileSync(p, JSON.stringify(v));
  assert.equal(seed.version, '5.9.2');
  fs.mkdirSync(path.join(dirs.folder,'.hola'),{recursive:true});
  const home = path.join(dirs.workspace,seed.id,'.hola'); fs.mkdirSync(home,{recursive:true});
  json(path.join(home,'chat.json'),{...seed.chat, folder:dirs.folder});
  fs.writeFileSync(path.join(dirs.folder,'对话记忆.md'), seed.markdown);
  fs.mkdirSync(path.dirname(path.join(dirs.folder,seed.file)),{recursive:true});
  fs.writeFileSync(path.join(dirs.folder,seed.file), seed.text);
  json(path.join(dirs.folder,'.hola','wick-sessions.json'),seed.session);
}

// One-off recreation: HOLA_LEGACY_ROOT=... node tests/legacy-upgrade.test.js --record-fixture
if (require.main === module && process.argv.includes('--record-fixture')) {
  (async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'hola-record-legacy-'));
    try {
      const dirs = location(root), saved = await withOldData(process.env.HOLA_LEGACY_ROOT,dirs);
      // The persisted schema is untouched. Remove machine-specific fixture paths and ephemeral process logs.
      saved.chat.folder = '<custom-folder>';
      for (const m of saved.chat.messages) if (Array.isArray(m.process)) m.process = [];
      fs.writeFileSync(archive, JSON.stringify(saved,null,2)+'\n');
    } finally { fs.rmSync(root,{recursive:true,force:true}); }
  })().catch(e => {console.error(e);process.exitCode=1;});
} else {
  for (const live of [false,true]) it(live ? '从真实 v5.9.2 服务原地升级并换队友' : '回放 v5.9.2 留下的对话、Markdown、附件和旧会话记录',
    { skip:live && !process.env.HOLA_LEGACY_ROOT ? 'set HOLA_LEGACY_ROOT to run the old server as well as the fixture' : false }, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'hola-upgrade-')), dirs = location(root);
    let h;
    t.after(async () => { if(h) await h.stop(); fs.rmSync(root,{recursive:true,force:true}); });
    const old = live ? await withOldData(process.env.HOLA_LEGACY_ROOT, dirs) : JSON.parse(fs.readFileSync(archive,'utf8'));
    if (!live) restore(dirs, old);
    h = await startHola({env:dirs.env,config,settings});
    const c = await h.conv(old.id);
    assert.equal(c.memory, markdown); assert.match(c.memoryRevision, /^[a-f0-9]{64}$/);
    assert.deepEqual(c.messages.map(m => [m.id,m.from,m.text]),old.chat.messages.map(m => [m.id,m.from,m.text]));
    const source = c.messages.find(m => m.from === 'boss' && m.text===goal);
    assert.equal(source.attachments[0].path, old.file);
    assert.equal(fs.readFileSync(path.join(dirs.folder,old.file),'utf8'),csv);
    const {added} = await h.ask(c.id, '@Codex 继续');
    const result = added.find(m => m.from === 'codex');
    assert.equal(result.status, 'done');
    assert.notEqual(result.resumed, true, 'new teammate works without the old provider session');
    const prompt = fs.readFileSync(path.join(dirs.folder,'.hola','prompt-codex-json.txt'),'utf8');
    assert.ok(prompt.includes(goal) && prompt.includes('人工校正后上限为 35 万元') && prompt.includes(old.file), 'Codex actually received goal, new limit and attachment reference');
    const after = await h.conv(c.id);
    assert.equal(after.messages.find(m => m.id === source.id).text, goal);
    assert.equal(after.memory, markdown);
  });
}
