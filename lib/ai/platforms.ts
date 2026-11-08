// HolaBot 5.2 · 接入 AI 的平台清单 + 从模型列表里挑队友
// 地址、链接、余额接口都照官方文档写（2026-11-08 核过，出处写在每家旁边）；没核实的不写，那家就走通用路线：只读 /models、不显示余额和链接。
// 模型不写死名字：按平台当场列出来的挑（只挑聊天模型；不同家族的放一起，开会才有不同看法）。

export type Platform = {
  id: string; kind: 'agg' | 'api'; region: 'cn' | 'intl'; name: string; nameEn?: string; short?: string; desc?: string; descEn?: string;
  mono: string; color: string; rec?: boolean;
  untested?: boolean; // 只给我们自己看：还没拿真 Key 跑过（老板 2026-11-08：界面上不标）
  base: string; modelsUrl?: string; headers?: Record<string, string>;
  links?: Array<[string, string, string]>; // [中文, English, 网址]
  balance?: (key: string, getJson: (url: string, key: string, extra?: Record<string, string>) => Promise<any>) => Promise<{ amount: number; currency: string } | null>;
  oauth?: { authorize: (callback: string, challenge: string) => string; exchange: (code: string, verifier: string) => Promise<string> };
  // 模型条目里的类型字段（有的平台有）
  isChat?: (entry: any) => boolean | null;
  // 不给模型列表的平台（方舟没有这个接口；百炼、智谱、混元、Anthropic 兼容接口没查到）：照官方文档预置的常用型号
  catalog?: string[];
};

