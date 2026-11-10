// Hola · 打安装包之前：把飞书 lark-cli 和钉钉 dws 的程序下载好，放到 build/office-cli/<平台>-<架构>/，安装包会带上它们。
// 为什么：用户在线装这两个工具很慢——dws 的 npm 包 140 MB（7 个系统的程序全在里面，只用得上一个），
// lark-cli 安装时先去 GitHub 下载、最多等 120 秒才换国内镜像，而且两个都要求电脑上先装 Node.js。自带之后装完 Hola 就能用。
//
// 用法：node tools/fetch-office-cli.js [--platform darwin|win32] [--arch arm64,x64]
//   不写参数 = 当前系统；Mac 上默认两种芯片都下载（安装包本来就打两个）。
// 版本和 npm 包的指纹钉在 build/office-cli.json 里；要升级就改那个文件（npm view <包名> version dist.integrity）。
// 每一步都核对：npm 包对 office-cli.json 里的 sha512，程序压缩包对官方包里 checksums.txt 的 sha256，对不上就停。
// 放好的目录结构和 npm 包里一样（lark/bin/lark-cli、dws/vendor/dws、dws/assets/dws-skills.zip），lib/office-cli.js 的 locate() 直接认。
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PIN_FILE = path.join(ROOT, 'build', 'office-cli.json');
const OUT = path.join(ROOT, 'build', 'office-cli');
const REGISTRIES = ['https://registry.npmmirror.com', 'https://registry.npmjs.org'];
const GO_OS = { darwin: 'darwin', win32: 'windows', linux: 'linux' };
const GO_ARCH = { x64: 'amd64', arm64: 'arm64' };

function arg(name) { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : ''; }
const sha = (algo, buf, enc) => crypto.createHash(algo).update(buf).digest(enc);

async function download(url) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}
// 依次试几个地址，第一个内容核对得上的就用
async function firstGood(urls, check, what) {
  let last;
  for (const url of urls) {
    try {
      const buf = await download(url);
      check(buf);
      console.log(`  ${what}: ${(buf.length / 1048576).toFixed(1)} MB  <- ${new URL(url).host}`);
      return buf;
    } catch (e) { last = e; console.log(`  ${what}: ${new URL(url).host} 没成功（${e.message}）`); }
  }
  throw last;
}
function npmTarball(pin) {
  const base = pin.pkg.split('/').pop();
  const urls = REGISTRIES.map((r) => `${r}/${pin.pkg}/-/${base}-${pin.version}.tgz`);
  const [algo, want] = [pin.integrity.slice(0, pin.integrity.indexOf('-')), pin.integrity.slice(pin.integrity.indexOf('-') + 1)];
  return firstGood(urls, (buf) => { if (sha(algo, buf, 'base64') !== want) throw new Error('npm 包的指纹和 office-cli.json 里的对不上'); }, `${pin.pkg}@${pin.version}`);
}
// 系统自带的 tar（Mac 和 Windows 10 以上都是 bsdtar）.tar.gz 和 .zip 都能解
function unpack(file, dir) { fs.mkdirSync(dir, { recursive: true }); execFileSync('tar', ['-xf', file, '-C', dir], { stdio: 'ignore' }); }
function unpackBuf(buf, name, dir) { const f = path.join(dir, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, buf); const to = f + '.d'; unpack(f, to); return to; }
function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const f = findFile(p, name); if (f) return f; } else if (e.isFile() && e.name === name) return p;
  }
  return '';
}
function checksumOf(text, name) {
  for (const line of text.split(/\r?\n/)) { const m = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i); if (m && path.basename(m[2]) === name) return m[1].toLowerCase(); }
  throw new Error(`官方的 checksums.txt 里没有 ${name}`);
}
// 文件夹里所有文件的相对路径（不算 versions.json 自己），排好序
function listFiles(dir) {
  const out = [];
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else if (r !== 'versions.json') out.push(r); } };
  walk(dir, '');
  return out.sort();
}
function put(src, dest, exe) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); if (exe) fs.chmodSync(dest, 0o755); }
function copyNotices(fromDirs, toDir) {
  for (const d of fromDirs) for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isFile() && /^(LICEN[CS]E|NOTICE)(\.|$)/i.test(e.name)) put(path.join(d, e.name), path.join(toDir, e.name));
}

