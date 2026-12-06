// Hola 5.1 · 创作画布旁边的 Hola 对话框（老板 2026-11-07："和主脑说了之后，在 create 界面开一个对话框"）。
// 每块画布一个隐藏对话（kind 'canvas'，c.canvas = 画布 id，文件夹就是画布文件夹，素材 / 结果主脑都能打开看）。
// 老板在对话框里说话 → 主脑一个 canvas 回合：提示词末尾附上画布现状和能用的模型；回复里写
//   【出图】名字｜模型｜比例｜张数｜提示词｜参考    （【出视频】同理，张数位置写秒数）
// Hola 收起这一行：同名的生成节点就换提示词再生成一次（历史保留），没有就新建一个，参考的素材 / 节点连线进来，然后用老板自己的 Key 生成。
// 生成完由主脑在对话框里说一声（带图）。主脑私聊里说"做张图"→ 主脑写【去画布】标题｜需求 → 开一块画布、带上老板的附件、在那边接着做。
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
import convsMod from '../convs.js';
import engine from '../engine.js';
import prompts from '../prompts.js';
import * as Store from './store.ts';
import * as Prov from './providers.ts';
import * as Jobs from './jobs.ts';

const { T, broadcast, tapBroadcast, DEMO } = core;
const { convs, createConv, newMsg, update, clip, rt, broadcastState, convDir } = convsMod;

// ---------------------------------------------------------------- 每块画布的对话
export function chatOf(canvasId: string, make = true): any | null {
  for (const c of convs.values()) if (c.kind === 'canvas' && c.canvas === canvasId) return c;
  if (!make) return null;
  const cv = Store.load(canvasId);
  if (!cv) return null;
  return createConv(cv.title, null, { kind: 'canvas', canvas: canvasId, folder: Store.canvasDir(canvasId) });
}
export function dropChat(canvasId: string) {
  const c = chatOf(canvasId, false);
  if (c) { try { fs.rmSync(convsMod.homeDir(c), { recursive: true, force: true }); } catch (_) {} convs.delete(c.id); }
}

const GUIDE = `老板在创作画布旁边的对话框里跟你说话（见上面最后一条老板的消息）。你是 Hola，替老板在这块画布上出图、出视频：
- 想清楚老板要什么，写成生图模型看得懂的提示词：主体、场景、构图、光线、风格、色调、画面里要不要文字写清楚；具体、画面感强，别写空话。
- 每个要生成的画面单独一行（标签保持中文）：
【出图】名字｜模型｜比例｜张数｜提示词｜参考
【出视频】名字｜模型｜比例｜秒数｜提示词｜参考
  · 名字：2–8 个字，比如"主图""蓝色版"；写一个已有生成节点的名字，就是在那个节点上换提示词再生成一次（旧的几版保留）。
  · 模型：从下面"能用的模型"里挑，留空就用默认的；比例比如 1:1、3:4、16:9；张数 1–4，默认 1。
  · 参考：要参考的素材或节点名字，几个用顿号隔开，比如"耳机.png、主图"；没有就留空（最后的"｜参考"可以不写）。
- 老板要删画布上的东西（节点、素材、连线，或者"清空"）时，单独起一行写：
【删除】名字、名字
  · 名字就是下面"现在有什么"里的素材 / 生成节点名字；要全部清掉就写【删除】全部。连在它们身上的线一起删；"结果""素材"文件夹里的文件不删。
  · 不要自己去改 canvas.json：老板开着画布时，页面会把你改的内容覆盖回去。删没删掉由 Hola 告诉老板，你只说一句"这就删"，别说"已经删了"。
- 一次别出太多：老板没说就先出一两个方向；花的是老板自己的 Key。
- 老板只是问问题、要建议，就直接回答，不用写这一行。回复简短：一两句说你打算怎么画就行，图出来后 Hola 会贴给老板看。`;

