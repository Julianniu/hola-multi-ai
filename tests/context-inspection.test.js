// The inspector must never recover deleted history from indexes or the trace.
'use strict';
const { it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-inspect-'));
process.env.HOLA_DATA_DIR = path.join(dir,'data');
process.env.HOLA_WORKSPACE = path.join(dir,'workspace');
const { inspectContext } = require('../lib/memory/context-inspection');
const { chunksOf, recallReceipt, recallSnippet } = require('../lib/memory/recall-evidence');
after(()=> fs.rmSync(dir, { recursive:true, force:true }));
const row = (id,from,text,extra={})=>({id,from,text,status:'done',...extra});
function fixture() {
  const old = row('m-1','boss','旧决定记录'.repeat(55)+'ABCDEFGH_NOT_IN_PROMPT');
  const c = {id:'alpha',messages:[old,row('m-2','boss','复核交接材料'),row('m-3','codex','已经完成复核')]};
  const part = chunksOf(old)[0], ref = recallReceipt(c.id,{msg:old.id,part:0,who:old.from,text:part});
  c.messages[2].recallSources=[ref];
  return { c, old, ref, part };
}

it('只展示上一轮真正送出的片段长度；没有来源的后续回合不能借用上一轮的记录',()=>{
  const {c,part}=fixture();
  let rec=inspectContext(c).recall;
  assert.equal(rec.turn,'m-3'); assert.deepEqual(rec.fragments,[{source:'m-1',part:0,member:'boss',text:recallSnippet(part)}]);
  assert.equal(rec.fragments[0].text.length,221);
  assert.ok(!rec.fragments[0].text.includes('NOT_IN_PROMPT'));
  c.messages.push(row('m-4','claude','这一步没有记录凭据'));
  rec=inspectContext(c).recall;
  assert.equal(rec.turn,'m-4'); assert.deepEqual(rec.fragments,[]);
  c.messages.push(row('m-5','boss','另一项完全独立的工作'));
  assert.equal(inspectContext(c).recall.turn,null);
});

it('来源被修订、删除、转发、换作者、旧版本缺凭据或来自另一对话时不展示',()=>{
  for (const alter of [
    ({old})=>{old.text='新'+old.text;},
    ({c})=>c.messages.shift(),
    ({old})=>{old.from='gemini';},
    ({old})=>{old.forwardedTo='beta';},
    ({c})=>{c.id='beta';},
    ({ref})=>{delete ref.hash;},
    ({ref})=>{ref.part=2;},
    ({c})=>c.messages.push(c.messages.shift()),
  ]) {
    const f=fixture(); alter(f);
    const turn=f.c.messages.find(m=>m.id==='m-3');
    if (f.c.messages.at(-1).id==='m-1') f.c.messages.push(row('m-4','boss','引用这一项',{supplementOf:'m-2'}));
    turn.trace={prompt:'不能从里面恢复旧原文'};
    const rec=inspectContext(f.c).recall;
    assert.deepEqual(rec.fragments,[]); assert.equal(rec.unavailable,1);
    assert.ok(!JSON.stringify(rec).includes('恢复旧原文'));
  }
});