async function main() {
  const pins = JSON.parse(fs.readFileSync(PIN_FILE, 'utf8'));
  const platform = arg('platform') || process.platform;
  const arches = (arg('arch') || (platform === 'darwin' ? 'arm64,x64' : process.arch)).split(',').map((s) => s.trim()).filter(Boolean);
  const goos = GO_OS[platform];
  if (!goos || arches.some((a) => !GO_ARCH[a])) throw new Error(`不认识的系统或芯片：${platform} ${arches.join(',')}`);
  const exe = platform === 'win32' ? '.exe' : '', zip = platform === 'win32' ? '.zip' : '.tar.gz';
  // 文件夹必须和刚下载完时一模一样才算数：dws 一运行就会往自己旁边写运行时文件（.dylib、skt.bin…），那些不能进安装包。
  // 所以别在 build/office-cli 里直接运行这两个程序；万一运行过，这里发现多了文件就重新下载
  const todo = arches.filter((a) => {
    const d = path.join(OUT, `${platform}-${a}`);
    try { const v = JSON.parse(fs.readFileSync(path.join(d, 'versions.json'), 'utf8')); return !(v.lark === pins.lark.version && v.dws === pins.dws.version && JSON.stringify(v.files) === JSON.stringify(listFiles(d))); } catch (_) { return true; }
  });
  if (!todo.length) { console.log(`已经是 lark-cli ${pins.lark.version} / dws ${pins.dws.version}：${arches.map((a) => `${platform}-${a}`).join('、')}`); return; }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-office-cli-'));
  try {
    console.log('下载官方 npm 包…');
    const larkPkg = path.join(unpackBuf(await npmTarball(pins.lark), 'lark.tgz', tmp), 'package');
    const dwsPkg = path.join(unpackBuf(await npmTarball(pins.dws), 'dws.tgz', tmp), 'package');
    const larkSums = fs.readFileSync(path.join(larkPkg, 'checksums.txt'), 'utf8');
    const dwsSums = fs.readFileSync(path.join(dwsPkg, 'assets', 'checksums.txt'), 'utf8');

    for (const a of todo) {
      const dir = path.join(OUT, `${platform}-${a}`), goarch = GO_ARCH[a];
      console.log(`${platform}-${a}：`);
      fs.rmSync(dir, { recursive: true, force: true });

      // 飞书：npm 包里只有校验码，程序在镜像 / GitHub 上
      const larkName = `lark-cli-${pins.lark.version}-${goos}-${goarch}${zip}`, larkSum = checksumOf(larkSums, larkName);
      const larkBuf = await firstGood(
        [`https://registry.npmmirror.com/-/binary/lark-cli/v${pins.lark.version}/${larkName}`, `https://github.com/larksuite/cli/releases/download/v${pins.lark.version}/${larkName}`],
        (buf) => { if (sha('sha256', buf, 'hex') !== larkSum) throw new Error('校验码对不上'); }, larkName);
      const larkDir = unpackBuf(larkBuf, `${a}-${larkName}`, tmp);
      const larkBin = findFile(larkDir, 'lark-cli' + exe);
      if (!larkBin) throw new Error(`${larkName} 里没找到 lark-cli${exe}`);
      put(larkBin, path.join(dir, 'lark', 'bin', 'lark-cli' + exe), true);
      copyNotices([larkPkg, path.dirname(larkBin)], path.join(dir, 'lark'));

      // 钉钉：各系统的程序都在 npm 包里，取这一个
      const dwsName = `dws-${goos}-${goarch}${zip}`, dwsFile = path.join(dwsPkg, 'assets', dwsName);
      if (sha('sha256', fs.readFileSync(dwsFile), 'hex') !== checksumOf(dwsSums, dwsName)) throw new Error(`${dwsName} 校验码对不上`);
      const dwsDir = path.join(tmp, `${a}-dws.d`);
      unpack(dwsFile, dwsDir);
      const dwsBin = findFile(dwsDir, 'dws' + exe);
      if (!dwsBin) throw new Error(`${dwsName} 里没找到 dws${exe}`);
      put(dwsBin, path.join(dir, 'dws', 'vendor', 'dws' + exe), true);
      put(path.join(dwsPkg, 'assets', 'dws-skills.zip'), path.join(dir, 'dws', 'assets', 'dws-skills.zip'));
      copyNotices([dwsPkg, path.dirname(dwsBin)], path.join(dir, 'dws'));
      console.log(`  ${dwsName}: 校验通过`);

      fs.writeFileSync(path.join(dir, 'versions.json'), JSON.stringify({ lark: pins.lark.version, dws: pins.dws.version, files: listFiles(dir) }));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(`好了：${todo.map((a) => path.join('build', 'office-cli', `${platform}-${a}`)).join('、')}`);
}

main().catch((e) => { console.error('没成功：' + (e && e.message || e)); process.exit(1); });