// 主脑看到的画布现状（每个 canvas 回合的末尾）
function stateText(canvasId: string) {
  const cv = Store.load(canvasId);
  if (!cv) return '';
  const lines: string[] = [];
  for (const n of cv.nodes) {
    const d = n.data || {};
    if (n.type === 'asset' && d.file) lines.push(`- 素材「${d.name || path.basename(d.file)}」：文件 ${d.file}`);
    else if (n.type === 'note' && String(d.text || '').trim()) lines.push(`- 文字：${clip(String(d.text).replace(/\s+/g, ' '), 200)}`);
    else if (n.type === 'gen') {
      const runs = d.runs || [];
      const last = runs[runs.length - 1];
      const ins = cv.edges.filter((e) => e.target === n.id).map((e) => nameOf(cv, e.source)).filter(Boolean);
      lines.push(`- 生成节点「${d.name || genLabel(cv, n)}」（${d.kind === 'video' ? '视频' : '图片'}，模型 ${modelName(d.model) || '未选'}，比例 ${d.ratio || '1:1'}）：提示词：${clip(String(d.prompt || '（空）').replace(/\s+/g, ' '), 300)}${ins.length ? `；参考：${ins.join('、')}` : ''}；已生成 ${runs.length} 次${last ? `，最近一次${last.status === 'done' ? '成功：' + last.files.join('、') : last.status === 'running' ? '正在生成' : '没成功：' + clip(String(last.error || ''), 80)}` : ''}`);
    }
  }
  const models = Prov.all().filter((p) => Prov.config(p.id)).flatMap((p) => p.models.map((m) => `- ${p.name} / ${m.name}（${m.kind === 'video' ? '视频' : '图片'}${m.ratios ? '，比例 ' + m.ratios.join(' ') : ''}${m.refs ? `，最多参考 ${m.refs} 张图` : '，不能参考图'}）`));
  return `

【这块画布「${cv.title}」现在有什么】
${lines.length ? lines.join('\n') : '（空的）'}

【能用的模型】（老板在"创作模型"里填了 Key 的）
${models.length ? models.join('\n') : '（一个都没有：告诉老板先在画布页面左下角的"创作模型"里填一家的 Key）'}
生成好的图在这个文件夹的"结果"里，需要时可以打开看看，再决定怎么改。`;
}
const genLabel = (cv: Store.Canvas, n: Store.Node) => T(`生成${cv.nodes.filter((x) => x.type === 'gen').indexOf(n) + 1}`, `Gen ${cv.nodes.filter((x) => x.type === 'gen').indexOf(n) + 1}`);
function nameOf(cv: Store.Canvas, id: string) {
  const n = cv.nodes.find((x) => x.id === id);
  if (!n) return '';
  if (n.type === 'asset') return n.data.name || path.basename(n.data.file || '');
  if (n.type === 'gen') return n.data.name || genLabel(cv, n);
  if (n.type === 'note') return T('文字', 'Text');
  return '';
}
function modelName(v: string) {
  const [pid, mid] = String(v || '').split(':');
  const p = Prov.get(pid), m = p && p.models.find((x) => x.id === mid);
  return p && m ? `${p.name} / ${m.name}` : '';
}
// "即梦 / 4.0"、"seedream"、"可灵" → provider:model（只认填了 Key 的）
function findModel(text: string, kind: 'image' | 'video', fallback?: string) {
  const ready = Prov.all().filter((p) => Prov.config(p.id));
  const all = ready.flatMap((p) => p.models.filter((m) => m.kind === kind).map((m) => ({ v: p.id + ':' + m.id, hay: `${p.id} ${p.name} ${m.id} ${m.name}`.toLowerCase() })));
  const q = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (q) {
    const words = q.split(/[\s/／·]+/).filter(Boolean);
    const hit = all.find((x) => words.every((w) => x.hay.includes(w))) || all.find((x) => words.some((w) => w.length > 1 && x.hay.includes(w)));
    if (hit) return hit.v;
  }
  if (fallback && all.some((x) => x.v === fallback)) return fallback;
  return (all[0] && all[0].v) || '';
}

// ---------------------------------------------------------------- 老板说话 → 主脑一个 canvas 回合
export function send(canvasId: string, text: string) {
  const c = chatOf(canvasId);
  if (!c) return T('找不到这块画布', 'Canvas not found');
  text = String(text || '').trim();
  if (!text) return T('说点什么', 'Say something');
  const r = rt(c);
  const { interrupted } = r.running || r.jobs.length ? engine.interruptConv(c) : { interrupted: false };
  newMsg(c, 'boss', text);
  queueTurn(c, interrupted);
  return null;
}
function queueTurn(c: any, interrupted = false) {
  const who = engine.mainBrain(c);
  if (!who) { convsMod.sys(c, T('没有在线的队友能接这件事。', 'No teammate is online to take this.')); return; }
  engine.enqueue(c, { type: 'turn', member: who, reason: 'canvas', guide: GUIDE, ...(interrupted ? { interrupted: true } : {}) });
  const r = rt(c);
  if (!r.running) engine.pump(c); else broadcastState(c);
}
prompts.addTailHook((c: any, _m: any, turn: any) => (c.kind === 'canvas' && turn.reason === 'canvas' ? stateText(c.canvas) : ''));

