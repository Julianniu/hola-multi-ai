// 只认本机门牌（5.0）：带着别的网址（Host）来的请求一律 403，防 DNS 重绑定偷看聊天和文件
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { startHola } = require('./helpers');

function raw(port, method, p, host, body) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: host, 'X-Hola': '1', 'Content-Type': 'application/json' } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; if (p === '/api/events') { res.destroy(); resolve({ status: res.statusCode, body: b }); } });
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    r.on('error', (e) => resolve({ status: 0, body: e.message }));
    r.end(body || undefined);
  });
}

test('别的网址来的请求一律拒绝，本机的照常', async () => {
  const h = await startHola();
  try {
    const id = await h.newConv();
    const routes = [['GET', '/'], ['GET', '/api/events'], ['GET', '/api/conv/' + id], ['GET', '/api/library'], ['GET', '/files/' + id + '/x.txt'], ['GET', '/preview/' + id + '/x.txt'], ['GET', '/web/'], ['POST', '/api/settings', '{}']];
    for (const [m, p, b] of routes) {
      const bad = await raw(h.port, m, p, 'evil.example:' + h.port, b);
      assert.strictEqual(bad.status, 403, `${m} ${p} 带陌生 Host 应该被拒绝`);
      assert.ok(!/convs|members/.test(bad.body), '不能漏出任何内容');
    }
    for (const host of ['127.0.0.1:' + h.port, 'localhost:' + h.port, '[::1]:' + h.port]) {
      const ok = await raw(h.port, 'GET', '/api/conv/' + id, host);
      assert.strictEqual(ok.status, 200, host + ' 应该能用');
    }
    const ev = await raw(h.port, 'GET', '/api/events', '127.0.0.1:' + h.port);
    assert.strictEqual(ev.status, 200);
  } finally { await h.stop(); }
});
