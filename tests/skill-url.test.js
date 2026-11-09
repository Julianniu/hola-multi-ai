// 5.3.0 从链接装技能（老板 2026-11-09："我去 github 上找个 skill 或者 huggingface 找一个 skill 直接把链接给 hola，然后安装好，我在技能库能看见"）。
// 一个本机的假 GitHub（codeload 的 zip、raw 文件）和假 Hugging Face（tree 接口 + resolve 下载），HOLA_SKILL_URL_BASE 指过去；
// 链接本身照样写 github.com / huggingface.co。查：技能库 → 导入 → 粘贴链接（fetch-url + import-dir），和主脑私聊里的【装技能】。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { startHola } = require('./helpers');
const { makeZip } = require('../tools/zip.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 20000, what = '') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(80); }
}

// 假仓库：GitHub 的 zip 外面包一层"仓库名-分支"文件夹；两个技能，一个带脚本；.github 和 node_modules 不该被带上
const ZIP = makeZip({
  'kit-main/README.md': '# kit\n',
  'kit-main/.github/workflows/ci.yml': 'x',
  'kit-main/skills/pdf/SKILL.md': '---\nname: pdf\ndescription: 处理 PDF\nlicense: MIT\n---\n\n运行 scripts/split.py\n',
  'kit-main/skills/pdf/scripts/split.py': 'print("split")\n',
  'kit-main/skills/pdf/node_modules/junk.js': 'x',
  'kit-main/skills/slides/SKILL.md': '---\nname: 做幻灯片\ndescription: 做 PPT\n---\n\n按模板做\n',
});
const HF = {
  'tools/brief/SKILL.md': '---\nname: brief\ndescription: 写简报\n---\n\n先写结论\n',
  'tools/brief/templates/a.md': '# 模板\n',
};

function fakeSites() {
  const hits = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url);
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/acme/kit/zip/HEAD' || u.pathname === '/acme/kit/zip/main') { res.writeHead(200, { 'Content-Type': 'application/zip' }); return res.end(ZIP); }
    if (u.pathname === '/acme/kit/main/notes/howto.md') { res.writeHead(200); return res.end('# 怎么写周报\n\n先列本周完成的事\n'); }
    if (u.pathname === '/api/models/acme/helpers/tree/main/tools/brief') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(Object.keys(HF).map((p) => ({ type: 'file', path: p, size: HF[p].length })).concat([{ type: 'directory', path: 'tools/brief/templates' }])));
    }
    const m = u.pathname.match(/^\/acme\/helpers\/resolve\/main\/(.+)$/);
    if (m && HF[decodeURIComponent(m[1])]) { res.writeHead(200); return res.end(HF[decodeURIComponent(m[1])]); }
    res.writeHead(404); res.end('nope');
  });
  return { srv, hits, listen: () => new Promise((r) => srv.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + srv.address().port))) };
}

describe('从链接装技能', () => {
  let h, site;
  before(async () => {
    site = fakeSites();
    h = await startHola({ env: { HOLA_SKILL_URL_BASE: await site.listen() } });
  });
  after(async () => { await h.stop(); site.srv.close(); });

  const skillDir = (name) => {
    const root = path.join(h.dataDir, 'skills');
    const id = fs.readdirSync(root).find((d) => { try { return new RegExp('^name: ' + name + '$', 'm').test(fs.readFileSync(path.join(root, d, 'SKILL.md'), 'utf8')); } catch (_) { return false; } });
    return id && path.join(root, id);
  };

  it('GitHub 仓库链接：列出里面的技能，勾选导入后连脚本一起进技能库', async () => {
    const r = await h.post('skills/fetch-url', { url: 'https://github.com/acme/kit' });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.from, 'GitHub · acme/kit');
    assert.deepEqual(r.items.map((x) => x.name).sort(), ['pdf', '做幻灯片']);
    const pdf = r.items.find((x) => x.name === 'pdf');
    assert.equal(pdf.files, 1, '只算 scripts/split.py，node_modules 不算');
    const imp = await h.post('skills/import-dir', { dirs: r.items.map((x) => x.dir), from: r.from });
    assert.deepEqual(imp.imported.map((x) => x.name).sort(), ['pdf', '做幻灯片']);
    const dir = skillDir('pdf');
    assert.ok(dir && fs.existsSync(path.join(dir, 'scripts', 'split.py')), '脚本跟着进来了');
    assert.ok(!fs.existsSync(path.join(dir, 'node_modules')), 'node_modules 不带');
    assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /license: MIT/, 'SKILL.md 原文保留');
  });

  it('仓库里的某个文件夹、某个 SKILL.md、普通 .md 文件', async () => {
    let r = await h.post('skills/fetch-url', { url: 'https://github.com/acme/kit/tree/main/skills/slides' });
    assert.deepEqual(r.items.map((x) => x.name), ['做幻灯片']);
    r = await h.post('skills/fetch-url', { url: 'https://github.com/acme/kit/blob/main/skills/pdf/SKILL.md' });
    assert.deepEqual(r.items.map((x) => [x.name, x.files]), [['pdf', 1]], 'SKILL.md 的链接装它所在的整个文件夹');
    r = await h.post('skills/fetch-url', { url: 'https://github.com/acme/kit/blob/main/notes/howto.md' });
    assert.deepEqual(r.items.map((x) => x.name), ['怎么写周报'], '普通 .md 当成一个技能');
  });

  it('Hugging Face 文件夹链接：逐个文件下载', async () => {
    const r = await h.post('skills/fetch-url', { url: 'https://huggingface.co/acme/helpers/tree/main/tools/brief' });
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.from, 'Hugging Face · acme/helpers');
    assert.deepEqual(r.items.map((x) => [x.name, x.files]), [['brief', 1]]);
    await h.post('skills/import-dir', { dirs: [r.items[0].dir], from: r.from });
    assert.ok(fs.existsSync(path.join(skillDir('brief'), 'templates', 'a.md')));
  });

  it('认不出、找不到、不安全的链接：说清楚原因', async () => {
    let r = await h.post('skills/fetch-url', { url: 'https://example.com/page' });
    assert.equal(r.status, 400); assert.match(r.error, /认不出|Unsupported/);
    r = await h.post('skills/fetch-url', { url: 'https://github.com/acme/missing' });
    assert.ok(r.status >= 400); assert.match(r.error, /没找到|Not found/);
    r = await h.post('skills/fetch-url', { url: 'not a link' });
    assert.equal(r.status, 400);
  });

  it('主脑私聊里把链接交给 Hola：【装技能】那一行收起来，装好后回复下面有卡片', async () => {
    const { hub } = await h.post('hub');
    await h.post('send', { conv: hub, text: '帮我装这个技能 https://github.com/acme/kit/tree/main/skills/slides' });
    const c = await until(async () => { const c = await h.conv(hub); const m = c.messages.find((x) => x.skillLinks); return m && m.skillLinks[0].status !== 'loading' && c; }, 20000, '装技能');
    const m = c.messages.find((x) => x.skillLinks);
    assert.doesNotMatch(m.text, /【装技能】/, '那一行不留在回复里');
    assert.equal(m.skillLinks[0].status, 'done', JSON.stringify(m.skillLinks));
    assert.equal(m.skillLinks[0].url, 'https://github.com/acme/kit/tree/main/skills/slides', JSON.stringify(m.skillLinks));
    assert.deepEqual(m.skillLinks[0].names, ['做幻灯片']);
  });
});
