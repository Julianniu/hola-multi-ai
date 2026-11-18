// Hola · 外部消息（5.1，老板 2026-11-07："钉钉和飞书里 ding 我、@我的消息主动发到 Hola"；进来后对话式 + 汇总，简单的直接回）
// 收：飞书以老板本人身份每分钟搜一次"@我"和"私聊我"（机器人看不到它不在的群）；钉钉 dws 实时推"@我"和"私聊我"，未读 DING 每分钟查一次。
// 整理：新消息攒一小会儿（DING 马上），交给主脑一个 inbox 回合：先给老板一两句汇总，再每条一个标签——
//   【知会】#n 说明 / 【回复】#n｜直接发｜内容（只限"收到、好的"这类）/ 【回复】#n｜等老板批｜草稿 / 【不用回】#n；要干活的照常 @ 队友（#n）
// 老板处理：点"发送 / 不用回"，或者在主脑私聊里说"第 13 条就这么回"（主脑写【回复】#13｜直接发｜…）；飞书里跟 Hola 说也一样。
// 回复以老板本人的身份发回原来的群或私聊。存 data/inbox.json。
// 5.7.2（老板 2026-11-12："连了钉钉、飞书后，对话全部挤在主脑那个对话里，太乱了"）：钉钉来的放进"钉钉助手"、飞书来的放进"飞书助手"
// （和主脑私聊同一种对话，还是主脑来整理、起草、派活），不再进主脑私聊；以前在主脑私聊里的搬过去一次（moveOld）。
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
import convsMod from '../convs.js';
import prompts from '../prompts.js';
import engine from '../engine.js';
import officeCli from '../office-cli.js';
import * as lark from './lark.ts';
import * as dws from './dws.ts';

const { DATA_DIR, T, broadcast, DEMO } = core;
const { convs, ensureHub, ensureAssist, update, clip } = convsMod;

export type Item = { id: string; n: number; src: 'feishu' | 'dingtalk'; kind: 'at' | 'dm' | 'ding'; chat: string; chatId: string; chatType: string; fromName: string; fromId: string; text: string; ts: number; msgId: string;
  status: 'new' | 'sorting' | 'fyi' | 'draft' | 'replied' | 'assigned' | 'skipped' | 'failed'; draft?: string; work?: string; done?: boolean; sent?: string; auto?: boolean; urgent?: boolean; note?: string; shown?: string[];
  media?: { kind: string; id: string; err?: string; node?: boolean; name?: string }; file?: string; conv?: string };
const FILE = path.join(DATA_DIR, 'inbox.json');
type Store = { seq: number; items: Item[]; seen: string[]; cfg: { feishu: boolean; dingtalk: boolean; ding: boolean; autoReply: boolean; feishuSince: number; feishuFrom?: number }; autoLog: number[]; moved?: number };
let db: Store = { seq: 0, items: [], seen: [], cfg: { feishu: false, dingtalk: false, ding: true, autoReply: true, feishuSince: 0 }, autoLog: [] };
try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); db = { ...db, ...j, cfg: { ...db.cfg, ...(j.cfg || {}) } }; } catch (_) {}
let saveT: any = null;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { db.items = db.items.slice(-500); db.seen = db.seen.slice(-3000); fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); } catch (_) {} }, 200); }
export const cfg = () => db.cfg;
export const pending = () => db.items.filter((x) => x.status === 'draft');
const pub = (x: Item) => ({ id: x.id, n: x.n, src: x.src, kind: x.kind, chat: x.chat, fromName: x.fromName, text: clip(x.text, 400), ts: x.ts, status: x.status, draft: x.draft || '', sent: x.sent || '', auto: !!x.auto, urgent: !!x.urgent, note: x.note || '',
  ...(x.file ? { file: fileOf(x) } : x.media ? { media: x.media.err ? 'failed' : 'loading' } : {}) });
// 这条消息所在的对话：钉钉助手 / 飞书助手
const boxOf = (x: Item) => ensureAssist(x.src);
const fileOf = (x: Item) => convsMod.fileInfo(boxOf(x), x.file);
const SRC = (x: Item) => (x.src === 'feishu' ? T('飞书', 'Feishu') : T('钉钉', 'DingTalk'));
const WHERE = (x: Item) => (x.kind === 'ding' ? 'DING' : x.chatType === 'p2p' || x.kind === 'dm' ? T('私聊', 'Direct') : T(`群「${x.chat || '?'}」`, `group "${x.chat || '?'}"`));

