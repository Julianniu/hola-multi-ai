// Hola · 飞书桥和提醒的接口。GET /api/feishu、/api/reminders；POST /api/feishu/*、/api/remind/cancel、/api/presence
// （POST 的来源检查、登录检查在 server/index.ts 里先做完）
import core from '../core.js';
import * as lark from './lark.ts';
import * as bridge from './bridge.ts';
import * as groups from './groups.ts';
import * as remind from './remind.ts';
import * as inbox from './inbox.ts';
import * as dws from './dws.ts';
import * as cards from './cards.ts';
import * as routines from './routines.ts';
import * as mail from './mail.ts';

// 外部消息（钉钉 / 飞书里找老板的消息）的设置状态：两边接没接上、开没开
async function inboxState() {
  const dcli = await dws.findCli();
  return { cfg: inbox.cfg(), pending: inbox.pending().length, errors: inbox.errors(),
    feishu: { me: inbox.cfg().feishu ? await lark.me() : null, auth: lark.userAuthState() },
    dingtalk: { installed: !!dcli, installing: dws.isInstalling(), loggedIn: dcli ? await dws.loggedIn() : false, login: dws.loginState(), streams: dws.streamState() } };
}

async function broadcastInbox() { core.broadcast({ type: 'inbox', inbox: await inboxState() }); }

export async function handleGet(url: URL, json: (o: any, code?: number) => void): Promise<boolean> {
  if (url.pathname === '/api/feishu') { json(await bridge.status(true)); return true; }
  if (url.pathname === '/api/reminders') { json({ reminders: remind.active() }); return true; }
  if (url.pathname === '/api/alerts') {
    json({
      alerts: remind.activeAlerts(),
      inbox: inbox.recent(),
      reminders: remind.active(),
      routines: routines.all().filter((r) => r.status === 'on' && r.next).slice(0, 6),
    });
    return true;
  }
  if (url.pathname === '/api/inbox') { json(await inboxState()); return true; }
  if (url.pathname === '/api/mail') { json(mail.publicState()); return true; }
  // 5.1.4 "动态"面板：Hola 的定时任务和监控、提醒、系统任务计划里队友建的任务
  if (url.pathname === '/api/routines') { json({ routines: routines.all(), reminders: remind.active(), system: await routines.systemTasks(url.searchParams.get('fresh') === '1') }); return true; }
  return false;
}

