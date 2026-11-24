// 桌面版外壳 6.0 起：编程模式的"完整终端"。用的是 node-pty（微软出的，VS Code 的终端也是它，MIT），
// 能跑 vim、交互式安装程序这类占满整个窗口的程序。它是要编译的组件，所以放在外壳（安装包）里，不放进程序更新包：
// 程序本身照旧零依赖；没装新安装包的用户，编程模式用简化终端
'use strict';

const fs = require('fs');
const path = require('path');

// Mac / Linux：node-pty 开终端要先跑它自带的小程序 spawn-helper。node-pty 1.1.0 的 npm 包里这个文件没带"可执行"权限（644），
// 打进安装包后也一样，于是每次开终端都报 posix_spawnp failed，退回简化终端（老板 2026-11-24 的截图）。
// 这里在用之前把权限补上（文件是用户自己的，改得动；只改权限不改内容，不影响 Mac 版的签名）。返回补了几个
function fixHelper() {
  if (process.platform === 'win32') return 0;
  let root;
  try { root = path.dirname(require.resolve('node-pty/package.json')); } catch (_) { return 0; }
  let n = 0;
  for (const d of ['build/Release', 'build/Debug', `prebuilds/${process.platform}-${process.arch}`]) {
    for (const r of [root, root.replace('app.asar', 'app.asar.unpacked')]) {
      const f = path.join(r, d, 'spawn-helper');
      try { const st = fs.statSync(f); if ((st.mode & 0o111) !== 0o111) { fs.chmodSync(f, st.mode | 0o755); n++; } } catch (_) {}
    }
  }
  return n;
}

function makeBackend() {
  let pty;
  try { pty = require('node-pty'); } catch (_) { return null; }
  try { fixHelper(); } catch (_) {}
  return {
    v: 1,
    spawn(o) {
      const go = () => pty.spawn(o.file, o.args || [], { name: 'xterm-256color', cols: o.cols || 100, rows: o.rows || 24, cwd: o.cwd, env: o.env, useConpty: true });
      let p;
      // 没开起来：权限可能又被弄丢了（比如整个 Hola.app 被拷贝过），补一次再试；还不行就照旧报错，后台换成简化终端
      try { p = go(); } catch (e) { if (!fixHelper()) throw e; p = go(); }
      return {
        onData: (cb) => p.onData(cb),
        onExit: (cb) => p.onExit(({ exitCode }) => cb(exitCode)),
        write: (d) => p.write(d),
        resize: (c, r) => p.resize(c, r),
        kill: () => { try { p.kill(); } catch (_) {} },
      };
    },
  };
}

module.exports = { makeBackend, fixHelper };