// ---------------------------------------------------------------- 主脑回复里的【出图】【出视频】
const TAG = /^[ \t>*_-]*【\s*(出图|出视频)\s*】([^\n]*)\n?/gm;
let seq = 0;
const nid = (p: string) => p + Date.now().toString(36) + (seq++).toString(36);
function applyTags(c: any, msg: any) {
  if (c.kind !== 'canvas' || !msg || msg.status !== 'done' || !TAG.test(msg.text || '')) { TAG.lastIndex = 0; return; }
  TAG.lastIndex = 0;
  const cv = Store.load(c.canvas);
  if (!cv) return;
  const todo: Array<{ node: string; name: string }> = [];
  const bad: string[] = [];
  msg.text = String(msg.text).replace(TAG, (_x: string, tag: string, body: string) => {
    const [name0, modelQ, ratio, count, prompt, refs] = body.split(/[｜|]/).map((s) => (s || '').trim());
    const kind = tag === '出视频' ? 'video' : 'image';
    if (!prompt) { bad.push(name0 || '?'); return ''; }
    const name = clip(name0 || T('生成', 'Gen'), 12);
    let n = cv.nodes.find((x) => x.type === 'gen' && (x.data.name === name));
    const model = findModel(modelQ, kind, n ? n.data.model : undefined);
    const right = cv.nodes.reduce((a, x) => Math.max(a, x.position.x + (x.width || (x.type === 'gen' ? 280 : 240))), 0);
    const gens = cv.nodes.filter((x) => x.type === 'gen');
    if (!n) {
      n = { id: nid('g'), type: 'gen', position: { x: cv.nodes.length ? right + 90 : 80, y: 60 + (gens.length % 3) * 40 }, data: { kind, name, byHola: Date.now(), runs: [] } };
      cv.nodes.push(n);
    }
    Object.assign(n.data, { kind, model, prompt, ratio: ratio || n.data.ratio || (kind === 'video' ? '16:9' : '1:1'), byHola: Date.now() });
    if (kind === 'video') n.data.duration = Number(count) || n.data.duration || 5; else n.data.n = Math.max(1, Math.min(4, Number(count) || 1));
    // 参考：按名字找素材 / 生成节点，连线进来（已经连着的不重复连）
    for (const r of String(refs || '').split(/[、，,]/).map((s) => s.trim()).filter(Boolean)) {
      const src = cv.nodes.find((x) => x.id !== n!.id && nameOf(cv, x.id) && (nameOf(cv, x.id) === r || path.basename(String(x.data.file || '')) === r || nameOf(cv, x.id).replace(/\.[^.]+$/, '') === r.replace(/\.[^.]+$/, '')));
      if (src && !cv.edges.some((e) => e.source === src.id && e.target === n!.id)) cv.edges.push({ id: nid('e'), source: src.id, target: n.id, data: { byHola: Date.now() } });
    }
    todo.push({ node: n.id, name });
    return '';
  }).trim() || msg.text;
  Store.save(cv);
  broadcast({ type: 'createCanvas', canvas: cv.id, nodes: cv.nodes.filter((x) => todo.some((t) => t.node === x.id)), edges: cv.edges.filter((e) => todo.some((t) => t.node === e.target)) });
  msg.canvasOps = todo.map((t) => ({ node: t.node, name: t.name }));
  update(c, msg);
  if (bad.length) convsMod.sys(c, T(`有 ${bad.length} 个画面没写提示词，没生成。`, `${bad.length} item(s) had no prompt and weren't generated.`));
  for (const t of todo) {
    Jobs.run(cv.id, t.node).then((r) => {
      if (r.error) { newMsg(c, msg.from, T(`「${t.name}」没开始生成：${r.error}`, `"${t.name}" didn't start: ${r.error}`), { reason: 'canvasRun', createRef: { canvas: cv.id, node: t.node, name: t.name, status: 'error', files: [] } }); return; }
      waiting.set(cv.id + ':' + t.node, { conv: c.id, name: t.name, from: msg.from });
    });
  }
}

