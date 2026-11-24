// 5.9.0 文件卡片的"在文件夹中显示"要在文件夹里选中文件（以前是用办公软件把它打开了）；
// 预览顶栏的"打开"交给电脑上的软件，可以换软件。HOLA_NO_OPEN=1：只看接口打算做什么，不真的去开访达 / 办公软件。
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startHola } = require('./helpers');

describe('打开文件：文件夹里选中 / 默认软件 / 指定软件', () => {
  let h;
  after(async () => { if (h) { try { await h.stop(); } catch (_) {} } });

  it('reveal = 在文件夹里选中；什么都不带 = 系统默认；指定的软件不在了退回默认；挑软件被取消不报错', async () => {
    h = await startHola({ env: { HOLA_NO_OPEN: '1' } });
    const id = await h.newConv();
    const dir = path.join(h.workspace, id);
    fs.mkdirSync(path.join(dir, '产出'), { recursive: true });
    fs.writeFileSync(path.join(dir, '产出', '说明.docx'), 'x');

    let r = await h.post('open', { conv: id, file: '产出/说明.docx', reveal: true });
    assert.equal(r.did, 'reveal', '文件夹按钮：在文件夹里选中这个文件');
    r = await h.post('open', { conv: id, file: '产出/说明.docx' });
    assert.equal(r.did, 'default', '不带别的 = 用系统默认的软件打开');
    r = await h.post('open', { conv: id, file: '产出/说明.docx', app: '/Applications/没有这个软件.app' });
    assert.equal(r.did, 'default'); assert.equal(r.gone, true, '上次挑的软件不在了：退回默认，并告诉页面');
    r = await h.post('open', { conv: id, file: '产出/说明.docx', app: '/bin/sh' });
    assert.equal(r.did, 'default', '不是 .app 的东西不拿来"打开"文件');
    r = await h.post('open', { conv: id, file: '产出/说明.docx', choose: true });
    assert.equal(r.did, 'choose'); assert.equal(r.cancelled, true); assert.equal(r.app, '');
    r = await h.post('open', { conv: id, file: '../../etc/passwd', reveal: true });
    assert.equal(r.ok, true, '跑出对话文件夹的路径不认，退回对话文件夹，不报错');
  });
});
