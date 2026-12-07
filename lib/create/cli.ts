// Hola 5.4 · 创作模式：用已经登录的 Codex 出图（老板 2026-11-10："我有了 gpt 的 cli 之后，我就能生图了才对"）。
// Codex 命令行自带出图工具，走的是用户自己的 ChatGPT 订阅，不用另外填 Key。所以这一家没有要填的东西：
// 这台电脑上的 Codex 队友在线、登录着，就算"已接好"。每生成一张 = 后台跑一次 codex exec（只读沙箱、不留会话），
// 图先落在 Codex 自己的 generated_images/<会话号>/ 里，取回来以后把那份删掉。
// 实测（2026-11-10，codex-cli 0.162.1）：一张大约 80 秒，1254×1254 的 PNG。只能出图，不能出视频。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import core from '../core.js';
import membersMod from '../members.js';
import * as Prov from './providers.ts';

const { DEMO, T } = core;
const { members, spawnMember, cleanEnv, killTree, decodeOut, CODEX_GONE_RE, codexListed, codexMarkGone, codexUsable } = membersMod;

const IMG = /\.(png|jpe?g|webp)$/i;
const TIMEOUT = Number(process.env.HOLA_CODEX_IMAGE_MS) || 8 * 60e3;

// 这台电脑上的 Codex 队友（走命令行的那个；切到"中转站 / API"的不算，那边没有出图工具）
function mate(): any | null {
  for (const m of Object.values<any>(members)) if (m.enabled && m.type !== 'api' && m.parser === 'codex-json') return m;
  return null;
}
function ready() {
  if (DEMO && process.env.HOLA_CREATE_CODEX !== '1') return false;   // 演示模式里的 Codex 是假的
  const m = mate();
  return !!m && !!m.online && !!m.resolved && m.login !== 'no';
}
function status() {
  const m = mate();
  if (!m) return T('这台电脑上没有 Codex 队友（或者它切到了中转站 / API）。到 设置 → 接入 AI 装好并登录 Codex 就能用。', 'No Codex teammate on this PC (or it is in relay / API mode). Install and sign in to Codex in Settings → Connect AI.');
  if (!m.online || !m.resolved) return T('Codex 现在不在线。到 设置 → 接入 AI 装好并登录。', 'Codex is offline. Install and sign in under Settings → Connect AI.');
  if (m.login === 'no') return T('Codex 还没登录。到 设置 → 接入 AI 点登录。', 'Codex is not signed in. Sign in under Settings → Connect AI.');
  if (plan() === 'free') return FREE();
  return T('Codex 已登录，可以直接用，不用填 Key。', 'Codex is signed in. Ready to use, no key needed.');
}

const SHAPE: Record<string, [string, string]> = {
  '1:1': ['正方形', 'square'], '3:2': ['横向', 'landscape'], '4:3': ['横向', 'landscape'], '16:9': ['横向宽屏', 'wide landscape'],
  '2:3': ['竖向', 'portrait'], '3:4': ['竖向', 'portrait'], '9:16': ['竖向长图', 'tall portrait'],
};
function promptFor(req: Prov.Req, refs: string[]) {
  const shape = SHAPE[req.ratio] || SHAPE['1:1'];
  const qual = req.quality === 'ultra' ? 'Ultra-high detail, sharp textures, refined lighting.' : req.quality === 'standard' ? 'Clean, balanced detail.' : '';
  return [
    'Generate exactly ONE image with your built-in image generation tool (image_gen). Call the tool directly.',
    'Do not read skill files, do not run shell commands, do not write or move any files yourself, and do not ask questions.',
    `Aspect ratio: ${req.ratio} (${shape[1]}).`,
    qual,
    refs.length ? `The ${refs.length} attached image(s) are references from the user (subject, style or composition). Follow them as the request below says.` : '',
    'The request, in the user\'s own words (use it as the image prompt; keep its language for any text that appears in the picture):',
    '<<<', req.prompt || '(no text: make a new image based on the attached reference)', '>>>',
    'When the image is done, reply with only the absolute path of the saved image file.',
  ].filter(Boolean).join('\n');
}

