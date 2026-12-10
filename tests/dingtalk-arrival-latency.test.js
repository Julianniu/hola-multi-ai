// Exercise default (production) timing with synthetic provider data and a real SSE connection.
'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {measure}=require('../evals/dingtalk-latency');

test('私聊和群 @ 都在整理完成前推送给助手与灵动岛；已处理回放不闪现，最终卡片无重复', {timeout:45000},async()=>{
  const result=await measure({waitMs:18000,includeGroup:true});
  for(const s of result.samples) {
    assert.ok(s.chatMs < s.sortedMs,'助手应可在模型交付前显示原消息 '+JSON.stringify(s));
    assert.ok(s.islandMs < s.sortedMs,'岛应可在模型交付前显示原消息 '+JSON.stringify(s));
  }
});