// ---------------------------------------------------------------- 主脑回复里的【删除】：Hola 自己改画布、告诉页面、如实报告删掉了什么
const TAG_DEL = /^[ \t>*_-]*【\s*删除\s*】([^\n]*)\n?/gm;
function applyDeletes(c: any, msg: any) {
  if (c.kind !== 'canvas' || !msg || msg.status !== 'done' || !TAG_DEL.test(msg.text || '')) { TAG_DEL.lastIndex = 0; return; }
  TAG_DEL.lastIndex = 0;
  const cv = Store.load(c.canvas);
  if (!cv) return;
  const want: string[] = [];
  msg.text = String(msg.text).replace(TAG_DEL, (_x: string, body: string) => { want.push(...body.split(/[、，,｜|]/).map((s) => s.trim()).filter(Boolean)); return ''; }).trim() || msg.text;
  const all = want.some((w) => /^(全部|所有|全部节点|清空|all)$/i.test(w));
  const hit = new Set<string>(), miss: string[] = [];
  if (all) cv.nodes.forEach((n) => hit.add(n.id));
  else for (const w of want) {
    const bare = w.replace(/^[「『"]|[」』"]$/g, '');
    const ns = cv.nodes.filter((n) => { const nm = nameOf(cv, n.id); return nm && (nm === bare || path.basename(String(n.data.file || '')) === bare || nm.replace(/\.[^.]+$/, '') === bare.replace(/\.[^.]+$/, '')); });
    if (ns.length) ns.forEach((n) => hit.add(n.id)); else miss.push(bare);
  }
  const names = cv.nodes.filter((n) => hit.has(n.id)).map((n) => nameOf(cv, n.id) || T('节点', 'node'));
  const removedEdges = cv.edges.filter((e) => hit.has(e.source) || hit.has(e.target)).map((e) => e.id);
  cv.nodes = cv.nodes.filter((n) => !hit.has(n.id));
  cv.edges = cv.edges.filter((e) => !removedEdges.includes(e.id));
  if (hit.size) { Store.markRemoved(cv.id, [...hit, ...removedEdges]); Store.save(cv); broadcast({ type: 'createCanvas', canvas: cv.id, nodes: [], edges: [], removed: [...hit], removedEdges }); }
  update(c, msg);
  const done = hit.size ? T(`已从画布上删掉 ${hit.size} 个：${names.join('、')}${removedEdges.length ? `（连着的 ${removedEdges.length} 条线也删了）` : ''}。结果、素材文件夹里的文件没动。`, `Removed ${hit.size} from the canvas: ${names.join(', ')}. Files in the result / asset folders were kept.`) : '';
  const no = miss.length ? T(`画布上没找到：${miss.join('、')}，没删。`, `Not found on the canvas: ${miss.join(', ')}; nothing removed for those.`) : '';
  convsMod.sys(c, [done, no].filter(Boolean).join(' ') || T('没有可删的东西。', 'Nothing to remove.'));
}

// 生成完：主脑在对话框里说一声（带图）；从主脑私聊过来、老板还没在画布这边说过话的，主脑私聊里也贴一份（老板只盯一个地方）
const waiting = new Map<string, { conv: string; name: string; from: string }>();
function onRun(evt: any) {
  if (evt.type !== 'createRun' || !evt.run || !['done', 'error', 'stopped'].includes(evt.run.status)) return;
  const key = evt.canvas + ':' + evt.node;
  const w = waiting.get(key);
  if (!w) return;
  waiting.delete(key);
  const c = convs.get(w.conv);
  if (!c) return;
  const ok = evt.run.status === 'done';
  const files = ok ? evt.run.files || [] : [];
  const ref = { canvas: evt.canvas, node: evt.node, name: w.name, status: evt.run.status, files };
  const text = ok ? T(`「${w.name}」出好了（${files.length} ${/\.(mp4|webm|mov)$/i.test(files[0] || '') ? '段' : '张'}）。`, `"${w.name}" is ready (${files.length}).`) : T(`「${w.name}」没生成成功：${clip(String(evt.run.error || ''), 200)}`, `"${w.name}" failed: ${clip(String(evt.run.error || ''), 200)}`);
  newMsg(c, w.from, text, { reason: 'canvasRun', createRef: ref });
  if (c.origin && c.origin.conv) {
    const hub = convs.get(c.origin.conv);
    const spoke = c.messages.some((m: any) => m.from === 'boss' && !m.copiedFrom);
    if (hub && !spoke) { newMsg(hub, w.from, text, { reason: 'canvasRun', createRef: ref, canvasRef: { canvas: evt.canvas, title: (Store.load(evt.canvas) || { title: '' }).title } }); convsMod.broadcastConvList(); }
  }
}

