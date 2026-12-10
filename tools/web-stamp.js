// 新页面（web/）打包完记一个"指纹"：源文件、打包配置、依赖版本一起算。
// tests/static.test.js 会重算一遍对比：改了 web/ 里的东西却忘了 npm run build:web，测试就会失败（发布前能拦下来）
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const DEPS = ['react', 'react-dom', 'vite', '@vitejs/plugin-react', 'monaco-editor', '@xterm/xterm', '@xterm/addon-fit', '@xyflow/react', 'zustand'];

function webHash() {
  const h = crypto.createHash('sha256');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) { const r = d + '/' + e.name; if (e.isDirectory()) walk(r); else files.push(r); } };
  walk('web');
  files.push('public/memory-panel.js'); // Shared by the classic client and the compiled chat UI.
  for (const f of files.sort()) h.update(f + '\0' + fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n') + '\0');
  const pkg = require(path.join(ROOT, 'package.json'));
  for (const d of DEPS) h.update(d + '@' + ((pkg.devDependencies || {})[d] || '') + '\0');
  return h.digest('hex');
}

if (require.main === module) {
  fs.writeFileSync(path.join(ROOT, 'public', 'web', 'build.json'), JSON.stringify({ source: webHash() }) + '\n');
  console.log('web stamp written');
}
module.exports = { webHash };
