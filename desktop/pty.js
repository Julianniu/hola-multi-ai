// 桌面版外壳 6.0 起：编程模式的"完整终端"。用的是 node-pty（微软出的，VS Code 的终端也是它，MIT），
// 能跑 vim、交互式安装程序这类占满整个窗口的程序。它是要编译的组件，所以放在外壳（安装包）里，不放进程序更新包：
// 程序本身照旧零依赖；没装新安装包的用户，编程模式用简化终端
'use strict';

function makeBackend() {
  let pty;
  try { pty = require('node-pty'); } catch (_) { return null; }
  return {
    v: 1,
    spawn(o) {
      const p = pty.spawn(o.file, o.args || [], { name: 'xterm-256color', cols: o.cols || 100, rows: o.rows || 24, cwd: o.cwd, env: o.env, useConpty: true });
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

module.exports = { makeBackend };
