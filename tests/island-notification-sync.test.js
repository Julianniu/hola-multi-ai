'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NotificationSync } = require('../web/src/island/notification-sync.ts');

test('已收到实时收件更新时，飞行中的 GET 只能更新仍未收到新状态的队列', () => {
  const feed = new NotificationSync();
  const pending = feed.begin();
  feed.changed('inbox');
  assert.equal(feed.current(pending, 'inbox'), false);
  assert.equal(feed.current(pending, 'alerts'), true);
  assert.equal(feed.current(pending, 'reminders'), true);
  const foreground = feed.begin();
  assert.equal(feed.current(pending, 'reminders'), false);
  feed.changed('alerts');
  assert.equal(feed.current(foreground, 'reminders'), true);
  assert.equal(feed.current(foreground, 'alerts'), false);
});

test('先到的处理回执只抑制相同收件 ID，包括对应的延期提醒', () => {
  const feed = new NotificationSync();
  feed.close(['received-A']);
  feed.close(['received-A']);
  const items = [{id:'received-A'}, {id:'received-B'}];
  const alerts = [{id:'ding:A',inboxId:'received-A'}, {id:'snooze:A',inboxId:'received-A'},
    {id:'ding:B',inboxId:'received-B'}, {id:'normal'}];
  assert.deepEqual(items.filter(x=>feed.open(x.id)).map(x=>x.id), ['received-B']);
  assert.deepEqual(alerts.filter(x=>feed.open(x.inboxId)).map(x=>x.id), ['ding:B', 'normal']);
});
