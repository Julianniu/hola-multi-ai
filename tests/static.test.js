// 不用启动 Hola 就能查的：语法、文件格式（换行、编码、可执行）、许可证
'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT } = require('./helpers');

const read = (f) => fs.readFileSync(path.join(ROOT, f));
const list = (dir, re) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => re.test(f)).map((f) => (dir ? dir + '/' : '') + f);

describe('代码和文件格式', () => {
  it('所有 JS 文件语法正确', () => {
    for (const f of ['server.js', 'office.js', 'public/i18n.js', 'public/app.js', 'demo/fake-ai.js', ...list('lib', /\.js$/), ...list('lib/memory', /\.js$/), ...list('lib/harness', /\.js$/), 'public/memory-panel.js', ...list('tools', /\.js$/), ...list('tests', /\.js$/)]) {
      execFileSync(process.execPath, ['--check', path.join(ROOT, f)]);
    }
  });

  it('页面只引用拆出去的样式和脚本，不再内嵌', () => {
    const html = read('public/index.html').toString('utf8');
    assert.ok(html.includes('<link rel="stylesheet" href="/app.css">'));
    assert.ok(html.includes('<script src="/app.js"></script>'));
    assert.ok(!/<script>[\s\S]*?<\/script>/.test(html) && !/<style>/.test(html), '不应再有内嵌的脚本或样式');
  });

  it('后台按层拆分：每个模块只依赖更底层的模块', () => {
    const layers = ['core', 'db', 'memory/chat-record', 'memory/chatter', 'memory/document', 'memory/repository', 'memory/recall-evidence', 'harness/retry', 'harness/checkpoint', 'bert', 'recall-worker', 'recall', 'account', 'office-write', 'members', 'convs', 'memory/task-context', 'memory/context-inspection', 'library', 'browser', 'mcp', 'office-cli', 'wick-trace', 'wick-guard', 'wick-verify', 'wick-team', 'tools', 'wick-api', 'wick-session', 'wick-env', 'wick-board', 'harness/run-boundary', 'wick-cards', 'run', 'skills', 'prompts', 'engine', 'build-check', 'http'];
    const modules = ['lib','lib/memory','lib/harness'].flatMap(d => list(d,/\.js$/)).map(f => f.slice(4,-3));
    assert.deepEqual(modules.sort(), [...layers].sort());
    for (const [i, name] of layers.entries()) {
      const t = read(`lib/${name}.js`).toString('utf8');
      for (const m of t.matchAll(/require\('(\.{1,2}\/[\w./-]+)'\)/g)) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(name),m[1])).replace(/\.js$/,'');
        if (layers.includes(target)) assert.ok(layers.indexOf(target) < i, `${name} 不能依赖上层的 ${target}`);
        else assert.ok(target === '../office' || ({ engine:'team/index.ts', http:'server/index.ts', 'build-check':'../tools/release-files' })[name] === target,
          `${name} 引入了没有声明层级的模块 ${target}`);
      }
    }
    assert.match(read('server.js').toString('utf8'), /require\('\.\/lib\/http'\)/);
  });

  it('5.0 新模块（lib/code、lib/create，TypeScript）也只依赖更底层的模块，而且能直接跑（不用编译）', () => {
    // 新模块整体排在 engine 和 http 之间：可以用 engine 以下的所有老模块；自己内部也按顺序
    const below = ['memory/chat-record', 'memory/context-inspection', 'memory/task-context', 'harness/retry', 'harness/checkpoint', 'harness/run-boundary', 'core', 'db', 'bert', 'recall-worker', 'recall', 'account', 'office-write', 'members', 'convs', 'library', 'browser', 'mcp', 'office-cli', 'wick-trace', 'wick-guard', 'wick-verify', 'wick-team', 'tools', 'wick-api', 'wick-session', 'wick-env', 'wick-board', 'wick-cards', 'run', 'skills', 'prompts', 'engine', 'build-check', '../office'];
    const TEAM = ['team/dispatch', 'team/flow', 'team/hub', 'team/memory', 'team/turn', 'team/resume', 'team/index'];
    const order = ['code/diff', 'code/projects', 'code/snap', 'code/term', 'code/approve', 'code/agent', 'code/routes', 'create/store', 'create/providers', 'create/vendors', 'create/cli', 'create/jobs', 'create/chat', 'create/routes', 'im/lark', 'im/dws', 'im/ding-poll', 'im/tidy', 'im/remind', 'im/inbox', 'im/groups', 'im/bridge', 'im/mail', 'im/cards', 'im/routines', 'im/skilllink', 'im/handover', 'im/routes', 'ai/platforms', 'ai/connect', 'ai/routes', 'server/shared', 'server/get', 'server/uploads', 'server/post-chat', 'server/post-tools', 'server/post-team', 'server/index'];
    const have = ['code', 'create', 'im', 'ai', 'server', 'team'].flatMap((d) => (fs.existsSync(path.join(ROOT, 'lib', d)) ? list('lib/' + d, /\.ts$/) : [])).map((f) => f.replace(/^lib\//, '').replace(/\.ts$/, ''));
    for (const f of have) assert.ok(order.includes(f) || TEAM.includes(f), `${f} 还没排进分层顺序`);
    for (const f of have) {
      const t = read(`lib/${f}.ts`).toString('utf8');
      const dir = path.dirname(f);
      for (const m of t.matchAll(/(?:from|import\()\s*'(\.{1,2}\/[\w./-]+)'/g)) {
        const target = path.posix.normalize(path.posix.join(dir, m[1])).replace(/\.(js|ts)$/, '');
        if (below.includes(target)) continue;
        // lib/team 是原来 engine.js 的几段：只用 engine 以下的老模块，段与段之间互相调用（运行时才调，加载时不读）
        if (TEAM.includes(f)) { assert.ok(TEAM.includes(target) && target !== 'team/index', `${f} 不能依赖 ${target}`); continue; }
        assert.ok(order.includes(target) && (!order.includes(f) || order.indexOf(target) < order.indexOf(f)), `${f} 不能依赖 ${target}`);
      }
      assert.ok(!/\b(enum|namespace)\s+\w+\s*\{/.test(t), `${f}：Node 直接跑 TypeScript 不支持 enum / namespace`);
    }
    for (const d of ['code', 'create', 'im', 'ai', 'server', 'team']) assert.equal(JSON.parse(read(`lib/${d}/package.json`)).type, 'module', `lib/${d} 要标成 ES 模块`);
  });

  it('安装包只打程序文件：不许给 Windows / Mac 单独写 files（那样会变成"全部打包"，私钥 .release 也会被打进去）', () => {
    const b = JSON.parse(read('package.json')).build;
    assert.ok(!(b.win && b.win.files) && !(b.mac && b.mac.files) && !(b.linux && b.linux.files), 'build.win / build.mac 不能有 files');
    assert.ok(Array.isArray(b.files) && b.files.length && !b.files.some((f) => /^(\*\*|\.\*|\*|\.release|\.)/.test(f)), 'build.files 只能是明确列出来的程序文件');
    assert.equal(b.npmRebuild, false, 'node-pty 用自带的现成二进制，不在打包时重新编译');
  });

  it('5.0 新页面打包过、而且是最新的（改了 web/ 要重新 npm run build:web）', () => {
    const { webHash } = require('../tools/web-stamp');
    const stamp = JSON.parse(read('public/web/build.json'));
    assert.equal(stamp.source, webHash(), 'web/ 改过了但没重新打包：运行 npm run build:web');
    const html = read('public/web/index.html').toString('utf8');
    for (const m of html.matchAll(/(?:src|href)="\/web\/assets\/([^"]+)"/g)) assert.ok(fs.existsSync(path.join(ROOT, 'public', 'web', 'assets', m[1])), '打包结果缺文件：' + m[1]);
  });

  it('聊天搬家期间：新页面拷来的老网页结构（弹窗、设置页、预览……）和老页面 index.html 一模一样', () => {
    const html = read('public/index.html').toString('utf8').replace(/\r\n/g, '\n');
    const cut = (from, to) => { const a = html.indexOf(from); const b = html.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, from); return html.slice(a, b); };
    const inner = (open, close) => { const a = html.indexOf(open); assert.ok(a >= 0, open); const s = a + open.length; return html.slice(s, html.indexOf(close, s)); };
    const copy = (f) => read(f).toString('utf8').replace(/\r\n/g, '\n').replace(/^<!--[\s\S]*?-->\n/, '').trim();
    const want = {
      'web/src/ui/hola-icons.html': cut('<svg width="0" height="0" style="position:absolute">', '\n\n<div id="splash"'),
      'web/src/chat/markup/gate.html': cut('<div id="splash"', '<canvas id="wall"'),
      'web/src/chat/markup/setpage.html': inner('<section class="setpage" id="setPage" hidden aria-label="设置">', '\n</section>\n\n<main'),
      'web/src/chat/markup/libview.html': inner('<section class="libview" id="libView" aria-label="资料库">', '\n  </section>'),
      'web/src/chat/markup/drawer.html': inner('<section class="drawer" id="drawer" aria-label="对话记忆">', '\n  </section>'),
      'web/src/chat/markup/split.html': inner('<section class="split" id="split" hidden aria-label="文件预览">', '\n</section>'),
      'web/src/chat/markup/dialogs.html': cut('<dialog id="settings">', '<dialog id="askDlg">') + '<div class="lightbox" id="lightbox"><img alt=""></div>\n<div class="conn" id="conn">Hola 后台断开了，正在重连…</div>\n',
    };
    for (const [f, s] of Object.entries(want)) assert.equal(copy(f), s.trim(), `${f} 和 index.html 对不上：老页面改了，新页面的拷贝也要跟着改（或者聊天已经整个搬过去了，就删掉这条检查）`);
  });

  it('Windows 的 .bat 是 CRLF 换行、UTF-8 无 BOM、开头切到 UTF-8 代码页', () => {
    for (const f of list('', /\.bat$/i)) {
      const t = read(f).toString('utf8');
      assert.ok(!t.startsWith('﻿'), f + ' 不能有 BOM');
      assert.ok(!/[^\r]\n/.test(t), f + ' 必须全是 CRLF');
      assert.match(t, /chcp 65001/, f);
    }
  });

  it('Hola.vbs 是带 BOM 的 UTF-16（中文提示才不会乱码）', () => {
    const b = read('Hola.vbs');
    assert.equal(b[0], 0xff);
    assert.equal(b[1], 0xfe);
  });

  it('Mac 脚本是 LF 换行、无 BOM、以 bash 开头', () => {
    for (const f of list('mac', /\.(sh|command)$/)) {
      const t = read(f).toString('utf8');
      assert.ok(t.startsWith('#!/bin/bash\n'), f);
      assert.ok(!t.includes('\r'), f + ' 不能有 CR');
    }
  });

  it('Mac 脚本没用 Mac 自带旧版 bash（3.2）不支持的写法', () => {
    for (const f of list('mac', /\.(sh|command)$/)) {
      const t = read(f).toString('utf8');
      for (const bad of [/declare -A/, /\$\{\w+,,\}/, /\$\{\w+\^\^\}/, /\bmapfile\b/, /\breadarray\b/, /\|&/, /readlink -f/, /grep -P/, /sed -i\s/, /printf '%q'/]) {
        assert.ok(!bad.test(t), `${f} 用了 ${bad}`);
      }
    }
  });

  it('许可证是 PolyForm Internal Use 原文，带作者声明', () => {
    const t = read('LICENSE').toString('utf8');
    assert.match(t, /^Required Notice: Copyright \d{4} Julianniu/);
    assert.match(t, /# PolyForm Internal Use License 1\.0\.0/);
    assert.match(t, /you may not distribute the software/);
  });

  it('仓库默认配置是安全的：没有危险参数，Gemini 只读', () => {
    const c = JSON.parse(read('config.json'));
    const all = Object.values(c.members).flatMap((m) => m.args).join(' ');
    assert.ok(!/dangerously|bypassPermissions|danger-full-access/.test(all), all);
    assert.equal(c.members.gemini.readOnly, true);
  });

  it('不会把私人文件传上 GitHub', () => {
    const ig = read('.gitignore').toString('utf8');
    for (const x of ['data/', 'workspace/', 'CLAUDE.local.md', '.release/', '.hola-dev']) assert.ok(ig.includes(x), x);
  });
});
