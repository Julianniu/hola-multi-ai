// HolaBot 云端（hola-ai.app）：设置里的"更新记录"由后台去云端取（页面不直接连外网），缓存 10 分钟；演示模式默认不连网
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { startHola } = require('./helpers');

describe('HolaBot 云端', () => {
  const hs = [];
  let srv;
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } if (srv) srv.close(); });

  it('更新记录：从云端取回来、缓存；演示模式默认不连网', async () => {
    let hits = 0;
    srv = http.createServer((req, res) => {
      hits++;
      res.writeHead(req.url === '/api/versions' ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ versions: [{ version: '4.0.0', notes: '- 聊天模式\n- 应用市场', published_at: 1793600000000, files: [] }] }));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const h = await startHola({ env: { HOLA_CLOUD: `http://127.0.0.1:${srv.address().port}` } });
    hs.push(h);
    const j = await (await fetch(h.base + '/api/cloud/versions')).json();
    assert.deepEqual(j.versions.map((v) => [v.version, v.notes]), [['4.0.0', '- 聊天模式\n- 应用市场']]);
    await fetch(h.base + '/api/cloud/versions');
    assert.equal(hits, 1, '10 分钟内不重复去取');
    const off = await startHola({});
    hs.push(off);
    assert.deepEqual((await (await fetch(off.base + '/api/cloud/versions')).json()).versions, [], '演示模式不连网');
  });
});