// ---------------------------------------------------------------- 主脑私聊里的【去画布】
const TAG_GO = /^[ \t>*_-]*【\s*去画布\s*】([^\n]*)\n?/gm;
function fromHub(hub: any, msg: any) {
  if (!msg || msg.status !== 'done' || !TAG_GO.test(msg.text || '')) { TAG_GO.lastIndex = 0; return; }
  TAG_GO.lastIndex = 0;
  let made: any = null;
  msg.text = String(msg.text).replace(TAG_GO, (_x: string, body: string) => {
    if (made) return '';
    const [title, ask] = body.split(/[｜|]/).map((s) => (s || '').trim());
    const cv = Store.create(clip(title || T('新画布', 'New canvas'), 30));
    const c = chatOf(cv.id)!;
    c.origin = { conv: hub.id, msg: msg.id };
    const boss = [...hub.messages].reverse().find((x: any) => x.from === 'boss' && x.ts <= msg.ts);
    // 老板在主脑私聊里附的图：拷进画布当素材
    const assets: Store.Node[] = [];
    for (const a of (boss && boss.attachments) || []) {
      const abs = convsMod.safeJoin(convDir(hub), a.path);
      if (!abs || !/\.(png|jpe?g|webp|gif|bmp|mp4|webm|mov)$/i.test(abs) || !fs.existsSync(abs)) continue;
      const r = Store.saveUpload(cv.id, path.basename(abs), fs.readFileSync(abs));
      if (r.file) assets.push({ id: nid('a'), type: 'asset', position: { x: 60, y: 60 + assets.length * 260 }, data: { file: r.file, name: path.basename(abs) } });
    }
    if (ask || assets.length) { cv.nodes.push(...assets); if (ask) cv.nodes.push({ id: nid('n'), type: 'note', position: { x: 60, y: 60 + assets.length * 260 }, width: 220, height: 130, data: { text: ask } }); Store.save(cv); }
    newMsg(c, 'boss', (boss && boss.text) || ask || title, { copiedFrom: { conv: hub.id, msg: boss ? boss.id : msg.id } });
    made = { canvas: cv.id, title: cv.title, conv: c.id };
    queueTurn(c);
    return '';
  }).trim() || msg.text;
  if (made) { msg.canvasRef = made; update(hub, msg); broadcast({ type: 'createList', canvases: Store.list() }); }
}
prompts.addTailHook((c: any, _m: any, turn: any) => {
  if (c.kind !== 'hub' || turn.reason !== 'main') return '';
  if (!DEMO && !Prov.all().some((p) => Prov.config(p.id))) return '';
  return `

【去画布】老板要出图、出视频（海报、封面、主图、插画、短视频……）时，在回复里单独起一行写：
【去画布】画布标题｜一句话需求
Hola 会在"创作"里开一块画布（老板附的图会放进去当素材），由你在那边写提示词、生成；老板点一下就能过去看、接着改。你在这里只说一句"我去画布那边弄"就行，不用在这里写提示词。`;
});

// 5.2.6 老板在主脑私聊里要出图 / 出视频，可这一类一家都没接好：回复下面放一张「去填 Key」的办事卡
// （老板："藏挺深"；不靠主脑自己写卡片，Hola 按老板的话判断，提示词不变）
const WANT = /(做|画|生成|出|设计|来|弄|整|搞)[一两几]?[张个段版幅套条]?.{0,10}?(图|海报|封面|主图|插画|头像|视频|短片|动画|logo)/i;
const VIDEO = /视频|短片|动画/;
function noKeyCard(hub: any, msg: any, job: any) {
  if (!msg || msg.status !== 'done' || msg.canvasRef || (job && job.reason && job.reason !== 'main')) return;
  const boss = [...hub.messages].reverse().find((x: any) => x.from === 'boss' && x.ts <= msg.ts);
  const said = String((boss && boss.text) || '');
  if (!WANT.test(said)) return;
  const kind = VIDEO.test(said) ? 'video' : 'image';
  const ready = Prov.all().some((p) => Prov.config(p.id) && (!p.models.length || p.models.some((m) => m.kind === kind)));
  if (ready || (msg.cards || []).some((c: any) => c.action === 'open-create-keys')) return;
  msg.cards = [...(msg.cards || []), {
    type: 'action', action: 'open-create-keys', label: T('去填 Key', 'Add a key'), status: '',
    title: kind === 'video' ? T('还没接能出视频的平台', 'No video provider yet') : T('还没接能出图的平台', 'No image provider yet'),
    sub: T('在 设置 → 接入 AI → 出图 · 视频 里填一家的 Key，就能直接出', 'Add one key under Settings → Connect AI → Images · video'),
  }].slice(0, 10);
  update(hub, msg);
}

let started = false;
export function startCanvasChat() {
  if (started) return;
  started = true;
  engine.turnHooks.push(applyDeletes, applyTags);
  engine.hubHooks.push(fromHub, noKeyCard);
  tapBroadcast(onRun);
}
