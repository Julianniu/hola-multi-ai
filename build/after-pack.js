// 打包后的处理（electron-builder 的 afterPack）：Mac 版做一个免费的"临时签名"（ad-hoc）。
// 不买证书也必须做：Apple 芯片的 Mac 拒绝运行完全没签名的程序；做了之后用户第一次打开时右键 → 打开即可。
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  // 自带的飞书 / 钉钉命令行（Resources/office-cli）：不让程序往自己所在的文件夹里新建文件。
  // dws 第一次运行会往自己旁边写运行时文件（.dylib、skt.bin…），写进 Hola.app 里会破坏下面这个签名的封条；
  // 建不了时它改写到 ~/Library/Caches/dws（实测过）。用 ACL 而不是把文件夹设成只读：只读的文件夹上 `xattr -cr` 会报 Permission denied，
  // 用户第一次打开前正要跑这条命令；ACL 只拦"新建"，清隔离标记、删除、替换都不受影响
  for (const d of [['dws', 'vendor'], ['lark', 'bin']]) {
    const dir = path.join(appPath, 'Contents', 'Resources', 'office-cli', ...d);
    if (fs.existsSync(dir)) execFileSync('chmod', ['+a', 'everyone deny add_file,add_subdirectory', dir], { stdio: 'inherit' });
  }
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
};