// 名字一看就不是聊天模型的（向量、重排、语音、画图、视频、审核…）
const NOT_CHAT = /embed|rerank|bge-|bce-|whisper|tts|speech|audio|asr|paraformer|sensevoice|cosyvoice|fish-speech|moderation|flux|stable-diffusion|sdxl|sd3|kolors|cogview|cogvideo|wanx|wan2|wan-|hunyuan-video|hunyuanvideo|seedream|seedance|image-|-image|t2i|i2v|t2v|video|ocr|dall-e|gpt-image|imagen|veo|midjourney|lora/i;
export function chatModels(p: Platform, j: any): Array<{ id: string; ctx?: number; vision?: boolean; tools?: boolean; price?: string }> {
  const raw = Array.isArray(j) ? j : (j && (j.data || j.models || j.items)) || [];
  const out: any[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    const id = String(typeof e === 'string' ? e : e.id || e.name || e.model || '').replace(/^models\//, '');
    if (!id || seen.has(id)) continue;
    const typed = p.isChat && typeof e === 'object' ? p.isChat(e) : null;
    if (typed === false || (typed === null && NOT_CHAT.test(id))) continue;
    seen.add(id);
    const o: any = { id };
    if (e && typeof e === 'object') {
      if (Number(e.context_length) > 0) o.ctx = Number(e.context_length);
      if (Number(e.context_size || e.context_window) > 0) o.ctx = Number(e.context_size || e.context_window); // PPIO / DeepSeek
      const mods = (e.architecture && e.architecture.input_modalities) || e.input_modalities; // OpenRouter / PPIO、DeepSeek
      if (Array.isArray(mods)) o.vision = mods.includes('image');
      if (typeof e.supports_image_in === 'boolean') o.vision = e.supports_image_in; // Kimi
      if (Array.isArray(e.supported_parameters)) o.tools = e.supported_parameters.includes('tools'); // OpenRouter
      if (Array.isArray(e.features)) o.tools = e.features.includes('function-calling'); // PPIO
    }
    out.push(o);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// 家族：用来让推荐的队友来自不同家
const FAMILIES: Array<[string, RegExp]> = [
  ['DeepSeek', /deepseek/i], ['千问', /qwen|qwq/i], ['GLM', /glm|chatglm|zhipu/i], ['Kimi', /kimi|moonshot/i], ['MiniMax', /minimax|abab/i],
  ['豆包', /doubao|seed-?\d/i], ['混元', /hunyuan/i], ['阶跃', /step-?\d|stepfun/i], ['文心', /ernie/i], ['GPT', /gpt|o\d-|chatgpt/i], ['Claude', /claude/i],
  ['Gemini', /gemini|gemma/i], ['Grok', /grok/i], ['Llama', /llama/i], ['Mistral', /mistral|mixtral/i],
];
export function familyOf(id: string) { const f = FAMILIES.find(([, re]) => re.test(id)); return f ? f[0] : ''; }

// 越靠前越想要；名字里带这些词的算"强"或"快"
const STRONG = [/deepseek.*(v\d|r\d|reasoner|chat)/i, /qwen.*(max|plus|-\d{3}b|coder-plus)/i, /kimi-?k\d|moonshot-v1-128k/i, /glm-?\d(\.\d)?(?!.*flash)(?!.*air)/i, /minimax-?m\d/i, /doubao.*(pro|seed-?\d)/i, /claude.*(opus|sonnet)/i, /gpt-?\d(\.\d)?(?!.*mini)(?!.*nano)/i, /gemini.*pro/i, /grok-?\d(?!.*mini)/i];
const CHEAP = [/flash|mini|nano|lite|air|turbo|fast|small|haiku|-8b|-7b|-14b|instant|speed/i];
const BAD = [/preview-\d{4}|beta|test|vl-?embed|distill|-instruct-\d|:free$|thinking-?exp/i];
function score(id: string, want: 'strong' | 'cheap') {
  let s = 0;
  if (BAD.some((r) => r.test(id))) s -= 5;
  if (want === 'strong') { const i = STRONG.findIndex((r) => r.test(id)); if (i >= 0) s += 20 - i; if (CHEAP.some((r) => r.test(id))) s -= 8; }
  else { if (CHEAP.some((r) => r.test(id))) s += 12; const i = STRONG.findIndex((r) => r.test(id)); if (i >= 0) s += 4; }
  const ver = id.match(/(\d+(?:\.\d+)?)/g);
  if (ver) s += Math.min(5, Math.max(...ver.map(Number).filter((n) => n < 100)) / 2 || 0);
  return s;
}
const nameOf = (id: string) => familyOf(id) || id.split('/').pop()!.split(/[-_:]/)[0];
// 推荐：主脑 = 最强的；大脑 = 另一家里最强的；帮手 = 便宜快的（再换一家，没有就同家）
export function recommend(p: Platform, list: Array<{ id: string; tools?: boolean }>, _taken: Set<string>) {
  const usable = list.filter((m) => m.tools !== false);
  const pool = usable.length ? usable : list;
  const best = (want: 'strong' | 'cheap', skip: Set<string>, avoidFam: Set<string>) =>
    pool.filter((m) => !skip.has(m.id) && !avoidFam.has(familyOf(m.id))).sort((a, b) => score(b.id, want) - score(a.id, want))[0]
    || pool.filter((m) => !skip.has(m.id)).sort((a, b) => score(b.id, want) - score(a.id, want))[0];
  const picks: Array<{ role: 'main' | 'brain' | 'helper'; model: string; name: string }> = [];
  const used = new Set<string>(), fams = new Set<string>();
  const add = (role: 'main' | 'brain' | 'helper', m: any) => { if (!m) return; used.add(m.id); fams.add(familyOf(m.id)); picks.push({ role, model: m.id, name: nameOf(m.id) }); };
  add('main', best('strong', used, new Set()));
  if (p.kind === 'agg') {
    add('brain', best('strong', used, fams));
    add('helper', best('cheap', used, fams));
  }
  return picks;
}

// ---------------------------------------------------------------- 平台
// 测试用：HOLA_AI_TEST_BASE 指向本机的假平台（tests/ai-connect.test.js），它带一个假的余额接口和假的浏览器登录
const TEST = process.env.HOLA_AI_TEST_BASE;
const testPlatform: Platform[] = TEST ? [{
  id: 'test', kind: 'agg', region: 'cn', name: '测试平台', short: '测试', mono: '测', color: '#6B7280', base: TEST + '/v1',
  links: [['去注册', 'Sign up', TEST + '/signup']],
  isChat: (e: any) => (e.type ? e.type === 'chat' : null),
  balance: async (key, getJson) => { const r = await getJson(TEST + '/v1/user/info', key); return r.ok && r.j ? { amount: Number(r.j.data.balance), currency: 'CNY' } : null; },
}, {
  id: 'testor', kind: 'agg', region: 'intl', name: '测试登录平台', short: 'OR', mono: 'O', color: '#374151', base: TEST + '/api/v1',
  oauth: {
    authorize: (cb, ch) => `${TEST}/auth?callback_url=${encodeURIComponent(cb)}&code_challenge=${ch}&code_challenge_method=S256`,
    exchange: async (code, verifier) => { const r = await fetch(TEST + '/api/v1/auth/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }) }); const j: any = await r.json(); if (!r.ok) throw new Error(j.error || 'exchange failed'); return j.key; },
  },
}] : [];

// 余额：几家各不一样（字段名照官方文档）
const num = (v: any) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const bal = (amount: any, currency: string) => (num(amount) === null ? null : { amount: Math.round(num(amount)! * 100) / 100, currency });

export const PLATFORMS: Platform[] = [
  ...testPlatform,
  // ② 聚合平台 · 国内
  { id: 'siliconflow', kind: 'agg', region: 'cn', name: '硅基流动', nameEn: 'SiliconFlow', short: '硅基', mono: '硅', color: '#7C3AED', rec: true, untested: true,
    desc: 'DeepSeek、千问、GLM、Kimi 等几十个模型，支付宝 / 微信充值，国内直连。', descEn: 'Dozens of models (DeepSeek, Qwen, GLM, Kimi…), China-based, pay with Alipay / WeChat.',
    base: 'https://api.siliconflow.cn/v1', modelsUrl: 'https://api.siliconflow.cn/v1/models?type=text&sub_type=chat', // docs.siliconflow.cn quickstart、models API（type / sub_type 过滤）
    links: [['注册 / 控制台', 'Sign up / console', 'https://cloud.siliconflow.cn/'], ['拿 API Key', 'Get an API key', 'https://cloud.siliconflow.cn/account/ak']],
    balance: async (key, getJson) => { const r = await getJson('https://api.siliconflow.cn/v1/user/info', key); return r.ok && r.j && r.j.data ? bal(r.j.data.totalBalance ?? r.j.data.balance, '') : null; } },
  { id: 'dashscope', kind: 'agg', region: 'cn', name: '阿里云百炼', nameEn: 'Alibaba Model Studio', short: '百炼', mono: '百', color: '#EA580C', untested: true,
    desc: '千问全系，也有 DeepSeek、Kimi、GLM、MiniMax。Coding Plan 的 Key 不能用。', descEn: 'All Qwen models plus DeepSeek, Kimi, GLM, MiniMax. Coding Plan keys do not work here.',
    base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', // help.aliyun.com/zh/model-studio/base-url（北京）
    links: [['拿 API Key', 'Get an API key', 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key']],
    catalog: ['qwen3.8-max', 'qwen3.7-plus', 'qwen3.8-flash', 'deepseek-v4-pro-0813', 'deepseek-v4.1-flash', 'kimi-k3', 'glm-5.3', 'MiniMax-M3.1-Flash'] }, // help.aliyun.com/zh/model-studio/models
  { id: 'ark', kind: 'agg', region: 'cn', name: '火山方舟', nameEn: 'Volcengine Ark', short: '方舟', mono: '火', color: '#DC2626', untested: true,
    desc: '豆包全系，也有 DeepSeek、Kimi、GLM。第一次用要先在控制台开通模型。', descEn: 'All Doubao models plus DeepSeek, Kimi, GLM. Activate the models in the console first.',
    base: 'https://ark.cn-beijing.volces.com/api/v3', // docs.volcengine.com/docs/82379/1330626
    links: [['注册', 'Sign up', 'https://signin.volcengine.com/auth/signup'], ['拿 API Key', 'Get an API key', 'https://ark.volcengine.com/region:cn-beijing/apiKey'], ['开通模型（必做）', 'Activate models (required)', 'https://ark.volcengine.com/region:cn-beijing/openManagement']],
    catalog: ['doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915', 'doubao-seed-2-1-turbo-260628', 'deepseek-v4-pro-ga-260813', 'deepseek-v4-1-flash-261017', 'kimi-k3-1-pro-261024', 'glm-5-2-260617', 'glm-5-3-flash-260828'] }, // docs.volcengine.com/docs/82379/1330310
  { id: 'qiniu', kind: 'agg', region: 'cn', name: '七牛云', nameEn: 'Qiniu', short: '七牛', mono: '七', color: '#0284C7', untested: true,
    desc: 'DeepSeek、千问、GLM、Kimi、MiniMax、豆包，同时有 OpenAI 和 Anthropic 两种接口。', descEn: 'DeepSeek, Qwen, GLM, Kimi, MiniMax, Doubao; OpenAI- and Anthropic-style APIs.',
    base: 'https://api.qnaigc.com/v1', // developer.qiniu.com/aitokenapi/13462
    links: [['注册', 'Sign up', 'https://portal.qiniu.com/signup'], ['拿 API Key', 'Get an API key', 'https://portal.qiniu.com/ai-inference/api-key'], ['充值', 'Top up', 'https://portal.qiniu.com/financial/recharge']] },
  { id: 'ppio', kind: 'agg', region: 'cn', name: 'PPIO 派欧云', nameEn: 'PPIO', short: 'PPIO', mono: 'P', color: '#059669', untested: true,
    desc: '多家开源模型，模型列表里自带能不能用工具、能不能看图。', descEn: 'Many open models; the model list says which can use tools or see images.',
    base: 'https://api.ppio.com/openai/v1', // ppio.com/docs/models/reference-llm（curl 用的是 /openai/v1/chat/completions）
    links: [['拿 API Key', 'Get an API key', 'https://ppio.com/settings/key-management']],
    isChat: (e: any) => (e.status !== undefined && Number(e.status) !== 1 ? false : null),
    balance: async (key, getJson) => { const r = await getJson('https://api.ppio.com/openapi/v1/billing/balance/detail', key); const v = r.ok && r.j ? num(r.j.availableBalance) : null; return v === null ? null : bal(v / 10000, 'CNY'); } }, // 单位是万分之一元
  // ② 聚合平台 · 海外
  { id: 'openrouter', kind: 'agg', region: 'intl', name: 'OpenRouter', short: 'OR', mono: 'O', color: '#374151', untested: true,
    desc: '几百个模型，浏览器里登录，不用粘 Key。国内账号用不了 Claude、GPT 这类美国模型。', descEn: 'Hundreds of models; sign in in the browser, no key to paste. Accounts in mainland China cannot use US models.',
    base: 'https://openrouter.ai/api/v1', headers: { 'HTTP-Referer': 'https://hola-ai.app', 'X-Title': 'HolaBot' }, // openrouter.ai/docs/app-attribution
    isChat: (e: any) => { const o = e.architecture && e.architecture.output_modalities; return Array.isArray(o) ? o.includes('text') && !o.includes('image') : null; },
    balance: async (key, getJson) => { const r = await getJson('https://openrouter.ai/api/v1/key', key); return r.ok && r.j && r.j.data && r.j.data.limit_remaining !== null ? bal(r.j.data.limit_remaining, 'USD') : null; }, // 普通 Key 只能看这把 Key 的额度（openrouter.ai/docs/api-reference/limits）
    oauth: { // openrouter.ai/docs/use-cases/oauth-pkce
      authorize: (cb, ch) => `https://openrouter.ai/auth?callback_url=${encodeURIComponent(cb)}&code_challenge=${ch}&code_challenge_method=S256`,
      exchange: async (code, verifier) => { const r = await fetch('https://openrouter.ai/api/v1/auth/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }), signal: AbortSignal.timeout(20000) }); const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error((j.error && (j.error.message || j.error)) || 'HTTP ' + r.status); return j.key; } } },
  // ③ 官方 API · 国内
  { id: 'deepseek', kind: 'api', region: 'cn', name: 'DeepSeek', short: 'DS', mono: 'D', color: '#1E40AF',
    base: 'https://api.deepseek.com', // api-docs.deepseek.com
    balance: async (key, getJson) => { const r = await getJson('https://api.deepseek.com/user/balance', key); const b = r.ok && r.j && (r.j.balance_infos || [])[0]; return b ? bal(b.total_balance, b.currency || '') : null; } },
  { id: 'moonshot', kind: 'api', region: 'cn', name: 'Kimi（月之暗面）', nameEn: 'Kimi (Moonshot)', short: 'Kimi', mono: 'K', color: '#0F172A', untested: true,
    base: 'https://api.moonshot.cn/v1', // platform.kimi.com/docs/api/chat
    balance: async (key, getJson) => { const r = await getJson('https://api.moonshot.cn/v1/users/me/balance', key); return r.ok && r.j && r.j.data ? bal(r.j.data.available_balance, 'CNY') : null; } },
  { id: 'zhipu', kind: 'api', region: 'cn', name: '智谱 GLM', nameEn: 'Zhipu GLM', short: '智谱', mono: 'Z', color: '#2563EB', untested: true,
    base: 'https://open.bigmodel.cn/api/paas/v4', // docs.bigmodel.cn/cn/guide/develop/openai/introduction
    links: [['注册', 'Sign up', 'https://bigmodel.cn'], ['拿 API Key', 'Get an API key', 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys']],
    catalog: ['glm-5.3', 'glm-5.2', 'glm-5.3-flash'] },
  { id: 'minimax', kind: 'api', region: 'cn', name: 'MiniMax', short: 'MiniMax', mono: 'M', color: '#BE185D', untested: true,
    base: 'https://api.minimax.cn/v1', // platform.minimax.cn/docs/api-reference/text-openai-api
    links: [['注册', 'Sign up', 'https://platform.minimax.cn/login'], ['拿 API Key', 'Get an API key', 'https://platform.minimax.cn/user-center/basic-information/interface-key'], ['充值', 'Top up', 'https://platform.minimax.cn/user-center/payment/balance']] },
  { id: 'stepfun', kind: 'api', region: 'cn', name: '阶跃星辰', nameEn: 'StepFun', short: '阶跃', mono: '阶', color: '#4338CA', untested: true,
    base: 'https://api.stepfun.com/v1', // platform.stepfun.com/docs/zh/api-reference/models/list
    balance: async (key, getJson) => { const r = await getJson('https://api.stepfun.com/v1/accounts', key); return r.ok && r.j ? bal(r.j.balance, '') : null; } },
  { id: 'hunyuan', kind: 'api', region: 'cn', name: '腾讯混元', nameEn: 'Tencent Hunyuan', short: '混元', mono: '混', color: '#0369A1', untested: true,
    base: 'https://tokenhub.tencentmaas.com/v1', // cloud.tencent.cn/document/product/1823/132252（混元搬到 TokenHub）
    links: [['控制台', 'Console', 'https://console.cloud.tencent.com/tokenhub'], ['拿 API Key', 'Get an API key', 'https://console.cloud.tencent.com/tokenhub/apikey']],
    catalog: ['hy4', 'hy4-preview', 'hy3'] },
  // ③ 官方 API · 海外
  { id: 'openai', kind: 'api', region: 'intl', name: 'OpenAI', short: 'OpenAI', mono: 'O', color: '#111827', untested: true, base: 'https://api.openai.com/v1' },
  { id: 'anthropic', kind: 'api', region: 'intl', name: 'Anthropic', short: 'Anthropic', mono: 'A', color: '#C2410C', untested: true,
    base: 'https://api.anthropic.com/v1', headers: { 'anthropic-version': '2023-06-01' }, // platform.claude.com/docs/en/api/openai-sdk（官方说兼容接口主要用来试，不建议长期用）
    links: [['拿 API Key', 'Get an API key', 'https://platform.claude.com/settings/keys']],
    catalog: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] },
  { id: 'gemini', kind: 'api', region: 'intl', name: 'Google Gemini', short: 'Gemini', mono: 'G', color: '#1D4ED8', untested: true, base: 'https://generativelanguage.googleapis.com/v1beta/openai' }, // aistudio.google.com/docs/openai
  { id: 'xai', kind: 'api', region: 'intl', name: 'xAI Grok', short: 'Grok', mono: 'x', color: '#000000', untested: true,
    base: 'https://api.x.ai/v1', catalog: ['grok-4.7', 'grok-4.3'] }, // docs.x.ai/docs/models
];
