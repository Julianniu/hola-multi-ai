// Hola · 飞书桥和提醒的接口。GET /api/feishu、/api/reminders；POST /api/feishu/*、/api/remind/cancel、/api/presence
// （POST 的来源检查、登录检查在 server/index.ts 里先做完）
import * as lark from './lark.ts';
import * as bridge from './bridge.ts';
import * as remind from './remind.ts';

export async function handleGet(url: URL, json: (o: any, code?: number) => void): Promise<boolean> {
  if (url.pathname === '/api/feishu') { json(await bridge.status(true)); return true; }
  if (url.pathname === '/api/reminders') { json({ reminders: remind.active() }); return true; }
  return false;
}

export async function handlePost(url: URL, json: (o: any, code?: number) => void, body: any): Promise<boolean> {
  const done = async (r: any) => { json({ ...r, feishu: await bridge.status() }, r && r.error ? 400 : 200); return true; };
  switch (url.pathname) {
    case '/api/presence': bridge.presence(body.active === true); json({ ok: true }); return true;
    case '/api/remind/cancel': { const err = remind.cancel(String(body.id || '')); json(err ? { error: err } : { ok: true }, err ? 400 : 200); return true; }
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
    case '/api/feishu/set': await bridge.setOptions({ on: typeof body.on === 'boolean' ? body.on : undefined, push: body.push ? String(body.push) : undefined }); return done({ ok: true });
    case '/api/feishu/unbind': bridge.unbind(); return done({ ok: true });
    case '/api/feishu/test': return done(await bridge.test());
  }
  return false;
}