const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
// 登录的 ChatGPT 账号是哪一档（只读登录凭证里写的套餐名，别的都不碰）。免费版的 Codex 没有出图工具：
// 2026-11-10 下午老板的账号变成 free 以后，模型说 "Unable to call the image generation tool in this environment"。
let planAt = 0, planIs = '';
function plan(): string {
  if (Date.now() - planAt < 60e3) return planIs;
  planAt = Date.now(); planIs = '';
  try {
    const j = JSON.parse(fs.readFileSync(path.join(codexHome(), 'auth.json'), 'utf8'));
    const t = String((j.tokens && j.tokens.id_token) || '').split('.')[1] || '';
    const p = JSON.parse(Buffer.from(t, 'base64url').toString('utf8'));
    planIs = String((p['https://api.openai.com/auth'] || {}).chatgpt_plan_type || '').toLowerCase();
  } catch (_) {}
  return planIs;
}
const FREE = () => T('这台电脑上 Codex 登录的 ChatGPT 账号现在是免费版，免费版的 Codex 不带出图工具。订阅 Plus 或以上（或者换一个有订阅的账号重新登录 Codex）就能用。', 'The ChatGPT account signed in to Codex on this PC is on the free plan, and Codex on the free plan has no image tool. Subscribe to Plus or above (or sign Codex in with an account that has a plan).');
const NOISE = /unrecognized configuration setting|is ignored\.?$|service tier .* will be omitted|^Model metadata for /i;
// Codex 报的错常常是一段 JSON（{"type":"error","error":{"message":…}}），只留里面那句话
function plain(s: string) { try { const j = JSON.parse(s); return String((j.error && j.error.message) || j.message || s); } catch (_) { return s; } }
class ModelGone extends Error {}

