// Snoozing an urgent inbox alert must preserve the original item identity.
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'hola-ding-snooze-'));
process.env.HOLA_DATA_DIR = path.join(temp,'data');
process.env.HOLA_WORKSPACE = path.join(temp,'work');
const r = require('../lib/im/remind.ts');
after(() => fs.rmSync(temp,{recursive:true,force:true}));
const alert = id => ({id:'ding:'+id, inboxId:id, conv:'chat-ding', kind:'ding', title:'DING', body:'同名提醒', at:Date.now()});

test('处理钉钉原件，取消已经延后的提醒并持久化；同名的其他事项、普通提醒及会前提醒保留', () => {
  const a=alert('first'), b=alert('second');
  r.pushAlert(a);r.pushAlert(b);
  const next = r.snoozeAlert({id:a.id,text:a.body,conv:a.conv,minutes:10});
  assert.ok(next);
  const plain = r.add({at:next.at,text:a.body,conv:a.conv});
  const meeting = r.add({at:next.at,text:a.body,conv:a.conv,meet:{item:a.inboxId,title:'已接受的日程',start:next.at+600000}});
  assert.equal(r.active().find(x=>x.id===next.id).inboxId,a.inboxId);
  assert.equal(r.snoozeAlert({id:a.id,text:a.body,conv:a.conv}),null, '重复点击不再创建一份');
  r.resolveInboxAlert(a.inboxId);
  assert.deepEqual(r.activeAlerts().map(x=>x.id),[b.id]);
  assert.ok(!r.active().some(x=>x.id===next.id));
  assert.ok(r.active().some(x=>x.id===plain.id) && r.active().some(x=>x.id===meeting.id));
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.HOLA_DATA_DIR,'reminders.json'))).find(x=>x.id===next.id).cancelled,true);
});

test('到期已经弹出的稍后提醒按来源单独撤下，即使与原 DING 用不同的提醒编号', async () => {
  const item = 'source-due';
  const due = r.add({at:Date.now()+50,text:'合成提醒',inboxId:item});
  const deadline = Date.now()+5000;
  while (!r.activeAlerts().some(a=>a.remId===due.id)) {
    assert.ok(Date.now()<deadline,'稍后提醒应该实际触发'); await new Promise(res=>setTimeout(res,35));
  }
  const fired=r.activeAlerts().find(a=>a.remId===due.id);
  assert.equal(fired.inboxId,item);
  r.resolveInboxAlert(item);
  assert.ok(!r.activeAlerts().some(a=>a.remId===due.id));
  assert.equal(r.snoozeAlert({id:fired.id,text:fired.body,conv:fired.conv}),null);
});

test('首次核验中的已到期延期先不弹，其他提醒照常；未处理时正常恢复', () => {
  let waiting=true;
  const id='await-source';
  r.setInboxCheckPending(key=>waiting && key===id);
  try {
    const due = r.add({at:Date.now()-100,text:'离线时收到的 DING',inboxId:id});
    const other = r.add({at:Date.now()-100,text:'不相关提醒'});
    r.tick();
    assert.ok(!r.activeAlerts().some(a=>a.remId===due.id));
    assert.ok(!r.active().some(a=>a.id===due.id));
    assert.ok(r.activeAlerts().some(a=>a.remId===other.id));
    waiting=false; r.inboxCheckReleased(id); r.tick();
    assert.ok(r.activeAlerts().some(a=>a.inboxId===id));
  } finally { r.setInboxCheckPending(()=>false); }
});

test('会议已弹出或稍后提醒时在钉钉拒绝，仅撤下这场会；延期到点会再次核对',async () => {
  const mk = () => r.add({at:Date.now()-10,until:Date.now()+720000,text:'同名会议',
    meet:{title:'同名会议', start:Date.now()+600000}});
  const first=mk(), second=mk(), third=mk();
  r.tick();
  const popup = event => r.activeAlerts().find(a=>a.remId===event.id);
  assert.ok(popup(first) && popup(second) && popup(third));
  const delay = r.snoozeAlert({id:popup(second).id, text:'会议稍后提醒', minutes:5});
  assert.equal(delay.meetingReminderId,second.id);
  r.cancelMeetingFromSource(first.id);
  assert.equal(r.hasMeetingAlert(first.id),false);
  assert.ok(r.hasMeetingAlert(second.id) && popup(third));
  r.setGuard(async original => original.id === second.id ? 'skip' : null);
  try {
    delay.at = Date.now()-1;
    r.tick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(r.hasMeetingAlert(second.id),false);
    assert.ok(!popup(delay) && popup(third));
  } finally { r.setGuard(null); }
});