export async function handlePost(url: URL, json: (o: any, code?: number) => void, body: any): Promise<boolean> {
  const done = async (r: any) => { json({ ...r, feishu: await bridge.status() }, r && r.error ? 400 : 200); return true; };
  switch (url.pathname) {
    case '/api/presence': bridge.presence(body.active === true); json({ ok: true }); return true;
    case '/api/remind/cancel': { const err = remind.cancel(String(body.id || '')); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
    case '/api/alerts/ack': { remind.ackAlert(String(body.id || '')); json({ ok: true, alerts: remind.activeAlerts() }); return true; }
    case '/api/remind/snooze': {
      const txt = String(body.text || '').trim();
      if (!txt) { json({ error: 'empty' }, 400); return true; }
      const r = remind.snoozeAlert({ id: body.id ? String(body.id) : undefined, text: txt, conv: body.conv ? String(body.conv) : undefined, minutes: Number(body.minutes) || 10, links: Array.isArray(body.links) ? body.links : undefined });
      json({ ok: true, ...(r ? { reminder: { id: r.id, at: r.at, text: r.text } } : { skipped: true }), alerts: remind.activeAlerts() });
      return true;
    }
    case '/api/feishu/install': {
      const p = lark.install();
      // 装得慢（要下载），先回话，装好了推一次状态
      p.then(async (r) => { if (r.ok) await bridge.status(true); bridge.pushStateNow(r.error || ''); });
      return done({ ok: true });
    }
    case '/api/feishu/create': {
      const r = await lark.startCreate(async (ok) => { await bridge.status(true); if (ok) await bridge.setOptions({ on: true }); else bridge.pushStateNow(''); });
      return done(r);
    }
    case '/api/feishu/create/cancel': lark.cancelCreate(); return done({ ok: true });
    case '/api/feishu/keys': {
      const r = await lark.configWithKeys(String(body.appId || '').trim(), String(body.secret || '').trim(), body.brand === 'lark' ? 'lark' : 'feishu');
      if (r.error) return done(r);
      await bridge.status(true);
      await bridge.setOptions({ on: true });
      return done({ ok: true });
    }
    case '/api/feishu/groups/set': {
      if (typeof body.atAll === 'boolean') groups.setAtAll(body.atAll);
      if (body.id) { const err = groups.setGroup(String(body.id), !!body.open); if (err) return done({ error: err }); }
      return done({ ok: true });
    }
    case '/api/feishu/set': await bridge.setOptions({ on: typeof body.on === 'boolean' ? body.on : undefined, push: body.push ? String(body.push) : undefined }); return done({ ok: true });
    case '/api/feishu/unbind': bridge.unbind(); return done({ ok: true });
    case '/api/feishu/test': return done(await bridge.test());
    // 外部消息：飞书以你本人的身份授权（读 @我、私聊我，替你回）；钉钉装命令行、扫码登录；开关；处理一条
    case '/api/inbox/feishu-auth': {
      const r = await lark.startUserAuth(async (ok) => { inbox.resetMe(); if (ok) await inbox.setCfg({ feishu: true }); broadcastInbox(); });
      json({ ...r, inbox: await inboxState() }, r.error ? 400 : 200); return true;
    }
    case '/api/inbox/ding/install': {
      dws.install().then(() => broadcastInbox());
      json({ ok: true, inbox: await inboxState() }); return true;
    }
    case '/api/inbox/ding/login': {
      const r = await dws.startLogin(async (ok) => { if (ok) await inbox.setCfg({ dingtalk: true }); broadcastInbox(); });
      json({ ...r, inbox: await inboxState() }, r.error ? 400 : 200); return true;
    }
    case '/api/inbox/set': await inbox.setCfg(body); json({ ok: true, inbox: await inboxState() }); return true;
    // 5.1.3 卡片上的按钮：替老板说一句 / 不用回 / 发送草稿 / 重新登录
    case '/api/card/act': { const err = await cards.act(body); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
    // 5.1.5 邮箱：绑定（保存并测试）、再测一次、删掉
    case '/api/mail/setup': { const err = await mail.setup(body); json({ ...(err ? { error: err } : { ok: true }), mail: mail.publicState() }, err ? 400 : 200); return true; }
    case '/api/mail/check': { const err = await mail.check(body.addr ? String(body.addr) : undefined); json({ ...(err ? { error: err } : { ok: true }), mail: mail.publicState() }, err ? 400 : 200); return true; }
    case '/api/mail/forget': mail.forget(body.addr ? String(body.addr) : undefined); json({ ok: true, mail: mail.publicState() }); return true;
    case '/api/routines/act': { const err = routines.act(String(body.id || ''), String(body.act || '')); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
    case '/api/routines/system': { const err = await routines.systemAct(String(body.name || ''), String(body.path || ''), String(body.act || '')); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
    case '/api/card/send': { const err = await cards.send(body); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
    // 卡片上的链接按钮（去审批 / 入会 / 看听记…）：交给系统打开，钉钉的 dingtalk:// 会跳到钉钉里
    case '/api/inbox/open': { const r: any = inbox.openLink({ id: body.id ? String(body.id) : undefined, conv: body.conv ? String(body.conv) : undefined, msg: body.msg ? String(body.msg) : undefined, i: Number(body.i) || 0 }); json(r, r.error ? 400 : 200); return true; }
    case '/api/inbox/act': {
      const err = await inbox.act(String(body.id || ''), String(body.act || ''), body.text != null ? String(body.text) : undefined);
      json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true;
    }
  }
  return false;
}
