// Hola · 上传类的 POST（头像、技能包、资料库、对话附件）（5.0 起从 lib/http.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
const { ATTACH_DIR, DATA_DIR, broadcast, profile, publicProfile } = core;
import convStore from '../convs.js';
const { finishAttachment, convDir, convs, uniqueName } = convStore;
import skillStore from '../skills.js';
const { broadcastSkills, importSkill } = skillStore;
import library from '../library.js';
const { LIBRARY_DIR } = library;
import * as code from '../code/routes.ts';

export async function handleUpload(req: any, res: any, url: URL, json: (o: any, code?: number) => void): Promise<any> {
  const done = (o: any, code?: number) => { json(o, code); return true; };
    if (url.pathname === '/api/profile/avatar') {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[String(req.headers['content-type']).split(';')[0]];
      if (!ext) { res.writeHead(400); return res.end('only png/jpeg/webp'); }
      const chunks = []; let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 5e6) req.destroy(); else chunks.push(d); });
      req.on('end', () => {
        for (const e of ['png', 'jpg', 'webp']) { try { fs.unlinkSync(path.join(DATA_DIR, 'avatar.' + e)); } catch (_) {} }
        fs.writeFileSync(path.join(DATA_DIR, 'avatar.' + ext), Buffer.concat(chunks));
        broadcast({ type: 'profile', profile: publicProfile() });
        json({ ok: true, profile: publicProfile() });
      });
      return true;
    }

    // 外观 → 我的图片：放在压花玻璃后面的那张图，存在数据文件夹里（data/look/photo.*），只在这台电脑上
    if (url.pathname === '/api/look/photo') {
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[String(req.headers['content-type']).split(';')[0]];
      if (!ext) { res.writeHead(400); return res.end('only png/jpeg/webp'); }
      const chunks = []; let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 12e6) req.destroy(); else chunks.push(d); });
      req.on('end', () => {
        const dir = path.join(DATA_DIR, 'look');
        fs.mkdirSync(dir, { recursive: true });
        for (const e of ['png', 'jpg', 'webp']) { try { fs.unlinkSync(path.join(dir, 'photo.' + e)); } catch (_) {} }
        fs.writeFileSync(path.join(dir, 'photo.' + ext), Buffer.concat(chunks));
        json({ ok: true, v: Date.now() });
      });
      return true;
    }

    if (url.pathname === '/api/skills/import') {
      const chunks = []; let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 20e6) req.destroy(); else chunks.push(d); });
      req.on('end', () => {
        try { const id = importSkill(Buffer.concat(chunks), url.searchParams.get('name') || 'SKILL.md'); broadcastSkills(); json({ ok: true, id }); }
        catch (e) { json({ error: e.message }, 400); }
      });
      return true;
    }

    if (url.pathname === '/api/library/upload') {
      fs.mkdirSync(LIBRARY_DIR, { recursive: true });
      const name = uniqueName(LIBRARY_DIR, url.searchParams.get('name') || 'file');
      const dest = path.join(LIBRARY_DIR, name);
      const ws = fs.createWriteStream(dest);
      let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 500e6) { req.destroy(); ws.destroy(); fs.rm(dest, () => {}); } });
      req.pipe(ws);
      ws.on('finish', () => { broadcast({ type: 'library' }); json({ ok: true, id: 'lib:' + name, name }); });
      ws.on('error', (e) => json({ error: e.message }, 500));
      return true;
    }

    if (url.pathname === '/api/upload') {
      const c = convs.get(url.searchParams.get('conv'));
      if (!c) return done({ error: 'no conv' }, 404);
      const dir = path.join(convDir(c), ATTACH_DIR);
      fs.mkdirSync(dir, { recursive: true });
      const name = uniqueName(dir, url.searchParams.get('name') || 'file');
      const dest = path.join(dir, name);
      const ws = fs.createWriteStream(dest);
      let size = 0;
      req.on('data', (d) => { size += d.length; if (size > 500e6) { req.destroy(); ws.destroy(); fs.rm(dest, () => {}); } });
      req.pipe(ws);
      ws.on('finish', () => json(finishAttachment(c, `${ATTACH_DIR}/${name}`)));
      ws.on('error', (e) => json({ error: e.message }, 500));
      return true;
    }

  return false;
}
