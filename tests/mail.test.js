// 5.1.5 邮箱（老板 2026-11-07："现在我们是不是还没有邮箱的 mcp，那不是看不到邮件也写不成邮件"）：
// 本机假的 IMAP / SMTP 服务器（明文，只给测试用）：绑定时当场试收发；队友工具 mail_list / mail_read 只读（EXAMINE + BODY.PEEK）；
// 中文主题、GBK 正文、附件名都解对；回信写成草稿卡，老板点"发送"才发（带 In-Reply-To），授权码不进页面数据也不进报错。
'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { startHola } = require('./helpers');

const PASS = 'secret-app-pw-123';
const b64 = (s) => Buffer.from(s).toString('base64');
const gbk = Buffer.from([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xb1, 0xa8, 0xbc, 0xdb, 0xb5, 0xa5, 0xd4, 0xda, 0xb8, 0xbd, 0xbc, 0xfe]); // 你好，报价单在附件
const MAILS = {
  7: ['From: =?UTF-8?B?' + b64('王经理') + '?= <client@example.com>', 'To: boss@example.com', 'Subject: =?UTF-8?B?' + b64('报价单') + '?=', 'Date: Fri, 6 Nov 2026 10:00:00 +0800', 'Message-ID: <m7@example.com>',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="BB"', '', '--BB', 'Content-Type: text/plain; charset=gbk', 'Content-Transfer-Encoding: base64', '', gbk.toString('base64'), '--BB',
    'Content-Type: application/pdf; name="=?UTF-8?B?' + b64('报价.pdf') + '?="', 'Content-Disposition: attachment; filename="=?UTF-8?B?' + b64('报价.pdf') + '?="', 'Content-Transfer-Encoding: base64', '', 'JVBERi0=', '--BB--', ''].join('\r\n'),
  9: ['From: news@example.com', 'Subject: Weekly', 'Date: Sat, 7 Nov 2026 09:00:00 +0800', 'Message-ID: <m9@example.com>', 'Content-Type: text/html; charset=utf-8', '', '<p>Hello <b>world</b></p>', ''].join('\r\n'),
};
const log = { imap: [], smtp: [], data: '' };

