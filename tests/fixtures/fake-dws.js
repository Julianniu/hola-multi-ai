// 假的钉钉命令行（dws），给 tests/inbox.test.js 用。照官方技能里的约定：event consume <EventKey> --flatten -f ndjson 一行一个事件，stderr 打 "[event] ready" 后开始；
// 状态放在 HOLA_FAKE_DWS_DIR：login（测试写它 = 老板扫码登录了）、at-me.ndjson / all-direct.ndjson（有人 @老板 / 私聊老板）、
// dings.json（未读 DING 列表）、sent.ndjson（Hola 以老板身份发出的消息）
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = process.env.HOLA_FAKE_DWS_DIR;
const args = process.argv.slice(2);
const file = (n) => path.join(DIR, n);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const out = (o) => { process.stdout.write(JSON.stringify(o) + '\n'); process.exit(0); };
const fail = (code, message) => { process.stderr.write(JSON.stringify({ success: false, error: { message } }) + '\n'); process.exit(code); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (n, fallback) => { try {return JSON.parse(fs.readFileSync(file(n),'utf8'));} catch (_) {return fallback;} };
const logged = () => fs.existsSync(file('login'));

(async () => {
  const [a, b] = args;
  const expectedProfile = read('expected-profile.json', null);
  if (expectedProfile && a !== 'auth' && flag('--profile') !== expectedProfile) fail(1,'unexpected DingTalk profile');
  const actor = read('actor.json',{user_id:'u_boss',user_name:'老板'});
  if (a === 'auth' && b === 'status') { if (!logged()) fail(3, 'not logged in'); out({ success: true, authenticated: true, ...actor }); }
  if (a === 'auth' && b === 'login') {
    process.stderr.write('请用钉钉扫码或打开链接完成登录：\n  https://login.dingtalk.com/oauth2/device?user_code=DING-1234\n');
    for (let i = 0; i < 300; i++) { if (logged()) out({ success: true }); await sleep(100); }
    fail(1, 'login expired');
  }
  // 真 dws 1.0.67：+listen-im 不认 --flatten，一启动就报 unknown flag（多行 JSON）退出——5.1.13 以前就栽在这上面
  if (a === 'event' && b === '+listen-im' && args.includes('--flatten')) {
    process.stdout.write(JSON.stringify({ error: { category: 'validation', cause: 'unknown flag: --flatten', code: 3, reason: 'unknown_flag' } }, null, 2) + '\n');
    process.exit(3);
  }
  const KEYS = { user_im_message_receive_at: 'at-me', user_im_message_receive_o2o_all: 'all-direct', user_im_message_receive_user: 'sent-by-me', user_oa_approval_task_finished:'approval-finished', user_oa_approval_task_redirected:'approval-redirected' };
  if (a === 'event' && (b === '+listen-im' || (b === 'consume' && KEYS[args[2]] && args.includes('--flatten')))) {
    if (!logged()) fail(3, 'not logged in');
    const kind = b === 'consume' ? KEYS[args[2]] : flag('--kind');
    if (kind === 'sent-by-me' && flag('--user') !== actor.user_id) fail(1,'unscoped sender subscription');
    process.stderr.write(`[event] ready event_key=user_im_${kind} bus_pid=1 subscribe_id=s1\n`);
    let pos = 0, stop = false;
    process.stdin.on('end', () => { stop = true; });
    process.stdin.resume();
    while (!stop) {
      try { const t = fs.readFileSync(file(kind + '.ndjson'), 'utf8'); if (t.length > pos) { process.stdout.write(t.slice(pos)); pos = t.length; } } catch (_) {}
      await sleep(50);
    }
    process.exit(0);
  }
  if (a === 'contact' && b === 'user' && args[2] === 'get-by-open-dingtalk-id') {
    if (fs.existsSync(file('trace-lookups'))) fs.appendFileSync(file('lookups.ndjson'),JSON.stringify(flag('--id'))+'\n');
    const m = read('contacts.json',{od_boss:'u_boss'});
    if (!m[flag('--id')]) fail(1,'unknown contact'); out({success:true,result:{userId:m[flag('--id')]}});
  }
  if (a === 'ding' && b === '+list') {
    if (flag('--type') !== 'UNREAD' || flag('--cursor') !== '0') fail(1,'expected first unread page');
    const list = read('dings.json',[]).map(d => ({openDingId:d.openDingId || d.dingId}));
    const page = read('unread-page.json',{count:list.length,complete:true,messages:list});
    out({ok:true,data:page});
  }
  if (a === 'chat' && b === '+chat-messages') {
    const delay = Number(read('slow-history-ms',0)); if (delay > 0) await sleep(delay);
    const id = flag('--open-conversation-id') || flag('--open-dingtalk-id');
    if (!id || !flag('--sender')) fail(1,'scoped conversation and actor required');
    if (fs.existsSync(file('hold-history.json')) && read('hold-history.json',[]).includes(id)) {
      fs.appendFileSync(file('held-history.ndjson'),JSON.stringify(id)+'\n');
      for (let i=0;i<500 && read('hold-history.json',[]).includes(id);i++) await sleep(20);
    }
    const hist = read('history.json',{})[id] || [];
    out({messages:hist,openConversationId:flag('--open-conversation-id')});
  }
  if (a === 'oa' && b === 'approval' && args[2] === 'detail') {
    const d = read('oa.json',{})[flag('--instance-id')]; if (!d) fail(1,'unknown approval');
    out({success:true,result:d});
  }
  if (a === 'ding' && b === 'message') {
    let list = [];
    try { list = JSON.parse(fs.readFileSync(file('dings.json'), 'utf8')); } catch (_) {}
    if (fs.existsSync(file('trace-poll'))) fs.appendFileSync(file('poll-trace.ndjson'),JSON.stringify({at:Date.now(),count:list.length})+'\n');
    out({ success: true, result: { dingMessages:list, hasMore: false } });
  }
  if (a === 'chat' && b === '+messages-send') {
    // 真 dws 1.0.67：以本人身份发消息是 confirmation=user_required，不带 --yes 就拒绝（2026-11-09 老板实测）
    if (!args.includes('--yes') && !args.includes('-y')) fail(1, 'dws chat +messages-send 需要用户确认，当前环境无法交互；加 --dry-run 预览，或确认后加 --yes 执行');
    // --body-stdin：正文从 stdin 读，这时 --text 必须写成 -（真 dws 1.0.67 的帮助里就是这么说的）
    let text = flag('--text');
    if (args.includes('--body-stdin')) {
      if (text !== '-') fail(1, '--body-stdin 时正文参数必须为 -');
      text = fs.readFileSync(0, 'utf8');
    }
    fs.appendFileSync(file('sent.ndjson'), JSON.stringify({ as: flag('--as'), group: flag('--group'), openId: flag('--open-dingtalk-id'), text }) + '\n');
    out({ success: true, messageId: 'm' + Date.now() });
  }
  // 下载聊天里的图片：写一张 1x1 的 PNG 到 --output 目录
  if (a === 'chat' && b === 'message' && args[2] === 'download-media') {
    if (!flag('--message-id') || !flag('--open-conversation-id')) fail(1, 'message-id and open-conversation-id are required');
    const dir = flag('--output'), name = flag('--resource-id').replace(/^\$/, '') + '.png';
    fs.writeFileSync(path.join(dir, name), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    fs.appendFileSync(file('downloads.ndjson'), JSON.stringify({ media: flag('--resource-id'), msg: flag('--message-id'), chat: flag('--open-conversation-id') }) + '\n');
    out({ success: true, output: path.join(dir, name) });
  }
  // 下载聊天里发来的文件（钉盘）：真的 dws 回 { nodeId, savedPath, sizeBytes, success }，文件名是它自己的
  if (a === 'drive' && b === 'download') {
    if (!flag('--node')) fail(1, 'node is required');
    const dir = flag('--output'), name = '钉盘里的名字.pdf';
    fs.writeFileSync(path.join(dir, name), '%PDF-1.4 fake');
    fs.appendFileSync(file('downloads.ndjson'), JSON.stringify({ node: flag('--node') }) + '\n');
    out({ nodeId: flag('--node'), savedPath: path.join(dir, name), sizeBytes: 13, success: true, version: 1 });
  }
  // 日程详情（calendar.json：{ 日程ID: { summary, start, end, organizer, mine, status, join } }）；回的形状照真 dws 1.0.69 的 `calendar event get`
  if (a === 'calendar' && b === 'event' && args[2] === 'get') {
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file('calendar.json'), 'utf8')); } catch (_) {}
    fs.appendFileSync(file('calls.ndjson'), JSON.stringify({ cmd: 'calendar', id: flag('--id') }) + '\n');
    const e = all[flag('--id')];
    if (!e) fail(1, 'event not found');
    out({ arguments: [], success: true, result: { id: flag('--id'), summary: e.summary, status: e.status || 'confirmed', start: { dateTime: new Date(e.start).toISOString() }, end: { dateTime: new Date(e.end).toISOString() },
      organizer: { displayName: e.organizer || '', self: false }, attendees: [{ displayName: '别人', self: false, responseStatus: 'accepted' }, { displayName: '老板', self: true, responseStatus: e.mine || 'needsAction' }],
      ...(e.join ? { onlineMeetingInfo: { type: 'dingtalk', url: e.join } } : {}) } });
  }
  // 会议听记（minutes.json：{ taskUuid: { title, duration, summary, paragraphs: [[谁, 说了什么]], todos: [..] } }）；形状照真 dws 的 `minutes +detail`；没有的 = 没权限
  if (a === 'minutes' && b === '+detail') {
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file('minutes.json'), 'utf8')); } catch (_) {}
    fs.appendFileSync(file('calls.ndjson'), JSON.stringify({ cmd: 'minutes', id: flag('--id'), artifacts: flag('--artifacts') }) + '\n');
    const m = all[flag('--id')];
    if (!m) fail(1, '没有权限访问该听记');
    // 测试可以让这一步慢一点（slow-minutes 里写毫秒数）：真的 dws 读一份逐字稿要几秒
    let slow = 0; try { slow = Number(fs.readFileSync(file('slow-minutes'), 'utf8')) || 0; } catch (_) {}
    if (slow) await sleep(slow);
    out({ taskUuid: flag('--id'), complete: true, failureCount: 0,
      basic: { success: true, result: { taskUuid: flag('--id'), title: m.title, duration: m.duration || 0 } },
      summary: { success: 'true', result: { fullSummary: m.summary || '' } },
      transcript: { complete: true, pages: 1, paragraphList: (m.paragraphs || []).map(([who, say], i) => ({ paragraphId: i, nickName: who, paragraph: say, speakerDisplay: { nickName: who } })) },
      todos: { success: true, result: { items: (m.todos || []).map((t) => ({ title: t, executorList: [] })) } } });
  }
  fail(2, 'unknown command: ' + args.join(' '));
})();
