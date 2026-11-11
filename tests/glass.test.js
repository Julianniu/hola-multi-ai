// 压花玻璃界面（2026-11-10）：自己上传的背景图存在这台电脑上、能取回来；着色器和老板看过的原型是同一份；
// 外观按钮、水银换人画的接口都在。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { startHola, ROOT } = require('./helpers');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('压花玻璃界面', () => {
  let h;
  before(async () => { h = await startHola(); });
  after(async () => { await h.stop(); });

  it('我的图片：存进数据文件夹、能取回来；不是图片不收；没带页面的标记不收', async () => {
    assert.equal((await fetch(h.base + '/api/look/photo')).status, 404, '还没传过');
    const up = (type, body, headers = { 'X-Hola': '1' }) => fetch(h.base + '/api/look/photo', { method: 'POST', headers: { ...headers, 'Content-Type': type }, body });
    let r = await up('image/png', PNG);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.ok(j.ok && j.v > 0);
    assert.ok(fs.existsSync(path.join(h.dataDir, 'look', 'photo.png')), '存在这台电脑的数据文件夹里');
    r = await fetch(h.base + '/api/look/photo');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /image\/png/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
    // 换一张别的格式：旧的那张不留
    r = await up('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    assert.equal(r.status, 200);
    assert.deepEqual(fs.readdirSync(path.join(h.dataDir, 'look')), ['photo.jpg']);
    assert.equal((await up('text/html', '<b>x</b>')).status, 400, '不是图片');
    assert.notEqual((await up('image/png', PNG, {})).status, 200, '别的网页发来的不收');
  });

  it('着色器就是原型里那一份（改效果先改原型，再用脚本导出）', () => {
    const tmp = path.join(os.tmpdir(), 'hola-shaders-' + process.pid + '.ts');
    try {
      execFileSync(process.execPath, [path.join(ROOT, 'docs', 'glass', 'extract.js'), path.join(ROOT, 'docs', 'glass', 'prototype.html'), tmp], { stdio: 'pipe' });
      const norm = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
      assert.ok(norm(tmp) === norm(path.join(ROOT, 'web', 'src', 'glass', 'shaders.ts')), 'web/src/glass/shaders.ts 和从原型导出来的不一样：运行 node docs/glass/extract.js docs/glass/prototype.html web/src/glass/shaders.ts');
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
  });

  // 5.6.1 玻璃质感（毛玻璃 / 压花、深浅、粗细、散开）：加在导出的着色器外面，靠"找到那几行换掉"。
  // 原型那几行哪天变了，这里就换不上、选项悄悄不起作用，所以核对：每一处都正好找得到一次；深浅 = 1 时和原来的式子是同一个
  it('玻璃质感：四处改动都接得上原型导出的着色器；纯白纯黑的景没有时间和鼠标', () => {
    const read = (f) => fs.readFileSync(path.join(ROOT, 'web', 'src', 'glass', f), 'utf8');
    const glass = read('shaders.ts').split('export const GLASS = `')[1].split('`;')[0];
    const pane = read('pane.ts');
    const steps = [...pane.matchAll(/^  \['([^'\n]+)',/gm)].map((m) => m[1]);
    assert.equal(steps.length, 4, '四处改动：' + JSON.stringify(steps));
    for (const a of steps) assert.equal(glass.split(a).length, 2, '导出的着色器里应该正好有一处：' + a);
    assert.match(pane, /\(pb\.xy\*2\.0-1\.0\)\*uRelief/, '深浅是乘在凹凸上的（1 = 原样）');
    assert.match(pane, /if \(uFrost > 0\.5\)/, '压花时不走毛玻璃那一段（不多花显卡）');
    const plain = read('plain.ts');
    assert.ok(!/uTime|uPointer/.test(plain.split('export const PLAIN')[1]), '纯白 / 纯黑后面那面墙不会动');
    const look = read('look.ts');
    for (const l of ['white', 'black', 'garden', 'light', 'dark', 'photo']) assert.match(look, new RegExp(l + ': (FROSTED|PEBBLED)'), l + ' 有默认质感');
  });

  it('页面上：玻璃的样式和代码都打进了新页面；老页面不受影响；水银留了"换人画"的口子', async () => {
    const html = await (await fetch(h.base + '/')).text();
    assert.match(html, /data-scene/, '首屏就按外观定底色');
    assert.match(html, /hola\.swap/, '切换聊天 / 创作 / 编程重开页面时接着上一页的玻璃画面（不闪）');
    assert.match(html, /#wall\{display:none/, '老的液态银背景在新页面上不再露面');
    const css = [...html.matchAll(/href="([^"]+\.css)"/g)].map((m) => m[1]).find((x) => /assets/.test(x));
    assert.ok(css, '新页面的样式表');
    const text = await (await fetch(h.base + (css.startsWith('/') ? css : '/web/' + css.replace(/^\.\//, '')))).text();
    assert.match(text, /#glass/);
    assert.match(text, /\[data-look\]/);
    const merc = await (await fetch(h.base + '/mercury.js')).text();
    assert.match(merc, /setPainter/);
    const classic = await (await fetch(h.base + '/classic')).text();
    assert.ok(!/data-scene/.test(classic), '老页面没有这些');
  });
});
