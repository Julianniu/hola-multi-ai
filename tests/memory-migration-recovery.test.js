'use strict';
const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'hola-migrate-check-'));
process.env.HOLA_DATA_DIR = path.join(tmp,'data'); process.env.HOLA_WORKSPACE = path.join(tmp,'work');
const {MEMORY_NAME} = require('../lib/core'), repo = require('../lib/memory/repository'), doc = require('../lib/memory/document');
require('node:test').after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
it('迁移中断后，私有记忆已有人修改时不再拿旧版本覆盖',() => {
  const home = path.join(tmp,'private'), legacy=path.join(tmp,'legacy'), meta=path.join(home,'.hola');
  fs.mkdirSync(meta,{recursive:true}); fs.mkdirSync(legacy);
  const c={id:'old',folder:legacy,rt:{}}, from=path.join(legacy,MEMORY_NAME), marker=path.join(meta,'memory-layout-v1.json');
  const v = doc.write(from,'旧值'), base=repo.snapshot(home).memoryRevision;
  doc.write(marker,JSON.stringify({status:'importing',folder:legacy,revision:v.memoryRevision,base}));
  repo.write(home,'人工修正',{actor:'user'});
  repo.migrateFolderMemories(new Map([[c.id,c]]),()=>home,x=>x.rt);
  assert.equal(repo.snapshot(home).memory,'人工修正');
  assert.equal(JSON.parse(doc.read(marker).memory).status,'ambiguous');
});
