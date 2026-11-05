// Hola · 网页服务的入口。5.0 起拆成 lib/server/ 下的几个模块（TypeScript，Node 直接跑），这里只是转一下：
// server.js 一直 require 的是这个文件，老版本的桌面外壳也只认 server.js，所以留着它
'use strict';
module.exports = require('./server/index.ts');
