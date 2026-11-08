// HolaBot 5.2 · 接入 AI 的平台清单 + 从模型列表里挑队友
// 地址、链接、余额接口都照官方文档写（2026-11-08 核过，出处写在每家旁边）；没核实的不写，那家就走通用路线：只读 /models、不显示余额和链接。
// 模型不写死名字：按平台当场列出来的挑（只挑聊天模型；不同家族的放一起，开会才有不同看法）。

export type Platform = {
  id: string; kind: 'agg' | 'api'; region: 'cn' | 'intl'; name: string; nameEn?: string; short?: string; desc?: string; descEn?: string;
  mono: string; color: string; rec?: boolean; untested?: boolean;
  base: string; modelsUrl?: string; headers?: Record<string, string>;
  links?: Array<[string, string, string]>; // [中文, English, 网址]
  balance?: (key: string, getJson: (url: string, key: string, extra?: Record<string, string>) => Promise<any>) => Promise<{ amount: number; currency: string } | null>;
  oauth?: { authorize: (callback: string, challenge: string) => string; exchange: (code: string, verifier: string) => Promise<string> };
  // 模型条目里的类型字段（有的平台有）
  isChat?: (entry: any) => boolean | null;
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
      const mods = e.architecture && e.architecture.input_modalities;
      if (Array.isArray(mods)) o.vision = mods.includes('image');
      if (Array.isArray(e.supported_parameters)) o.tools = e.supported_parameters.includes('tools');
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

export const PLATFORMS: Platform[] = [
  ...testPlatform,
];