function one(m: any, req: Prov.Req, model: string): Promise<{ b64: string; mime: string }> {
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hola-codex-img-'));
    const refs = req.refs.map((r, i) => { const f = path.join(dir, 'ref-' + (i + 1) + (/jpe?g/.test(r.mime) ? '.jpg' : /webp/.test(r.mime) ? '.webp' : '.png')); fs.writeFileSync(f, Buffer.from(r.b64, 'base64')); return f; });
    const out = path.join(dir, 'last.txt');
    // 配置里 exec 之前的部分原样保留（一般是空的），后面换成这次出图要的参数
    const base: string[] = Array.isArray(m.args) ? m.args : [];
    const cut = base.indexOf('exec');
    const args = [...(cut > 0 ? base.slice(0, cut) : []), 'exec', '--json', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', ...(model ? ['-m', model] : []), ...(quick(model) ? ['-c', 'model_reasoning_effort=low'] : []), ...refs.flatMap((f) => ['-i', f]), '-o', out, '-'];
    let child: any, done = false, buf = '', err = '', thread = '', lastMsg = '', gone = false;
    const problems: string[] = [];
    const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} };
    const finish = (e: Error | null, v?: { b64: string; mime: string }) => {
      if (done) return; done = true;
      clearTimeout(timer); req.signal.removeEventListener('abort', onAbort);
      cleanup();
      if (e) reject(e); else resolve(v!);
    };
    const onAbort = () => { killTree(child); finish(new Error('stopped')); };
    const timer = setTimeout(() => { killTree(child); finish(new Error(T('等了太久，Codex 还没把图做出来', 'Codex took too long to make the image'))); }, TIMEOUT);
    try { child = spawnMember(m, args, { cwd: dir, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e: any) { finish(new Error(T('启动不了 Codex：', "Can't start Codex: ") + (e && e.message || e))); return; }
    req.signal.addEventListener('abort', onAbort, { once: true });
    const line = (l: string) => {
      let e: any; try { e = JSON.parse(l); } catch (_) { return; }
      if (e.type === 'thread.started' && e.thread_id) thread = String(e.thread_id);
      const it = e.item;
      if (it && it.type === 'agent_message' && it.text) lastMsg = String(it.text);
      if (it && it.type === 'error' && it.message && !NOISE.test(it.message)) problems.push(String(it.message));
      if ((e.type === 'error' || e.type === 'turn.failed') && (e.message || (e.error && e.error.message))) {
        const raw = String(e.message || e.error.message);
        if (CODEX_GONE_RE.test(raw)) gone = true;
        const p = plain(raw);
        if (!problems.includes(p)) problems.push(p);
      }
    };
    child.stdout.on('data', (d: Buffer) => { buf += decodeOut(d); let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    child.stderr.on('data', (d: Buffer) => { err = (err + decodeOut(d)).slice(-2000); });
    child.on('error', (e: any) => finish(new Error(T('启动不了 Codex：', "Can't start Codex: ") + e.message)));
    child.on('close', () => {
      if (done) return;
      if (buf.trim()) line(buf);
      // 图在哪：先看这次会话自己的文件夹，再看它最后那句话里报的路径
      const root = path.join(codexHome(), 'generated_images');
      let file = '';
      const own = thread && /^[\w-]+$/.test(thread) ? path.join(root, thread) : '';
      try {
        if (own) {
          const list = fs.readdirSync(own).filter((f) => IMG.test(f)).map((f) => ({ f: path.join(own, f), t: fs.statSync(path.join(own, f)).mtimeMs })).sort((a, b) => b.t - a.t);
          if (list.length) file = list[0].f;
        }
      } catch (_) {}
      if (!file) {
        let said = lastMsg; try { said = fs.readFileSync(out, 'utf8') || said; } catch (_) {}
        const p = said.trim().split(/\r?\n/).pop()!.trim().replace(/^["'`]|["'`]$/g, '');
        try { if (p && path.isAbsolute(p) && IMG.test(p) && fs.statSync(p).isFile()) file = p; } catch (_) {}
      }
      if (!file && gone) { finish(new ModelGone(problems.join('；'))); return; }
      if (!file) {
        planAt = 0;
        if (plan() === 'free') { finish(new Error(T('Codex 没有做出图片：', 'Codex made no image: ') + FREE())); return; }
        const why = problems.join('；') || lastMsg || err.trim().split(/\r?\n/).filter(Boolean).pop() || '';
        finish(new Error(T('Codex 没有做出图片', 'Codex made no image') + (why ? '：' + why.slice(0, 400) : T('（可能是订阅额度用完了，或者没登录）', ' (the plan quota may be used up, or it is not signed in)'))));
        return;
      }
      let data: Buffer;
      try { data = fs.readFileSync(file); } catch (e: any) { finish(new Error(T('读不到 Codex 存的图：', "Can't read the image Codex saved: ") + e.message)); return; }
      // Codex 那边的那份不留（只删这次会话自己的文件夹）
      try { if (own && path.dirname(file) === own) fs.rmSync(own, { recursive: true, force: true }); } catch (_) {}
      finish(null, { b64: data.toString('base64'), mime: /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.webp$/i.test(file) ? 'image/webp' : 'image/png' });
    });
    try { child.stdin.end(promptFor(req, refs)); } catch (_) {}
  });
}

// 思考深度：出图只是让它调一下出图工具，用不着深想；这个模型支持 low 就用 low（快，也省额度）
function quick(model: string) { const x = codexListed().find((y: any) => y.id === model); return !!x && x.efforts.includes('low'); }
// 用哪个模型：跟 Codex 队友用同一个；ChatGPT 账号不让用（会变）就换成 Codex 自己列出来的能用的，最多换三次
async function withModel(m: any, req: Prov.Req) {
  let model = String(m.model || '');
  for (let i = 0; ; i++) {
    const use = codexUsable(model);
    if (use != null) model = use;
    try { return await one(m, req, model); }
    catch (e: any) {
      if (!(e instanceof ModelGone)) throw e;
      codexMarkGone(model);
      const next = codexUsable(model);
      if (i >= 3 || next == null || next === model) throw new Error(T('你的 ChatGPT 账号现在不让 Codex 用这些模型：', "Your ChatGPT account doesn't let Codex use these models right now: ") + (e.message || '').slice(0, 300));
    }
  }
}

Prov.register({
  id: 'codex', name: T('Codex（ChatGPT 订阅）', 'Codex (ChatGPT plan)'), mark: 'Cx', color: '#111827', get: '', fields: [], tested: true,
  models: [{ id: 'image', name: T('GPT 生图', 'GPT image'), kind: 'image', refs: 4, maxN: 4, ratios: ['1:1', '3:4', '4:3', '3:2', '2:3', '16:9', '9:16'] }],
  ready, status,
  hint: T('不用填 Key：用的是这台电脑上已经登录的 Codex，占你 ChatGPT 订阅的额度。一张大约一两分钟，只能出图，不能出视频。', 'No key needed: it uses the Codex already signed in on this PC and your ChatGPT plan quota. About a minute or two per image; images only, no video.'),
  test: async () => status(),
  image: async (_cfg, req) => {
    const m = mate();
    if (!m || !ready()) throw new Error(status());
    // 要几张就各跑一次（一次只让它出一张，最稳）。先拿一张探路：账号不让用这个模型就换一个，再出剩下的
    const first = await withModel(m, req);
    const rest = await Promise.all(Array.from({ length: req.n - 1 }, () => withModel(m, req)));
    return { files: [first, ...rest] };
  },
}, true);
