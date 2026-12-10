// 打包后的处理（electron-builder 的 afterPack）：Mac 版做一个免费的"临时签名"（ad-hoc）。
// 不买证书也必须做：Apple 芯片的 Mac 拒绝运行完全没签名的程序；做了之后用户第一次打开时右键 → 打开即可。
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Arch } = require('builder-util');
const { verifyNativeBundle } = require('./check-native');

exports.default = async function afterPack(context) {
  const arch = Arch[context.arch];
  if (context.electronPlatformName === 'win32') {
    verifyNativeBundle(path.join(context.appOutDir,'resources'), 'win32', arch, path.join(context.appOutDir,context.packager.appInfo.productFilename + '.exe'));
    return;
  }
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  verifyNativeBundle(path.join(appPath,'Contents','Resources'), 'darwin', arch, path.join(appPath,'Contents','MacOS',context.packager.appInfo.productFilename));
  // 自带的飞书 / 钉钉命令行（Resources/office-cli）：不让程序往自己所在的文件夹里新建文件。
  // dws 第一次运行会往自己旁边写运行时文件（.dylib、skt.bin…），写进 Hola.app 里会破坏下面这个签名的封条；
  // 建不了时它改写到 ~/Library/Caches/dws（实测过）。用 ACL 而不是把文件夹设成只读：只读的文件夹上 `xattr -cr` 会报 Permission denied，
  // 用户第一次打开前正要跑这条命令；ACL 只拦"新建"，清隔离标记、删除、替换都不受影响
  for (const d of [['dws', 'vendor'], ['lark', 'bin']]) {
    const dir = path.join(appPath, 'Contents', 'Resources', 'office-cli', ...d);
    if (fs.existsSync(dir)) execFileSync('chmod', ['+a', 'everyone deny add_file,add_subdirectory', dir], { stdio: 'inherit' });
  }
  // node-pty 的 spawn-helper：npm 包里没带可执行权限，不补的话装好后完整终端开不起来（posix_spawnp failed）。签名之前补上
  const ptyDir = path.join(appPath, 'Contents', 'Resources', 'app', 'node_modules', 'node-pty');
  for (const d of ['prebuilds/darwin-arm64', 'prebuilds/darwin-x64', 'build/Release']) {
    const f = path.join(ptyDir, d, 'spawn-helper');
    if (fs.existsSync(f)) fs.chmodSync(f, 0o755);
  }
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
};
