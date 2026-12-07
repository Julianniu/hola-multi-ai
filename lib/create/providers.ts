// Hola 5.0 · 创作模式：各家出图 / 出视频的接口。用户在 设置 → 创作模型 里填自己的 Key，只存在这台电脑上（data/create-keys.json），
// 页面上只露末尾 4 位，出错信息里也不带 Key。没拿 Key 实测过的记在 tested: false（只给我们自己看，界面上不标；老板 2026-11-08）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import core from '../core.js';

const { DATA_DIR, DEMO, T } = core;

export type Ref = { mime: string; b64: string; name: string };
export type Req = { model: string; prompt: string; ratio: string; n: number; refs: Ref[]; duration?: number; resolution?: string; quality?: string; negativePrompt?: string; style?: string; seed?: number; audio?: boolean; signal: AbortSignal };
export type Out = { files: { url?: string; b64?: string; mime?: string }[] };
export type ModelDef = { id: string; name: string; kind: 'image' | 'video'; refs?: number; maxN?: number; ratios?: string[]; durations?: number[]; resolutions?: string[]; audio?: boolean; note?: string };
export type Field = { key: string; label: string; secret?: boolean; placeholder?: string; optional?: boolean };
export type Provider = {
  id: string; name: string; mark: string; color: string; get: string; doc?: string; fields: Field[]; models: ModelDef[]; tested?: boolean; custom?: boolean;
  image?: (cfg: any, req: Req) => Promise<Out>; video?: (cfg: any, req: Req, onTask: (id: string) => void) => Promise<Out>;
  test?: (cfg: any) => Promise<string>; hint?: string;
  // 不用填 Key 的（比如这台电脑上已经登录的命令行）：能不能用由 ready() 说了算，status() 是给用户看的一句现状
  ready?: () => boolean; status?: () => string;   // 自己的"保存并测试"（返回一句话）和设置页里那句说明，本机扩展用
};

// ---------------------------------------------------------------- Key 的存取（不发给页面）

const KEYS_FILE = path.join(DATA_DIR, 'create-keys.json');
let keys: Record<string, any> = {};
try { keys = JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')); } catch (_) { keys = {}; }
function saveKeys() { fs.writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2)); try { fs.chmodSync(KEYS_FILE, 0o600); } catch (_) {} }
export function config(id: string): any | null {
  const p = get(id);
  if (!p) return null;
  if (id === 'demo' && DEMO) return {};
  if (p.ready) return p.ready() ? (keys[id] || {}) : null;
  const k = keys[id];
  if (!k) return null;
  return p.fields.every((f) => f.optional || String(k[f.key] || '').trim()) ? k : null;
}
export function setConfig(id: string, fields: Record<string, any>) {
  const p = get(id);
  if (!p) return false;
  const cur = keys[id] || {};
  for (const f of p.fields) {
    const v = fields[f.key];
    if (v && typeof v === 'object' && v.keep) continue;   // 页面上没改（看到的是遮住的）就保持原样
    if (typeof v === 'string') cur[f.key] = v.trim();
  }
  if (typeof fields.enabled === 'boolean') cur.enabled = fields.enabled;
  keys[id] = cur;
  saveKeys();
  return true;
}
export function forget(id: string) { delete keys[id]; saveKeys(); }
const mask = (v: string) => (v ? '••••' + String(v).slice(-4) : '');
// 出错信息里不许出现 Key
export function scrub(s: string) {
  let out = String(s || '');
  for (const k of Object.values(keys)) for (const v of Object.values(k || {})) if (typeof v === 'string' && v.length >= 8) out = out.split(v).join('••••');
  return out.replace(/(Bearer\s+)[\w.\-]{12,}/g, '$1••••');
}

export function publicList() {
  return all().map((p) => {
    const k = keys[p.id] || {};
    return {
      id: p.id, name: p.name, mark: p.mark, color: p.color, get: p.get, doc: p.doc || '', tested: !!p.tested, hint: p.hint || '',
      fields: p.fields.map((f) => ({ key: f.key, label: f.label, secret: !!f.secret, placeholder: f.placeholder || '', optional: !!f.optional, value: f.secret ? mask(k[f.key] || '') : k[f.key] || '' })),
      noKey: !!p.ready, status: p.status ? p.status() : '',
      ready: !!config(p.id), enabled: k.enabled !== false, models: p.models, lastTest: k.lastTest || null,
    };
  });
}

// ---------------------------------------------------------------- 公用的小工具

