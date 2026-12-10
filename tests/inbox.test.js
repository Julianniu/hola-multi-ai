// 5.1 外部消息：钉钉 / 飞书里 @老板、私聊老板、DING 老板的消息交给 Hola（假的 dws / lark-cli：tests/fixtures/fake-dws.js、fake-lark.js）。
// 进来后：攒一小批 → 主脑整理（一句汇总 + 每条一个标签）→ 简单的（收到吗）直接以老板的身份回 → 别的起草等老板批（点发送 / "第 N 条就这么回"）→ 要干活的交给队友
'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startHola } = require('./helpers');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELPER = { autoMemory: false, memberPrefs: { codex: { role: 'helper' } } };
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };
async function until(fn, ms = 20000, what = '') {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('等不到：' + what); await sleep(80); }
}

describe('外部消息（5.1）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  async function start(settings = HELPER) {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-')), ld = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-lark-'));
    const h = await startHola({ settings, env: {
      HOLA_DWS_CLI: path.join(__dirname, 'fixtures', 'fake-dws.js'), HOLA_FAKE_DWS_DIR: dd,
      HOLA_LARK_CLI: path.join(__dirname, 'fixtures', 'fake-lark.js'), HOLA_FAKE_LARK_DIR: ld,
      HOLA_INBOX_BATCH_MS: '300', HOLA_INBOX_POLL_MS: '400', HOLA_FEISHU_RETRY_MS: '300', HOLA_FEISHU_SETTLE_MS: '100' } });
    hs.push(h);
    const state = async () => (await fetch(h.base + '/api/inbox')).json();
    const { hub } = await h.post('hub');
    // 5.7.2：钉钉来的在"钉钉助手"、飞书来的在"飞书助手"，不再进主脑私聊
    const box = async (src) => ((await h.post('hub')).assist || {})[src] || '';
    const inboxMsgs = async () => { const out = []; for (const src of ['dingtalk', 'feishu']) { const id = await box(src); if (id) out.push(...(await h.conv(id)).messages.filter((m) => m.inbox)); } return out.sort((a, b) => a.ts - b.ts); };
    const items = async () => (await inboxMsgs()).flatMap((m) => m.inbox);
    const mainInbox = async () => (await h.conv(hub)).messages.filter((m) => m.inbox || m.reason === 'inbox').length;
    return { h, dd, ld, state, hub, box, inboxMsgs, items, mainInbox };
  }
  const ding = (t, kind, o) => fs.appendFileSync(path.join(t.dd, kind + '.ndjson'), JSON.stringify({ type: kind === 'all-direct' ? 'user_im_message_receive_o2o_all' : 'user_im_message_receive_at', event_id: 'e' + Math.random(), message_id: 'dm' + Math.random().toString(36).slice(2), create_time: Date.now(), ...o }) + '\n');
  async function dingLinked(settings) {
    const t = await start(settings);
    let s = await t.state();
    assert.equal(s.dingtalk.installed, true);
    assert.equal(s.dingtalk.loggedIn, false);
    const r = await t.h.post('inbox/ding/login');
    assert.match(r.url, /^https:\/\/login\.dingtalk\.com\//);
    fs.writeFileSync(path.join(t.dd, 'login'), '1');
    s = await until(async () => { const s = await t.state(); return s.cfg.dingtalk && ['at-me','all-direct'].every(k => s.dingtalk.streams[k]?.ready) && s; }, 10000, '钉钉连上');
    return t;
  }

  it('5.8.1 登录钉钉、打开飞书"@我"之后马上就有钉钉助手 / 飞书助手，不用等第一条消息；以前接上了没有的，重开时补上', async () => {
    const t = await start();
    assert.deepEqual((await t.h.post('hub')).assist, { feishu: '', dingtalk: '' }, '还没接：没有');
    const r = await t.h.post('inbox/ding/login');
    assert.match(r.url, /^https:\/\/login\.dingtalk\.com\//);
    fs.writeFileSync(path.join(t.dd, 'login'), '1');
    const ding = await until(async () => (await t.state()).cfg.dingtalk && t.box('dingtalk'), 10000, '登录完就有钉钉助手');
    const c = await t.h.conv(ding);
    assert.equal(c.messages.length, 0, '空的：页面上说一句这里放什么');
    assert.deepEqual([c.kind, c.channel], ['hub', 'dingtalk']);
    await t.h.post('inbox/set', { feishu: true });
    assert.ok(await t.box('feishu'), '打开飞书"@我"也一样');
    assert.equal(await t.box('dingtalk'), ding, '不会再多建一个');
    // 关掉：空的助手拿掉（助手不让删，别留一个删不掉的空对话）；里面有过消息的照旧留着
    await t.h.post('inbox/set', { feishu: false });
    assert.equal(await t.box('feishu'), '', '关掉飞书"@我"：空的飞书助手拿掉');
    await t.h.post('send', { conv: ding, text: '这里是钉钉的事' });
    await until(async () => !(await t.h.conv(ding)).running && (await t.h.conv(ding)).messages.length >= 2, 20000, '说过话');
    await t.h.post('inbox/set', { dingtalk: false });
    assert.equal(await t.box('dingtalk'), ding, '有过消息的钉钉助手关掉也留着');
    // 5.8.0 时接上的（开关开着、还没来过消息，也就没有助手）：重开时补上
    const { startHola } = require('./helpers');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-box-'));
    const envOf = { HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace') };
    after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {} });
    let h = await startHola({ settings: HELPER, env: envOf });
    await h.post('hub');
    await h.stop();
    fs.writeFileSync(path.join(envOf.HOLA_DATA_DIR, 'inbox.json'), JSON.stringify({ seq: 0, items: [], seen: [], cfg: { feishu: false, dingtalk: true, ding: true, autoReply: true, feishuSince: 0 }, autoLog: [], moved: 1 }));
    h = await startHola({ settings: HELPER, env: envOf });
    hs.push(h);
    const a = await until(async () => { const a = (await h.post('hub')).assist; return a.dingtalk && a; }, 10000, '重开补上');
    assert.equal(a.feishu, '', '没接的不建');
  });

  it('钉钉：@我、私聊我的消息攒成一批交给 Hola；"收到吗"以老板的身份直接回，问时间的起草等老板点发送', async () => {
    const t = await dingLinked();
    ding(t, 'at-me', { conversation_id: 'cid_prod', conversation_title: '产品群', sender: '张三', sender_open_dingtalk_id: 'od_zhang', content: '@老板 明天的方案什么时候能给？' });
    ding(t, 'all-direct', { conversation_id: 'cid_li', sender: '李四', sender_open_dingtalk_id: 'od_li', content: '报销单我发你了，收到吗？' });
    const m = await until(async () => { const ms = await t.inboxMsgs(); return ms.length && ms[0].inbox.length === 2 && ms[0]; }, 20000, '整理');
    assert.equal(m.reason, 'inbox');
    assert.equal(m.from, 'claude', '由主脑（Hola）整理');
    assert.match(m.text, /这批有 2 条消息/, '先给老板一句汇总');
    assert.ok(!/【回复】|【知会】/.test(m.text), '标签从正文里收起来了');
    const li = await until(async () => (await t.items()).find((x) => x.fromName === '李四' && x.status === 'replied'), 10000, '自动回');
    assert.equal(li.auto, true);
    assert.deepEqual(lines(path.join(t.dd, 'sent.ndjson'))[0], { as: 'user', openId: 'od_li', text: '收到，谢谢' }, '私聊回给发消息的人，用老板本人的身份');
    const zhang = (await t.items()).find((x) => x.fromName === '张三');
    assert.equal(zhang.status, 'draft');
    assert.equal(zhang.draft, '周三前给你');
    assert.equal(lines(path.join(t.dd, 'sent.ndjson')).length, 1, '没批的不发');
    // 点"发送"
    assert.equal((await t.h.post('inbox/act', { id: zhang.id, act: 'send' })).status, 200);
    const sent = lines(path.join(t.dd, 'sent.ndjson'));
    assert.deepEqual(sent[1], { as: 'user', group: 'cid_prod', text: '周三前给你' }, '群里的回到原来的群');
    assert.equal((await t.items()).find((x) => x.id === zhang.id).status, 'replied');
    assert.equal((await t.h.post('inbox/act', { id: zhang.id, act: 'send' })).status, 400, '不会重复发');
    assert.equal(await t.mainInbox(), 0, '主脑私聊里没有钉钉的消息');
    const c = await t.h.conv(await t.box('dingtalk'));
    assert.equal(c.channel, 'dingtalk');
    assert.equal(c.title, '钉钉助手');
  });

  it('5.7.4 引用外部消息的某一行再说话：不用说"第几条"，Hola 按那一条回到原来的群；引用后说不用回也行', async () => {
    const t = await dingLinked();
    ding(t, 'at-me', { conversation_id: 'cid_prod', conversation_title: '产品群', sender: '张三', sender_open_dingtalk_id: 'od_zhang', content: '@老板 明天的方案什么时候能给？' });
    ding(t, 'at-me', { conversation_id: 'cid_ops', conversation_title: '运营群', sender: '王五', sender_open_dingtalk_id: 'od_wang', content: '@老板 周五的会几点开？' });
    const m = await until(async () => { const ms = await t.inboxMsgs(); return ms.length && ms[0].inbox.length === 2 && ms[0].inbox.every((x) => x.status === 'draft') && ms[0]; }, 20000, '整理');
    const box = await t.box('dingtalk');
    const zhang = m.inbox.find((x) => x.fromName === '张三'), wang = m.inbox.find((x) => x.fromName === '王五');
    // 引用张三那一行，只说"改成周四给"：没提第几条，Hola 也知道是哪条、回到哪个群
    await t.h.ask(box, '改成周四给', { quote: { msg: m.id, row: zhang.n } });
    const z2 = await until(async () => (await t.items()).find((x) => x.id === zhang.id && x.status === 'replied'), 10000, '回了张三');
    assert.equal(z2.sent, '周四给');
    assert.deepEqual(lines(path.join(t.dd, 'sent.ndjson')).pop(), { as: 'user', group: 'cid_prod', text: '周四给' });
    const b = [...(await t.h.conv(box)).messages].reverse().find((x) => x.from === 'boss');
    assert.equal(b.quote.n, zhang.n);
    assert.match(b.quote.label, /钉钉 · 张三（产品群）/);
    assert.match(b.quote.text, /明天的方案/);
    // 引用王五那一行：不用回
    await t.h.ask(box, '这条不用回', { quote: { msg: m.id, row: wang.n } });
    await until(async () => (await t.items()).find((x) => x.id === wang.id && x.status === 'skipped'), 10000, '不用回');
    assert.equal(lines(path.join(t.dd, 'sent.ndjson')).length, 1, '只发了张三那条');
    // 行号对不上：不带引用
    assert.equal((await t.h.post('send', { conv: box, text: '这条呢', quote: { msg: m.id, row: 9999 } })).quoteLost, true);
  });

  it('5.7.4 回复草稿直接在那一行的框里改：改完没发也记得住；点"发送"发的是框里的字', async () => {
    const t = await dingLinked();
    ding(t, 'at-me', { conversation_id: 'cid_c', conversation_title: '客服群', sender: '赵六', sender_open_dingtalk_id: 'od_zhao', content: '@老板 退款什么时候到？' });
    const zhao = await until(async () => (await t.items()).find((x) => x.fromName === '赵六' && x.status === 'draft'), 20000, '赵六的草稿');
    assert.equal(zhao.draft, '周三前给你');
    // 在框里改了，点到别处：记下来
    assert.equal((await t.h.post('inbox/act', { id: zhao.id, act: 'draft', text: '今天下班前到账' })).status, 200);
    assert.equal((await t.items()).find((x) => x.id === zhao.id).draft, '今天下班前到账');
    assert.equal(lines(path.join(t.dd, 'sent.ndjson')).length, 0, '只是改草稿，不发');
    // 空的不算改
    await t.h.post('inbox/act', { id: zhao.id, act: 'draft', text: '   ' });
    assert.equal((await t.items()).find((x) => x.id === zhao.id).draft, '今天下班前到账');
    // 点"发送"：带着框里现在的字
    assert.equal((await t.h.post('inbox/act', { id: zhao.id, act: 'send', text: '今天 6 点前到账' })).status, 200);
    assert.deepEqual(lines(path.join(t.dd, 'sent.ndjson')).pop(), { as: 'user', group: 'cid_c', text: '今天 6 点前到账' });
    assert.equal((await t.items()).find((x) => x.id === zhao.id).status, 'replied');
    // 已经回过的不能再改草稿
    await t.h.post('inbox/act', { id: zhao.id, act: 'draft', text: '再改' });
    assert.equal((await t.items()).find((x) => x.id === zhao.id).sent, '今天 6 点前到账');
  });

  it('在钉钉助手里说"第 N 条就这么回 / 不用回"；未读 DING 马上整理并标成急事；要数据的交给队友', async () => {
    const t = await dingLinked();
    ding(t, 'at-me', { conversation_id: 'cid_prod', conversation_title: '产品群', sender: '王五', sender_open_dingtalk_id: 'od_wang', content: '新版本什么时候上线？' });
    const it = await until(async () => (await t.items()).find((x) => x.fromName === '王五' && x.status === 'draft'), 20000, '起草');
    const box = await t.box('dingtalk');
    await t.h.ask(box, `第 ${it.n} 条就这么回`);
    await until(() => lines(path.join(t.dd, 'sent.ndjson')).some((x) => x.group === 'cid_prod' && x.text === '周三前给你'), 10000, '老板同意后发出');
    // 假钉钉先记下"发出去了"，Hola 稍后才把状态改成"已回复"：等它改完再看（以前直接看，偶尔还是"草稿"）
    await until(async () => (await t.items()).filter((x) => x.id === it.id).pop().status === 'replied', 10000, '标成已回复');
    // DING
    fs.writeFileSync(path.join(t.dd, 'dings.json'), JSON.stringify([{ openDingId: 'ding1', content: '下午三点开会别迟到', sender: { name: '赵总', openDingTalkId: 'od_zhao' }, createTime: Date.now() }]));
    const d = await until(async () => (await t.items()).find((x) => x.kind === 'ding'), 20000, 'DING');
    assert.equal(d.urgent, true);
    assert.equal(d.fromName, '赵总');
    // 要数据：交给帮手开干，同时起草"在弄了"
    ding(t, 'all-direct', { conversation_id: 'cid_sun', sender: '孙六', sender_open_dingtalk_id: 'od_sun', content: '把上周的销售数据发我一份' });
    const w = await until(async () => (await t.items()).find((x) => x.fromName === '孙六' && x.status === 'draft'), 20000, '交办');
    assert.equal(w.draft, '在弄了，做好发你');
    const c = await until(async () => { const c = await t.h.conv(box); return (c.children || []).some((x) => x.kind === 'task') && c; }, 20000, '开了事项');
    assert.ok(!c.messages.some((m) => m.plan), '直接干，不出开工卡');
    // 活做完：Hola 带着结果重新起草给孙六的回复
    await until(async () => (await t.items()).filter((x) => x.fromName === '孙六').some((x) => /^做好了/.test(x.draft || '')), 30000, '做完后重新起草');
    const task = (await t.h.conv(box)).children.find((x) => x.kind === 'task');
    assert.match(task.title, /孙六要的数据/, '事项标题是那件活');
    // 不用回
    const it2 = (await t.items()).find((x) => x.fromName === '孙六');
    await t.h.ask(box, `第 ${it2.n} 条不用回了`);
    await until(async () => (await t.items()).filter((x) => x.id === it2.id).pop().status === 'skipped', 10000, '不用回');
  });

  it('钉钉图片消息：下载进钉钉助手的附件里直接显示，不再露出 mediaId；老板自己在私聊里发的不算有人找（2026-11-09）', async () => {
    const t = await dingLinked();
    ding(t, 'all-direct', { conversation_id: 'cid_nie', sender: '聂姜媛', sender_open_dingtalk_id: 'od_nie', content: '[图片消息](mediaId=$iwEdAqTest) 注意：如需下载使用dws chat message download-media命令下载' });
    // 老板自己早先发的一句（比图片早：要是在图片之后回的，就算他自己处理了，见下一个测试）
    ding(t, 'all-direct', { conversation_id: 'cid_nie', sender: '老板', sender_user_id: 'u_boss', sender_open_dingtalk_id: 'od_boss', content: '我都准备好了', create_time: Date.now() - 60000 });
    const pic = await until(async () => (await t.items()).find((x) => x.fromName === '聂姜媛'), 20000, '图片消息');
    assert.equal(pic.text, '[图片]', '正文不再是 mediaId 那串字');
    assert.ok(pic.file && pic.file.image, '带着图片');
    assert.match(pic.file.path, /^附件\/钉钉-聂姜媛-\d+\.png$/);
    const dl = lines(path.join(t.dd, 'downloads.ndjson'))[0];
    assert.equal(dl.media, '$iwEdAqTest');
    assert.equal(dl.chat, 'cid_nie', '用会话 ID 和消息 ID 下载');
    assert.match(dl.msg, /^dm/);
    const img = await fetch(`${t.h.base}/files/${await t.box('dingtalk')}/${pic.file.path.split('/').map(encodeURIComponent).join('/')}`);
    assert.equal(img.status, 200, '页面能打开这张图');
    await sleep(800);
    assert.ok(!(await t.items()).some((x) => /我都准备好了/.test(x.text)), '自己发的不算');
  });

  it('钉钉文件消息：不再露出 fileId 那串字，文件下载进附件，保留原来的文件名（2026-11-10）', async () => {
    const t = await dingLinked();
    ding(t, 'all-direct', { conversation_id: 'cid_yang', sender: '杨萍', sender_open_dingtalk_id: 'od_yang', content: '[文件] 新媒体推广 合同.pdf fileId: DnRL6jTestNode0001 注意：如需下载使用dws drive download命令下载' });
    const f = await until(async () => (await t.items()).find((x) => x.fromName === '杨萍'), 20000, '文件消息');
    assert.equal(f.text, '[文件] 新媒体推广 合同.pdf', '正文只剩文件名');
    assert.ok(f.file, '带着文件');
    assert.equal(f.file.path, '附件/新媒体推广 合同.pdf', '用消息里的文件名');
    assert.deepEqual(lines(path.join(t.dd, 'downloads.ndjson')).map((x) => x.node), ['DnRL6jTestNode0001']);
    const got = await fetch(`${t.h.base}/files/${await t.box('dingtalk')}/${f.file.path.split('/').map(encodeURIComponent).join('/')}`);
    assert.equal(got.status, 200, '页面能打开这个文件');
  });

  it('钉钉：系统号的广告和通话记录不算有人找；老板自己在私聊里回了，之前的不再整理、草稿作废（2026-11-10）', async () => {
    const t = await dingLinked();
    await t.h.post('inbox/set', { autoReply: false });
    const store = () => JSON.parse(fs.readFileSync(path.join(t.h.dataDir, 'inbox.json'), 'utf8')).items;
    ding(t, 'all-direct', { conversation_id: 'cid_bus', sender: '通勤助手', sender_open_dingtalk_id: 'od_bus', content: '出门防拥堵，这条最佳出行路线，点我拥有。' });
    ding(t, 'all-direct', { conversation_id: 'cid_tel', sender: '钉钉电话', sender_open_dingtalk_id: 'od_tel', content: '最近通话：毛霞' });
    ding(t, 'all-direct', { conversation_id: 'cid_mao', sender: '毛毛', sender_open_dingtalk_id: 'od_mao', content: '[语音通话] 通话时长 43秒' });
    ding(t, 'all-direct', { conversation_id: 'cid_li', sender: '李四', sender_open_dingtalk_id: 'od_li', content: '合同收到吗？' });
    await until(async () => (await t.items()).find((x) => x.fromName === '李四' && x.status === 'draft'), 20000, '李四的草稿');
    assert.deepEqual((await t.items()).map((x) => x.fromName), ['李四'], '通勤助手、钉钉电话、打完的电话都没进来');
    assert.equal((await t.state()).pending, 1);

    // 老板自己在钉钉里回了李四：那条草稿就不用了
    ding(t, 'all-direct', { conversation_id: 'cid_li', sender: '老板', sender_user_id: 'u_boss', sender_open_dingtalk_id: 'od_boss', content: '收到了，下午回你', create_time: Date.now() + 1000 });
    const li = await until(async () => (await t.items()).find((x) => x.fromName === '李四' && x.status === 'skipped'), 10000, '草稿作废');
    assert.match(li.note, /你自己回过了/);
    assert.equal((await t.state()).pending, 0, '不再挂在"等老板批"里');

    // 对方刚发来、还没整理，老板自己已经回了：不再交给主脑整理一回
    const before = (await t.inboxMsgs()).length;
    const at = Date.now() + 3000;
    ding(t, 'all-direct', { conversation_id: 'cid_wang', sender: '王五', sender_open_dingtalk_id: 'od_wang', content: '周报什么时候交？', create_time: at });
    ding(t, 'all-direct', { conversation_id: 'cid_wang', sender: '老板', sender_user_id: 'u_boss', sender_open_dingtalk_id: 'od_boss', content: '周五', create_time: at + 500 });
    await until(() => store().find((x) => x.fromName === '王五' && x.status === 'skipped'), 10000, '王五那条算老板自己处理了');
    await sleep(1200);
    assert.equal((await t.inboxMsgs()).length, before, '没有再出一段汇总');
    // 之后对方又发来新的：照常整理
    ding(t, 'all-direct', { conversation_id: 'cid_wang', sender: '王五', sender_open_dingtalk_id: 'od_wang', content: '那周五几点前？', create_time: at + 5000 });
    await until(async () => (await t.items()).find((x) => /周五几点前/.test(x.text)), 20000, '新消息照常整理');
  });

  it('关掉"简单的直接回"：连"收到吗"也先等老板批', async () => {
    const t = await dingLinked();
    await t.h.post('inbox/set', { autoReply: false });
    ding(t, 'all-direct', { conversation_id: 'cid_li', sender: '李四', sender_open_dingtalk_id: 'od_li', content: '合同收到吗？' });
    const li = await until(async () => (await t.items()).find((x) => x.fromName === '李四'), 20000, '整理');
    assert.equal(li.status, 'draft');
    assert.equal(lines(path.join(t.dd, 'sent.ndjson')).length, 0);
  });

  it('飞书：以老板本人的身份授权后，搜到的 @我 和私聊我的消息交给 Hola（自己发的不算），回复引用原消息以老板身份发', async () => {
    const t = await start();
    const r = await t.h.post('inbox/feishu-auth');
    assert.match(r.url, /^https:\/\/accounts\.feishu\.cn\//);
    fs.writeFileSync(path.join(t.ld, 'userok'), '1');
    await until(async () => { const s = await t.state(); return s.cfg.feishu && s.feishu.me && s.feishu.me.openId === 'ou_boss'; }, 10000, '授权');
    const now = Date.now() + 1000;
    const add = (o) => fs.appendFileSync(path.join(t.ld, 'search.ndjson'), JSON.stringify({ create_time: String(now), ...o }) + '\n');
    add({ kind: 'at', message_id: 'om_a1', chat_id: 'oc_g', chat_name: '市场部', chat_type: 'group', sender: { id: 'ou_chen', name: '陈七' }, content: '@老板 预算表收到吗？' });
    add({ kind: 'dm', message_id: 'om_d1', chat_id: 'oc_p', chat_name: '老板', chat_type: 'p2p', sender: { id: 'ou_boss', name: '老板' }, content: '我自己发的' });
    add({ kind: 'dm', message_id: 'om_d2', chat_id: 'oc_p2', chat_name: '周八', chat_type: 'p2p', sender: { id: 'ou_zhou', name: '周八' }, content: '下周的活动什么时候定？' });
    const got = await until(async () => { const x = await t.items(); return x.length >= 2 && x; }, 20000, '飞书消息');
    assert.ok(!got.some((x) => /我自己发的/.test(x.text)), '自己发的不算');
    await until(() => lines(path.join(t.ld, 'replies.ndjson')).some((x) => x.to === 'om_a1'), 10000, '自动回');
    assert.deepEqual(lines(path.join(t.ld, 'replies.ndjson'))[0], { as: 'user', to: 'om_a1', text: '收到，谢谢' });
    const zhou = got.find((x) => x.fromName === '周八');
    assert.equal(zhou.status, 'draft');
    assert.equal(zhou.src, 'feishu');
    assert.equal(await t.mainInbox(), 0, '主脑私聊里没有飞书的消息');
    assert.ok(await t.box('feishu'), '在飞书助手里');
    assert.equal(await t.box('dingtalk'), '', '没有钉钉的消息就不建钉钉助手');
  });

  it('飞书：短票到点（needs_refresh）不算授权过期，照样查消息；长票也没了才算过期（2026-11-10）', async () => {
    const t = await start();
    await t.h.post('inbox/feishu-auth');
    fs.writeFileSync(path.join(t.ld, 'userstale'), '1'); // 关机一晚后的样子：状态是 needs_refresh，但还能用
    fs.writeFileSync(path.join(t.ld, 'userok'), '1');
    await until(async () => { const s = await t.state(); return s.cfg.feishu && s.feishu.me && s.feishu.me.openId === 'ou_boss'; }, 10000, '认出是本人');
    fs.appendFileSync(path.join(t.ld, 'search.ndjson'), JSON.stringify({ kind: 'dm', create_time: String(Date.now() + 1000), message_id: 'om_s1', chat_id: 'oc_s', chat_name: '孙九', chat_type: 'p2p', sender: { id: 'ou_sun', name: '孙九' }, content: '明天的会改到几点？' }) + '\n');
    await until(async () => (await t.items()).find((x) => x.fromName === '孙九'), 20000, '照样查到消息');
    assert.equal((await t.state()).errors.feishu, '', '不报"授权过期"');
    fs.writeFileSync(path.join(t.ld, 'usergone'), '1');
    fs.rmSync(path.join(t.ld, 'userstale'));
    assert.equal((await t.state()).feishu.me, null, '长票也没了：才是真的过期');
  });

  it('搬家（5.7.2）：以前在主脑私聊里的钉钉 / 飞书消息和飞书里说的话，启动时搬进各自的助手；文件跟着过去；只搬一次', async () => {
    const { startHola } = require('./helpers');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-move-'));
    const data = path.join(dir, 'data'), ws = path.join(dir, 'workspace');
    // 先起一次：建好主脑私聊，停掉后往里塞"以前的"消息
    const envOf = { HOLA_DATA_DIR: data, HOLA_WORKSPACE: ws };
    let h = await startHola({ settings: HELPER, env: envOf });
    const { hub } = await h.post('hub');
    await h.stop();
    const file = path.join(ws, hub, '.hola', 'chat.json');
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.mkdirSync(path.join(ws, hub, '附件'), { recursive: true });
    fs.writeFileSync(path.join(ws, hub, '附件', '钉钉-张三-1.png'), 'png');
    const t0 = Date.now() - 3600e3;
    const row = (n, src, extra = {}) => ({ id: 'ib' + n, n, src, kind: 'dm', chat: '', fromName: src === 'feishu' ? '陈七' : '张三', text: 'x' + n, ts: t0, status: 'fyi', draft: '', sent: '', auto: false, urgent: false, note: '', ...extra });
    c.messages = [
      { id: 'm-1', from: 'boss', text: '帮我写个周报', ts: t0, status: 'done', process: [] },
      { id: 'm-2', from: 'claude', text: '写好了', ts: t0 + 1, status: 'done', process: [], reason: 'main' },
      { id: 'm-3', from: 'claude', text: '钉钉这批', ts: t0 + 2, status: 'done', process: [], reason: 'inbox', inbox: [row(1, 'dingtalk', { file: { path: '附件/钉钉-张三-1.png', name: '钉钉-张三-1.png', image: true } })] },
      { id: 'm-4', from: 'claude', text: '飞书这批', ts: t0 + 3, status: 'done', process: [], reason: 'inbox', inbox: [row(2, 'feishu')] },
      { id: 'm-5', from: 'boss', text: '从飞书问的', ts: t0 + 4, status: 'done', process: [], via: 'feishu' },
      { id: 'm-6', from: 'claude', text: '飞书里答的', ts: t0 + 5, status: 'done', process: [], reason: 'main' },
      { id: 'm-7', from: 'me38e0b', text: '记忆', ts: t0 + 6, status: 'done', process: [], reason: 'memory' },
      { id: 'm-8', from: 'boss', text: '电脑上又问一句', ts: t0 + 7, status: 'done', process: [] },
    ];
    fs.writeFileSync(file, JSON.stringify(c));
    fs.writeFileSync(path.join(data, 'inbox.json'), JSON.stringify({ seq: 2, items: [
      { ...row(1, 'dingtalk'), chatId: 'cid', chatType: 'p2p', fromId: 'od', msgId: 'a', shown: ['m-3'], file: '附件/钉钉-张三-1.png' },
      { ...row(2, 'feishu'), chatId: 'oc', chatType: 'p2p', fromId: 'ou', msgId: 'b', shown: ['m-4'] },
    ], seen: [], cfg: { feishu: false, dingtalk: false, ding: true, autoReply: false, feishuSince: 0 }, autoLog: [] }));
    h = await startHola({ settings: HELPER, env: envOf });
    hs.push(h);
    const a = await until(async () => { const j = await h.post('hub'); return j.assist && j.assist.feishu && j.assist.dingtalk && j.assist; }, 15000, '两个助手');
    const main = await h.conv(hub);
    assert.deepEqual(main.messages.map((m) => m.text), ['帮我写个周报', '写好了', '记忆', '电脑上又问一句'], '主脑私聊里只剩老板自己在电脑上的话和回答（后台记忆不动）');
    const dt = await h.conv(a.dingtalk), fsb = await h.conv(a.feishu);
    assert.deepEqual(dt.messages.map((m) => m.text), ['钉钉这批']);
    assert.deepEqual(fsb.messages.map((m) => m.text), ['飞书这批', '从飞书问的', '飞书里答的']);
    assert.equal(fsb.messages[1].via, 'feishu');
    assert.ok(fs.existsSync(path.join(ws, a.dingtalk, '附件', '钉钉-张三-1.png')), '图片复制到钉钉助手');
    assert.equal((await fetch(`${h.base}/files/${a.dingtalk}/${encodeURIComponent('附件')}/${encodeURIComponent('钉钉-张三-1.png')}`)).status, 200);
    assert.ok(fs.existsSync(path.join(ws, hub, '.hola', 'chat.before-assistants.json')), '搬之前的聊天记录留了一份');
    const ib = await until(() => { const j = JSON.parse(fs.readFileSync(path.join(data, 'inbox.json'), 'utf8')); return j.moved && j; }, 5000, '记下搬过了');
    assert.equal(ib.items[0].conv, a.dingtalk);
    assert.deepEqual(ib.items[0].shown, [dt.messages[0].id], '显示在哪条跟着改');
    // 点"不用回"：改的是钉钉助手里那条
    assert.equal((await h.post('inbox/act', { id: 'ib1', act: 'skip' })).status, 200);
    await until(async () => (await h.conv(a.dingtalk)).messages[0].inbox[0].status === 'skipped', 5000, '状态改在钉钉助手里');
    // 再启动一次：不会再搬（主脑私聊后来的话留在原地）
    await h.stop();
    h = await startHola({ settings: HELPER, env: envOf });
    hs.push(h);
    await sleep(500);
    assert.equal((await h.conv(hub)).messages.length, 4);
    assert.equal((await h.conv(a.feishu)).messages.length, 3);
  });
});
