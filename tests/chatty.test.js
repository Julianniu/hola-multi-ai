// 5.1.7 嘴碎一点（老板 2026-11-07："我觉得嘴碎点回复的快点，让我的等待没那么难熬"）：
// 聊天模式里，队友说完一句接着去用工具，那句马上单独发出来（msg.says），最后的回复照旧；经典对话不发；提示词里叫队友动手前先说一句。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startHola } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-cli.js');
const CONFIG = { workspace: 'workspace', timeoutMinutes: 2, members: { claude: { name: 'Claude', strengths: '写作', cmd: 'node', parser: 'claude-stream', args: [FAKE, 'claude-stream', '-p', '--output-format', 'stream-json', '--verbose'] } } };

describe('嘴碎一点（5.1.7）', () => {
  let h;
  after(async () => { if (h) await h.stop(); });

  it('主脑私聊：动手前那句单独发出来，最后的回复照旧；经典对话不发', async () => {
    h = await startHola({ config: CONFIG, settings: { autoMemory: false, conclusionBy: 'claude', wick: { teamMcp: false, envCard: false } } });
    const { hub } = await h.post('hub');
    const { added } = await h.ask(hub, '先看看再回答：价格表里最贵的是哪个');
    const m = added.find((x) => x.from === 'claude');
    assert.deepEqual((m.says || []).map((x) => x.t), ['我先看一下附件里的价格表。']);
    assert.equal(m.text, '在线', '最后的回复不重复那句');
    const p = fs.readFileSync(path.join(h.workspace, hub, '.hola', 'prompt-claude-stream.txt'), 'utf8');
    assert.match(p, /嘴碎一点，别让老板干等/);
    const id = await h.newConv();
    const r = await h.ask(id, '@Claude 先看看再回答：价格表');
    assert.ok(!(r.added.find((x) => x.from === 'claude').says), '经典对话照旧');
    assert.doesNotMatch(fs.readFileSync(path.join(h.workspace, id, '.hola', 'prompt-claude-stream.txt'), 'utf8'), /嘴碎一点/);
  });
});
