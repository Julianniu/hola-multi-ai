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
import membersMod from '../members.js';
import runMod from '../run.js';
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
  · 名字：2–8 个字，比如"主图""蓝色版"。
    - 默认策略：**老板说"新建节点 / 新做一个 / 再出一张 / 另起一个 / 对比版 / 新方向"等时，必须在名字前加 + 号（例如【出图】+极简蓝版｜...）或起一个全新的不重名名字，强制新建独立卡片**；
    - 只有在老板明确说"改原来那个节点 / 重做「某某」"时，才复用已有节点的名字（旧历史会保留在原节点里）。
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
  const busy = r.running || r.jobs.length > 0;
  const prior = busy && [...c.messages].reverse().find((m: any) => m.from === 'boss');
  const goal = prior && (prior.supplementOf || prior.id);
  newMsg(c, 'boss', text, goal ? { reason: 'supplement', supplementOf: goal } : {});
  // 共用的回合队列负责叫停和重启恢复；开工前到达的补充在同一轮按顺序处理。
  if (!r.jobs.some((j: any) => j.reason === 'canvas')) queueTurn(c);
  return null;
}
function queueTurn(c: any) {
  const who = engine.mainBrain(c);
  if (!who) { convsMod.sys(c, T('没有在线的队友能接这件事。', 'No teammate is online to take this.')); return; }
  engine.enqueue(c, { type: 'turn', member: who, reason: 'canvas' });
  const r = rt(c);
  if (!r.running) engine.pump(c); else broadcastState(c);
}
prompts.addTailHook((c: any, _m: any, turn: any) => {
  if (c.kind !== 'canvas' || turn.reason !== 'canvas') return '';
  const last = c.messages.findLast((m: any) => m.from === 'boss');
  let continuation = '';
  if (last?.supplementOf) {
    if (!core.wick('taskContext')) {
      const goal = c.messages.find((m: any) => m.id === last.supplementOf);
      const notes = c.messages.filter((m: any) => m.supplementOf === last.supplementOf).map((m: any) => m.text);
      if (goal) continuation = `\n【本次创作的原要求】${goal.text}\n【进行中的补充（按发送顺序）】\n${notes.join('\n')}\n`;
    }
    continuation += '\n根据画布现状核对之前的操作：已经执行的不重复，标注为暂缓的尚未执行。\n';
  }
  return '\n' + (turn.guide ? '' : GUIDE) + continuation + stateText(c.canvas);
});

// ---------------------------------------------------------------- 主脑回复里的【出图】【出视频】
const TAG = /^[ \t>*_-]*【\s*(出图|出视频)\s*】([^\n]*)\n?/gm;
let seq = 0;
const nid = (p: string) => p + Date.now().toString(36) + (seq++).toString(36);
const NEW_NODE_INTENT = /(新[建增做开画]?[一两几\d]?[个张幅条套]?(节点|卡片|卡|版|方案|方向|画面|图|视频)|另[外起建开做][一两几\d]?[个张幅条]|再[建新加开做][一两几\d]?[个张幅条]?(节点|卡片|卡|版|方案|方向|图|视频)?|不要改[原老旧]|别[改覆盖动][原老旧]|单独[建做开]|独立[建做开]?节点|new\s*(node|card|variant))/i;
const MODIFY_EXISTING_INTENT = /(改一下|修改|重做|重生成|换一下|调整|在原[来有]?节点|覆盖|replace|modify|edit\s+the\s+existing)/i;

function uniqueName(cv: Store.Canvas, base: string) {
  const taken = new Set(cv.nodes.filter((x) => x.type === 'gen').map((x) => String(x.data?.name || '')));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 99; i++) {
    const cand = clip(`${base} ${i}`, 12);
    if (!taken.has(cand)) return cand;
  }
  return clip(base + ' ' + Date.now().toString(36).slice(-2), 12);
}

function nextNodePos(cv: Store.Canvas) {
  if (!cv.nodes.length) return { x: 80, y: 60 };
  const gens = cv.nodes.filter((x) => x.type === 'gen');
  if (!gens.length) {
    const right = cv.nodes.reduce((a, x) => Math.max(a, x.position.x + (x.width || 240)), 0);
    return { x: right + 90, y: 60 };
  }
  // 每行最多排 3 个生成节点，超过自动换行，保持画布整洁不跑飞
  const col = gens.length % 3;
  const row = Math.floor(gens.length / 3);
  const baseX = Math.min(...gens.map((g) => g.position.x));
  const baseY = Math.min(...gens.map((g) => g.position.y));
  return { x: Math.round(baseX + col * 330), y: Math.round(baseY + row * 420) };
}

