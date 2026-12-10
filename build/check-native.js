// Check the copied resources, before signing or creating DMG/NSIS artifacts.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const pins = require('./office-cli.json');

function verifyWindowsX64(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const dos = Buffer.alloc(64), pe = Buffer.alloc(6);
    if (fs.readSync(fd, dos, 0, dos.length, 0) !== 64 || dos.readUInt16LE() !== 0x5a4d ||
        fs.readSync(fd, pe, 0, pe.length, dos.readUInt32LE(60)) !== 6 ||
        pe.readUInt32LE() !== 0x4550 || pe.readUInt16LE(4) !== 0x8664) {
      throw new Error('Expected a Windows x64 executable or DLL: ' + file);
    }
  } finally { fs.closeSync(fd); }
}

function verifyNativeBundle(resources, platform, arch, appExe) {
  const cli = path.join(resources, 'office-cli');
  const versions = JSON.parse(fs.readFileSync(path.join(cli,'versions.json'), 'utf8'));
  for (const id of ['dws','lark']) if (versions[id] !== pins[id].version) throw new Error('Unexpected bundled ' + id + ' version');
  if (!fs.statSync(path.join(cli,'dws','assets','dws-skills.zip')).size) throw new Error('Empty DWS skills archive');
  const suffix = platform === 'win32' ? '.exe' : '';
  const bins = [appExe, path.join(cli,'dws','vendor','dws' + suffix), path.join(cli,'lark','bin','lark-cli' + suffix)];
  const pty = path.join(resources, 'app','node_modules','node-pty','prebuilds',platform + '-' + arch);
  if (platform === 'win32' && arch === 'x64') {
    for (const name of ['pty.node','conpty.node','conpty_console_list.node','conpty/OpenConsole.exe','conpty/conpty.dll'])
      bins.push(path.join(pty, name));
    for (const file of bins) verifyWindowsX64(file);
  } else if (platform === 'darwin') {
    bins.push(path.join(pty,'pty.node'),path.join(pty,'spawn-helper'));
    // Apple's lipo reads everything following -verify_arch as architecture names.
    for (const file of bins) childProcess.execFileSync('lipo', [file, '-verify_arch', arch]);
  } else {
    throw new Error('Unsupported native bundle ' + platform + '-' + arch);
  }
}
module.exports = { verifyWindowsX64, verifyNativeBundle };
