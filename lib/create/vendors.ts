// Hola 5.0 · 创作模式：各家出图 / 出视频的具体接口，在 providers.ts 里登记。
// 按各家官方文档写（2026-11-05 核对过：火山方舟、阿里百炼、硅基流动、可灵、MiniMax、智谱、腾讯混元 TokenHub、OpenAI、Google）。
// 都还没拿真 Key 实测过（tested: false，只给我们自己看，界面上不标）；用户第一次"保存并测试"时会真生成一张小图。
// 结果链接大多只能用几个小时（硅基流动最短 10 分钟），所以 jobs.ts 一做完就下载回本机。
import crypto from 'node:crypto';
import core from '../core.js';
import { register, helpers, type Req, type Out } from './providers.ts';

const { T } = core;

const { call, poll, dataUri } = helpers;
const J = (key: string, extra: Record<string, string> = {}) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + key, ...extra });
const post = (url: string, key: string, body: any, req: Req, extra?: Record<string, string>) => call(url, { method: 'POST', headers: J(key, extra), body: JSON.stringify(body) }, req.signal);
const getj = (url: string, key: string, req: Req, extra?: Record<string, string>) => call(url, { headers: J(key, extra) }, req.signal);
const base = (cfg: any, def: string) => String(cfg.baseUrl || def).replace(/\/+$/, '');
const RATIO_PX = (r: string, big: number) => {
  const [a, b] = (r || '1:1').split(':').map(Number);
  const k = Math.sqrt((big * big) / (a * b));
  const w = Math.round((a * k) / 16) * 16, h = Math.round((b * k) / 16) * 16;
  return [w, h];
};
const IMG_RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16'];
const urls = (list: any[]): Out => ({ files: list.filter(Boolean).map((u) => ({ url: String(u) })) });

// ---------------------------------------------------------------- 火山方舟（Seedream 出图、Seedance 出视频）

