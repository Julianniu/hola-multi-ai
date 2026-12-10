// Exercise both island feeds through the real server using an isolated, read-only DingTalk fixture.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { startHola } = require('./helpers');

test('未读 DING 撤下时保留独立审批，自己的审批环节结束后才撤下审批卡', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-ding-business-'));
  const file = name => path.join(dir, name);
  const put = (name, data) => {
    fs.writeFileSync(file(name + '.tmp'), JSON.stringify(data));
    fs.renameSync(file(name + '.tmp'), file(name));
  };
  fs.writeFileSync(file('login'), 'fixture');
  put('actor.json',{user_id:'u_boss',user_name:'测试账号',corp_id:'fixture-org'});
  put('expected-profile.json','fixture-org:u_boss');
  const now = Date.now();
  const approvalUrl = 'https://aflow.dingtalk.com/dingtalk/mobile/homepage.htm?procInstId=instance-1&taskId=step-42';
  put('dings.json', [
    {openDingId:'ding-plain', dingContent:'季度例行通知', createTime:now, sender:'协作助手'},
    {openDingId:'ding-approval', dingContent:'季度审批\n' + approvalUrl, createTime:now, sender:'协作助手'},
  ]);
  let h;
  t.after(async () => {
    if (h) await h.stop();
    fs.rmSync(dir, {recursive:true, force:true});
  });
  h = await startHola({env:{HOLA_DWS_CLI:path.join(__dirname, 'fixtures', 'fake-dws.js'), HOLA_FAKE_DWS_DIR:dir,
    HOLA_DING_POLL_MS:'350', HOLA_INBOX_POLL_MS:'120000', HOLA_INBOX_BATCH_MS:'30000'}, settings:{autoMemory:false}});
  await h.post('inbox/set', {dingtalk:true, ding:true, autoReply:false});
  async function waitFor(read, check, label) {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const value = await read();
      if (check(value)) return value;
      await new Promise(resolve => setTimeout(resolve,60));
    }
    assert.fail(label);
  }
  const snapshot = () => h.api('alerts');
  const initial = await waitFor(snapshot, j => j.inbox.length === 2 && j.alerts.length === 2, '两条收件和两条紧急提醒均已显示');
  const business = initial.inbox.find(it => it.shape === 'approval').id;
  const plain = initial.inbox.find(it => it.id !== business).id;
  const urgent = initial.alerts.find(a => a.inboxId === plain);
  const snoozed = await h.post('remind/snooze', {id:urgent.id, text:urgent.body, minutes:5});
  assert.ok(snoozed.reminder?.id);
  await waitFor(snapshot, j => j.reminders.some(r => r.id === snoozed.reminder.id), '延期提醒已显示');

  // The raw unread list and the independent full-list command now agree the DINGs were read.
  put('dings.json', []);
  await waitFor(snapshot, j => !j.inbox.some(it => it.id === plain) && j.inbox.some(it => it.id === business)
    && j.alerts.length === 0 && !j.reminders.some(r => r.id === snoozed.reminder.id), '已读可撤 DING，审批继续保留');
  await waitFor(() => h.api('inbox'), j => j.dingtalk?.streams?.['approval-finished']?.ready, '审批订阅已就绪');
  function finish(taskId, staffId, corpId='fixture-org') {
    fs.appendFileSync(file('approval-finished.ndjson'), JSON.stringify({type:'user_oa_approval_task_finished',
      process_instance_id:'instance-1', task_id:taskId, staff_id:staffId, corp_id:corpId})+'\n');
  }
  // Same process, different step. Same step, different user.
  finish('step-41','u_boss');
  finish('step-42','other-user');
  finish('step-42','u_boss','another-org');
  await new Promise(resolve => setTimeout(resolve,450));
  assert.ok((await snapshot()).inbox.some(it => it.id === business));
  finish('step-42','u_boss');
  await waitFor(snapshot, j => !j.inbox.some(it => it.id === business), '当前账号办结同一审批步骤后撤下');
  assert.equal((await h.post('remind/snooze',{id:urgent.id,text:urgent.body,minutes:5})).skipped, true);
  assert.equal(fs.existsSync(file('sent.ndjson')), false, '同步未发出消息');
});
