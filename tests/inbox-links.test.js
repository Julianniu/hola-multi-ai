// 5.9.0 外部消息不再出现大段链接（老板 2026-11-24："不要出现大段的链接"）：
// 链接变成卡片上的按钮（原样保留），mediaId 这类内部编号不显示；会议邀请 = 会议卡 + 开始前 10 分钟的提醒（重开还在，开完的会不提）；
// 会议听记 = 读回逐字稿，主脑整理成 结论 / 待办 / 负责人；读不到就照实说。假的 dws / lark-cli / 队友，和 inbox.test.js 一样。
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
const p2 = (n) => String(n).padStart(2, '0');
const stamp = (t) => { const d = new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const minute = (t) => Math.floor(t / 60000) * 60000;

// 老板截图里的四种（链接的写法照真消息，编号是编的）
const APPROVE = 'dingtalk://dingtalkclient/action/open_platform_link?pcLink=' + encodeURIComponent('https://aflow.dingtalk.com/dingtalk/pc/query/pchomepage.htm?corpid=dingfake0000000000000000000000000001&dd_share=false&showmenu=false&dd_progress=false&back=native&procInstId=fake-proc-0000-0000-0000-000000000001&taskId=105161000001&swfrom=oa&dinghash=approval&dtaction=os') + '&mobileLink=' + encodeURIComponent('https://aflow.dingtalk.com/dingtalk/mobile/homepage.htm?corpid=dingfake0000000000000000000000000001&procInstId=fake-proc-0000-0000-0000-000000000001&taskId=105161000001&swfrom=oa');
const MSG_APPROVE = `梁钰敏提交的费用付款审批(对外)\n费用所属部门: 品牌内容部\n费用项目: 其他费用\n费用金额: 4000\n费用说明: 11月24日拍摄场地租赁费用\n[${APPROVE}](${APPROVE})`;
const MID = 'FAKEminutes0000000000000000000000000000000000000000001';
const LIST = 'dingtalk://dingtalkclient/action/open_platform_link?pcLink=' + encodeURIComponent('dingtalk://dingtalkclient/page/workbench_open?url=' + encodeURIComponent('https://shanji.dingtalk.com/app/transcribes-list?ddtab=true&app_open_embedded=false&from=official_account_card')) + '&mobileLink=' + encodeURIComponent('dingtalk://dingtalkclient/page/flash_minutes_list?from=official_account_card');
const DETAIL = `dingtalk://dingtalkclient/page/flash_minutes_detail?minutesId=${MID}&from=8`;
const SAVE = `https://alidocs.dingtalk.com/i/u/dingdocSelectorV4/save?resourceId=${MID}&resourceType=SHANJI&createLink=true&messageBizId=fake-biz-000000000000000000000000000000000000000000000000000000000001&utmSource=im&utmMedium=im_single_card`;
const msgMinutes = (title) => `${title}\n00:07:17\n杨丰宁\nAI时代的记录方式\n前往AI 听记\n${LIST}\nThe way to take notes in the AI era\nGo to AI Minutes\nAI时代的记录方式\n前往AI 听记\n[${SAVE}](${SAVE})\n[${DETAIL}&creator=1234567890](${DETAIL}&creator=1234567890)\n[${DETAIL}](${DETAIL})`;
const JOIN = 'https://shanhui.dingtalk.com/meetingFromCalendar?calendarId=fakecal00000000000000000000000001&corpId=dingfake0000000000000000000000000001&roomCode=000000000001&from=calendar_im_card';
const CAL = 'dingtalk://dingtalkclient/page/calendar_detail?' + 'k=' + 'v'.repeat(380);
const msgInvite = (title, start, end, id) => `日程：${title}\n时间：${stamp(start)} - ${p2(new Date(end).getHours())}:${p2(new Date(end).getMinutes())}\n入会：${JOIN}\n详情：${CAL}\n日程ID：${id}`;
const MSG_IMAGE = '[图片][图片消息](mediaId=@lQDPKGgFAKEx_oEXNBkDNBLCwNzhqGwQWaWgK027cYRwOAA)这两张强调重量的看选哪一张合适哇';

function clean(x, what) {
  const all = JSON.stringify({ ...x, links: undefined });
  assert.ok(!/dingtalk:\/\//.test(all), `${what}：卡片上（按钮以外）没有 dingtalk://`);
  assert.ok(!/mediaId=/.test(all), `${what}：没有 mediaId`);
  for (const u of all.match(/[a-z]+:\/\/[^\s"\\）)]+/gi) || []) assert.ok(u.length <= 60, `${what}：没有超过 60 字的链接（${u.length}）`);
  assert.ok(!/已省略/.test(x.text), `${what}：正文不再被截断`);
}

describe('外部消息：链接变按钮、会议卡和提醒、纪要卡（5.9.0）', () => {
  const hs = [];
  after(async () => { for (const h of hs) { try { await h.stop(); } catch (_) {} } });
  async function boot(dirs = {}) {
    const dd = dirs.dd || fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-')), ld = dirs.ld || fs.mkdtempSync(path.join(os.tmpdir(), 'hola-lark-'));
    const h = await startHola({ settings: HELPER, env: {
      HOLA_DWS_CLI: path.join(__dirname, 'fixtures', 'fake-dws.js'), HOLA_FAKE_DWS_DIR: dd,
      HOLA_LARK_CLI: path.join(__dirname, 'fixtures', 'fake-lark.js'), HOLA_FAKE_LARK_DIR: ld, HOLA_NO_OPEN: '1', HOLA_DEMO_DUMP: 'all',
      HOLA_INBOX_BATCH_MS: '300', HOLA_INBOX_POLL_MS: '400', HOLA_FEISHU_RETRY_MS: '300', HOLA_FEISHU_SETTLE_MS: '100', ...(dirs.env || {}) } });
    hs.push(h);
    const state = async () => (await fetch(h.base + '/api/inbox')).json();
    const box = async (src) => ((await h.post('hub')).assist || {})[src] || '';
    const msgs = async (src) => { const id = await box(src); return id ? (await h.conv(id)).messages : []; };
    const items = async (src = 'dingtalk') => { const by = new Map(); for (const m of await msgs(src)) for (const x of m.inbox || []) by.set(x.id, x); return [...by.values()]; };
    const reminders = async () => (await (await fetch(h.base + '/api/reminders')).json()).reminders;
    return { h, dd, ld, state, box, msgs, items, reminders };
  }
  const ding = (t, o) => fs.appendFileSync(path.join(t.dd, 'all-direct.ndjson'), JSON.stringify({ type: 'user_im_message_receive_o2o_all', event_id: 'e' + Math.random(), message_id: 'dm' + Math.random().toString(36).slice(2), create_time: Date.now(), sender_open_dingtalk_id: 'od_x', ...o }) + '\n');
  async function dingLinked(dirs) {
    const t = await boot(dirs);
    await t.h.post('inbox/ding/login');
    fs.writeFileSync(path.join(t.dd, 'login'), '1');
    await until(async () => { const s = await t.state(); return s.cfg.dingtalk && ['at-me','all-direct'].every(k => s.dingtalk.streams[k]?.ready); }, 10000, '钉钉连上');
    return t;
  }

  it('审批、图片：正文里没有大段链接和 mediaId；链接原样留在"去审批"按钮上，点了打开的就是原来那条', async () => {
    const t = await dingLinked();
    ding(t, { conversation_id: 'cid_liang', sender: '梁钰敏', content: MSG_APPROVE });
    ding(t, { conversation_id: 'cid_pic', sender: '何香', content: MSG_IMAGE });
    const got = await until(async () => { const x = await t.items(); return x.length === 2 && x; }, 20000, '整理');
    const ap = got.find((x) => x.fromName === '梁钰敏'), pic = got.find((x) => x.fromName === '何香');
    clean(ap, '审批'); clean(pic, '图片');
    assert.match(ap.text, /费用金额: 4000/, '人看的内容都在');
    assert.match(ap.text, /拍摄场地租赁费用$/, '链接那一行整行不见了');
    assert.equal(ap.shape, 'approval');
    assert.deepEqual(ap.links.map((l) => l.label), ['去审批']);
    assert.equal(ap.links[0].url, APPROVE, '链接一个字都不改（里面套着的 pcLink 还是编码过的）');
    const r = await t.h.post('inbox/open', { id: ap.id, i: 0 });
    assert.equal(r.status, 200);
    assert.equal(r.url, APPROVE, '打开的是原链接');
    assert.equal((await t.h.post('inbox/open', { id: ap.id, i: 5 })).status, 400, '没有的按钮打不开');
    assert.equal((await t.h.post('inbox/open', { id: 'nope', i: 0 })).status, 400);
    assert.equal(pic.text, '[图片][图片]这两张强调重量的看选哪一张合适哇');
    assert.ok(pic.file && pic.file.image, '图片照常下载显示');
    assert.ok(!pic.links, '图片消息没有按钮');
    // 交给主脑的提示词里也没有那一大串，只说有个按钮
    const prompts = fs.readFileSync(path.join(t.h.workspace, await t.box('dingtalk'), '.hola', 'prompts.log'), 'utf8');
    assert.ok(!/aflow\.dingtalk\.com|mediaId=/.test(prompts), '提示词里没有链接和 mediaId');
    assert.match(prompts, /消息里带链接，卡片上已经有按钮：去审批/);
  });

  it('没答复的邀请也设提醒（老板 2026-11-24 定）：还没回应 / 暂定照样提醒，卡片上照实写状态；明确拒绝的不设', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    const start = minute(Date.now()) + 3 * 3600e3, end = start + 3600e3;
    fs.writeFileSync(path.join(dd, 'calendar.json'), JSON.stringify({
      EVT_WAIT: { summary: '还没回的会', start, end, organizer: '万静', mine: 'needsAction' },
      EVT_MAYBE: { summary: '暂定的会', start, end, organizer: '万静', mine: 'tentative' },
      EVT_NO: { summary: '拒绝的会', start, end, organizer: '万静', mine: 'declined' } }));
    const t = await dingLinked({ dd });
    for (const [title, id] of [['还没回的会', 'EVT_WAIT'], ['暂定的会', 'EVT_MAYBE'], ['拒绝的会', 'EVT_NO']]) ding(t, { conversation_id: 'cid_' + id, sender: '日历', content: msgInvite(title, start, end, id) });
    const got = await until(async () => { const x = await t.items(); return x.length === 3 && x; }, 20000, '整理');
    const by = (n) => got.find((x) => x.meeting.title === n).meeting;
    assert.equal(by('还没回的会').mine, 'needsAction');
    assert.ok(by('还没回的会').rem && by('还没回的会').rem.at === start - 600000, '没答复：照样在开始前 10 分钟提醒');
    assert.ok(by('暂定的会').rem, '暂定：也提醒');
    assert.ok(!by('拒绝的会').rem, '明确拒绝：不提醒');
    assert.equal((await t.reminders()).length, 2);
  });

  it('同名同时的两个不同日程各有提醒，取消一个不会影响另一个', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    const start = minute(Date.now()) + 3 * 3600e3, end = start + 1800e3;
    const events = Object.fromEntries(['FIRST','SECOND'].map(id => [id, { summary:'例会', start, end, mine:'accepted' }]));
    const calendar = path.join(dd,'calendar.json');
    fs.writeFileSync(calendar,JSON.stringify(events));
    const t = await dingLinked({dd});
    for (const id of Object.keys(events)) ding(t,{message_id:'invite-'+id,conversation_id:'cid_calendar',sender:'日历',content:msgInvite('例会',start,end,id)});
    const before = await until(async () => { const rows = await t.items(); return rows.length === 2 && rows.every(x=>x.meeting.rem) && rows; },10000,'两条会议卡');
    assert.equal(new Set(before.map(x=>x.meeting.rem.id)).size,2);
    const store = () => JSON.parse(fs.readFileSync(path.join(t.h.dataDir,'inbox.json'),'utf8')).items;
    const second = store().find(x=>x.meeting.eventId==='SECOND').meeting.rem.id;
    events.FIRST.status = 'cancelled'; fs.writeFileSync(calendar,JSON.stringify(events));
    await until(async () => (await t.reminders()).length === 1,10000,'只撤下被取消的日程');
    assert.deepEqual((await t.reminders()).map(x=>x.id),[second]);
  });

  it('日程邀请：会议卡（标题、时间、组织人、入会按钮）；老板已接受的自动设开始前 10 分钟的提醒，重开还在；到点出一条带"入会"的提醒', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    const start = minute(Date.now()) + 3 * 3600e3, end = start + 3600e3;
    const soon = minute(Date.now()) + 11 * 60000; // 再过 10～11 分钟开始：提醒差不多马上到点
    fs.writeFileSync(path.join(dd, 'calendar.json'), JSON.stringify({
      EVT_A: { summary: '机场投放讨论', start, end, organizer: '杨丰宁', mine: 'accepted', join: JOIN },
      EVT_SOON: { summary: '周会', start: soon, end: soon + 1800e3, organizer: '万静', mine: 'accepted', join: JOIN },
      EVT_NO: { summary: '可选的分享会', start, end, organizer: '万静', mine: 'declined' } }));
    const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-keep-'));
    const env = { HOLA_DATA_DIR: path.join(keep, 'data'), HOLA_WORKSPACE: path.join(keep, 'workspace') };
    let t = await dingLinked({ dd, env });
    ding(t, { conversation_id: 'cid_cal', sender: '日历', content: msgInvite('机场投放讨论', start, end, 'EVT_A') });
    ding(t, { conversation_id: 'cid_cal', sender: '日历', content: msgInvite('可选的分享会', start, end, 'EVT_NO') });
    const got = await until(async () => { const x = await t.items(); return x.length === 2 && x; }, 20000, '整理');
    const a = got.find((x) => x.meeting.title === '机场投放讨论'), no = got.find((x) => x.meeting.title === '可选的分享会');
    clean(a, '日程');
    assert.equal(a.shape, 'meeting');
    assert.deepEqual([a.meeting.start, a.meeting.end, a.meeting.organizer, a.meeting.mine], [start, end, '杨丰宁', 'accepted']);
    assert.deepEqual(a.links.map((l) => l.label), ['入会', '看日程']);
    assert.equal(a.links[0].url, JOIN);
    assert.ok(!/日程ID|EVT_A/.test(a.text), '日程ID 不显示');
    assert.equal(a.meeting.rem.at, start - 10 * 60000, '提醒在开始前 10 分钟');
    assert.ok(!no.meeting.rem, '老板拒绝了的不设提醒');
    let rs = await t.reminders();
    assert.equal(rs.length, 1);
    assert.equal(rs[0].at, start - 10 * 60000);
    assert.match(rs[0].text, /机场投放讨论/);
    // 卡片一显示出来就已经存到硬盘上了（5.9.2）：下面是强关，不给 Hola 再存盘的机会。
    // 以前这时卡片多半还没存上，重开后要等 Hola 过 5 秒重新整理一遍才回来——电脑慢一点，下面"取消"那一步就等不到
    const boxId = await t.box('dingtalk');
    const onDisk = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.ok(onDisk(path.join(env.HOLA_WORKSPACE, boxId, '.hola', 'chat.json')).messages.some((m) => (m.inbox || []).some((x) => x.id === a.id && x.meeting.rem)), '卡片已经在 chat.json 里');
    assert.ok(onDisk(path.join(env.HOLA_DATA_DIR, 'inbox.json')).items.some((x) => x.id === a.id && (x.shown || []).length && x.meeting.rem), '这条"已经显示过、设了提醒"已经在 inbox.json 里');
    // 重开：提醒还在
    await t.h.stop();
    const saved = JSON.parse(fs.readFileSync(path.join(env.HOLA_DATA_DIR, 'reminders.json'), 'utf8'));
    assert.equal(saved.filter((r) => r.meet && !r.done && !r.cancelled).length, 1, '存进 reminders.json');
    t = await boot({ dd, env });
    rs = await t.reminders();
    assert.deepEqual(rs.map((r) => r.at), [start - 10 * 60000], '重开后提醒还在');
    // 卡片上可以取消
    assert.equal((await t.h.post('remind/cancel', { id: rs[0].id })).status, 200);
    await until(async () => { const x = (await t.items()).find((x) => x.id === a.id); return x && x.meeting.rem && x.meeting.rem.off === 'cancelled'; }, 5000, '卡片标成已取消');
    // 马上要开的会：到点在钉钉助手里出一条提醒，带"入会"按钮
    await until(async () => (await t.state()).dingtalk.streams['all-direct']?.ready, 10000, '钉钉连上');
    ding(t, { conversation_id: 'cid_cal', sender: '日历', content: msgInvite('周会', soon, soon + 1800e3, 'EVT_SOON') });
    const fired = await until(async () => (await t.msgs('dingtalk')).find((m) => m.reason === 'remind'), 90000, '到点提醒');
    assert.match(fired.text, /《周会》(\d+ 分钟后开始|现在开始)/);
    const left = Number((fired.text.match(/(\d+) 分钟后/) || [0, 0])[1]);
    assert.ok(left <= 10, '说的是离开始还有几分钟');
    assert.deepEqual(fired.links.map((l) => l.label), ['入会']);
    const r = await t.h.post('inbox/open', { conv: await t.box('dingtalk'), msg: fired.id, i: 0 });
    assert.equal(r.url, JOIN);
    assert.equal((await t.msgs('dingtalk')).filter((m) => m.reason === 'remind').length, 1, '只提醒一次');
  });

  it('日程邀请：已经开完的会不设提醒；日历查不到状态时由主脑判断（【参加】）；到点前会议取消了就不提', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    const past = minute(Date.now()) - 26 * 3600e3, start = minute(Date.now()) + 2 * 3600e3;
    const t = await dingLinked({ dd });
    ding(t, { conversation_id: 'cid_cal', sender: '日历', content: msgInvite('昨天的会', past, past + 3600e3, 'EVT_PAST') });
    ding(t, { conversation_id: 'cid_cal', sender: '杨丰宁', content: msgInvite('下午的会', start, start + 3600e3, 'EVT_UNKNOWN') });
    const got = await until(async () => { const x = await t.items(); return x.length === 2 && x; }, 20000, '整理');
    const old = got.find((x) => x.meeting.title === '昨天的会'), next = got.find((x) => x.meeting.title === '下午的会');
    assert.ok(!old.meeting.rem, '开完的会没有提醒');
    assert.equal(next.meeting.mine, '', '日历里查不到');
    assert.equal(next.meeting.organizer, '杨丰宁', '查不到组织人就用发消息的人');
    assert.ok(next.meeting.rem && next.meeting.rem.at === start - 10 * 60000, '主脑判断会参加：设了提醒');
    assert.deepEqual((await t.reminders()).map((r) => r.at), [start - 10 * 60000], '只有没开的那场');
    const m = (await t.msgs('dingtalk')).find((x) => x.inbox);
    assert.ok(!/【参加】/.test(m.text), '标签收起来了');
    // 马上要开、但已经取消了的会：到点前看一眼日历，不提
    const soon = minute(Date.now()) + 11 * 60000;
    fs.writeFileSync(path.join(dd, 'calendar.json'), JSON.stringify({ EVT_GONE: { summary: '取消的会', start: soon, end: soon + 1800e3, organizer: '万静', mine: 'accepted' } }));
    ding(t, { conversation_id: 'cid_cal', sender: '日历', content: msgInvite('取消的会', soon, soon + 1800e3, 'EVT_GONE') });
    const row = await until(async () => (await t.items()).find((x) => x.meeting.title === '取消的会' && x.meeting.rem), 20000, '设了提醒');
    fs.writeFileSync(path.join(dd, 'calendar.json'), JSON.stringify({ EVT_GONE: { summary: '取消的会', start: soon, end: soon + 1800e3, organizer: '万静', mine: 'accepted', status: 'cancelled' } }));
    await until(async () => { const x = (await t.items()).find((x) => x.id === row.id); return x.meeting.rem.off === 'off'; }, 90000, '不提了');
    assert.ok(!(await t.msgs('dingtalk')).some((m) => m.reason === 'remind'), '没有出提醒消息');
  });

  it('会议听记：读回逐字稿，主脑整理成 结论 / 待办 / 负责人 的纪要卡；读不到的照实说没读到，不编', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    fs.writeFileSync(path.join(dd, 'minutes.json'), JSON.stringify({ [MID]: { title: '机场投放讨论', duration: 437000, summary: '讨论了机场广告的投放。', paragraphs: [['杨丰宁', '机场这块我来跟进报价'], ['曾成', '那就定首都机场T3，下周三前给方案']], todos: ['下周三前出投放方案'] } }));
    const t = await dingLinked({ dd });
    ding(t, { conversation_id: 'cid_min', sender: 'AI听记', content: msgMinutes('机场投放讨论') });
    const ok = await until(async () => (await t.items()).find((x) => x.minutes && x.minutes.sum), 20000, '纪要');
    clean(ok, '听记');
    assert.equal(ok.shape, 'minutes');
    assert.deepEqual([ok.minutes.title, ok.minutes.duration, ok.minutes.organizer, ok.minutes.state], ['机场投放讨论', '00:07:17', '杨丰宁', 'ok']);
    assert.deepEqual(ok.links.map((l) => l.label), ['看听记'], '只留一个按钮');
    assert.match(ok.links[0].url, /flash_minutes_detail\?minutesId=FAKEminutes/);
    assert.deepEqual(ok.minutes.sum, { conclusions: ['那就定首都机场T3，下周三前给方案'], todos: ['下周三前出投放方案'], owners: ['杨丰宁：跟进'] });
    assert.ok(!/Go to AI Minutes|AI时代的记录方式/.test(ok.text), '十几种语言的"前往听记"不显示');
    const call = lines(path.join(dd, 'calls.ndjson')).find((x) => x.cmd === 'minutes');
    assert.deepEqual([call.id, call.artifacts], [MID, 'basic,summary,transcript,todos'], '用通知里的编号去读');
    const m = (await t.msgs('dingtalk')).find((x) => x.inbox);
    assert.ok(!/【纪要】|【纪要完】|结论：/.test(m.text), '纪要那一段从正文里收进卡片');
    const box = await t.box('dingtalk');
    const prompts = fs.readFileSync(path.join(t.h.workspace, box, '.hola', 'prompts.log'), 'utf8');
    assert.match(prompts, /曾成：那就定首都机场T3/, '逐字稿交给了主脑');
    assert.ok(!/flash_minutes|dingdocSelector/.test(prompts), '链接没进提示词');
    // 没权限看的那一条
    const other = MID.replace(/1$/, '2');
    ding(t, { conversation_id: 'cid_min', sender: 'AI听记', content: msgMinutes('别人的会').split(MID).join(other) });
    const bad = await until(async () => (await t.items()).find((x) => x.minutes && x.minutes.title === '别人的会' && x.status !== 'new' && x.status !== 'sorting'), 20000, '没读到的');
    assert.equal(bad.minutes.state, 'failed');
    assert.match(bad.minutes.err, /没有权限/);
    assert.ok(!bad.minutes.sum, '没读到就没有纪要');
    assert.match(bad.note, /没读到逐字稿/, 'Hola 的那句话照实说');
    assert.deepEqual(bad.links.map((l) => l.label), ['看听记']);
  });

  // 2026-12-05 GitHub 的 Windows 云电脑上，上面那条等了 20 秒没等到纪要。原因在程序：听记通知一到就算"新消息"，
  // 逐字稿这时还在读（真的 dws 要几秒）；读到一半刚好轮到"整理这一批"（别的消息带起来的，或者启动 5 秒后那一次），
  // 这条就被当成"没读到逐字稿"整理掉了，读回来以后也不会再整理。图片（还没下载完）、会议邀请（还没查日历）同理。
  it('逐字稿还在读的时候轮到整理：这条等读完再整理，不会被当成"没读到"；别的消息不用等它', async () => {
    const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-dws-'));
    fs.writeFileSync(path.join(dd, 'minutes.json'), JSON.stringify({ [MID]: { title: '机场投放讨论', duration: 437000, summary: '讨论了机场广告的投放。', paragraphs: [['杨丰宁', '机场这块我来跟进报价'], ['曾成', '那就定首都机场T3，下周三前给方案']], todos: ['下周三前出投放方案'] } }));
    fs.writeFileSync(path.join(dd, 'slow-minutes'), '4000');
    const t = await dingLinked({ dd });
    ding(t, { conversation_id: 'cid_min', sender: 'AI听记', content: msgMinutes('机场投放讨论') });
    await until(() => lines(path.join(dd, 'calls.ndjson')).some((x) => x.cmd === 'minutes'), 20000, '开始读逐字稿');
    // 读到一半，来了一条普通消息：它带起一次整理
    ding(t, { conversation_id: 'cid_he', sender: '何香', content: '下午的样品我放你桌上了' });
    const plain = await until(async () => (await t.items()).find((x) => x.fromName === '何香' && x.status !== 'new' && x.status !== 'sorting'), 20000, '普通消息整理完');
    assert.ok(plain, '别的消息不用等逐字稿');
    const ok = await until(async () => (await t.items()).find((x) => x.minutes && x.minutes.sum), 30000, '纪要');
    assert.equal(ok.minutes.state, 'ok');
    assert.deepEqual(ok.minutes.sum.conclusions, ['那就定首都机场T3，下周三前给方案']);
    assert.ok(!/没读到逐字稿/.test(ok.note || ''), '没有说"没读到"');
    const prompts = fs.readFileSync(path.join(t.h.workspace, await t.box('dingtalk'), '.hola', 'prompts.log'), 'utf8');
    assert.ok(!/逐字稿没读到/.test(prompts), '没有把还在读的那条当成"没读到"交给主脑');
    assert.match(prompts, /曾成：那就定首都机场T3/, '逐字稿读完后交给了主脑');
  });

  it('飞书：一样整理（长链接变按钮、会议邀请出会议卡）；妙记读不了就照实说', async () => {
    const t = await boot();
    await t.h.post('inbox/feishu-auth');
    fs.writeFileSync(path.join(t.ld, 'userok'), '1');
    await until(async () => { const s = await t.state(); return s.cfg.feishu && s.feishu.me; }, 10000, '授权');
    const now = Date.now() + 1000, start = minute(Date.now()) + 5 * 3600e3;
    const add = (o) => fs.appendFileSync(path.join(t.ld, 'search.ndjson'), JSON.stringify({ kind: 'dm', create_time: String(now), chat_type: 'p2p', ...o }) + '\n');
    const DOC = 'https://example.feishu.cn/docx/FAKEdoc000000000000000000001?from=from_copylink&share_token=' + 'x'.repeat(80);
    const VC = 'https://vc.feishu.cn/j/000000001';
    const MIN = 'https://example.feishu.cn/minutes/obcnfake0000000000000001?from=im_card';
    add({ message_id: 'om_1', chat_id: 'oc_1', chat_name: '陈七', sender: { id: 'ou_chen', name: '陈七' }, content: `方案在这 ${DOC} 你看下` });
    add({ message_id: 'om_2', chat_id: 'oc_2', chat_name: '周八', sender: { id: 'ou_zhou', name: '周八' }, content: `周八邀请你参加\n主题：季度复盘\n时间：${stamp(start)} - ${stamp(start + 3600e3).slice(11)}\n会议链接：${VC}` });
    add({ message_id: 'om_3', chat_id: 'oc_3', chat_name: '妙记', sender: { id: 'ou_min', name: '妙记助手' }, content: `季度复盘\n01:02:03\n周八\n妙记已生成\n${MIN}` });
    const got = await until(async () => { const x = await t.items('feishu'); return x.length === 3 && x.every((y) => y.status !== 'new' && y.status !== 'sorting') && x; }, 20000, '飞书消息');
    const doc = got.find((x) => x.fromName === '陈七'), meet = got.find((x) => x.fromName === '周八'), min = got.find((x) => x.fromName === '妙记助手');
    for (const x of got) clean(x, '飞书');
    assert.equal(doc.text, '方案在这 [链接] 你看下');
    assert.deepEqual(doc.links, [{ label: '打开文档', url: DOC, k: 'doc' }]);
    assert.deepEqual([meet.meeting.title, meet.meeting.start, meet.meeting.organizer], ['季度复盘', start, '周八']);
    assert.deepEqual(meet.links.map((l) => [l.label, l.url]), [['入会', VC]]);
    assert.ok(meet.meeting.rem && meet.meeting.rem.at === start - 10 * 60000, '主脑判断会参加：设了提醒');
    assert.equal(min.shape, 'minutes');
    assert.equal(min.minutes.state, 'failed');
    assert.match(min.minutes.err, /飞书妙记/);
    assert.deepEqual(min.links.map((l) => l.label), ['看妙记']);
  });

  it('以前收到的（正文里还是大段链接的）：重开后重新整理一次，只改显示', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-old-'));
    const env = { HOLA_DATA_DIR: path.join(dir, 'data'), HOLA_WORKSPACE: path.join(dir, 'workspace') };
    let t = await dingLinked({ env });
    ding(t, { conversation_id: 'cid_x', sender: '李四', content: '看到了吗？' });
    const first = await until(async () => { const x = await t.items(); return x.length === 1 && x[0].status !== 'sorting' && x[0]; }, 20000, '整理');
    await sleep(500);
    await t.h.stop();
    const f = path.join(env.HOLA_DATA_DIR, 'inbox.json');
    const db = JSON.parse(fs.readFileSync(f, 'utf8'));
    Object.assign(db.items[0], { text: MSG_APPROVE, status: 'fyi' });
    fs.writeFileSync(f, JSON.stringify(db));
    t = await boot({ dd: t.dd, env });
    const x = await until(async () => { const x = (await t.items()).find((y) => y.id === first.id); return x && x.links && x; }, 15000, '重新整理');
    clean(x, '旧消息');
    assert.deepEqual(x.links.map((l) => l.label), ['去审批']);
    assert.equal(x.status, 'fyi', '状态不变，不重新交给主脑');
  });
});