async function call(url: string, init: any, signal: AbortSignal): Promise<any> {
  let r: Response;
  try { r = await fetch(url, { ...init, signal }); }
  catch (e: any) { throw new Error(T('连不上接口：', "Can't reach the API: ") + ((e.cause && (e.cause.code || e.cause.message)) || e.message)); }
  const t = await r.text();
  let j: any = null;
  try { j = JSON.parse(t); } catch (_) {}
  if (!r.ok) {
    const msg = j && (j.error && (j.error.message || j.error.code || j.error) || j.message || j.msg || j.base_resp && j.base_resp.status_msg) || t.slice(0, 300);
    throw new Error(`HTTP ${r.status}：${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  return j ?? t;
}
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((res, rej) => { const t = setTimeout(res, ms); signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('stopped')); }, { once: true }); });
const dataUri = (r: Ref) => `data:${r.mime};base64,${r.b64}`;
// 比例 → 像素（各家常用的尺寸）
const SIZE: Record<string, string> = { '1:1': '1024x1024', '3:4': '864x1152', '4:3': '1152x864', '16:9': '1280x720', '9:16': '720x1280', '2:3': '832x1248', '3:2': '1248x832' };
const sizeOf = (ratio: string, map = SIZE) => map[ratio] || map['1:1'];
// 等异步任务做完：每隔几秒问一次，最多等 20 分钟
async function poll<T>(fn: () => Promise<{ done: boolean; out?: T; error?: string }>, signal: AbortSignal, every = 4000, max = 20 * 60e3): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const r = await fn();
    if (r.error) throw new Error(r.error);
    if (r.done) return r.out as T;
    if (Date.now() - t0 > max) throw new Error(T('等了 20 分钟还没做完', 'Not done after 20 minutes'));
    await sleep(every, signal);
  }
}

// ---------------------------------------------------------------- 通用：OpenAI 兼容的出图接口（OpenAI、各家中转站）

async function openaiImages(base: string, key: string, req: Req, extra: any = {}): Promise<Out> {
  const b = base.replace(/\/+$/, '');
  const j = await call(b + '/images/generations', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ model: req.model, prompt: req.prompt, n: req.n, size: sizeOf(req.ratio), ...extra }) }, req.signal);
  return { files: (j.data || []).map((x: any) => (x.b64_json ? { b64: x.b64_json, mime: 'image/png' } : { url: x.url })) };
}

// ---------------------------------------------------------------- 演示模式：不连网，画几张彩色的图（试界面用）

function crc32(buf: Buffer) { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; }
function chunk(type: string, data: Buffer) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
export function demoPng(w: number, h: number, seed: string): Buffer {
  const hs = crypto.createHash('md5').update(seed).digest();
  const a = [hs[0], hs[1], hs[2]], b = [hs[3], hs[4], hs[5]];
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const t = (x / w + y / h) / 2, cx = x - w * 0.55, cy = y - h * 0.58, inDisc = cx * cx + cy * cy < (Math.min(w, h) * 0.18) ** 2;
      for (let k = 0; k < 3; k++) raw[y * (w * 3 + 1) + 1 + x * 3 + k] = inDisc ? 34 : Math.round(a[k] * (1 - t) + b[k] * t);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const DEMO_PROVIDER: Provider = {
  id: 'demo', name: T('演示模型（不花钱）', 'Demo model (free)'), mark: '演', color: '#6B7280', get: '', fields: [], tested: true,
  models: [{ id: 'demo-image', name: T('演示出图', 'Demo image'), kind: 'image', refs: 4, maxN: 4, ratios: ['1:1', '3:4', '4:3', '16:9', '9:16'] }],
  async image(_cfg, req) {
    await sleep(Number(process.env.HOLA_DEMO_FAST) ? 50 : 1500, req.signal);
    const [w, h] = sizeOf(req.ratio).split('x').map((x) => Math.round(Number(x) / 4));
    return { files: Array.from({ length: req.n }, (_, i) => ({ b64: demoPng(w, h, req.prompt + i + Date.now()).toString('base64'), mime: 'image/png' })) };
  },
};

// ---------------------------------------------------------------- 各家（接口细节按各家官方文档，见下面每一家的说明）

const PROVIDERS: Provider[] = [];
export function register(p: Provider, first = false) { const i = PROVIDERS.findIndex((x) => x.id === p.id); if (i >= 0) PROVIDERS[i] = p; else if (first) PROVIDERS.unshift(p); else PROVIDERS.push(p); }
export function all(): Provider[] { return [...PROVIDERS, ...(DEMO ? [DEMO_PROVIDER] : []), ...customProviders()]; }
export function get(id: string): Provider | undefined { return all().find((p) => p.id === id); }

// 通用接口（中转站 / OpenAI 兼容）：用户自己填地址、Key、模型名
function customProviders(): Provider[] {
  const k = keys.custom || {};
  const models = String(k.models || '').split(/[,，\s]+/).filter(Boolean).slice(0, 10);
  return [{
    id: 'custom', name: T('通用接口（中转站 / OpenAI 兼容）', 'Custom (relay / OpenAI-compatible)'), mark: '+', color: '#4B5563', custom: true,
    get: '', fields: [{ key: 'baseUrl', label: T('接口地址', 'API address'), placeholder: 'https://…/v1' }, { key: 'apiKey', label: 'API Key', secret: true }, { key: 'models', label: T('模型名（多个用逗号隔开）', 'Model names (comma separated)'), placeholder: 'gpt-image-1' }],
    models: models.map((id) => ({ id, name: id, kind: 'image' as const, refs: 0, maxN: 4 })),
    image: (cfg, req) => openaiImages(cfg.baseUrl, cfg.apiKey, req),
  }];
}

export const helpers = { call, poll, sleep, dataUri, sizeOf, SIZE, openaiImages };

// ---------------------------------------------------------------- 本机扩展：只在这台电脑上的模型（公司内部接口之类）
// 用户文件夹的 .holabot/create-plugins/*.mjs：默认导出一个函数，拿到 { register, helpers, T, dir } 后登记自己。
// 这个文件夹不进安装包、不随更新变、不会传给别人。启动时读一次，坏了只记日志，不影响别的模型
export async function loadPlugins() {
  const dir = process.env.HOLA_CREATE_PLUGINS || path.join(os.homedir(), '.holabot', 'create-plugins');
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort(); } catch (_) { return; }
  for (const f of names) {
    try { (await import(pathToFileURL(path.join(dir, f)).href)).default({ register, helpers, T, dir }); }
    catch (e: any) { console.error('[create] 本机扩展没装上：' + f + '：' + scrub(e && e.message || e)); }
  }
}