register({
  id: 'ark', name: '火山方舟', mark: '火', color: '#2563EB', get: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey', doc: 'https://www.volcengine.com/docs/82379/1541523',
  fields: [{ key: 'apiKey', label: 'API Key', secret: true }],
  models: [
    { id: 'doubao-seedream-5-0-pro-260628', name: 'Seedream 5.0 Pro', kind: 'image', refs: 10, maxN: 4, ratios: IMG_RATIOS, resolutions: ['1K', '2K', '4K'] },
    { id: 'doubao-seedance-2-5-260628', name: 'Seedance 2.5', kind: 'video', durations: [5, 10, 15], ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'], resolutions: ['720p', '1080p'], audio: true },
    { id: 'doubao-seedance-2-0-260128', name: 'Seedance 2.0', kind: 'video', durations: [5, 10], ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'], resolutions: ['720p', '1080p'], audio: true },
  ],
  // Pro 版不支持一次出多张：要几张就调几次
  async image(cfg, req) {
    const big = req.resolution === '4K' || req.quality === 'ultra' ? 2560 : req.resolution === '1K' || req.quality === 'standard' ? 1280 : 2048;
    const [w, h] = RATIO_PX(req.ratio, big);
    const one = () => post(base(cfg, 'https://ark.cn-beijing.volces.com/api/v3') + '/images/generations', cfg.apiKey, {
      model: req.model, prompt: req.prompt, size: `${w}x${h}`, response_format: 'b64_json', watermark: false,
      ...(req.seed != null ? { seed: req.seed } : {}),
      ...(req.refs.length ? { image: req.refs.length === 1 ? dataUri(req.refs[0]) : req.refs.map(dataUri) } : {}),
    }, req);
    const out: Out = { files: [] };
    for (let i = 0; i < req.n; i++) {
      const j = await one();
      if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
      for (const d of j.data || []) if (d.b64_json) out.files.push({ b64: d.b64_json, mime: 'image/jpeg' }); else if (d.url) out.files.push({ url: d.url });
    }
    return out;
  },
  async video(cfg, req, onTask) {
    const b = base(cfg, 'https://ark.cn-beijing.volces.com/api/v3');
    const content: any[] = [{ type: 'text', text: req.prompt }];
    req.refs.slice(0, 2).forEach((r, i) => content.push({ type: 'image_url', image_url: { url: dataUri(r) }, role: i === 0 ? 'first_frame' : 'last_frame' }));
    const t = await post(b + '/contents/generations/tasks', cfg.apiKey, { model: req.model, content, ratio: req.refs.length ? 'adaptive' : req.ratio, duration: req.duration || 5, resolution: req.resolution || '720p', generate_audio: req.audio !== false, watermark: false }, req);
    onTask(t.id);
    return poll(async () => {
      const s = await getj(b + '/contents/generations/tasks/' + t.id, cfg.apiKey, req);
      if (s.status === 'succeeded') return { done: true, out: urls([s.content && s.content.video_url]) };
      if (['failed', 'cancelled', 'expired'].includes(s.status)) return { done: true, error: (s.error && s.error.message) || s.status };
      return { done: false };
    }, req.signal, 5000);
  },
});

// ---------------------------------------------------------------- 阿里百炼（万相、Qwen-Image；万相视频）

const DS = 'https://dashscope.aliyuncs.com';
register({
  id: 'bailian', name: '阿里百炼', mark: '百', color: '#F97316', get: 'https://bailian.console.aliyun.com/?tab=model#/api-key', doc: 'https://help.aliyun.com/zh/model-studio/',
  fields: [{ key: 'apiKey', label: 'API Key', secret: true }],
  models: [
    { id: 'wan2.7-image-pro', name: '万相 2.7 Pro', kind: 'image', refs: 9, maxN: 4, ratios: IMG_RATIOS },
    { id: 'wan2.7-image', name: '万相 2.7', kind: 'image', refs: 9, maxN: 4, ratios: IMG_RATIOS },
    { id: 'qwen-image-2.0-pro', name: 'Qwen-Image 2.0 Pro', kind: 'image', refs: 0, maxN: 4, ratios: IMG_RATIOS },
    { id: 'wan2.7', name: '万相 2.7 视频', kind: 'video', durations: [5, 10, 15], ratios: ['16:9', '9:16', '1:1', '4:3', '3:4'], resolutions: ['720p', '1080p'], note: '文生 / 首尾帧' },
  ],
  async image(cfg, req) {
    const basePx = req.model.startsWith('qwen') ? 2048 : 1536;
    const big = req.resolution === '4K' || req.quality === 'ultra' ? Math.max(basePx, 2048) : req.resolution === '1K' || req.quality === 'standard' ? 1024 : basePx;
    const [w, h] = RATIO_PX(req.ratio, big);
    const content: any[] = [{ text: req.prompt }];
    if (!req.model.startsWith('qwen')) for (const r of req.refs.slice(0, 9)) content.push({ image: dataUri(r) });
    const j = await post(base(cfg, DS) + '/api/v1/services/aigc/multimodal-generation/generation', cfg.apiKey, { model: req.model, input: { messages: [{ role: 'user', content }] }, parameters: { size: `${w}*${h}`, n: req.n, watermark: false, ...(req.seed != null ? { seed: req.seed } : {}) } }, req);
    if (j.code) throw new Error(j.message || j.code);
    const items = (((j.output || {}).choices || [])[0] || {}).message?.content || [];
    return urls(items.map((x: any) => x.image));
  },
  async video(cfg, req, onTask) {
    const b = base(cfg, DS);
    const i2v = req.refs.length > 0;
    const res = req.resolution === '1080p' ? '1080P' : '720P';
    const body = i2v
      ? { model: 'wan2.7-i2v-2026-04-25', input: { prompt: req.prompt, media: req.refs.slice(0, 2).map((r, i) => ({ type: i === 0 ? 'first_frame' : 'last_frame', url: dataUri(r) })) }, parameters: { resolution: res, duration: req.duration || 5, watermark: false } }
      : { model: 'wan2.7-t2v', input: { prompt: req.prompt }, parameters: { resolution: res, ratio: req.ratio, duration: req.duration || 5, watermark: false } };
    const t = await post(b + '/api/v1/services/aigc/video-generation/video-synthesis', cfg.apiKey, body, req, { 'X-DashScope-Async': 'enable' });
    if (t.code) throw new Error(t.message || t.code);
    const id = t.output && t.output.task_id;
    onTask(id);
    return poll(async () => {
      const s = await getj(b + '/api/v1/tasks/' + id, cfg.apiKey, req);
      const o = s.output || {};
      if (o.task_status === 'SUCCEEDED') return { done: true, out: urls([o.video_url]) };
      if (['FAILED', 'CANCELED', 'UNKNOWN'].includes(o.task_status)) return { done: true, error: o.message || s.message || o.task_status };
      return { done: false };
    }, req.signal, 10000);
  },
});

// ---------------------------------------------------------------- 硅基流动（Qwen-Image、FLUX；万相视频）

register({
  id: 'siliconflow', name: '硅基流动', mark: '硅', color: '#7C3AED', get: 'https://cloud.siliconflow.cn/account/ak', doc: 'https://docs.siliconflow.cn/',
  fields: [{ key: 'apiKey', label: 'API Key', secret: true }],
  models: [
    { id: 'Qwen/Qwen-Image', name: 'Qwen-Image', kind: 'image', refs: 0, maxN: 4, ratios: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    { id: 'Qwen/Qwen-Image-Edit', name: 'Qwen-Image 改图', kind: 'image', refs: 1, maxN: 1, ratios: ['1:1'], note: '要连一张图' },
    { id: 'black-forest-labs/FLUX.2-pro', name: 'FLUX.2 Pro', kind: 'image', refs: 0, maxN: 1, ratios: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    { id: 'Wan-AI/Wan2.2', name: '万相 2.2 视频', kind: 'video', durations: [5], ratios: ['16:9', '9:16', '1:1'], note: '文生 / 图生' },
  ],
  async image(cfg, req) {
    const SZ: Record<string, string> = { '1:1': '1328x1328', '16:9': '1664x928', '9:16': '928x1664', '4:3': '1472x1140', '3:4': '1140x1472' };
    const edit = /Edit/.test(req.model);
    if (edit && !req.refs.length) throw new Error('Qwen-Image 改图要先连一张图进来');
    const j = await post(base(cfg, 'https://api.siliconflow.cn/v1') + '/images/generations', cfg.apiKey, {
      model: req.model, prompt: req.prompt, ...(edit ? { image: dataUri(req.refs[0]) } : { image_size: SZ[req.ratio] || SZ['1:1'] }),
      ...(/Qwen-Image$/.test(req.model) ? { batch_size: req.n } : {}),
    }, req);
    return urls((j.images || []).map((x: any) => x.url));
  },
  async video(cfg, req, onTask) {
    const b = base(cfg, 'https://api.siliconflow.cn/v1');
    const SZ: Record<string, string> = { '16:9': '1280x720', '9:16': '720x1280', '1:1': '960x960' };
    const i2v = req.refs.length > 0;
    const t = await post(b + '/video/submit', cfg.apiKey, { model: i2v ? 'Wan-AI/Wan2.2-I2V-A14B' : 'Wan-AI/Wan2.2-T2V-A14B', prompt: req.prompt, image_size: SZ[req.ratio] || SZ['16:9'], ...(i2v ? { image: dataUri(req.refs[0]) } : {}) }, req);
    onTask(t.requestId);
    return poll(async () => {
      const s = await post(b + '/video/status', cfg.apiKey, { requestId: t.requestId }, req);
      if (s.status === 'Succeed') return { done: true, out: urls([s.results && s.results.videos && s.results.videos[0] && s.results.videos[0].url]) };
      if (s.status === 'Failed') return { done: true, error: s.reason || 'Failed' };
      return { done: false };
    }, req.signal, 5000);
  },
});

// ---------------------------------------------------------------- 可灵（视频：新接口用 API Key；图片：老接口用 AccessKey + SecretKey 签 JWT）

function klingJwt(ak: string, sk: string) {
  const b64 = (o: any) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ iss: ak, exp: now + 1800, nbf: now - 5 });
  return head + '.' + crypto.createHmac('sha256', sk).update(head).digest('base64url');
}
register({
  id: 'kling', name: '可灵', mark: '可', color: '#0EA5E9', get: 'https://app.klingai.com/cn/dev/api-key', doc: 'https://kling.ai/document-api',
  fields: [{ key: 'apiKey', label: T('API Key（视频）', 'API key (video)'), secret: true, optional: true }, { key: 'accessKey', label: 'Access Key（图片）', optional: true }, { key: 'secretKey', label: 'Secret Key（图片）', secret: true, optional: true }, { key: 'baseUrl', label: T('接口地址（一般不用改）', 'API address (usually unchanged)'), placeholder: 'https://api-singapore.klingai.com', optional: true }],
  models: [
    { id: 'kling-v3', name: '可灵 图片 v3', kind: 'image', refs: 1, maxN: 4, ratios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'], resolutions: ['1K', '2K'], note: '要填 AccessKey / SecretKey' },
    { id: 'kling-4.0', name: '可灵 4.0 视频', kind: 'video', durations: [5, 10], ratios: ['16:9', '9:16', '1:1'], resolutions: ['720p', '1080p'], note: '要填 API Key' },
  ],
  async image(cfg, req) {
    if (!cfg.accessKey || !cfg.secretKey) throw new Error('可灵出图要填 Access Key 和 Secret Key');
    const b = base(cfg, 'https://api-singapore.klingai.com');
    const key = klingJwt(cfg.accessKey, cfg.secretKey);
    const res = req.resolution === '1K' || req.quality === 'standard' ? '1k' : '2k';
    const t = await post(b + '/v1/images/generations', key, { model_name: req.model, prompt: req.prompt, n: req.n, aspect_ratio: req.ratio, resolution: res, ...(req.negativePrompt ? { negative_prompt: req.negativePrompt } : {}), ...(req.refs.length ? { image: req.refs[0].b64 } : {}) }, req);
    const id = t.data && t.data.task_id;
    return poll(async () => {
      const s = await getj(b + '/v1/images/generations/' + id, klingJwt(cfg.accessKey, cfg.secretKey), req);
      const d = s.data || {};
      if (d.task_status === 'succeed') return { done: true, out: urls(((d.task_result || {}).images || []).map((x: any) => x.url)) };
      if (d.task_status === 'failed') return { done: true, error: d.task_status_msg || 'failed' };
      return { done: false };
    }, req.signal, 4000);
  },
  async video(cfg, req, onTask) {
    if (!cfg.apiKey) throw new Error('可灵出视频要填 API Key');
    const b = base(cfg, 'https://api-singapore.klingai.com');
    const res = req.resolution === '720p' ? '720p' : '1080p';
    const t = req.refs.length
      ? await post(b + '/image-to-video/' + req.model, cfg.apiKey, { contents: [{ type: 'prompt', text: req.prompt }, ...req.refs.slice(0, 2).map((r, i) => ({ type: i === 0 ? 'first_frame' : 'last_frame', url: r.b64 }))], settings: { resolution: res, duration: req.duration || 5 } }, req)
      : await post(b + '/text-to-video/' + req.model, cfg.apiKey, { prompt: req.prompt, settings: { resolution: res, aspect_ratio: req.ratio, duration: req.duration || 5 } }, req);
    const id = t.data && t.data.id;
    onTask(id);
    return poll(async () => {
      const s = await getj(b + '/tasks?task_ids=' + encodeURIComponent(id), cfg.apiKey, req);
      const d = (s.data || [])[0] || {};
      if (d.status === 'succeeded') return { done: true, out: urls((d.outputs || []).filter((x: any) => x.type === 'video').map((x: any) => x.url)) };
      if (d.status === 'failed') return { done: true, error: d.message || d.status_msg || 'failed' };
      return { done: false };
    }, req.signal, 6000);
  },
});

// ---------------------------------------------------------------- MiniMax（海螺视频、image-01）

const mmCheck = (j: any) => { if (j && j.base_resp && j.base_resp.status_code) throw new Error(`${j.base_resp.status_code}：${j.base_resp.status_msg || ''}`); return j; };
register({
  id: 'minimax', name: 'MiniMax', mark: 'M', color: '#E11D48', get: 'https://platform.minimax.cn/user-center/basic-information/interface-key', doc: 'https://platform.minimax.cn/docs/',
  fields: [{ key: 'apiKey', label: 'API Key', secret: true }, { key: 'baseUrl', label: T('接口地址（一般不用改）', 'API address (usually unchanged)'), placeholder: 'https://api.minimax.cn', optional: true }],
  models: [
    { id: 'image-01', name: 'image-01', kind: 'image', refs: 0, maxN: 4, ratios: ['1:1', '16:9', '4:3', '3:4', '9:16'] },
    { id: 'MiniMax-Hailuo-2.3', name: '海螺 2.3', kind: 'video', durations: [6, 10], ratios: ['16:9'], note: '文生 / 首帧' },
    { id: 'MiniMax-Hailuo-02', name: '海螺 02', kind: 'video', durations: [6, 10], ratios: ['16:9'], note: '可首尾帧' },
  ],
  async image(cfg, req) {
    const j = mmCheck(await post(base(cfg, 'https://api.minimax.cn') + '/v1/image_generation', cfg.apiKey, { model: req.model, prompt: req.prompt, aspect_ratio: req.ratio, n: req.n, response_format: 'base64' }, req));
    return { files: ((j.data || {}).image_base64 || []).map((b: string) => ({ b64: b, mime: 'image/jpeg' })) };
  },
  async video(cfg, req, onTask) {
    const b = base(cfg, 'https://api.minimax.cn');
    const body: any = { model: req.model, prompt: req.prompt, duration: req.duration || 6, resolution: '768P' };
    if (req.refs[0]) body.first_frame_image = dataUri(req.refs[0]);
    if (req.refs[1] && req.model === 'MiniMax-Hailuo-02') body.last_frame_image = dataUri(req.refs[1]);
    const t = mmCheck(await post(b + '/v1/video_generation', cfg.apiKey, body, req));
    onTask(t.task_id);
    const fileId: string = await poll(async () => {
      const s = mmCheck(await getj(b + '/v1/query/video_generation?task_id=' + encodeURIComponent(t.task_id), cfg.apiKey, req));
      if (s.status === 'Success') return { done: true, out: s.file_id };
      if (s.status === 'Fail') return { done: true, error: 'Fail' };
      return { done: false };
    }, req.signal, 8000);
    const f = mmCheck(await getj(b + '/v1/files/retrieve?file_id=' + encodeURIComponent(fileId), cfg.apiKey, req));
    return urls([f.file && f.file.download_url]);
  },
});

// ---------------------------------------------------------------- 智谱（GLM-Image、CogView；CogVideoX）

register({
  id: 'zhipu', name: '智谱', mark: '智', color: '#1D4ED8', get: 'https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys', doc: 'https://docs.bigmodel.cn/',
  fields: [{ key: 'apiKey', label: 'API Key', secret: true }],
  models: [
    { id: 'glm-image', name: 'GLM-Image', kind: 'image', refs: 0, maxN: 1, ratios: ['1:1', '3:2', '2:3', '16:9', '9:16'] },
    { id: 'cogview-4-250304', name: 'CogView-4', kind: 'image', refs: 0, maxN: 1, ratios: ['1:1', '3:4', '4:3', '16:9', '9:16'] },
    { id: 'cogvideox-3', name: 'CogVideoX-3', kind: 'video', durations: [5, 10], ratios: ['16:9', '9:16', '1:1'], audio: true, note: '文生 / 首尾帧' },
  ],
  async image(cfg, req) {
    const GLM: Record<string, string> = { '1:1': '1280x1280', '3:2': '1568x1056', '2:3': '1056x1568', '16:9': '1728x960', '9:16': '960x1728' };
    const COG: Record<string, string> = { '1:1': '1024x1024', '3:4': '864x1152', '4:3': '1152x864', '16:9': '1344x768', '9:16': '768x1344' };
    const size = (req.model === 'glm-image' ? GLM : COG)[req.ratio] || '1024x1024';
    const quality = req.quality === 'standard' ? 'standard' : 'hd';
    const out: Out = { files: [] };
    for (let i = 0; i < req.n; i++) {
      const j = await post(base(cfg, 'https://open.bigmodel.cn/api/paas/v4') + '/images/generations', cfg.apiKey, { model: req.model, prompt: req.prompt, size, quality }, req);
      for (const d of j.data || []) out.files.push({ url: d.url });
    }
    return out;
  },
  async video(cfg, req, onTask) {
    const b = base(cfg, 'https://open.bigmodel.cn/api/paas/v4');
    const SZ: Record<string, string> = { '16:9': '1920x1080', '9:16': '1080x1920', '1:1': '1024x1024' };
    const img = req.refs.length === 1 ? dataUri(req.refs[0]) : req.refs.length > 1 ? req.refs.slice(0, 2).map(dataUri) : undefined;
    const t = await post(b + '/videos/generations', cfg.apiKey, { model: req.model, prompt: req.prompt, quality: 'quality', with_audio: req.audio !== false, size: SZ[req.ratio] || SZ['16:9'], duration: req.duration === 10 ? 10 : 5, ...(img ? { image_url: img } : {}) }, req);
    onTask(t.id);
    return poll(async () => {
      const s = await getj(b + '/async-result/' + t.id, cfg.apiKey, req);
      if (s.task_status === 'SUCCESS') return { done: true, out: urls([(s.video_result || [])[0] && s.video_result[0].url]) };
      if (s.task_status === 'FAIL') return { done: true, error: 'FAIL' };
      return { done: false };
    }, req.signal, 6000);
  },
});

// ---------------------------------------------------------------- 腾讯混元（TokenHub，同步出图）

register({
  id: 'hunyuan', name: '腾讯混元', mark: '混', color: '#0F766E', get: 'https://console.cloud.tencent.com/tokenhub', doc: 'https://cloud.tencent.com/document/product/1823/135745',
  fields: [{ key: 'apiKey', label: 'TokenHub API Key', secret: true }],
  models: [{ id: 'hy-image-v3', name: '混元生图 3.0', kind: 'image', refs: 3, maxN: 1, ratios: IMG_RATIOS }],
  async image(cfg, req) {
    const [w, h] = RATIO_PX(req.ratio, 1024);
    const out: Out = { files: [] };
    for (let i = 0; i < req.n; i++) {
      const j = await post(base(cfg, 'https://tokenhub.tencentmaas.com') + '/v1/wand/hunyuan-image/v3-generation', cfg.apiKey, { model: req.model, prompt: req.prompt, size: `${Math.min(w, 1024)}x${Math.min(h, 1024)}`, ...(req.refs.length ? { images: req.refs.slice(0, 3).map((r) => dataUri({ ...r, mime: r.mime.replace('jpg', 'jpeg') })) } : {}) }, req);
      for (const d of j.data || []) out.files.push({ url: d.url });
    }
    return out;
  },
});

// ---------------------------------------------------------------- OpenAI（GPT Image：只回 base64；连了图就走 edits）

register({
  id: 'openai', name: 'OpenAI', mark: 'O', color: '#111827', get: 'https://platform.openai.com/api-keys', doc: 'https://developers.openai.com/api/docs/guides/image-generation',
  fields: [{ key: 'apiKey', label: 'API Key', secret: true }, { key: 'baseUrl', label: T('接口地址（用中转站时改）', 'API address (change for a relay)'), placeholder: 'https://api.openai.com/v1', optional: true }],
  models: [
    { id: 'gpt-image-2', name: 'GPT Image 2', kind: 'image', refs: 16, maxN: 4, ratios: ['1:1', '3:2', '2:3'] },
    { id: 'gpt-image-2.5-flare', name: 'GPT Image 2.5 Flare', kind: 'image', refs: 16, maxN: 4, ratios: ['1:1', '3:2', '2:3'] },
  ],
  async image(cfg, req) {
    const SZ: Record<string, string> = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' };
    const q = req.quality === 'ultra' ? 'high' : req.quality === 'standard' ? 'low' : 'medium';
    const b = base(cfg, 'https://api.openai.com/v1');
    const j = req.refs.length
      ? await post(b + '/images/edits', cfg.apiKey, { model: req.model, prompt: req.prompt, n: req.n, quality: q, size: SZ[req.ratio] || 'auto', images: req.refs.slice(0, 16).map((r) => ({ image_url: dataUri(r) })) }, req)
      : await post(b + '/images/generations', cfg.apiKey, { model: req.model, prompt: req.prompt, n: req.n, quality: q, size: SZ[req.ratio] || 'auto' }, req);
    return { files: (j.data || []).map((d: any) => (d.b64_json ? { b64: d.b64_json, mime: 'image/png' } : { url: d.url })) };
  },
});

// ---------------------------------------------------------------- Google（Gemini 出图、Omni 出视频：Interactions 接口）

const GL = 'https://generativelanguage.googleapis.com/v1beta';
const gHead = (key: string) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' });
function gParts(r: any, kind: string): any[] {
  const out: any[] = [];
  const walk = (x: any) => { if (!x || typeof x !== 'object') return; if (x.type === kind && (x.data || x.uri)) out.push(x); for (const v of Object.values(x)) if (typeof v === 'object') walk(v); };
  walk(r);
  return out;
}
register({
  id: 'google', name: 'Google', mark: 'G', color: '#4285F4', get: 'https://aistudio.google.com/apikey', doc: 'https://aistudio.google.com/docs/image-generation',
  fields: [{ key: 'apiKey', label: 'Gemini API Key', secret: true }],
  models: [
    { id: 'gemini-3.1-flash-image', name: 'Gemini 3.1 Flash Image', kind: 'image', refs: 14, maxN: 1, ratios: IMG_RATIOS, resolutions: ['1K', '2K', '4K'] },
    { id: 'gemini-3-pro-image', name: 'Gemini 3 Pro Image', kind: 'image', refs: 14, maxN: 1, ratios: IMG_RATIOS, resolutions: ['1K', '2K', '4K'] },
    { id: 'gemini-omni-1.1-flash', name: 'Gemini Omni 视频', kind: 'video', durations: [8], ratios: ['16:9', '9:16'], resolutions: ['720p', '1080p'] },
  ],
  async image(cfg, req) {
    const input: any[] = [{ type: 'text', text: req.prompt }, ...req.refs.map((r) => ({ type: 'image', mime_type: r.mime, data: r.b64 }))];
    const imageSize = req.resolution === '4K' || req.quality === 'ultra' ? '4K' : req.resolution === '1K' || req.quality === 'standard' ? '1K' : '2K';
    const r = await call(GL + '/interactions', { method: 'POST', headers: gHead(cfg.apiKey), body: JSON.stringify({ model: req.model, input, response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: req.ratio, image_size: imageSize }, store: false }) }, req.signal);
    return { files: gParts(r, 'image').map((p) => (p.data ? { b64: p.data, mime: p.mime_type || 'image/png' } : { url: p.uri })) };
  },
  async video(cfg, req, onTask) {
    const input: any[] = [{ type: 'text', text: req.prompt }, ...req.refs.slice(0, 2).map((r) => ({ type: 'image', mime_type: r.mime, data: r.b64 }))];
    const res = req.resolution === '1080p' ? '1080p' : '720p';
    const r = await call(GL + '/interactions', { method: 'POST', headers: gHead(cfg.apiKey), body: JSON.stringify({ model: req.model, input, response_format: { type: 'video', aspect_ratio: req.ratio === '9:16' ? '9:16' : '16:9', resolution: res, delivery: 'uri' }, store: false, background: false, stream: false }) }, req.signal);
    const v = gParts(r, 'video')[0];
    if (!v) throw new Error('没有返回视频');
    if (v.data) return { files: [{ b64: v.data, mime: 'video/mp4' }] };
    const id = String(v.uri).split('/files/').pop()!.split(/[:?]/)[0];
    onTask(id);
    await poll(async () => {
      const f = await call(GL + '/files/' + id, { headers: gHead(cfg.apiKey) }, req.signal);
      if (f.state === 'ACTIVE') return { done: true, out: true };
      if (f.state === 'FAILED') return { done: true, error: 'FAILED' };
      return { done: false };
    }, req.signal, 4000);
    return { files: [{ url: `${GL}/files/${id}:download?alt=media&key=${encodeURIComponent(cfg.apiKey)}`, mime: 'video/mp4' }] };
  },
});


export {};
