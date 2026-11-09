// 电脑上已装的技能和 MCP 直接导进 Hola（2026-11-09，种子用户问："已装的 skill 和 MCP 能直接导进 Hola 吗""有些 skill 带脚本文件和工具"）。
// 用一个假的"家目录"（HOLA_SCAN_HOME）：Claude Code 的技能带脚本，Codex 的技能是合集、带 .system，Codex 的 MCP 在 config.toml 里。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const getJson = async (h, p) => (await fetch(h.base + p)).json();
const put = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

describe('从本机导入技能和 MCP', () => {
  let h, home;
  before(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-scan-'));
    // Claude Code：一个带脚本和子文件夹的技能，开头还有别的字段（要原样留着）
    put(path.join(home, '.claude', 'skills', 'pdf-tools', 'SKILL.md'), '---\nname: pdf-tools\ndescription: 拆分合并 PDF\nallowed-tools: Bash\n---\n\n运行 scripts/split.py\n');
    put(path.join(home, '.claude', 'skills', 'pdf-tools', 'scripts', 'split.py'), 'print("split")\n');
    put(path.join(home, '.claude', 'skills', 'pdf-tools', 'reference.md'), '# 参考\n');
    put(path.join(home, '.claude', 'skills', 'pdf-tools', 'node_modules', 'junk.js'), 'x');
    put(path.join(home, '.claude', 'skills', 'pdf-tools', '.cache', 'junk'), 'x');
    // Codex：合集文件夹（往下一层才是技能）、系统自带的 .system 不列
    put(path.join(home, '.codex', 'skills', 'team', 'weekly-report', 'SKILL.md'), '---\nname: 周报\ndescription: 写周报\n---\n\n按模板写\n');
    put(path.join(home, '.codex', 'skills', '.system', 'imagegen', 'SKILL.md'), '---\nname: imagegen\ndescription: x\n---\n\nx\n');
    // Codex 的 MCP：一个本机命令、一个网址、一个关掉的、一个 Codex 桌面版自带的
    put(path.join(home, '.codex', 'config.toml'), [
      'model = "gpt-6"', '', '[mcp_servers.files]', 'command = "npx"', 'args = [', '  "-y",  # 注释', "  '@x/files-mcp',", ']',
      'env = { FILES_TOKEN = "tok-12345678" }', '', '[mcp_servers."web search"]', 'url = "https://example.com/mcp"', 'http_headers = { "X-Key" = "hk-87654321" }',
      '', '[mcp_servers.old]', 'command = "x"', 'enabled = false', '',
      '[mcp_servers.node_repl]', "command = 'C:\\Users\\a\\AppData\\Local\\OpenAI\\Codex\\runtimes\\cua\\bin\\node_repl.exe'", '',
    ].join('\n'));
    h = await startHola({ env: { HOLA_SCAN_HOME: home } });
  });
  after(async () => { await h.stop(); fs.rmSync(home, { recursive: true, force: true }); });

  it('列出电脑上已装的技能：带的文件数、合集往下找、.system 不列', async () => {
    const j = await getJson(h, '/api/skills/local');
    const names = j.items.map((x) => `${x.from}:${x.name}`).sort();
    assert.deepEqual(names, ['Claude Code:pdf-tools', 'Codex:周报']);
    const pdf = j.items.find((x) => x.name === 'pdf-tools');
    assert.equal(pdf.files, 2, '脚本 + 参考文件；node_modules、点开头的不算');
    assert.equal(pdf.have, false);
  });

  it('勾选导入：整个文件夹连脚本一起进技能库，SKILL.md 原样保留，再导入同名的会换成新的一份', async () => {
    const j = await getJson(h, '/api/skills/local');
    const pdf = j.items.find((x) => x.name === 'pdf-tools');
    const r = await h.post('skills/import-dir', { dirs: [pdf.dir], from: 'Claude Code' });
    assert.equal(r.imported.length, 1, JSON.stringify(r));
    const id = r.imported[0].id;
    const dir = path.join(h.dataDir, 'skills', id);
    assert.equal(fs.readFileSync(path.join(dir, 'scripts', 'split.py'), 'utf8'), 'print("split")\n');
    assert.ok(fs.existsSync(path.join(dir, 'reference.md')));
    assert.ok(!fs.existsSync(path.join(dir, 'node_modules')) && !fs.existsSync(path.join(dir, '.cache')));
    assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /allowed-tools: Bash/);
    const init = await getJson(h, '/api/skills/local');
    assert.equal(init.items.find((x) => x.name === 'pdf-tools').have, true, '已在技能库');

    // 原文件夹里删掉参考文件、改了做法，再导入：旧的附带文件清掉，不会多出第二个技能
    fs.rmSync(path.join(pdf.dir, 'reference.md'));
    put(path.join(pdf.dir, 'SKILL.md'), '---\nname: pdf-tools\ndescription: 拆分合并 PDF（新）\n---\n\n运行 scripts/split.py --fast\n');
    const r2 = await h.post('skills/import-dir', { dirs: [pdf.dir], from: 'Claude Code' });
    assert.equal(r2.imported[0].id, id);
    assert.ok(!fs.existsSync(path.join(dir, 'reference.md')));
    assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /--fast/);
  });

  it('选一个装着好几个技能的文件夹也行；没有 SKILL.md、Hola 自己的数据文件夹、不存在的路径都说清楚', async () => {
    const r = await h.post('skills/import-dir', { dirs: [path.join(home, '.codex', 'skills')] });
    assert.deepEqual(r.imported.map((x) => x.name), ['周报'], '.system 跳过');
    const empty = path.join(home, 'empty');
    fs.mkdirSync(empty);
    const bad = await h.post('skills/import-dir', { dirs: [empty, h.dataDir, path.join(home, 'nope'), 'relative/path'] });
    assert.equal(bad.imported.length, 0);
    assert.equal(bad.failed.length, 4);
    assert.match(bad.failed[0].error, /没找到 SKILL\.md/);
    assert.match(bad.failed[1].error, /Hola 自己的数据/);
    // 技能列表里看得到来源
    const list = (await getJson(h, '/api/skills/local')).items;
    assert.ok(list.every((x) => x.have));
  });

  it('MCP 导入也读 Codex 的 config.toml：关掉的、Codex 自带的不列，钥匙不发给页面，导入时取原值', async () => {
    const j = await getJson(h, '/api/mcp/import');
    const codex = j.servers.filter((s) => s.from === 'Codex');
    assert.deepEqual(codex.map((s) => s.name).sort(), ['files', 'web search']);
    const text = JSON.stringify(j);
    assert.ok(!text.includes('tok-12345678') && !text.includes('hk-87654321'), '钥匙没发给页面');
    const files = codex.find((s) => s.name === 'files');
    assert.deepEqual(files.args, ['-y', '@x/files-mcp']);
    const r = await h.post('mcp/import', { names: ['files', 'web search'] });
    assert.equal(r.added, 2);
    const saved = JSON.parse(fs.readFileSync(path.join(h.dataDir, 'mcp.json'), 'utf8')).servers;
    assert.equal(saved.find((s) => s.name === 'files').env.FILES_TOKEN, 'tok-12345678');
    const web = saved.find((s) => s.name === 'web search');
    assert.equal(web.url, 'https://example.com/mcp');
    assert.equal(web.headers['X-Key'], 'hk-87654321');
  });
});