function applyTags(c: any, msg: any) {
  if (c.kind !== 'canvas' || !msg || msg.status !== 'done' || !TAG.test(msg.text || '')) { TAG.lastIndex = 0; return; }
  TAG.lastIndex = 0;
  const cv = Store.load(c.canvas);
  if (!cv) return;
  const lastBoss = [...(c.messages || [])].reverse().find((x: any) => x.from === 'boss' && x.ts <= (msg.ts || Date.now()));
  const bossText = String((lastBoss && lastBoss.text) || '');
  const bossWantsNew = NEW_NODE_INTENT.test(bossText) && !MODIFY_EXISTING_INTENT.test(bossText);
  const todo: Array<{ node: string; name: string }> = [];
  const bad: string[] = [];
  msg.text = String(msg.text).replace(TAG, (_x: string, tag: string, body: string) => {
    const [rawName0, modelQ, ratio, count, prompt, refs] = body.split(/[｜|]/).map((s) => (s || '').trim());
    const kind = tag === '出视频' ? 'video' : 'image';
    if (!prompt) { bad.push(rawName0 || '?'); return ''; }
    const explicitNew = /^\+/.test(rawName0 || '');
    const cleanName = String(rawName0 || '').replace(/^\+\s*/, '').trim();
    const forceNew = explicitNew || bossWantsNew;
    let name = clip(cleanName || T('生成', 'Gen'), 12);
    let n = forceNew ? undefined : cv.nodes.find((x) => x.type === 'gen' && (x.data.name === name));
    // 目标节点正在跑任务时，不强行覆盖，自动新建一个平行节点
    if (n && Jobs.isRunning(cv.id, n.id)) n = undefined;
    const model = findModel(modelQ, kind, n ? n.data.model : undefined);
    if (!n) {
      name = uniqueName(cv, name);
      n = { id: nid('g'), type: 'gen', position: nextNodePos(cv), data: { kind, name, byHola: Date.now(), runs: [] } };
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
  broadcast({ type: 'createCanvas', canvas: cv.id, nodes: cv.nodes.filter((x) => todo.some((t) => t.node === x.id)), edges: cv.edges.filter((e) => todo.some((t) => t.node === e.target)), select: todo.length ? todo[todo.length - 1].node : undefined });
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

// ---------------------------------------------------------------- 6.1.4 Agent 一键优化节点提示词（支持图文参考 + 视频镜头语言）
export async function optimizePrompt(opts: {
  canvas: string;
  node?: string;
  kind?: 'image' | 'video';
  model?: string;
  ratio?: string;
  duration?: number;
  audio?: boolean;
  style?: string;
  negativePrompt?: string;
  prompt?: string;
}): Promise<{ prompt?: string; agent?: string; error?: string }> {
  const kind: 'image' | 'video' = opts.kind === 'video' ? 'video' : 'image';
  const raw = String(opts.prompt || '').trim();
  const cv = opts.canvas ? Store.load(opts.canvas) : null;
  const linked = cv && opts.node ? Jobs.inputsOf(cv, opts.node) : { images: [], texts: [] };
  if (!raw && !linked.images.length && !linked.texts.length) {
    return { error: T('先写几个关键词，或连一张参考图/文字便签进来，再让 AI 帮你优化', 'Enter a rough idea or link a reference image/note first') };
  }
  const [pid, mid] = String(opts.model || '').split(':');
  const prov = Prov.get(pid);
  const mdef = prov && prov.models.find((x) => x.id === mid);
  const modelLabel = mdef ? `${mdef.name}${prov ? ` (${prov.name})` : ''}` : (opts.model || (kind === 'video' ? 'Video model' : 'Image model'));

  // 选主脑（优先主脑，不在线则顺延第一位在线队友）
  const { members } = membersMod;
  const fakeConv: any = { id: 'create-opt-' + Date.now().toString(36), kind: 'canvas', canvas: opts.canvas || '', folder: opts.canvas ? Store.canvasDir(opts.canvas) : '', messages: [] };
  const mainId = engine.mainBrain(fakeConv);
  const pick = (mainId && members[mainId] && members[mainId].online ? members[mainId] : null)
    || Object.values<any>(members).find((x) => x && x.enabled && x.online);
  if (!pick) return { error: T('当前没有在线的 AI 队友可用来优化提示词，请先在设置 → 接入 AI 连接一位队友', 'No online AI teammate available — connect one in Settings → Connect AI') };

  const preferEn = raw ? (/^[a-zA-Z0-9\s,.;:!?'"()\-_/]+$/.test(raw) && raw.length >= 8) : T('zh', 'en') === 'en';
  const langRule = preferEn ? 'Write the final prompt in natural, vivid English.' : '最终提示词使用自然、画面感强的中文撰写。';
  const isSeedance = /seedance/i.test(modelLabel);

  const specLines = [
    kind === 'video'
      ? `你是顶级 AI 视频提示词导演，正在为视频生成模型「${modelLabel}」优化单镜头提示词（比例 ${opts.ratio || '16:9'}，时长 ${opts.duration || 5} 秒${opts.audio !== false ? '，含同步环境音效' : '，静音画面'}）。`
      : `你是顶级商业视觉与 AI 生图提示词专家，正在为生图模型「${modelLabel}」优化提示词（比例 ${opts.ratio || '1:1'}）。`,
    kind === 'video'
      ? (isSeedance
        ? '请严格按电影级视频生成结构润色：1) 主体外观与起势状态；2) 清晰的动作演进与时间节奏（适配当前秒数，动作物理自然连贯）；3) 镜头景别与运镜方式（如缓推、跟拍、环绕、微距特写）；4) 光线质感、环境细节与色彩氛围；5) 若开启音频，补充简短贴合的环境声/音效提示。'
        : '请补齐主体动作演进、镜头景别与运镜轨迹、光线氛围、材质细节与画面节奏，确保动作连贯可生成。')
      : '请补齐清晰的主体描述、构图视角与景别、材质细节、光线方向与层次、色彩与氛围风格；避免空洞形容词，保留用户核心创意，画面中若无明确需要则避免杂乱文字。',
    opts.style ? `风格倾向：${opts.style}` : '',
    opts.negativePrompt ? `用户希望避免的元素：${opts.negativePrompt}（请通过正向措辞规避这些干扰，不要在正文中写“不要…”列表）` : '',
    linked.texts.length ? `上游连入的补充文字：\n${linked.texts.join('\n')}` : '',
    linked.images.length ? `已附带 ${linked.images.length} 张上游参考图${kind === 'video' ? '（作首帧/参考画面，请结合图中主体、服装、场景与光线延续动态画面）' : '（作参考图，请结合图中主体或风格进行延伸创作）'}。` : '',
    raw ? `用户的原始想法：\n<<<\n${raw}\n>>>` : '用户尚未填写文字，请直接根据参考图与补充文字写出一段可直接生成的高质量提示词。',
    langRule,
    '严格要求：只输出最终可直接粘贴进生图/生视频框的【单段纯文本提示词】！不要输出标题、引号、Markdown 代码块、编号说明或任何解释前缀。',
  ].filter(Boolean).join('\n\n');

  const images = linked.images.slice(0, 2).map((x) => x.abs);
  try {
    const res = await runMod.runMember(fakeConv, pick, specLines, null, images, null, null, '');
    let out = String((res && res.text) || '').trim();
    // 清理模型偶尔多带的代码块或前缀标签
    out = out.replace(/^```[\w-]*\n?|\n?```$/g, '').replace(/^(优化后的提示词|提示词|Optimized prompt|Prompt)\s*[：:]\s*/i, '').trim();
    if (!out) return { error: T('AI 没有返回优化结果：', 'AI returned empty result: ') + String((res && res.err) || '').slice(0, 200) };
    return { prompt: out, agent: String(pick.name || pick.id || 'Hola') };
  } catch (e: any) {
    return { error: T('提示词优化失败：', 'Prompt optimization failed: ') + String((e && e.message) || e).slice(0, 240) };
  }
}

let started = false;
export function startCanvasChat() {
  if (started) return;
  started = true;
  engine.turnHooks.push((c: any, msg: any) => {
    if (c.kind !== 'canvas' || msg.status !== 'done') return;
    if (rt(c).jobs.some((j: any) => j.reason === 'canvas') && /【\s*(出图|出视频|删除)\s*】/.test(msg.text || '')) {
      // 在发起付费生成或删除之前，先让下一轮把已完成的方案与新补充一起核对。
      msg.text += '\n' + T('（有新的补充，以上操作暂缓，整合后再执行。）', '(New details received. These actions have not run yet.)');
      update(c, msg);
      return;
    }
    applyDeletes(c, msg);
    applyTags(c, msg);
  });
  engine.hubHooks.push(fromHub, noKeyCard);
  tapBroadcast(onRun);
}
