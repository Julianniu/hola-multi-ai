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
  async function start(settings = HELPER) {
    const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-lark-'));
    const h = await startHola({ settings, env: { HOLA_LARK_CLI: FAKE, HOLA_FAKE_LARK_DIR: fake, HOLA_FEISHU_SETTLE_MS: '100', HOLA_FEISHU_RETRY_MS: '300' } });
    hs.push(h);
    const say = (from, text, extra = {}) => fs.appendFileSync(path.join(fake, 'inbox.ndjson'), JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_in' + (++n), chat_type: 'p2p', message_type: 'text', sender_type: 'user', sender_id: from, content: text, ...extra }) + '\n');
    const out = () => lines(path.join(fake, 'outbox.ndjson'));
    const fsState = async () => (await fetch(h.base + '/api/feishu')).json();
    // 飞书助手（5.7.2）：老板在飞书里说的话放这里；第一次有飞书的事才建
    const box = () => until(async () => (await t2(h)).feishu, 20000, '飞书助手建好了');
    return { h, fake, say, out, fsState, box };
  }
  const t2 = async (h) => (await h.post('hub')).assist || {};
  // 填钥匙 → 连上 → 配对
  async function linked(settings) {
    const t = await start(settings);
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
  });
});