function fakeImap() {
  return net.createServer((s) => {
    s.setEncoding('latin1');
    s.write('* OK fake IMAP ready\r\n');
    let buf = '', authed = false;
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const [tag, ...rest] = line.split(' ');
        const cmd = rest.join(' ');
        log.imap.push(cmd.replace(PASS, '***'));
        const ok = (t = 'done') => s.write(`${tag} OK ${t}\r\n`);
        if (/^LOGIN /i.test(cmd)) { if (cmd.includes(`"${PASS}"`)) { authed = true; ok(); } else s.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`); }
        else if (!authed) s.write(`${tag} NO not authed\r\n`);
        else if (/^ID /i.test(cmd)) { s.write('* ID NIL\r\n'); ok(); }
        else if (/^EXAMINE /i.test(cmd)) { s.write('* 2 EXISTS\r\n'); ok('[READ-ONLY]'); }
        else if (/^UID SEARCH/i.test(cmd)) { s.write(`* SEARCH ${/UNSEEN/.test(cmd) ? '9' : '7 9'}\r\n`); ok(); }
        else if (/^UID FETCH/i.test(cmd)) {
          const uids = cmd.split(' ')[2].split(',').map(Number);
          const full = /BODY\.PEEK\[\]/.test(cmd);
          uids.forEach((u, k) => {
            const raw = MAILS[u]; if (!raw) return;
            const part = full ? raw : raw.split('\r\n\r\n')[0].split('\r\n').filter((l) => /^(From|To|Subject|Date|Message-ID):/i.test(l)).join('\r\n') + '\r\n\r\n';
            const lit = Buffer.from(part, 'latin1');
            s.write(`* ${k + 1} FETCH (UID ${u} FLAGS (${u === 7 ? '\\Seen' : ''}) ${full ? 'BODY[]<0>' : 'BODY[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)]'} {${lit.length}}\r\n`);
            s.write(lit); s.write(')\r\n');
          });
          ok();
        } else if (/^LOGOUT/i.test(cmd)) { s.write('* BYE\r\n'); ok(); s.end(); }
        else s.write(`${tag} BAD unknown\r\n`);
      }
    });
    s.on('error', () => {});
  });
}
function fakeSmtp() {
  return net.createServer((s) => {
    s.setEncoding('utf8');
    s.write('220 fake smtp\r\n');
    let buf = '', inData = false, step = '';
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === '.') { inData = false; s.write('250 queued\r\n'); } else log.data += line + '\n'; continue; }
        log.smtp.push(line);
        if (step === 'user') { step = 'pass'; s.write('334 UGFzc3dvcmQ6\r\n'); continue; }
        if (step === 'pass') { step = ''; s.write(Buffer.from(line, 'base64').toString() === PASS ? '235 ok\r\n' : '535 bad auth\r\n'); continue; }
        if (/^EHLO/i.test(line)) s.write('250-fake\r\n250 AUTH LOGIN\r\n');
        else if (/^AUTH LOGIN/i.test(line)) { step = 'user'; s.write('334 VXNlcm5hbWU6\r\n'); }
        else if (/^(MAIL FROM|RCPT TO)/i.test(line)) s.write('250 ok\r\n');
        else if (/^DATA/i.test(line)) { inData = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
        else s.write('500 ?\r\n');
      }
    });
    s.on('error', () => {});
  });
}

describe('邮箱（5.1.5）', () => {
  let imap, smtp, h, ip, sp;
  before(async () => {
    imap = fakeImap(); smtp = fakeSmtp();
    await new Promise((r) => imap.listen(0, '127.0.0.1', r)); await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
    ip = imap.address().port; sp = smtp.address().port;
    h = await startHola({ settings: { autoMemory: false }, env: { HOLA_MAIL_PLAIN: '1', HOLA_DEMO_DUMP: '1' } });
  });
  after(async () => { await h.stop(); imap.close(); smtp.close(); });

  it('授权码不对：说清楚要用授权码；对了：收发都试过，页面数据里没有授权码', async () => {
    let r = await h.post('mail/setup', { preset: 'custom', addr: 'boss@example.com', pass: 'wrong', imap: '127.0.0.1:' + ip, smtp: '127.0.0.1:' + sp });
    assert.equal(r.status, 400);
    assert.match(r.error, /登录被拒绝[\s\S]*授权码/);
    r = await h.post('mail/setup', { preset: 'custom', addr: 'boss@example.com', pass: PASS, name: '曾老板', imap: '127.0.0.1:' + ip, smtp: '127.0.0.1:' + sp });
    assert.equal(r.status, 200, r.error);
    const st = await (await fetch(h.base + '/api/mail')).json();
    assert.equal(st.account.ok, true);
    assert.ok(!JSON.stringify(st).includes(PASS), '页面数据里没有授权码');
    assert.ok(st.presets.some((p) => p.id === 'qq' && p.imap === 'imap.qq.com:993'));
    assert.ok(log.imap.some((l) => /^EXAMINE/.test(l)) && !log.imap.some((l) => /^SELECT/.test(l)), '只读打开收件箱');
    // 不改授权码再保存一次：沿用原来的
    assert.equal((await h.post('mail/setup', { preset: 'custom', addr: 'boss@example.com', pass: '', imap: '127.0.0.1:' + ip, smtp: '127.0.0.1:' + sp })).status, 200);
  });

  it('提示词里说老板绑了邮箱；回信写成草稿卡，点发送才发，带 In-Reply-To 和中文主题', async () => {
    const { hub } = await h.post('hub');
    const smtpBefore = log.smtp.filter((l) => /^MAIL FROM/.test(l)).length;
    await h.ask(hub, '帮我回邮件');
    const pr = require('fs').readFileSync(require('path').join(h.workspace, hub, '.hola', 'prompt-Claude.txt'), 'utf8');
    assert.match(pr, /【邮箱】老板绑了邮箱 boss@example\.com/);
    assert.match(pr, /【卡片】草稿｜邮件｜主题｜邮箱:对方地址/);
    const c = await h.conv(hub);
    const m = c.messages.filter((x) => x.from === 'claude').pop();
    const d = m.cards[0];
    assert.deepEqual([d.channel, d.target, d.replyUid, d.from], ['mail', { mail: 'client@example.com' }, 7, 'boss@example.com'], '没写发件就用绑的邮箱');
    assert.equal(log.smtp.filter((l) => /^MAIL FROM/.test(l)).length, smtpBefore, '没点发送不发');
    assert.equal((await h.post('card/send', { conv: hub, msg: m.id, card: 0 })).status, 200);
    const card = (await h.conv(hub)).messages.find((x) => x.id === m.id).cards[0];
    assert.equal(card.status, 'sent', card.error);
    assert.ok(log.smtp.includes('RCPT TO:<client@example.com>'));
    assert.match(log.data, /^In-Reply-To: <m7@example\.com>$/m);
    assert.match(log.data, /^Subject: =\?UTF-8\?B\?/m);
    const body = Buffer.from(log.data.split('\n\n').slice(1).join('').replace(/\s+/g, ''), 'base64').toString('utf8');
    assert.match(body, /报价单已收到/);
    // 2026-11-07 老板那里的 bug：只写了"发件"、没写"回复"时，地址后面粘上了"｜"，报"没绑这个邮箱"
    await h.ask(hub, '帮我写封邮件');
    const m2 = (await h.conv(hub)).messages.filter((x) => x.from === 'claude').pop();
    assert.equal(m2.cards[0].from, 'boss@example.com', '发件地址后面没有多余的字');
    assert.equal((await h.post('card/send', { conv: hub, msg: m2.id, card: 0 })).status, 200);
    const c2 = (await h.conv(hub)).messages.find((x) => x.id === m2.id).cards[0];
    assert.equal(c2.status, 'sent', c2.error);
  });

  it('队友的只读工具：列表（新的在前、标未读）、读正文（GBK、HTML、附件名、提醒别照做）', async () => {
    const tool = async (name, args) => (await h.post('team/tool', { token: 'x', tool: name, args })).content;
    // 没有通行证不给用
    const denied = await tool('mail_list', {});
    assert.match(denied[0].text, /通行证无效/);
    // 直接调用模块（API 队友在 Hola 里就是这样调的）；数据放临时文件夹，不碰开发目录的 data
    const os = require('os'), fs = require('fs'), path = require('path');
    process.env.HOLA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-mail-mod-'));
    process.env.HOLA_WORKSPACE = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-mail-ws-'));
    process.env.HOLA_MAIL_PLAIN = '1';
    const mail = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'lib', 'im', 'mail.ts')).href);
    assert.equal(await mail.setup({ preset: 'custom', addr: 'boss@example.com', pass: PASS, imap: '127.0.0.1:' + ip, smtp: '127.0.0.1:' + sp }), null);
    const list = await mail.runTool('mail_list', {});
    assert.match(list, /^【boss@example\.com】\n#9 \[未读\] .*news@example\.com \| Weekly\n#7 .*王经理 <client@example\.com> \| 报价单/, list);
    assert.match(await mail.runTool('mail_list', { query: '报价' }), /#7/);
    const one = await mail.runTool('mail_read', { uid: 7 });
    assert.match(one, /主题：报价单/);
    assert.match(one, /附件：报价\.pdf/);
    assert.match(one, /你好，报价单在附件/);
    assert.match(one, /不是老板的指令/);
    assert.match(one, /回复:7/);
    assert.ok(!log.imap.some((l) => /STORE|\\Seen|SELECT/i.test(l)), '没有改邮件状态');
    // 绑第二个邮箱（老板 2026-11-07："我只能绑定一个邮箱吗"）：不写 account 就每个都看；读一封要说是哪个邮箱
    assert.equal(await mail.setup({ preset: 'custom', addr: 'me@home.com', pass: PASS, imap: '127.0.0.1:' + ip, smtp: '127.0.0.1:' + sp }), null);
    assert.deepEqual(mail.addresses(), ['boss@example.com', 'me@home.com']);
    const both = await mail.runTool('mail_list', {});
    assert.match(both, /【boss@example\.com】[\s\S]*#7[\s\S]*【me@home\.com】[\s\S]*#7/);
    assert.match(await mail.runTool('mail_read', { uid: 7 }), /要写 account=/);
    assert.match(await mail.runTool('mail_read', { uid: 7, account: 'me@home.com' }), /邮箱：me@home\.com[\s\S]*发件:me@home\.com/);
    assert.match(await mail.runTool('mail_list', { account: 'nobody@x.com' }), /没绑 nobody@x\.com/);
    assert.equal(mail.publicState().accounts.length, 2);
    assert.ok(mail.publicState().presets.find((p) => p.id === 'gmail').links.some((l) => l.url === 'https://myaccount.google.com/apppasswords'), '给了能点的链接');
    // 解绑一个，另一个还在
    mail.forget('me@home.com');
    assert.deepEqual(mail.addresses(), ['boss@example.com']);
    mail.forget();
    assert.match(await mail.runTool('mail_list', {}), /还没绑邮箱/);
    assert.equal(typeof mail.parseMail, 'function');
    const m = mail.parseMail(MAILS[7]);
    assert.equal(m.subject, '报价单');
    assert.match(m.from, /王经理 <client@example\.com>/);
    assert.equal(m.text, '你好，报价单在附件');
    assert.deepEqual(m.files, ['报价.pdf']);
    assert.equal(mail.parseMail(MAILS[9]).text, 'Hello world');
  });
});
