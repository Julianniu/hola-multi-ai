// 5.1 飞书桥和主动提醒：用假的飞书命令行（tests/fixtures/fake-lark.js）走一遍老板的路：
// 填钥匙 / 扫码建机器人 → 配对绑定 → 飞书里说话 = 飞书助手里说话（5.7.2 起；以前是主脑私聊）→ 回复、开工卡、拍板、提醒发回飞书；别人发的不理；密钥不上命令行
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = path.join(__dirname, 'fixtures', 'fake-lark.js');
const HELPER = { autoMemory: false, memberPrefs: { codex: { role: 'helper' } } };
async function until(fn, ms = 20000, what = '') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(60); }
}
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

describe('飞书桥（5.1）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  let n = 0;
  async function start(settings = HELPER, config, env = {}) {
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-lark-'));
    const h = await startHola({ settings, ...(config ? { config } : {}), env: { HOLA_LARK_CLI: FAKE, HOLA_FAKE_LARK_DIR: fake, HOLA_FEISHU_SETTLE_MS: '100', HOLA_FEISHU_RETRY_MS: '300', ...env } });
    hs.push(h);
    const say = (from, text, extra = {}) => fs.appendFileSync(path.join(fake, 'inbox.ndjson'), JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_in' + (++n), chat_type: 'p2p', message_type: 'text', sender_type: 'user', sender_id: from, content: text, ...extra }) + '\n');
    const out = () => lines(path.join(fake, 'outbox.ndjson'));
    const fsState = async () => (await fetch(h.base + '/api/feishu')).json();
    // 飞书助手（5.7.2）：老板在飞书里说的话放这里；5.8.1 起机器人连上就建
    const box = () => until(async () => (await t2(h)).feishu, 20000, '飞书助手建好了');
    return { h, fake, say, out, fsState, box };
  }
  const t2 = async (h) => (await h.post('hub')).assist || {};
  // 填钥匙 → 连上 → 配对
  async function linked(settings, config, env) {
    const t = await start(settings, config, env);
    const r = await t.h.post('feishu/keys', { appId: 'cli_test1234', secret: 'S3cretValue' });
    assert.equal(r.status, 200, JSON.stringify(r));
    const s = await until(async () => { const s = await t.fsState(); return s.listen.ready && s; }, 10000, '连上飞书');
    t.say('ou_boss', '绑定 ' + s.pair);
    await until(async () => (await t.fsState()).bound, 10000, '绑定');
    return t;
  }

  it('填钥匙：密钥只从标准输入交给命令行；配对码不对不绑定，对了才绑定；别人发的消息不理', async () => {
    const t = await start();
    let s = await t.fsState();
    assert.equal(s.installed, true);
    assert.equal(s.app, null);
    assert.equal((await t.h.post('feishu/keys', { appId: 'not-an-id', secret: 'x' })).status, 400, 'App ID 格式不对先拦下');
    const bad = await t.h.post('feishu/keys', { appId: 'cli_test1234', secret: 'wrong' });
    assert.equal(bad.status, 400);
    assert.match(bad.error, /invalid/);
    assert.equal((await t.h.post('feishu/keys', { appId: 'cli_test1234', secret: 'S3cretValue' })).status, 200);
    s = await until(async () => { const s = await t.fsState(); return s.listen.ready && s; }, 10000, '连上');
    assert.equal(s.app.appId, 'cli_test1234');
    assert.equal(s.on, true);
    assert.equal(s.bound, false);
    assert.match(s.pair, /^\d{6}$/);
    assert.ok(!fs.readFileSync(path.join(t.fake, 'args.log'), 'utf8').includes('S3cretValue'), '密钥没出现在命令行参数里');
    assert.ok(!fs.readdirSync(t.h.dataDir).some((f) => fs.statSync(path.join(t.h.dataDir, f)).isFile() && fs.readFileSync(path.join(t.h.dataDir, f), 'utf8').includes('S3cretValue')), 'HolaBot 数据文件夹里也没存密钥');

    const wrong = s.pair === '111111' ? '222222' : '111111';
    t.say('ou_boss', '绑定 ' + wrong);
    await sleep(600);
    assert.equal((await t.fsState()).bound, false, '配对码不对');
    t.say('ou_boss', '绑定 ' + s.pair);
    await until(async () => (await t.fsState()).bound, 10000, '绑定');
    await until(() => t.out().some((m) => m.to === 'ou_boss' && /绑定好了/.test(m.text)), 5000, '绑定回话');

    const { hub } = await t.h.post('hub');
    const hub2 = await t.box();
    const bossN = async () => (await t.h.conv(hub)).messages.filter((m) => m.from === 'boss').length + (await t.h.conv(hub2)).messages.filter((m) => m.from === 'boss').length;
    const before = await bossN();
    t.say('ou_stranger', '你好，帮我做点事');
    await sleep(800);
    assert.equal(await bossN(), before, '不是老板发的，不进主脑私聊也不进飞书助手');
    assert.ok(!t.out().some((m) => m.to === 'ou_stranger'), '也不回别人');
  });

  it('5.7.3 飞书群里 @机器人：老板 @它和私聊一样、回复发在群里；别人 @它默认不理，放开的群里只回答问题（不带老板的东西），要老板处理的记一笔并私聊告诉老板', async () => {
    const t = await linked();
    const box = await t.box();
    const AT = [{ id: 'ou_bot', key: '@_user_1', name: 'Hola助手' }];
    const grp = (id, from, text, extra = {}) => t.say(from, text, { message_id: id, chat_type: 'group', chat_id: 'oc_prod', mentions: AT, ...extra });
    const replies = () => lines(path.join(t.fake, 'replies.ndjson'));
    const msgs = async () => (await t.h.conv(box)).messages;
    const bossN = async () => (await msgs()).filter((m) => m.from === 'boss').length;

    // 群里没 @它：不理，但设置里记下了这个群（默认只听老板的）
    grp('om_g0', 'ou_boss', '大家下午三点开会', { mentions: [] });
    const g0 = await until(async () => ((await t.fsState()).groups.groups || []).find((g) => g.id === 'oc_prod'), 10000, '群记下来了');
    assert.equal(g0.name, '产品群');
    assert.equal(g0.open, false);
    assert.equal((await t.fsState()).groups.atAll, false, '"@所有人"默认不算叫它');
    // 别人 @它：默认不理
    grp('om_g1', 'ou_zhang', '@_user_1 预算怎么定？');
    await sleep(900);
    assert.equal(replies().length, 0, '没放开的群里，别人 @它不回');
    assert.equal(await bossN(), 0, '没 @它的、别人说的，都不算老板的话');

    // 老板 @它：和私聊一样进飞书助手，回复以机器人的身份回在群里那条消息下面，不再私聊发一遍
    grp('om_g2', 'ou_boss', '@_user_1 新品耳机怎么推广');
    const r1 = await until(() => replies().find((x) => x.to === 'om_g2'), 20000, '回在群里');
    assert.equal(r1.as, 'bot');
    assert.ok(r1.text.trim().length > 5);
    const bm = (await msgs()).find((m) => m.from === 'boss');
    assert.equal(bm.text, '新品耳机怎么推广', '去掉了 @ 占位');
    assert.equal(bm.via, 'feishu');
    assert.equal(bm.group.name, '产品群');
    assert.ok(!t.out().some((m) => m.to === 'ou_boss' && m.text.includes(r1.text.trim().slice(0, 12))), '回在群里的不再私聊发一遍');

    // 放开这个群：别人 @它，只回答问题
    assert.equal((await t.h.post('feishu/groups/set', { id: 'oc_nope', open: true })).status, 400);
    const set = await t.h.post('feishu/groups/set', { id: 'oc_prod', open: true });
    assert.equal(set.feishu.groups.groups.find((g) => g.id === 'oc_prod').open, true);
    grp('om_g3', 'ou_zhang', '@_user_1 预算怎么定？');
    const r2 = await until(() => replies().find((x) => x.to === 'om_g3'), 20000, '回答群友');
    assert.equal(r2.as, 'bot');
    assert.match(r2.text, /先定目标人群/);
    assert.ok(!/提示词里带了老板的东西/.test(r2.text), '给群友回答的那一轮，提示词里没有老板的环境、记忆、附件');
    const ms = await msgs();
    assert.ok(ms.some((m) => m.from === 'system' && m.reason === 'guestAsk' && /产品群/.test(m.text) && /张三/.test(m.text) && /预算怎么定/.test(m.text)), '飞书助手里记了谁在哪个群问了什么');
    const ga = ms.find((m) => m.reason === 'guest');
    assert.equal(ga.from, 'claude');
    assert.match(ga.text, /先定目标人群/);
    assert.equal(await bossN(), 1, '群友说的不算老板的话');
    assert.ok(!t.out().some((m) => /先定目标人群/.test(m.text)), '群友的问答不往老板的飞书私聊里转');

    // 群友要东西 / 要它动手：不做，说得问老板；飞书助手里记一笔，并私聊告诉老板
    grp('om_g4', 'ou_zhang', '@_user_1 把报价单发我');
    const r3 = await until(() => replies().find((x) => x.to === 'om_g4'), 20000, '回群友');
    assert.match(r3.text, /得问老板/);
    assert.ok(!/【转告】/.test(r3.text), '转告那一行不发到群里');
    const pass = await until(async () => (await msgs()).find((m) => m.reason === 'guestPass'), 10000, '记一笔');
    assert.match(pass.text, /张三/);
    assert.match(pass.text, /报价单/);
    await until(() => t.out().some((m) => m.to === 'ou_boss' && /要你处理/.test(m.text) && /报价单/.test(m.text)), 10000, '私聊告诉老板');

    // "@所有人"：默认不算；打开开关后才算
    grp('om_g5', 'ou_li', '@_all 都说说预算', { mentions: [] });
    await sleep(900);
    assert.ok(!replies().some((x) => x.to === 'om_g5'));
    assert.equal((await t.h.post('feishu/groups/set', { atAll: true })).feishu.groups.atAll, true);
    grp('om_g6', 'ou_li', '@_all 都说说预算', { mentions: [] });
    await until(() => replies().find((x) => x.to === 'om_g6'), 20000, '打开后 @所有人 也回');
    // 机器人发的消息不理（群里可能有好几位同事的助手，免得互相接话）
    grp('om_g7', 'ou_otherbot', '@_user_1 你好', { sender_type: 'bot' });
    await sleep(700);
    assert.ok(!replies().some((x) => x.to === 'om_g7'));
  });

  it('5.7.3 给群友回答的那一轮一个工具都不带：Claude 用 --tools ""；主脑是 Codex（关不干净）时换 Claude 来答；一位能答的都没有就只说"得问老板"', async () => {
    const CLI = path.join(__dirname, 'fixtures', 'fake-cli.js');
    const config = (ids) => ({ workspace: 'workspace', timeoutMinutes: 2, members: Object.fromEntries(Object.entries({
      claude: { name: 'Claude', strengths: '写作', cmd: 'node', parser: 'claude-stream', args: [CLI, 'claude-stream', '-p', '--output-format', 'stream-json', '--verbose', '--dangerously-skip-permissions', '--allowedTools', 'Read,Write'] },
      codex: { name: 'Codex', strengths: '代码', cmd: 'node', parser: 'codex-json', args: [CLI, 'codex-json', 'exec', '--json', '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '-o', '{OUTFILE}', '-'] },
    }).filter(([id]) => ids.includes(id))) });
    const AT = [{ id: 'ou_bot', key: '@_user_1', name: 'Hola助手' }];
    const env = { CODEX_HOME: path.join(__dirname, 'fixtures', 'codex-home') };
    const go = async (ids) => {
      const t = await linked({ autoMemory: false, conclusionBy: 'codex', wick: { teamMcp: false } }, config(ids), env);
      const box = await t.box();
      t.say('ou_zhang', '@_user_1 预算怎么定？', { message_id: 'om_x0', chat_type: 'group', chat_id: 'oc_prod', mentions: AT });
      await until(async () => ((await t.fsState()).groups.groups || []).some((g) => g.id === 'oc_prod'), 10000, '群记下来了');
      await t.h.post('feishu/groups/set', { id: 'oc_prod', open: true });
      t.say('ou_zhang', '@_user_1 预算怎么定？', { message_id: 'om_x1', chat_type: 'group', chat_id: 'oc_prod', mentions: AT });
      const r = await until(() => lines(path.join(t.fake, 'replies.ndjson')).find((x) => x.to === 'om_x1'), 20000, '回群友');
      return { t, box, r, dir: path.join(t.h.workspace, box, '.hola') };
    };
    // 主脑是 Codex：换 Claude 来答，命令行上没有任何工具
    const a = await go(['claude', 'codex']);
    const ga = (await a.t.h.conv(a.box)).messages.find((m) => m.reason === 'guest');
    assert.equal(ga.from, 'claude', '主脑 Codex 关不干净工具，换成 Claude 答');
    assert.ok(!fs.existsSync(path.join(a.dir, 'args-codex-json.json')), 'Codex 这一轮没被叫起来');
    const args = JSON.parse(fs.readFileSync(path.join(a.dir, 'args-claude-stream.json'), 'utf8'));
    const i = args.indexOf('--tools');
    assert.ok(i >= 0 && args[i + 1] === '', '--tools "" = 一个内置工具都没有');
    assert.ok(args.includes('--strict-mcp-config'), '外部工具也不读');
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'default');
    for (const bad of ['--dangerously-skip-permissions', '--allowedTools', '--mcp-config']) assert.ok(!args.includes(bad), `不该带 ${bad}`);
    const prompt = fs.readFileSync(path.join(a.dir, 'prompt-claude-stream.txt'), 'utf8');
    assert.match(prompt, /私人 AI 助手/);
    assert.match(prompt, /预算怎么定/);
    assert.ok(!/【你所在的环境】|【对话记忆|工作文件夹|【团队成员】/.test(prompt), '提示词里没有老板的环境、记忆和聊天记录');
    // 只有 Codex：不答，只说得问老板，并记一笔
    const b = await go(['codex']);
    assert.match(b.r.text, /得问/);
    assert.ok(!fs.existsSync(path.join(b.dir, 'args-codex-json.json')), 'Codex 没被叫起来');
    await until(async () => (await b.t.h.conv(b.box)).messages.some((m) => m.reason === 'guestPass' && /没答/.test(m.text)), 10000, '记一笔');
  });

  it('5.7.4 在飞书里"回复"Hola 发来的某条消息 = 引用那一条；回复的是 Hola 不认识的消息就当普通的话', async () => {
    const t = await linked();
    const box = await t.box();
    const msgs = async () => (await t.h.conv(box)).messages;
    t.say('ou_boss', '新品耳机怎么推广');
    const a = await until(async () => (await msgs()).find((m) => m.reason === 'main' && m.status === 'done' && m.feishuMsg), 20000, '回复发到飞书并记下那边的编号');
    assert.match(a.feishuMsg, /^om_out/);
    t.say('ou_boss', '这个再展开说说', { reply_to: a.feishuMsg });
    const b = await until(async () => (await msgs()).find((m) => m.from === 'boss' && m.quote), 20000, '带引用的那句');
    assert.equal(b.text, '这个再展开说说');
    assert.equal(b.quote.id, a.id);
    assert.equal(b.via, 'feishu');
    t.say('ou_boss', '另外一件事', { reply_to: 'om_unknown' });
    const c = await until(async () => (await msgs()).find((m) => m.from === 'boss' && m.text === '另外一件事'), 20000, '普通的话');
    assert.equal(c.quote, undefined);
  });

  it('5.1.9 草稿在飞书里出带按钮的卡片：别人点不算；老板点"发送"就发出（只发一次），两边卡片都变成已发送；在电脑上丢掉的，飞书卡片也跟着变', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    fs.writeFileSync(path.join(dd, 'login'), '1');
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-lark-'));
    const h = await startHola({ settings: HELPER, env: { HOLA_LARK_CLI: FAKE, HOLA_FAKE_LARK_DIR: fake, HOLA_FEISHU_SETTLE_MS: '100', HOLA_FEISHU_RETRY_MS: '300', HOLA_DWS_CLI: path.join(__dirname, 'fixtures', 'fake-dws.js'), HOLA_FAKE_DWS_DIR: dd } });
    hs.push(h);
    const say = (text) => fs.appendFileSync(path.join(fake, 'inbox.ndjson'), JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_in' + (++n), chat_type: 'p2p', message_type: 'text', sender_type: 'user', sender_id: 'ou_boss', content: text }) + '\n');
    const click = (who, mid, value) => fs.appendFileSync(path.join(fake, 'cards.ndjson'), JSON.stringify({ type: 'card.action.trigger', event_id: 'ev' + (++n), operator_id: who, message_id: mid, action_tag: 'button', action_value: JSON.stringify(value) }) + '\n');
    await h.post('feishu/keys', { appId: 'cli_test1234', secret: 'S3cretValue' });
    const s = await until(async () => { const s = await (await fetch(h.base + '/api/feishu')).json(); return s.listen.ready && s.cards && s.cards.ready && s; }, 10000, '两条连接都连上');
    say('绑定 ' + s.pair);
    await until(async () => (await (await fetch(h.base + '/api/feishu')).json()).bound, 10000, '绑定');
    say('起草一下');
    const hub = await until(async () => (await t2(h)).feishu, 20000, '飞书助手建好了');
    const sentCards = await until(() => { const l = lines(path.join(fake, 'cardsout.ndjson')); return l.length && l; }, 20000, '飞书里的草稿卡片');
    const card = sentCards[0].card;
    assert.equal(sentCards[0].to, 'ou_boss');
    assert.match(card.header.title.content, /钉钉消息 · 需要你确认/);
    assert.ok(card.elements.some((e) => e.tag === 'div' && e.text.tag === 'plain_text' && /周三前出一版流程初稿/.test(e.text.content)), '卡片里是整封原文');
    const btns = card.elements.find((e) => e.tag === 'action').actions;
    assert.deepEqual(btns.map((b) => b.text.content), ['发送', '不发']);
    const sendV = btns[0].value;
    const m = await until(async () => { const x = (await h.conv(hub)).messages.find((y) => (y.cards || []).some((c) => c.type === 'draft')); return x && x.cards[0].feishuMsg && x; }, 15000, '卡片的编号');
    assert.equal(m.cards[0].feishuMsg, 'om_card1');
    // 别人点、点错的卡片：都不算
    click('ou_stranger', 'om_card1', sendV);
    click('ou_boss', 'om_card999', sendV);
    await sleep(800);
    assert.equal(lines(path.join(dd, 'sent.ndjson')).length, 0, '没发');
    // 老板本人点"发送"
    click('ou_boss', 'om_card1', sendV);
    await until(() => lines(path.join(dd, 'sent.ndjson')).length === 1, 20000, '发出去');
    assert.deepEqual(lines(path.join(dd, 'sent.ndjson'))[0], { as: 'user', group: 'cid_demo_group', text: '收到张总，这个我来牵头，周三前出一版流程初稿。' });
    const c1 = (await until(async () => { const x = (await h.conv(hub)).messages.find((y) => y.id === m.id).cards[0]; return x.status === 'sent' && x; }, 15000, '已发送'));
    assert.equal(c1.via, 'feishu');
    const p = await until(() => { const l = lines(path.join(fake, 'patches.ndjson')); return l.length && l; }, 15000, '飞书卡片改成已发送');
    assert.equal(p[0].path, '/open-apis/im/v1/messages/om_card1');
    assert.match(p[0].card.header.title.content, /已发送/);
    assert.ok(!p[0].card.elements.some((e) => e.tag === 'action'), '按钮收起来了');
    // 再点一次：不重发
    click('ou_boss', 'om_card1', sendV);
    await sleep(800);
    assert.equal(lines(path.join(dd, 'sent.ndjson')).length, 1);
    // 在电脑上丢掉另一张：飞书那张跟着变
    say('起草一下');
    await until(() => lines(path.join(fake, 'cardsout.ndjson')).length === 2, 20000, '第二张卡片');
    // 等 Hola 记下飞书那张卡的编号再丢（假飞书先写 cardsout、Hola 稍后才记编号，以前在这中间丢就改不到卡片，测试时好时坏）
    const m2 = await until(async () => { const x = (await h.conv(hub)).messages.filter((y) => (y.cards || []).some((c) => c.type === 'draft')).pop(); return x && x.cards[0].feishuMsg && x; }, 15000, '第二张卡片的编号');
    await h.post('card/act', { conv: hub, msg: m2.id, card: 0, act: 'discard' });
    await until(() => lines(path.join(fake, 'patches.ndjson')).some((x) => x.path.endsWith('om_card2') && /丢掉了/.test(x.card.header.title.content) && /在电脑上确认/.test(JSON.stringify(x.card))), 15000, '飞书卡片跟着变');
    // 回复也挂了"发到飞书"的标记
    assert.ok((await h.conv(hub)).messages.find((x) => x.id === m.id).toFeishu);
  });

  it('飞书里说话 = 飞书助手里说话（不进主脑私聊）：标"来自飞书"、点个收到、回复发回飞书；电脑上问的、不要紧的不发', async () => {
    const t = await linked();
    const main = (await t.h.post('hub')).hub;
    const mainBoss = (await t.h.conv(main)).messages.filter((m) => m.from === 'boss').length;
    const hub = await t.box();
    t.say('ou_boss', '你好');
    let c = await until(async () => { const c = await t.h.conv(hub); return c.messages.some((m) => m.from === 'claude' && m.reason === 'main' && m.status === 'done') && c; }, 20000, '主脑回答');
    const boss = c.messages.find((m) => m.from === 'boss' && m.text === '你好');
    assert.equal(boss.via, 'feishu');
    await until(() => t.out().some((m) => /在线/.test(m.text)), 5000, '回复发到飞书');
    assert.ok(lines(path.join(t.fake, 'reactions.ndjson')).some((r) => r.data.reaction_type.emoji_type === 'OnIt'), '给老板的消息点了个"收到"');

    assert.equal((await t.h.conv(main)).messages.filter((m) => m.from === 'boss').length, mainBoss, '主脑私聊里没有飞书来的话');
    assert.equal(c.channel, 'feishu');
    const k = t.out().length;
    await t.h.ask(hub, '你好');
    await sleep(500);
    assert.equal(t.out().length, k, '在电脑上问的、又不是要老板处理的事：不发飞书');
  });

  it('（先确认模式）开工卡发到飞书，回"开工"就开工；事项结果也发过去', async () => {
    const t = await linked({ ...HELPER, workMode: 'confirm' });
    const hub = await t.box();
    t.say('ou_boss', '帮我把推广要点做成表格');
    await until(() => t.out().some((m) => /分工方案/.test(m.text) && /开工/.test(m.text)), 20000, '开工卡发到飞书');
    let c = await t.h.conv(hub);
    assert.equal(c.messages.find((m) => m.plan).plan.status, 'proposed');
    t.say('ou_boss', '开工');
    c = await until(async () => { const c = await t.h.conv(hub); return c.messages.some((m) => m.reason === 'report') && c; }, 30000, '事项结果');
    assert.equal(c.messages.find((m) => m.plan).plan.status, 'approved');
    await until(() => t.out().some((m) => /事项有结果了/.test(m.text)), 5000, '结果发到飞书');
  });

  it('直接干：飞书里交代一件事，不用确认就开工，做完结果发回飞书', async () => {
    const t = await linked();
    const hub = await t.box();
    t.say('ou_boss', '帮我把推广要点做成表格');
    const c = await until(async () => { const c = await t.h.conv(hub); return c.messages.some((m) => m.reason === 'report') && c; }, 30000, '事项结果');
    assert.ok(!c.messages.some((m) => m.plan), '没有开工卡');
    await until(() => t.out().some((m) => /事项有结果了/.test(m.text)), 5000, '结果发到飞书');
    assert.ok(!t.out().some((m) => /分工方案/.test(m.text)));
  });

  it('在飞书里叫大家开会；没谈拢的拍板卡发到飞书，回"B"就是选方案 B', async () => {
    const t = await linked({ autoMemory: false });
    const hub = await t.box();
    t.say('ou_boss', '@大家 下个月的分歧怎么拍板');
    await until(() => t.out().some((m) => /等你拍板/.test(m.text) && /方案/.test(m.text)), 30000, '拍板卡发到飞书');
    t.say('ou_boss', 'B');
    const c = await until(async () => { const c = await t.h.conv(hub); const card = c.messages.find((m) => m.mirror && m.awaitDecision); return card && card.decided && c; }, 20000, '拍板');
    assert.equal(c.messages.find((m) => m.mirror && m.awaitDecision).decided, 'B');
    const d = c.messages.find((m) => m.reason === 'decision');
    assert.equal(d.via, 'feishu');
    assert.match(d.text, /方案B/);
  });

  it('提醒：主脑把【提醒】收成卡片，可以取消；到点主脑说一声、页面弹通知、飞书也收到', async () => {
    const t = await linked();
    const { hub } = await t.h.post('hub');
    let { conv } = await t.h.ask(hub, '明天提醒我交周报');
    let m = conv.messages.find((x) => x.reminders);
    assert.ok(m, '回复上挂了提醒卡');
    assert.ok(!/【提醒】/.test(m.text), '那一行从正文里收起来了');
    assert.equal(m.reminders[0].text, '交周报');
    const r1 = m.reminders[0];
    assert.equal(new Date(r1.at).getHours(), 9);
    let list = (await (await fetch(t.h.base + '/api/reminders')).json()).reminders;
    assert.equal(list.length, 1);
    // 同一件事又说了一遍（同一分钟、同样的内容）：还是那一条，到点不会提醒两次
    await t.h.ask(hub, '明天提醒我交周报');
    list = (await (await fetch(t.h.base + '/api/reminders')).json()).reminders;
    assert.equal(list.length, 1, '没有多设一条');
    assert.equal(list[0].id, r1.id);
    assert.equal((await t.h.post('remind/cancel', { id: r1.id })).status, 200);
    list = (await (await fetch(t.h.base + '/api/reminders')).json()).reminders;
    assert.equal(list.length, 0, '取消了');
    conv = await t.h.conv(hub);
    assert.equal(conv.messages.find((x) => x.id === m.id).reminders[0].cancelled, true, '卡片标成已取消');

    ({ conv } = await t.h.ask(hub, '马上提醒我喝水'));
    conv = await until(async () => { const c = await t.h.conv(hub); return c.messages.some((x) => x.reason === 'remind') && c; }, 10000, '到点提醒');
    const fired = conv.messages.find((x) => x.reason === 'remind');
    assert.equal(fired.from, 'claude', '由主脑来提醒');
    assert.match(fired.text, /喝水/);
    await until(() => t.out().some((x) => /提醒：喝水/.test(x.text)), 5000, '飞书也收到提醒');
    m = conv.messages.find((x) => x.reminders && x.reminders[0].text === '喝水');
    assert.equal(m.reminders[0].done, true, '一次性的提醒完了标"已提醒"');
  });

  it('扫码新建机器人：拿到授权网址，扫码确认后自动连上', async () => {
    const t = await start();
    const r = await t.h.post('feishu/create');
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.match(r.url, /^https:\/\/open\.feishu\.cn\/page\/cli/);
    fs.writeFileSync(path.join(t.fake, 'approve'), '1');
    const s = await until(async () => { const s = await t.fsState(); return s.app && s.listen.ready && s; }, 15000, '建好并连上');
    assert.equal(s.app.appId, 'cli_fakenew01');
    assert.equal(s.on, true);
    // 5.8.1：机器人一连上就有飞书助手（还没配对、还没来过消息也有），以前要等第一条消息
    assert.ok((await t2(t.h)).feishu, '连上就有飞书助手');
    assert.equal((await t2(t.h)).dingtalk, '', '钉钉没接，没有钉钉助手');
    // 还没绑定就关掉机器人：空的飞书助手拿掉
    await t.h.post('feishu/set', { on: false });
    assert.equal((await t2(t.h)).feishu, '', '关掉了，空的拿掉');
    await t.h.post('feishu/set', { on: true });
    assert.ok(await until(async () => (await t2(t.h)).feishu, 10000, '再打开又有'));
  });
});
