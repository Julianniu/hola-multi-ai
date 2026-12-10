'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyNativeBundle } = require('../build/check-native');
const pins = require('../build/office-cli.json');

test('macOS checks each packaged binary using the input-first Apple lipo syntax', (t) => {
  const resources = fs.mkdtempSync(path.join(os.tmpdir(), 'Hola resources '));
  t.after(() => fs.rmSync(resources, { recursive: true, force: true }));
  const cli = path.join(resources, 'office-cli');
  const assets = path.join(cli, 'dws', 'assets');
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(path.join(cli, 'versions.json'), JSON.stringify({ dws: pins.dws.version, lark: pins.lark.version }));
  fs.writeFileSync(path.join(assets, 'dws-skills.zip'), 'fixture');
  const pty = path.join(resources, 'app', 'node_modules', 'node-pty', 'prebuilds', 'darwin-arm64');
  const appExe = path.join(resources, 'MacOS', 'Hola');
  const checked = [];
  t.mock.method(childProcess, 'execFileSync', (command, args) => {
    assert.equal(command, 'lipo');
    assert.deepEqual(args.slice(1), ['-verify_arch', 'arm64']);
    checked.push(args[0]);
  });
  verifyNativeBundle(resources, 'darwin', 'arm64', appExe);
  assert.deepEqual(checked, [
    appExe, path.join(cli, 'dws', 'vendor', 'dws'), path.join(cli, 'lark', 'bin', 'lark-cli'),
    path.join(pty, 'pty.node'), path.join(pty, 'spawn-helper'),
  ]);
});