// ---------------------------------------------------------------- 收
function ingest(o: Omit<Item, 'id' | 'n' | 'status'>) {
  const key = o.src + ':' + (o.msgId || o.text + o.ts);
  if (db.seen.includes(key)) return;
  db.seen.push(key);
  const text = String(o.text || '').trim();
  if (!text) return;
  const it: Item = { ...o, text, id: 'ib' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), n: ++db.seq, status: 'new' };
  db.items.push(it);
  takeMedia(it);
  save();
  if (it.urgent) broadcast({ type: 'notify', conv: boxOf(it).id, title: `${SRC(it)} DING · ${it.fromName}`, body: clip(it.text, 120) });
  // 带图片的先下载好再整理，主脑整理时就能打开看
  if (it.media) fetchMedia(it).finally(() => soon(it.urgent ? 0 : BATCH_MS()));
  else soon(it.urgent ? 0 : BATCH_MS());
}

// 钉钉的图片 / 视频 / 语音 / 文件消息，正文是"[图片消息](mediaId=$iwE…) 注意：如需下载使用dws chat message download-media命令下载"。
// 2026-11-09 老板看到的就是这串字，主脑也打不开图。现在：正文换成"[图片]"，图下载进主脑对话的"附件"文件夹，消息里直接显示，主脑整理时拿到路径。
const MEDIA = /\[([^\]\s]{1,6}?)(?:消息)?\]\(mediaId=([^)\s]+)\)[ \t]*(?:[（(]?注意[:：][^\n]*?download-media[^\n]*)?/;
// 发来的文件是另一种写法："[文件] 合同.pdf fileId: DnRL6j… 注意：如需下载使用dws drive download命令下载"（2026-11-10 #68，杨萍发的 PDF，
// 老板看到的又是这串字，文件也没下载）。正文换成"[文件] 合同.pdf"，文件用 dws drive download 下载，保留原来的文件名。
const DFILE = /\[文件\][ \t]*([^\n]*?)[ \t]+fileId[:：][ \t]*([\w-]{6,80})[ \t]*(?:[（(]?注意[:：][^\n]*?drive download[^\n]*)?/;
function takeMedia(it: Item) {
  if (it.src !== 'dingtalk' || it.media || it.file) return false;
  const f = it.text.match(DFILE);
  if (f) {
    const name = f[1].trim();
    it.media = { kind: '文件', id: f[2], node: true, name };
    it.text = (it.text.slice(0, f.index) + `[文件]${name ? ' ' + name : ''}` + it.text.slice((f.index || 0) + f[0].length)).trim();
    return true;
  }
  const m = it.text.match(MEDIA);
  if (!m) return false;
  it.media = { kind: m[1], id: m[2] };
  it.text = (it.text.slice(0, m.index) + `[${m[1]}]` + it.text.slice((m.index || 0) + m[0].length)).trim();
  return true;
}
// 文件名里不能用的字符换掉，太长的截短（留着扩展名）
const safeName = (s: string) => { const n = String(s || '').replace(/[\/:*?"<>|\x00-\x1f]/g, '_').replace(/^\.+/, '').trim(); const ext = path.extname(n).slice(0, 12); return n.length > 120 ? n.slice(0, 120 - ext.length) + ext : n; };
async function fetchMedia(it: Item) {
  if (!it.media || it.file || (!it.media.node && (!it.msgId || !it.chatId))) { if (it.media && !it.file) it.media.err = 'no id'; return; }
  try {
    const tmp = path.join(DATA_DIR, 'dingtalk', 'media', it.id);
    const r = it.media.node ? await dws.downloadFile({ node: it.media.id, dir: tmp }) : await dws.downloadMedia({ mediaId: it.media.id, msgId: it.msgId, chatId: it.chatId, dir: tmp });
    if (!r.file) { it.media.err = clip(String(r.error || 'error'), 200); return; }
    const dir = path.join(convsMod.convDir(boxOf(it)), '附件');
    fs.mkdirSync(dir, { recursive: true });
    const keep = it.media.node ? safeName(it.media.name || path.basename(r.file)) : '';
    const name = convsMod.uniqueName(dir, keep || `钉钉-${it.fromName || it.media.kind}-${it.n}${path.extname(r.file) || ''}`);
    fs.copyFileSync(r.file, path.join(dir, name));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
    it.file = '附件/' + name;
  } catch (e: any) { it.media.err = clip(String(e.message || e), 200); }
  finally { refresh(it); }
}
const BATCH_MS = () => Number(process.env.HOLA_INBOX_BATCH_MS ?? 120000);
let batchT: any = null, batchAt = 0;
function soon(ms: number) {
  const at = Date.now() + ms;
  if (batchT && batchAt <= at) return;
  clearTimeout(batchT);
  batchAt = at;
  batchT = setTimeout(() => { batchT = null; sortNew(); }, ms);
  if (batchT.unref) batchT.unref();
}

// ---------------------------------------------------------------- 整理：交给主脑一个 inbox 回合
function lineOf(x: Item) {
  const d = new Date(x.ts), p = (n: number) => String(n).padStart(2, '0');
  return `#${x.n} [${SRC(x)} · ${WHERE(x)}] ${x.fromName || T('有人', 'Someone')}${x.kind === 'at' ? ' @老板' : ''}（${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}）：${clip(x.text.replace(/\s+/g, ' '), 300)}${mediaNote(x)}${x.urgent ? '（DING，算急事）' : ''}`;
}
function mediaNote(x: Item) {
  if (x.file) return `（${x.media ? x.media.kind : '附件'}已存到 ${path.join(convsMod.convDir(boxOf(x)), x.file)}，要知道内容就打开看）`;
  if (x.media) return `（${x.media.kind}没下载下来，看不到内容）`;
  return '';
}
function guide(items: Item[]) {
  return `钉钉 / 飞书里有人找老板，下面是这批新消息（#编号 是 Hola 给的）：
${items.map(lineOf).join('\n')}

你是 Hola，替老板先处理这些消息。先用一两句话告诉老板这批消息里有什么、哪些要他拿主意（这段就是给老板的汇总，别逐条复述），然后每条消息单独一行写一个标签：
【知会】#编号 一句话说明　——通知、抄送、不需要老板回的
【回复】#编号｜直接发｜回复内容　——只限简单的：收到、好的、谢谢、看到了、我稍后看这类，不涉及时间、金额、承诺、观点和新信息
【回复】#编号｜等老板批｜回复草稿　——别的需要回的：替老板起草，老板点了才发
【不用回】#编号　——不需要任何处理的
要动手做事的（比如要一份数据、一个文件），照常写一行"@名字 + 具体要做什么（#编号）"交给合适的队友，再给这条写一行【回复】#编号｜等老板批｜……，先告诉对方在办。
回复内容用老板的口吻（第一人称），简短自然，像他自己在钉钉 / 飞书里回的；不要替老板答应他没说过的事。标签保持中文。`;
}
export function sortNew() {
  // 钉钉的交给钉钉助手、飞书的交给飞书助手，各整理各的
  for (const src of ['dingtalk', 'feishu'] as const) {
    const items = db.items.filter((x) => x.status === 'new' && x.src === src);
    if (!items.length) continue;
    const box = ensureAssist(src);
    const who = engine.mainBrain(box);
    if (!who) continue;
    for (const x of items) x.status = 'sorting';
    save();
    engine.enqueue(box, { type: 'turn', member: who, reason: 'inbox', guide: guide(items), inbox: items.map((x) => x.id) });
    const r = convsMod.rt(box);
    if (!r.running) engine.pump(box); else convsMod.broadcastState(box);
  }
}

// ---------------------------------------------------------------- 主脑回复里的标签
const TAG = /^[ \t>*_-]*【\s*(知会|回复|不用回)\s*】\s*#?\s*(\d+)([^\n]*)\n?/gm;
const byN = (n: number) => db.items.find((x) => x.n === n);
export function takeTags(hub: any, msg: any, job: any) {
  const isSort = job && job.reason === 'inbox';
  if (isSort && msg && msg.status !== 'done') {
    // 整理的这一回合没成（出错 / 被停）：这批放回去，过一会儿再整理
    for (const id of job.inbox || []) { const it = db.items.find((x) => x.id === id); if (it && it.status === 'sorting') it.status = 'new'; }
    save();
    soon(5 * 60000);
    return;
  }
  if (!msg || msg.status !== 'done') return;
  const touched = new Set<Item>();
  const sends: Array<[Item, string]> = [];
  msg.text = String(msg.text || '').replace(TAG, (_x: string, tag: string, n: string, rest: string) => {
    const it = byN(Number(n));
    if (!it) return '';
    touched.add(it);
    const parts = rest.split(/[｜|]/).map((s) => s.trim());
    if (tag === '知会') { if (!['replied', 'assigned'].includes(it.status)) it.status = 'fyi'; it.note = clip(parts.filter(Boolean).join(' ').replace(/^[:：\s]+/, ''), 120); }
    else if (tag === '不用回') it.status = 'skipped';
    else {
      const withMode = parts.length >= 3 && /直接发|等老板批|待批|直接回/.test(parts[1]);
      const mode = withMode ? parts[1] : '';
      const body = (withMode ? parts.slice(2).join('｜') : parts.filter(Boolean).join(' ')).trim();
      if (!body) return '';
      // 整理回合里"直接发"= Hola 判断是简单的，按老板的设置决定发不发；老板说话的回合里"直接发" = 老板同意了
      if (/直接发/.test(mode) && (!isSort || db.cfg.autoReply)) sends.push([it, body]);
      else { it.status = 'draft'; it.draft = body; }
    }
    return '';
  }).trim() || msg.text;
  TAG.lastIndex = 0;
  // "@名字 … （#13）"：这条交给队友去办了
  for (const m of String(msg.text).matchAll(/@\S+[^\n]*?[（(]\s*#?\s*(\d+)\s*[)）]/g)) { const it = byN(Number(m[1])); if (it) { touched.add(it); it.work = msg.id; if (it.status !== 'draft') it.status = 'assigned'; } }
  if (isSort) for (const id of job.inbox || []) { const it = db.items.find((x) => x.id === id); if (it) { touched.add(it); if (it.status === 'sorting') it.status = 'fyi'; } }
  if (!touched.size) return;
  // 整理的这会儿老板自己已经在钉钉里回了：草稿和"直接发"都不要了
  if (isSort) for (const it of touched) if (answered(it) && (it.status === 'draft' || sends.some(([x]) => x === it))) { it.status = 'skipped'; it.note = SELF(); }
  // 记下显示在哪个对话的哪几条消息里（状态变了要回去改那几条）。消息编号是每个对话自己数的，所以对话也要记
  for (const it of touched) { if (it.conv && it.conv !== hub.id) it.shown = []; it.conv = hub.id; it.shown = [...new Set([...(it.shown || []), msg.id])]; }
  msg.inbox = [...touched].sort((a, b) => a.n - b.n).map(pub);
  update(hub, msg);
  save();
  for (const [it, body] of sends) if (it.status !== 'skipped') send(it, body, isSort);
}

// ---------------------------------------------------------------- 发（以老板本人的身份）
const AUTO_MAX = 20; // 一小时最多自动回 20 条，防止哪里出错刷屏
export async function send(it: Item, text: string, auto?: boolean) {
  if (auto) {
    const now = Date.now();
    db.autoLog = db.autoLog.filter((t) => now - t < 3600e3);
    if (db.autoLog.length >= AUTO_MAX) { it.status = 'draft'; it.draft = text; it.note = T('这一小时自动回得太多了，先等你批', 'Too many automatic replies this hour; waiting for you'); refresh(it); return; }
    db.autoLog.push(now);
  }
  let r: any;
  try {
    r = it.src === 'feishu' ? await lark.replyAsUser(it.msgId, text)
      : await dws.replyAsUser(it.chatType === 'group' && it.kind !== 'ding' ? { group: it.chatId } : { openId: it.fromId }, text);
  } catch (e: any) { r = { error: e.message }; }
  if (r && r.ok) { it.status = 'replied'; it.sent = text; it.auto = !!auto; it.note = ''; }
  else { it.status = 'failed'; it.draft = text; it.note = clip(String((r && r.error) || 'error'), 200); }
  refresh(it);
}
function refresh(it: Item) {
  save();
  // 没记对话的是 5.7.2 以前的：那时都在主脑私聊里（搬家时会补上）
  const hub = convs.get(it.conv || '') || ensureHub();
  for (const id of it.shown || []) {
    const m = hub && hub.messages.find((x: any) => x.id === id);
    if (!m || !m.inbox) continue;
    m.inbox = m.inbox.map((x: any) => (x.id === it.id ? pub(it) : x));
    update(hub, m);
  }
}
export async function act(id: string, what: string, text?: string) {
  const it = db.items.find((x) => x.id === id);
  if (!it) return T('找不到这条消息了', 'Message not found');
  if (what === 'skip') { it.status = 'skipped'; refresh(it); return null; }
  if (what === 'draft') {
    // 5.7.4 老板在那一行的框里直接改了回复：记下来。不通知页面重画——他多半正要点"发送"，重画会吞掉那一下点击
    const body = String(text || '').trim();
    if (!body || (it.status !== 'draft' && it.status !== 'failed')) return null;
    it.draft = clip(body, 2000);
    save();
    const hub = convs.get(it.conv || '') || ensureHub();
    for (const id of it.shown || []) {
      const m = hub && hub.messages.find((x: any) => x.id === id);
      if (m && m.inbox) { m.inbox = m.inbox.map((x: any) => (x.id === it.id ? pub(it) : x)); convsMod.saveConv(hub); }
    }
    return null;
  }
  if (what === 'send') {
    const body = String(text || it.draft || '').trim();
    if (!body) return T('还没有要发的内容', 'Nothing to send yet');
    if (it.status === 'replied') return T('这条已经回过了', 'Already replied');
    await send(it, body, false);
    return it.status === 'failed' ? it.note || T('没发出去', 'Not sent') : null;
  }
  return 'bad action';
}

// 钉钉助手 / 飞书助手里老板说话时：这边等他批的回复列在后面，老板说"第 13 条就这么回"主脑就知道是哪条（主脑私聊里不再列）
prompts.addTailHook((c: any, _m: any, turn: any) => {
  if (c.kind !== 'hub' || turn.reason !== 'main') return '';
  // 5.7.4 老板引用了某一条外部消息再说话：不用猜是哪条，直接告诉主脑怎么处理它（这条已经不在等批的清单里也行）
  const lastBoss = [...c.messages].reverse().find((x: any) => x.from === 'boss');
  const qi = lastBoss && lastBoss.quote && lastBoss.quote.n ? byN(Number(lastBoss.quote.n)) : null;
  const quoted = qi ? `

【老板引用的外部消息】
${lineOf(qi)}${qi.draft && (qi.status === 'draft' || qi.status === 'failed') ? `\n　草稿：${clip(qi.draft, 300)}` : qi.status === 'replied' ? `\n　已经回过：${clip(qi.sent || '', 200)}` : ''}
老板这条消息说的就是它，不用再猜是哪一条：老板已经说了怎么回（或者说"就这么回""发吧"），单独一行写【回复】#${qi.n}｜直接发｜最终要发的内容；老板只是让你改一改、还要再看一眼，写【回复】#${qi.n}｜等老板批｜新的草稿；说不用回，写【不用回】#${qi.n}。Hola 会以老板的身份发回原来的群或私聊。老板只是在问这条消息的事（没让回），就照常回答。` : '';
  if (!c.channel) return quoted;
  const list = pending().filter((x) => x.src === c.channel && x !== qi);
  if (!list.length) return quoted;
  return `${quoted}

【等老板批的外部消息回复】
${list.slice(-12).map((x) => `${lineOf(x)}\n　草稿：${clip(x.draft || '', 200)}`).join('\n')}
老板这条消息如果是在处理其中某条（比如"第 ${list[0].n} 条就这么回""#${list[0].n} 改成周三给""那条不用回了"），单独一行写【回复】#编号｜直接发｜最终要发的内容（老板同意了），或者【不用回】#编号；Hola 会以老板的身份发出去。和这些无关就照常回答。`;
});

// ---------------------------------------------------------------- 轮询 / 监听
let feishuMe: { openId: string; name: string } | null = null;
let lastErr = { feishu: '', dingtalk: '' };
export const errors = () => lastErr;
const ms = (v: any) => { const n = Number(v); if (n > 1e12) return n; if (n > 1e9) return n * 1000; const t = Date.parse(String(v || '')); return isNaN(t) ? Date.now() : t; };
export async function pollFeishu() {
  if (!db.cfg.feishu) return;
  try {
    if (!feishuMe) feishuMe = await lark.me();
    if (!feishuMe) { lastErr.feishu = T('飞书授权过期了，请重新授权', 'Feishu authorization expired; authorize again'); return; }
    const since = db.cfg.feishuSince || Date.now() - 60000;
    // 往回多搜 5 分钟：飞书搜索收录有先后，晚收录的消息时间可能早于上次搜到的最新一条，不重叠就永远漏掉了
    // （ingest 按消息 ID 去重；最早不早于打开这个开关的时候）。2026-11-08 测试时好时坏查出来的。
    const list = await lark.searchMine(Math.max(db.cfg.feishuFrom || 0, since - 5 * 60000));
    let max = since;
    for (const m of list) {
      const sender = m.sender || {};
      if ((sender.id || sender.open_id) === feishuMe.openId || m.deleted) continue;
      const ts = ms(m.create_time);
      max = Math.max(max, ts);
      ingest({ src: 'feishu', kind: m._kind, chat: m.chat_name || '', chatId: m.chat_id || '', chatType: m.chat_type || (m._kind === 'dm' ? 'p2p' : 'group'), fromName: sender.name || '', fromId: sender.id || sender.open_id || '', text: String(m.content || ''), ts, msgId: m.message_id || '' });
    }
    db.cfg.feishuSince = max;
    lastErr.feishu = '';
    save();
  } catch (e: any) { lastErr.feishu = clip(String(e.message || e), 200); }
}
// 钉钉自己的系统号（广告、通话记录）和打完的电话，不是有人找老板。2026-11-10 老板的收件箱里：
// "通勤助手：出门防拥堵…"、"钉钉电话：最近通话：毛霞"、"毛毛：[语音通话] 通话时长 43秒"，每条都让主脑白整理一回。
// 事件里没有"是不是机器人"的字段（发的人类型都写 user），只能认名字和内容；没接通的电话照常算（有人找过你）。
const DING_SYSTEM = new Set(['钉钉电话', '通勤助手', '钉钉小秘书', '钉钉团队', '钉钉运动', '钉钉直播', '钉钉安全中心', '钉钉客服', '钉钉支付', '钉钉会员']);
const DING_LOG = /^(?:\[(?:语音|视频)通话\]\s*通话时长|最近通话[:：])/;
const dingNoise = (name: string, text: string) => DING_SYSTEM.has(name.trim()) || DING_LOG.test(text.trim());

// 老板自己在这个私聊里回了话（钉钉"全部单聊"把老板发的也推过来）：这之前对方发的就算他自己处理了。
// 还没整理的不再交给主脑，等他批的草稿作废。2026-11-09 老板和鲍宇生聊了半小时，Hola 在旁边出了 8 段汇总、6 条草稿，
// 大半是"你已经回过了，不用拿主意"；这些草稿后来一直挂着，每次和主脑说话都带进提示词里。
const ownAt: Record<string, number> = {};
const SELF = () => T('你自己回过了', 'You replied yourself');
const answered = (it: Item) => it.src === 'dingtalk' && it.chatType === 'p2p' && !!it.chatId && (ownAt[it.chatId] || 0) >= it.ts;
function bossSpoke(chatId: string, ts: number) {
  if (!chatId) return;
  ownAt[chatId] = Math.max(ownAt[chatId] || 0, ts);
  for (const it of db.items) {
    if (!answered(it) || (it.status !== 'new' && it.status !== 'draft')) continue;
    it.status = 'skipped'; it.note = SELF();
    refresh(it);
  }
}
async function onDingEvent(e: any) {
  if (!db.cfg.dingtalk) return;
  const dm = e._kind === 'all-direct';
  // "全部单聊"也会推老板自己在私聊里发出去的（2026-11-09 #26"我都准备好了"）：自己发的不算有人找
  const me = await dws.me().catch(() => null);
  const sid = e.sender_user_id || e.sender_staff_id || e.sender_id || e.senderStaffId || '';
  if (me && ((me.id && sid && String(sid) === me.id) || (me.name && (e.sender || e.sender_name) === me.name))) {
    if (dm) bossSpoke(String(e.conversation_id || ''), ms(e.create_time || e.timestamp));
    return;
  }
  if (dm && dingNoise(String(e.sender || e.sender_name || ''), String(e.content || ''))) return;
  ingest({ src: 'dingtalk', kind: dm ? 'dm' : 'at', chat: e.conversation_title || e.conversation_name || e.chat_name || '', chatId: e.conversation_id || '', chatType: dm ? 'p2p' : 'group', fromName: e.sender || e.sender_name || '', fromId: e.sender_open_dingtalk_id || '', text: String(e.content || ''), ts: ms(e.create_time || e.timestamp), msgId: e.message_id || e.event_id || '' });
}
export async function pollDings() {
  if (!db.cfg.dingtalk || !db.cfg.ding) return;
  try {
    for (const d of await dws.unreadDings()) {
      const s = d.sender || d.senderInfo || {};
      ingest({ src: 'dingtalk', kind: 'ding', chat: '', chatId: '', chatType: 'p2p', fromName: (typeof s === 'string' ? s : s.name) || d.senderName || d.creatorName || '', fromId: (typeof s === 'object' && (s.openDingTalkId || s.open_dingtalk_id)) || d.senderOpenDingTalkId || '', text: String(d.content || d.text || ''), ts: ms(d.createTime || d.create_time || d.gmtCreate), msgId: d.openDingId || d.dingId || '', urgent: true });
    }
    lastErr.dingtalk = '';
  } catch (e: any) { lastErr.dingtalk = clip(String(e.message || e), 200); }
}
let onState = () => {};
export async function restartDing() {
  dws.stop();
  if (!db.cfg.dingtalk) return;
  if (!(await dws.findCli())) return;
  await dws.listen('at-me', onDingEvent, () => onState());
  await dws.listen('all-direct', onDingEvent, () => onState());
}
// 接上了就有"钉钉助手 / 飞书助手"（5.8.0 新用户登录完侧栏里没有"消息"一栏：以前要等第一条外部消息来了才建）。
// 空的时候页面上说一句这里放什么，所以不另写系统消息（飞书助手里的系统消息会转发到老板的飞书）
export function openBoxes() { for (const ch of ['dingtalk', 'feishu'] as const) if (db.cfg[ch]) ensureAssist(ch); }
// 飞书还有"机器人连上 / 绑定了"这一条路，那个在 bridge.ts 里：它启动时换成自己的（drop = 关掉了的空助手可以拿掉；启动时不拿）
let boxSync = (_drop: boolean) => openBoxes();
export function setBoxSync(f: (drop: boolean) => void) { boxSync = f; }
export async function setCfg(o: any) {
  if (typeof o.feishu === 'boolean') { db.cfg.feishu = o.feishu; if (o.feishu) { db.cfg.feishuSince = db.cfg.feishuFrom = Date.now(); feishuMe = null; } }
  if (typeof o.dingtalk === 'boolean') { db.cfg.dingtalk = o.dingtalk; await restartDing(); officeCli.refreshAlerts(); }
  if (typeof o.ding === 'boolean') db.cfg.ding = o.ding;
  if (typeof o.autoReply === 'boolean') db.cfg.autoReply = o.autoReply;
  save();
  boxSync(true);
}
export const resetMe = () => { feishuMe = null; };

// 交给队友的活做完了（主脑私聊里出了"事项结果"）：带着结果替老板重新起草给对方的回复，等老板批
function afterReport(hub: any, t: any, rep: any) {
  const origin = t.origin && t.origin.msg;
  const items = db.items.filter((x) => x.work && x.work === origin && !x.done);
  if (!items.length) return;
  for (const x of items) x.done = true;
  save();
  const who = engine.mainBrain(hub);
  if (!who) return;
  const files = (rep.files || []).map((f: any) => path.basename(f.path)).join('、');
  const g = `下面这几条外部消息要的东西，交给队友的活已经做完了，结果见上面"事项结果"那一条${files ? `（文件：${files}）` : ''}：
${items.map(lineOf).join('\n')}

你是 Hola。先用一句话告诉老板做好了，然后给每条写一行【回复】#编号｜等老板批｜回复内容：用老板的口吻告诉对方结果（把要点直接写进回复里）。文件 Hola 现在还不能替老板发到钉钉 / 飞书，需要文件的就写"文件我稍后发你"。标签保持中文。`;
  engine.enqueue(hub, { type: 'turn', member: who, reason: 'inbox', guide: g, inbox: items.map((x) => x.id) });
  const r = convsMod.rt(hub);
  if (!r.running) engine.pump(hub); else convsMod.broadcastState(hub);
}

// ---------------------------------------------------------------- 搬家（5.7.2，一次）
// 主脑私聊里以前的钉钉 / 飞书消息搬进各自的助手（老板选的"搬进各自的助手"）：
//   整理外部消息的那些段（reason inbox，按它们那批消息的来源分；没有消息行的——多半是整理失败的那几段——跟着收到最多的那一边）
//   老板以前从飞书发来的话（via feishu）和紧跟着的回答（到老板下一句话为止，记忆整理那种后台消息不算）
// 消息在新对话里重新编号，文件复制过去（原件不删），外部消息记下的"显示在哪几条"跟着改。
// 搬之前把主脑私聊的聊天记录原样存一份 .hola/chat.before-assistants.json。不会再搬第二次（inbox.json 里 moved）。
function copyRel(from: any, to: any, rel: string) {
  if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return;
  const src = path.join(convsMod.convDir(from), rel), dst = path.join(convsMod.convDir(to), rel);
  try { if (fs.existsSync(src) && !fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); } } catch (_) {}
}
export function moveOld() {
  if (db.moved) return { moved: 0 };
  const hub = convsMod.findKind('hub', (x: any) => !x.channel);
  const done = (n: number) => { db.moved = Date.now(); save(); return { moved: n }; };
  if (!hub) return done(0);
  const ms: any[] = hub.messages;
  const most: 'feishu' | 'dingtalk' = db.items.filter((x) => x.src === 'feishu').length > db.items.filter((x) => x.src === 'dingtalk').length ? 'feishu' : 'dingtalk';
  const to = new Map<string, 'feishu' | 'dingtalk'>();
  for (const m of ms) if (m.reason === 'inbox') to.set(m.id, ((m.inbox || [])[0] || {}).src === 'feishu' ? 'feishu' : (m.inbox || []).length ? 'dingtalk' : most);
  for (let i = 0; i < ms.length; i++) {
    if (!(ms[i].from === 'boss' && ms[i].via === 'feishu')) continue;
    to.set(ms[i].id, 'feishu');
    for (let k = i + 1; k < ms.length && ms[k].from !== 'boss'; k++) if (!to.has(ms[k].id) && ms[k].reason !== 'memory') to.set(ms[k].id, 'feishu');
  }
  // 以前收到的文件都在主脑私聊的"附件"里：复制到各自助手的"附件"（搬过去的消息、以后状态变化都按新地方找）
  const anyItems = db.items.some((x) => x.file);
  if (!to.size && !anyItems) return done(0);
  try { fs.writeFileSync(path.join(convsMod.homeDir(hub), '.hola', 'chat.before-assistants.json'), JSON.stringify({ ...hub, rt: undefined })); } catch (_) {}
  const ids = new Map<string, { ch: string; id: string }>();
  for (const ch of ['dingtalk', 'feishu'] as const) {
    const list = ms.filter((m) => to.get(m.id) === ch);
    if (!list.length) continue;
    const box = ensureAssist(ch);
    for (const m of list) {
      const id = `m-${++box.seq}`;
      ids.set(m.id, { ch, id });
      for (const f of m.files || []) if (!f.conv) copyRel(hub, box, f.path);
      for (const f of m.attachments || []) copyRel(hub, box, f.path || f);
      for (const x of m.inbox || []) if (x.file && x.file.path) copyRel(hub, box, x.file.path);
      box.messages.push({ ...m, id, movedFrom: { conv: hub.id, msg: m.id } });
    }
    box.messages.sort((a: any, b: any) => (a.ts || 0) - (b.ts || 0));
    box.updated = Math.max(box.updated || 0, ...list.map((m) => m.ts || 0));
    convsMod.saveConv(box, true);
  }
  for (const it of db.items) {
    if (it.file) copyRel(hub, ensureAssist(it.src), it.file);
    if (it.conv && it.conv !== hub.id) continue;
    const moved = (it.shown || []).map((s) => ids.get(s)).filter(Boolean) as { ch: string; id: string }[];
    if (moved.length) { it.conv = ensureAssist(moved[0].ch).id; it.shown = moved.map((x) => x.id); }
    else if ((it.shown || []).length) it.conv = hub.id;
  }
  if (to.size) { hub.messages = ms.filter((m) => !to.has(m.id)); convsMod.saveConv(hub, true); }
  convsMod.broadcastConvList();
  return done(to.size);
}

let started = false;
export function startInbox(stateCb: () => void) {
  if (started) return;
  started = true;
  onState = stateCb;
  engine.hubHooks.push(takeTags);
  engine.reportHooks.push(afterReport);
  try { moveOld(); } catch (e: any) { console.error('外部消息搬家失败', e && e.message); }
  boxSync(false); // 以前接上了、还没来过消息的：启动时补上
  officeCli.setAtElsewhere(() => db.cfg.dingtalk);
  if (db.cfg.dingtalk) officeCli.refreshAlerts();
  if (DEMO && !process.env.HOLA_LARK_CLI && !process.env.HOLA_DWS_CLI) return;
  const every = Number(process.env.HOLA_INBOX_POLL_MS) || 60000;
  setInterval(() => { pollFeishu(); pollDings(); }, every).unref();
  setTimeout(() => { pollFeishu(); pollDings(); restartDing(); }, Math.min(3000, every)).unref();
  // 上次关机前已经在整理的，重新整理一遍
  for (const x of db.items) if (x.status === 'sorting') x.status = 'new';
  soon(5000);
  // 以前收到、正文还是 mediaId 那串字的图片：最近 3 天的补下载一次
  setTimeout(() => { for (const x of db.items) if (Date.now() - x.ts < 3 * 86400e3 && takeMedia(x)) fetchMedia(x); }, 8000).unref();
}
