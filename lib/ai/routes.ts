// HolaBot 5.2 · 接入 AI 的接口：GET /api/ai（状态）、/api/ai/oauth/callback（浏览器登录回来）；
// POST /api/ai/{models,join,forget,oauth/start,cli/install,cli/login}
import core from '../core.js';
import * as A from './connect.ts';

const { T } = core;
const page = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><title>HolaBot</title><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#F5F6F8;color:#111827"><div style="background:#fff;border-radius:20px;padding:36px 44px;max-width:460px;text-align:center"><h1 style="font-size:22px;margin:0 0 12px">${title}</h1><p style="margin:0;color:#4B5563;line-height:1.6">${body}</p></div></body>`;
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

export async function handleGet(url: URL, json: (o: any, code?: number) => void, res: any) {
  if (url.pathname === '/api/ai') { json(A.state()); return true; }
  if (url.pathname === '/api/ai/oauth/callback') {
    const r = await A.oauthCallback(url.searchParams.get('code') || '', url.searchParams.get('state') || '');
    res.writeHead(r.ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(r.ok ? page(T('登录好了', 'Signed in'), T('可以关掉这个页面，回到 HolaBot 继续。', 'You can close this tab and go back to HolaBot.'))
      : page(T('没登录上', "Sign-in didn't finish"), esc(r.error || '')));
    return true;
  }
  return false;
}

export async function handlePost(url: URL, json: (o: any, code?: number) => void, body: any) {
  switch (url.pathname) {
    case '/api/ai/models': { const r = await A.models(String(body.platform || ''), String(body.key || '')); json(r, r.error ? 400 : 200); return true; }
    case '/api/ai/join': { const r: any = await A.join(String(body.platform || ''), String(body.key || ''), body.picks, !!body.makeMain); json(r, r.error ? 400 : 200); return true; }
    case '/api/ai/forget': json(A.forget(String(body.platform || ''))); return true;
    case '/api/ai/oauth/start': { const r: any = A.oauthStart(String(body.platform || ''), Number(url.port) || 0); json(r, r.error ? 400 : 200); return true; }
    case '/api/ai/cli/install': { A.install(String(body.id || '')); json({ ok: true }); return true; }
    case '/api/ai/cli/login': { const r: any = A.login(String(body.id || '')); json(r, r.error ? 400 : 200); return true; }
  }
  return false;
}
