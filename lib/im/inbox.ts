// Hola · 外部消息（5.1，老板 2026-11-07："钉钉和飞书里 ding 我、@我的消息主动发到 Hola"；进来后对话式 + 汇总，简单的直接回）
// 收：飞书定期搜 @我和私聊；钉钉通过长连接推送 @我和私聊。未读 DING 使用独立的短轮询。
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
import { spawn } from 'node:child_process';
import * as lark from './lark.ts';
import * as dws from './dws.ts';
import { createDingPoll, DING_POLL_MS } from './ding-poll.ts';
import * as remind from './remind.ts';
import { tidy, rangeText, type Link } from './tidy.ts';

const { DATA_DIR, T, broadcast, DEMO } = core;
const { convs, ensureHub, ensureAssist, update, clip } = convsMod;

export type Item = { dingOwner?: string; dingCorp?: string; handledInDing?: boolean; dingUnreadCleared?: boolean; awaitingDingCheck?: boolean; sourceTimeKnown?: boolean; id: string; n: number; src: 'feishu' | 'dingtalk'; kind: 'at' | 'dm' | 'ding'; chat: string; chatId: string; chatType: string; fromName: string; fromId: string; text: string; ts: number; msgId: string;
  status: 'new' | 'sorting' | 'fyi' | 'draft' | 'replied' | 'assigned' | 'skipped' | 'failed'; draft?: string; work?: string; done?: boolean; sent?: string; auto?: boolean; urgent?: boolean; note?: string; shown?: string[];
  media?: { kind: string; id: string; err?: string; node?: boolean; name?: string }; file?: string; conv?: string;
  // 2026-11-24 "不要出现大段的链接"：text 是整理过的（给人看的字），原文在 raw；链接变成按钮 links；shape = 这是哪一种消息
  raw?: string; links?: Link[]; shape?: 'approval' | 'meeting' | 'minutes' | 'plain';
  // 会议邀请：mine = 老板在日历里的状态（accepted / declined / tentative / needsAction，查不到是空）；rem = 开始前 10 分钟的提醒
  meeting?: { title: string; start: number; end: number; organizer?: string; eventId?: string; mine?: string; cancelled?: boolean; rem?: { id: string; at: number; off?: string } };
  // 会议听记：state loading 正在读 / ok 读到了逐字稿 / failed 没读到（err 是原因）；sum = 主脑整理的结论、待办、负责人
  minutes?: { title: string; duration?: string; organizer?: string; id?: string; state?: 'loading' | 'ok' | 'failed'; err?: string; sum?: { conclusions: string[]; todos: string[]; owners: string[] } } };
const FILE = path.join(DATA_DIR, 'inbox.json');
type Handled = { kind: 'dm'; chatId: string; ts: number } | { kind: 'quote'; chatId: string; msgId: string } | { kind: 'ding'; msgId: string } | { kind: 'item'; id: string; event?: dws.CalEvent } | { kind:'approval'; taskId:string; instanceId?:string; corpId?:string };
type Store = { dingReceipts?: Record<string, number>; seq: number; items: Item[]; seen: string[]; cfg: { feishu: boolean; dingtalk: boolean; ding: boolean; autoReply: boolean; feishuSince: number; feishuFrom?: number }; autoLog: number[]; moved?: number };
let db: Store = { seq: 0, items: [], seen: [], cfg: { feishu: false, dingtalk: false, ding: true, autoReply: true, feishuSince: 0 }, autoLog: [] };
try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); db = { ...db, ...j, cfg: { ...db.cfg, ...(j.cfg || {}) } }; } catch (_) {}
let saveT: any = null;
function write() { saveT = null; try { db.items = db.items.slice(-500); db.seen = db.seen.slice(-3000); fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); } catch (_) {} }
// 0.2 秒内的改动合成一次存，不往后拖（5.9.2 以前每改一次就重新等 0.2 秒：消息接连来的时候会一直不存）
function save() { if (!saveT) saveT = setTimeout(write, 200); }
// 马上存：卡片刚显示出来、回复刚发出去、正常退出前
function flush() { if (saveT) { clearTimeout(saveT); write(); } }
core.atExit(flush);
export const cfg = () => db.cfg;
const visibleInboxItem = (x: Item) => !x.handledInDing && !x.awaitingDingCheck && !checkingAtStartup.has(x.id);
const verifyOnBoot = !DEMO || !!process.env.HOLA_DWS_CLI;
const checkingAtStartup = new Set<string>(db.cfg.dingtalk && verifyOnBoot ? db.items.filter(it => it.src === 'dingtalk' && actionable(it)).map(it => it.id) : []);
remind.setInboxCheckPending(id => checkingAtStartup.has(id) || db.items.some(it => it.id === id && it.awaitingDingCheck));
export const pending = () => db.items.filter((x) => x.status === 'draft' && visibleInboxItem(x));
export const recent = () => {
  const cutoff = Date.now() - 2 * 3600e3;
  return db.items.filter(visibleInboxItem)
    .filter((x) => x.status === 'draft' || x.status === 'failed' || x.status === 'new' || x.status === 'sorting' || (x.status === 'fyi' && x.ts >= cutoff))
    .slice(-8)
    .reverse()
    .map((x) => ({ ...pub(x), conv: boxOf(x).id }));
};
// The assistant can show verified arrivals while a model is busy. These rows are
// display-only and never become an additional chat message, draft or model turn.
export function dingArrivals() {
  if (!db.cfg.dingtalk) return [];
  const rows = db.items.filter(it => it.src === 'dingtalk' && (it.status === 'new' || it.status === 'sorting')
    && visibleInboxItem(it) && (!it.dingOwner || accountScope(it.dingOwner,it.dingCorp) === subscribedOwner));
  if (!rows.length) return [];
  const conv = ensureAssist('dingtalk').id;
  return rows.map(it => ({id:it.id,n:it.n,conv,fromName:it.fromName,chat:it.chat,text:clip(it.text,400)}));
}
const pushItems = () => broadcast({ type: 'inboxItems', items: recent(), dingArrivals: dingArrivals() });
const pub = (x: Item) => ({ id: x.id, n: x.n, ...(x.handledInDing ? { handledInDing: true } : {}), src: x.src, kind: x.kind, chat: x.chat, fromName: x.fromName, text: clip(x.text, 400), ts: x.ts, status: x.status, draft: x.draft || '', sent: x.sent || '', auto: !!x.auto, urgent: !!x.urgent, note: x.note || '',
  ...(x.file ? { file: fileOf(x) } : x.media ? { media: x.media.err ? 'failed' : 'loading' } : {}),
  ...(x.links && x.links.length ? { links: x.links } : {}), ...(x.shape && x.shape !== 'plain' ? { shape: x.shape } : {}),
  ...(x.meeting ? { meeting: { title: x.meeting.title, start: x.meeting.start, end: x.meeting.end, organizer: x.meeting.organizer || '', mine: x.meeting.mine || '', cancelled: !!x.meeting.cancelled, ...(x.meeting.rem ? { rem: x.meeting.rem } : {}) } } : {}),
  ...(x.minutes ? { minutes: { title: x.minutes.title, duration: x.minutes.duration || '', organizer: x.minutes.organizer || '', state: x.minutes.state || '', err: x.minutes.err || '', ...(x.minutes.sum ? { sum: x.minutes.sum } : {}) } } : {}) });
// 这条消息所在的对话：钉钉助手 / 飞书助手
const boxOf = (x: Item) => ensureAssist(x.src);
const fileOf = (x: Item) => convsMod.fileInfo(boxOf(x), x.file);
const SRC = (x: Item) => (x.src === 'feishu' ? T('飞书', 'Feishu') : T('钉钉', 'DingTalk'));
const WHERE = (x: Item) => (x.kind === 'ding' ? 'DING' : x.chatType === 'p2p' || x.kind === 'dm' ? T('私聊', 'Direct') : T(`群「${x.chat || '?'}」`, `group "${x.chat || '?'}"`));

// ---------------------------------------------------------------- 收
function ingest(o: Omit<Item, 'id' | 'n' | 'status'>) {
  const text = String(o.text || '').trim();
  if (!text) return;
  const oldKey = o.src + ':' + (o.msgId || o.text + o.ts);
  const key = o.src === 'dingtalk' && o.msgId ? JSON.stringify([o.src, o.dingCorp || '', o.dingOwner || '', o.kind === 'ding' ? 'ding' : 'im', o.chatId, o.msgId]) : oldKey;
  if (db.seen.includes(key)) return;
  if (o.src === 'dingtalk' && o.msgId) {
    const candidates = db.items.filter(x => x.src === o.src && x.msgId === o.msgId && x.kind === o.kind && x.chatId === o.chatId);
    if (candidates.some(x => x.dingOwner && x.dingOwner === o.dingOwner && (x.dingCorp || '') === (o.dingCorp || ''))) return;
    // A legacy seen key had no account or conversation. Bind the original item only on a unique,
    // positive replay from the current account. Retaining the inbox ID also retains its snoozes.
    const legacy = o.dingOwner && o.sourceTimeKnown !== false ? candidates.filter(x =>
      !x.dingOwner && (!x.dingCorp || x.dingCorp === o.dingCorp) && x.ts === o.ts && (x.raw || x.text) === text &&
      (o.kind === 'ding' ? !(x.fromId && o.fromId && x.fromId !== o.fromId) : !!o.chatId && !!o.fromId && x.fromId === o.fromId)) : [];
    if (legacy.length === 1) {
      const it = legacy[0];
      it.dingOwner = o.dingOwner; it.dingCorp = o.dingCorp; it.sourceTimeKnown = true;
      db.seen.push(key);
      if (wasHandled(it)) { closeInDing(it); refresh(it); }
      else if (actionable(it)) { enqueueCheck(it); scheduleFirstChecks(); }
      save(); flush();
      return;
    }
  }
  db.seen.push(key);
  const it: Item = { ...o, text, id: 'ib' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), n: ++db.seq, status: 'new' };
  db.items.push(it);
  takeMedia(it);
  clean(it, text);
  if (it.src === 'dingtalk') {
    if (wasHandled(it)) { closeInDing(it); save(); flush(); if (it.meeting) void lookMeeting(it).catch(() => {}); return; }
    // Hold only this item until its first read-only provider check. Save it before the
    // network call, so a restart cannot turn an unchecked item into an island alert.
    it.awaitingDingCheck = true;
    save(); enqueueCheck(it); scheduleFirstChecks();
  } else announce(it);
}
function announce(it: Item) {
  if (it.handledInDing) return;
  save();
  pushItems();
  if (it.urgent && !it.dingUnreadCleared) {
    const title = `${SRC(it)} DING · ${it.fromName}`;
    const body = clip(it.text, 120);
    remind.pushAlert({ id: 'ding:' + it.id, kind: 'ding', title, body, conv: boxOf(it).id, at: Date.now(), inboxId: it.id });
    broadcast({ type: 'notify', conv: boxOf(it).id, title, body });
  }
  // 带图片的先下载好再整理，主脑整理时就能打开看；会议邀请先看一眼日历（老板接没接受），会议听记先把逐字稿读回来
  const jobs: Promise<any>[] = [];
  if (it.media) jobs.push(fetchMedia(it));
  if (it.meeting) jobs.push(lookMeeting(it));
  if (it.minutes) jobs.push(fetchMinutes(it));
  // 2026-12-05：这几样还没备好的先不整理（见 preparing）。以前它一到就算"新消息"，逐字稿读到一半刚好轮到整理这一批，
  // 就被当成"没读到逐字稿"整理掉了，读回来以后也不会再整理；图片没下载完、会议邀请没查完日历也一样
  const ready = () => soon(it.urgent ? 0 : BATCH_MS(it.src), it.src);
  if (jobs.length) { preparing.add(it.id); Promise.allSettled(jobs).finally(() => { preparing.delete(it.id); ready(); }); }
  else ready();
}
// 正在备料的消息（下载图片 / 查日历 / 读逐字稿）：整理时跳过，备好了再整理。只记在内存里：每一样都有超时，一定会结束；
// 中途关掉 Hola 的，重开后照现有的样子整理（逐字稿那时算没读到）
const preparing = new Set<string>();

// ---------------------------------------------------------------- 正文整理：链接变按钮、内部编号不显示（lib/im/tidy.ts）
// orig = 钉钉 / 飞书推过来的原文。整理后和原文不一样的，原文留在 raw 里（查问题、以后重新整理用），页面和主脑看到的都是整理过的
function clean(it: Item, orig: string) {
  const r = tidy(it.text, it.ts || Date.now());
  if (!r.text) return false;
  const was = it.text;
  it.text = r.text;
  if (r.links.length) it.links = r.links; else delete it.links;
  it.shape = r.shape;
  if (r.meeting && !it.meeting) it.meeting = { ...r.meeting, organizer: r.meeting.organizer || '' };
  if (r.minutes && !it.minutes) it.minutes = { ...r.minutes, organizer: r.minutes.organizer || '' };
  if (orig !== it.text && !it.raw) it.raw = orig.slice(0, 8000);
  return was !== it.text || r.links.length > 0;
}

// ---------------------------------------------------------------- 会议邀请：开始前 10 分钟提醒（老板 2026-11-24）
// 什么时候设：老板在日历里已经接受了（钉钉查得到）；或者主脑整理时判断他会参加（写了【参加】#n）。已经拒绝 / 取消 / 开完了的不设。
// 提醒走 remind.ts（存 data/reminders.json，重开 Hola 还在）；到点在这个助手里出一条"《会议》10 分钟后开始"，带"入会"按钮。
const STATUS = (s?: string) => (s === 'accepted' ? '老板已接受' : s === 'declined' ? '老板已拒绝' : s === 'tentative' ? '老板回了"暂定"' : s === 'needsAction' ? '老板还没回应' : '不知道老板去不去');
function applyCalendar(it: Item, e: dws.CalEvent) {
  const m = it.meeting!;
  if (e.organizer) m.organizer = e.organizer;
  if (e.start && e.end > e.start) { m.start = e.start; m.end = e.end; it.text = `[${T('日程', 'Event')}] ${m.title}（${rangeText(m.start, m.end)}）`; }
  m.mine = e.mine; m.cancelled = e.cancelled;
  if (e.join && !(it.links || []).some(l => l.k === 'join')) it.links = [{label:'入会',url:e.join,k:'join'}, ...(it.links || [])].slice(0,3);
  if (m.rem && (m.cancelled || m.mine === 'declined')) {
    const source = remind.byId(m.rem.id);
    if (source && sameMeeting(it,source)) remind.cancelMeetingFromSource(m.rem.id);
  }
}
function finishMeeting(it: Item) {
  const m = it.meeting!;
  if (!m.organizer) m.organizer = it.fromName || '';
  attend(it);
  if (it.handledInDing && !it.shown?.length) {
    // Keep the invitation in assistant history, together with its separate meeting reminder.
    const box = boxOf(it);
    const msg = convsMod.newMsg(box, 'system', it.text, { reason:'inbox', inbox:[pub(it)] });
    it.conv = box.id; it.shown = [msg.id];
    convsMod.saveConv(box, true);
  } else if (it.handledInDing) refresh(it);
  save(); flush();
}
async function lookMeeting(it: Item) {
  if (!it.meeting) return;
  if (it.src === 'dingtalk' && it.meeting.eventId) {
    const actor = await dws.me().catch(() => null);
    if (actor && (!it.dingOwner || actor.id === it.dingOwner) && (!it.dingCorp || actor.corpId === it.dingCorp)) {
      const profile = actor.corpId ? ['--profile', actor.corpId + ':' + actor.id] : [];
      const e = (await dws.calendarEvent(it.meeting.eventId,profile).catch(() => ({} as {event?: dws.CalEvent}))).event;
      if (e) {
        if (e.cancelled || ['declined','accepted','tentative'].includes(e.mine)) {
          markHandled([{kind:'item',id:it.id,event:e}], actor.id, actor.corpId); return;
        }
        applyCalendar(it,e);
      }
    }
  }
  finishMeeting(it);
}
// Legacy reminders point back to the invitation that created them. Calendar IDs, accounts and
// platforms are independent; a similar title is only useful when neither invitation has an ID.
function sameMeeting(it: Item, r: remind.Reminder) {
  const m = it.meeting, ref = r.meet;
  const src = ref && db.items.find(x => x.id === ref.item);
  if (!m || !ref || !src || src.src !== it.src || (src.dingOwner || '') !== (it.dingOwner || '') || (src.dingCorp || '') !== (it.dingCorp || '')) return false;
  if (src.id !== it.id && it.src === 'dingtalk' && !it.dingOwner) return false;
  if (m.eventId || ref.eventId) return !!m.eventId && m.eventId === ref.eventId;
  return src.id === it.id || !!it.chatId && src.chatId === it.chatId && ref.title === m.title && Math.abs(ref.start - m.start) < 60000;
}
function attend(it: Item) {
  const m = it.meeting;
  if (!m || m.rem || m.cancelled || m.mine === 'declined' || !m.start || m.end <= Date.now()) return false;
  // 同一场会来了两次邀请（改了一下又发）：还是那一条提醒
  const old = remind.findMeet(r => sameMeeting(it,r));
  const all = it.links || [], join = (all.some((l) => l.k === 'join') ? all.filter((l) => l.k === 'join') : all.filter((l) => l.k === 'calendar')).slice(0, 1);
  const r = old || remind.add({ at: m.start - remind.MEET_LEAD, text: T(`会议《${m.title}》${hm(m.start)} 开始`, `Meeting "${m.title}" starts at ${hm(m.start)}`), conv: boxOf(it).id, until: m.end, links: join, meet: { title: m.title, start: m.start, item: it.id, ...(m.eventId ? { eventId: m.eventId } : {}) } });
  m.rem = { id: r.id, at: r.at };
  return true;
}
const hm = (t: number) => { const d = new Date(t), p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getHours())}:${p(d.getMinutes())}`; };
// 提醒被取消 / 到点了 / 改了时间：那一行上的"已设提醒"跟着变
remind.onChange((r) => {
  for (const it of db.items) {
    const m = it.meeting;
    if (!m || !m.rem || m.rem.id !== r.id || !sameMeeting(it,r)) continue;
    m.rem = { id: r.id, at: r.at, ...(r.cancelled ? { off: 'cancelled' } : r.done ? { off: r.skipped || 'done' } : {}) };
    if (r.meet && r.meet.start !== m.start && r.until) { m.start = r.meet.start; m.end = r.until; it.text = `[${T('日程', 'Event')}] ${m.title}（${rangeText(m.start, m.end)}）`; }
    refresh(it);
  }
});
// 到点前再看一眼日历：会取消了、老板后来拒绝了就不提；改了时间就跟着改
remind.setGuard(async (r) => {
  const id = r.meet && r.meet.eventId;
  const item = r.meet && db.items.find(x => x.id === r.meet!.item);
  if (!id || !db.cfg.dingtalk || item?.src !== 'dingtalk' || !sameMeeting(item,r)) return null;
  const actor = await dws.me().catch(() => null);
  if (!actor?.id || item.dingOwner && actor.id !== item.dingOwner || item.dingCorp && actor.corpId !== item.dingCorp) return null;
  const q = await dws.calendarEvent(id, actor.corpId ? ['--profile', actor.corpId + ':' + actor.id] : []);
  if (!q.event) return null;
  if (q.event.cancelled || q.event.mine === 'declined') return 'skip';
  return q.event.start && q.event.end > q.event.start ? { start: q.event.start, end: q.event.end } : null;
});

// ---------------------------------------------------------------- 会议听记：把逐字稿读回来，交给主脑整理成 结论 / 待办 / 负责人（老板 2026-11-24）
// 钉钉：听记通知里带着 minutesId，就是 dws minutes +detail 要的编号（用老板本人的登录，能看的就是他能看的）。
// 读回来的字放在 data/dingtalk/minutes/<消息 id>.json（不进 inbox.json），整理那一回合从这里拿。
// 读不到（没权限 / 还没生成 / 飞书妙记）就照实说：卡片上只有标题、时长、发起人和"看听记"按钮，写明没读到和原因，不编内容。
const MIN_DIR = path.join(DATA_DIR, 'dingtalk', 'minutes');
const minFile = (it: Item) => path.join(MIN_DIR, it.id + '.json');
function minutesDoc(it: Item): dws.MinutesDoc | null { try { return JSON.parse(fs.readFileSync(minFile(it), 'utf8')); } catch (_) { return null; } }
async function fetchMinutes(it: Item) {
  const m = it.minutes;
  if (!m || m.state === 'ok') return;
  const fail = (why: string) => { m.state = 'failed'; m.err = clip(why, 200); };
  try {
    if (it.src !== 'dingtalk') fail(T('飞书妙记的文字稿 Hola 现在还读不了', "Hola can't read Feishu Minutes transcripts yet"));
    else if (!m.id) fail(T('这条通知里没有带听记的编号', 'This notice carries no minutes id'));
    else {
      m.state = 'loading';
      const r = await dws.minutesDetail(m.id);
      if (!r.doc) fail(r.error || T('没读到', 'Could not read it'));
      else {
        fs.mkdirSync(MIN_DIR, { recursive: true });
        fs.writeFileSync(minFile(it), JSON.stringify(r.doc));
        m.state = 'ok'; delete m.err;
        if (!m.title && r.doc.title) m.title = r.doc.title;
      }
    }
  } catch (e: any) { fail(String(e.message || e)); }
  finally { refresh(it); }
}
const MIN_MAX = Infinity; // 老板 2026-11-24："要发，再多字也要发"——逐字稿全文交给主脑，不截断（以前上限 14000 字，超了只留开头和结尾）
function minutesBlock(it: Item) {
  const m = it.minutes!, doc = m.state === 'ok' ? minutesDoc(it) : null;
  const head = `【#${it.n} 的会议听记】${m.title}${m.duration ? `，时长 ${m.duration}` : ''}${m.organizer ? `，发起人 ${m.organizer}` : ''}`;
  if (!doc) return `${head}\n逐字稿没读到（${m.err || '原因不明'}）。`;
  const t = doc.transcript, cut = t.length > MIN_MAX;
  const body = cut ? `${t.slice(0, MIN_MAX - 3000)}\n……（中间省略了 ${t.length - MIN_MAX} 字）……\n${t.slice(-3000)}` : t;
  return `${head}${doc.summary ? `\n钉钉自己生成的摘要（可以参考，以逐字稿为准）：\n${clip(doc.summary, 3000)}` : ''}${doc.todos.length ? `\n钉钉抽出来的待办：${doc.todos.join('；')}` : ''}${body ? `\n逐字稿${cut ? '（太长，只给了开头和结尾）' : ''}：\n${body}` : '\n（没有逐字稿，只有上面的摘要）'}`;
}
// 主脑写的那一段：【纪要】#n … 【纪要完】，里面三个小标题 结论 / 待办 / 负责人，每条一行
const SEC: Array<['conclusions' | 'todos' | 'owners', RegExp]> = [['conclusions', /^结论/], ['todos', /^待办/], ['owners', /^负责人/]];
function takeMinutes(text: string, touched: Set<Item>) {
  const lines = String(text || '').split('\n'), keep: string[] = [];
  let cur: Item | null = null, sec: 'conclusions' | 'todos' | 'owners' | null = null;
  for (const line of lines) {
    const start = line.match(/^[ \t>*_#-]*【\s*纪要\s*】\s*#?\s*(\d+)/);
    if (start) { cur = byN(Number(start[1])) || null; sec = null; if (cur && cur.minutes) { cur.minutes.sum = { conclusions: [], todos: [], owners: [] }; touched.add(cur); } else if (!cur) cur = { minutes: null } as any; continue; }
    if (!cur) { keep.push(line); continue; }
    if (/^[ \t>*_#-]*【\s*纪要完\s*】/.test(line)) { cur = null; continue; }
    if (/^[ \t>*_-]*【/.test(line) || /^@\S/.test(line.trim())) { cur = null; keep.push(line); continue; }
    const s = line.replace(/^[ \t>]*(?:[-*•·]+|\d+[.、)）])?[ \t]*/, '').replace(/\*\*/g, '').trim();
    if (!s) continue;
    const sum = cur.minutes && cur.minutes.sum;
    // "结论：" 单独一行是小标题；"结论：定了方案" 是小标题带着第一条
    const h = s.replace(/^#+\s*/, '').match(/^(结论|待办|负责人)[^:：\s]{0,4}(?:[:：]\s*(.*))?$/);
    if (h && (h[2] != null || h[0].length <= 5)) {
      sec = SEC.find(([, re]) => re.test(h[1]))![0];
      const v = (h[2] || '').trim();
      if (sum && v && !/^(?:无|没有|暂无)[。.]?$/.test(v)) sum[sec].push(clip(v, 300));
      continue;
    }
    if (sum && sec && !/^(?:无|没有|暂无)[。.]?$/.test(s) && sum[sec].length < 20) sum[sec].push(clip(s, 300));
  }
  return keep.join('\n');
}

// ---------------------------------------------------------------- 打开按钮上的链接（钉钉 / 飞书自己的 dingtalk://… 浏览器窗口打不开，交给系统）
// 只打开消息里本来就有的那条链接（按编号取，页面不能传任意网址进来），原样不改
const OPENABLE = /^(?:https?|dingtalk|lark|feishu):\/\/[^\s"'<>]+$/i;
export function openLink(o: { id?: string; conv?: string; msg?: string; i?: number }) {
  let links: Array<{ url: string }> = [];
  if (o.id) { const it = db.items.find((x) => x.id === o.id); links = (it && it.links) || []; }
  else if (o.conv && o.msg) { const c = convs.get(o.conv); const m = c && c.messages.find((x: any) => x.id === o.msg); links = (m && m.links) || []; }
  const l = links[Number(o.i) || 0];
  if (!l || !OPENABLE.test(l.url)) return { error: T('找不到这条链接了', 'Link not found') };
  // 测试时（HOLA_NO_OPEN）不真的打开，只回报本来要开哪条。注意不能看 NO_OPEN：桌面版启动时就设着它
  if (process.env.HOLA_NO_OPEN) return { ok: true, url: l.url };
  try {
    const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', l.url]] : process.platform === 'darwin' ? ['open', [l.url]] : ['xdg-open', [l.url]];
    const ch = spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true });
    ch.on('error', () => {});
    ch.unref();
  } catch (e: any) { return { error: clip(String(e.message || e), 200) }; }
  return { ok: true };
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
const BATCH_MS = (src: Item['src']) => Number(process.env.HOLA_INBOX_BATCH_MS ?? (src === 'dingtalk' ? 2000 : 120000));
const batches = new Map<Item['src'], { at:number; timer:NodeJS.Timeout }>();
function soon(ms: number, only?: Item['src']) {
  for (const src of only ? [only] : ['dingtalk','feishu'] as const) {
    const at = Date.now() + ms, old = batches.get(src);
    if (old && old.at <= at) continue;
    if (old) clearTimeout(old.timer);
    const timer = setTimeout(() => { batches.delete(src); sortNew(src); }, ms);
    timer.unref();
    batches.set(src,{at,timer});
  }
}

// ---------------------------------------------------------------- 整理：交给主脑一个 inbox 回合
function lineOf(x: Item) {
  const d = new Date(x.ts), p = (n: number) => String(n).padStart(2, '0');
  return `#${x.n} [${SRC(x)} · ${WHERE(x)}] ${x.fromName || T('有人', 'Someone')}${x.kind === 'at' ? ' @老板' : ''}（${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}）：${clip(x.text.replace(/\s+/g, ' '), 300)}${mediaNote(x)}${extraNote(x)}${x.urgent ? '（DING，算急事）' : ''}`;
}
// 链接不进提示词（动辄上千字），只告诉主脑有哪几个按钮；会议邀请说明老板在日历里的状态，听记说明逐字稿在不在
function extraNote(x: Item) {
  const links = (x.links || []).map((l) => l.label);
  const parts: string[] = [];
  if (x.meeting) parts.push(`会议邀请，${x.meeting.cancelled ? '已取消' : STATUS(x.meeting.mine)}${x.meeting.organizer ? '，组织人 ' + x.meeting.organizer : ''}${x.meeting.rem && !x.meeting.rem.off ? '，已设开始前 10 分钟的提醒' : ''}`);
  if (x.minutes) parts.push(x.minutes.state === 'ok' ? '会议听记，逐字稿在下面' : `会议听记，逐字稿没读到：${x.minutes.err || '原因不明'}`);
  if (links.length) parts.push(`消息里带链接，卡片上已经有按钮：${links.join('、')}`);
  return parts.length ? `（${parts.join('；')}）` : '';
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
回复内容用老板的口吻（第一人称），简短自然，像他自己在钉钉 / 飞书里回的；不要替老板答应他没说过的事。标签保持中文。${guideExtra(items)}`;
}
// 这批里有会议邀请 / 会议听记时才多出来的话（没有的时候提示词和以前一个字不差）
function guideExtra(items: Item[]) {
  let s = '';
  const meets = items.filter((x) => x.meeting && !x.meeting.rem && !x.meeting.cancelled && x.meeting.mine !== 'declined' && x.meeting.end > Date.now());
  if (meets.length) s += `

会议邀请（${meets.map((x) => '#' + x.n).join('、')}）：老板是受邀人，看不出他不去（没有拒绝、时间上没有明显冲突），就算他会参加，另外单独写一行【参加】#编号，Hola 会在开始前 10 分钟提醒他；拿不准或者明显和他无关就不写。会议的时间、入会方式卡片上都有，不用在汇总里复述链接。`;
  const mins = items.filter((x) => x.minutes);
  const ok = mins.filter((x) => x.minutes!.state === 'ok'), bad = mins.filter((x) => x.minutes!.state !== 'ok');
  if (ok.length) s += `

会议听记（${ok.map((x) => '#' + x.n).join('、')}）：除了标签，再替老板把这场会整理成一段纪要，格式固定（每条一行，只写逐字稿里有的，没有的那一项写"无"，不要编）：
【纪要】#编号
结论：
- 会上定下来的事
待办：
- 要做的事（谁做、什么时候前；没说就写"未指定"）
负责人：
- 名字：负责什么
【纪要完】
${ok.map(minutesBlock).join('\n\n')}`;
  if (bad.length) s += `

${bad.map(minutesBlock).join('\n')}
这${bad.length > 1 ? '几' : ''}条听记的内容你没有读到：在【知会】里照实告诉老板"没读到逐字稿"和原因，可以让他点卡片上的按钮自己看，不要猜会上说了什么，也不要写【纪要】。`;
  return s;
}
export function sortNew(only?: Item['src']) {
  // 钉钉的交给钉钉助手、飞书的交给飞书助手，各整理各的
  for (const src of ['dingtalk', 'feishu'] as const) {
    if (only && src !== only) continue;
    const items = db.items.filter((x) => x.status === 'new' && x.src === src && visibleInboxItem(x) && !preparing.has(x.id)
      && (src !== 'dingtalk' || db.cfg.dingtalk && (!x.dingOwner || subscribedOwner === accountScope(x.dingOwner,x.dingCorp))));
    if (!items.length) continue;
    const box = ensureAssist(src);
    const who = engine.mainBrain(box);
    if (!who) continue;
    const r = convsMod.rt(box);
    // Several bursts can arrive while one model turn runs. Keep collecting in
    // the inbox instead of queuing several nearly identical summaries.
    if (src === 'dingtalk' && (r.running || r.jobs.some((j:any) => j.reason === 'inbox'))) { soon(2000, src); continue; }
    for (const x of items) x.status = 'sorting';
    save();
    engine.enqueue(box, { type: 'turn', member: who, reason: 'inbox', guide: guide(items), inbox: items.map((x) => x.id) });
    if (!r.running) engine.pump(box); else convsMod.broadcastState(box);
  }
}

// ---------------------------------------------------------------- 主脑回复里的标签
const TAG = /^[ \t>*_-]*【\s*(知会|回复|不用回|参加)\s*】\s*#?\s*(\d+)([^\n]*)\n?/gm;
const byN = (n: number) => db.items.find((x) => x.n === n);
export function takeTags(hub: any, msg: any, job: any) {
  const isSort = job && job.reason === 'inbox';
  if (isSort && msg && msg.status !== 'done') {
    // 整理的这一回合没成（出错 / 被停）：这批放回去，过一会儿再整理
    for (const id of job.inbox || []) { const it = db.items.find((x) => x.id === id); if (it && it.status === 'sorting') it.status = 'new'; }
    save();
    soon(5 * 60000, hub.channel);
    return;
  }
  if (!msg || msg.status !== 'done') return;
  const touched = new Set<Item>();
  const sends: Array<[Item, string]> = [];
  // 会议纪要那一段（【纪要】#n … 【纪要完】）先收起来，变成那一行上的纪要卡
  if (/【\s*纪要\s*】/.test(String(msg.text || ''))) msg.text = takeMinutes(msg.text, touched).trim() || msg.text;
  msg.text = String(msg.text || '').replace(TAG, (_x: string, tag: string, n: string, rest: string) => {
    const it = byN(Number(n));
    if (!it) return '';
    touched.add(it);
    if (it.status === 'replied' || it.status === 'skipped') return '';
    // 主脑判断老板会参加这场会：设开始前 10 分钟的提醒
    if (tag === '参加') { attend(it); return ''; }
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
  for (const m of String(msg.text).matchAll(/@\S+[^\n]*?[（(]\s*#?\s*(\d+)\s*[)）]/g)) { const it = byN(Number(m[1])); if (it && !it.handledInDing) { touched.add(it); it.work = msg.id; if (it.status !== 'draft') it.status = 'assigned'; } }
  if (isSort) for (const id of job.inbox || []) { const it = db.items.find((x) => x.id === id); if (it) { touched.add(it); if (it.status === 'sorting') it.status = 'fyi'; } }
  if (!touched.size) return;
  for (const it of touched) if (it.handledInDing) closeInDing(it);
  // 记下显示在哪个对话的哪几条消息里（状态变了要回去改那几条）。消息编号是每个对话自己数的，所以对话也要记
  for (const it of touched) { if (it.conv && it.conv !== hub.id) it.shown = []; it.conv = hub.id; it.shown = [...new Set([...(it.shown || []), msg.id])]; }
  msg.inbox = [...touched].sort((a, b) => a.n - b.n).map(pub);
  update(hub, msg);
  // 卡片和"这几条已经整理过"两边马上都存，先存卡片。5.9.2 以前各等各的零点几秒：这中间 Hola 被强制关掉，
  // 要么卡片没存上（重开后过几秒重新整理一遍才回来），要么记成了"整理过"而卡片丢了——老板就再也看不到这几条
  convsMod.saveConv(hub, true);
  save(); flush();
  pushItems();
  for (const [it, body] of sends) if (it.status !== 'skipped') send(it, body, isSort);
}

// ---------------------------------------------------------------- 发（以老板本人的身份）
const AUTO_MAX = 20; // 一小时最多自动回 20 条，防止哪里出错刷屏
const dingSending = new Set<string>();
export async function send(it: Item, text: string, auto?: boolean) {
  if (it.handledInDing) return;
  if (it.src !== 'dingtalk') return deliver(it,text,auto);
  if (dingSending.has(it.id)) return;
  dingSending.add(it.id);
  try {
    // A queued model result or an old window may belong to the previous profile.
    // Check again at delivery and pin the write to the receiving profile when available.
    const actor = it.dingOwner ? await dws.me(true).catch(() => null) : null;
    if (it.handledInDing || it.status === 'skipped' || it.status === 'replied') return;
    if (auto && (!db.cfg.dingtalk || !it.dingOwner) || it.dingOwner && (!actor || accountScope(actor.id,actor.corpId) !== accountScope(it.dingOwner,it.dingCorp))) {
      it.status = auto ? 'draft' : 'failed';
      it.draft = text;
      it.note = it.dingOwner ? T('未发送，请确认钉钉仍连接收件账号', 'Not sent. Check that the receiving DingTalk account is still connected.')
        : T('旧消息未记录收件账号，请核对后手动发送', 'This older message has no receiving account recorded. Check it before sending.');
      refresh(it); flush(); return;
    }
    return await deliver(it,text,auto,actor);
  } finally { dingSending.delete(it.id); }
}
async function deliver(it: Item, text: string, auto?: boolean, actor?: dws.DingIdentity | null) {
  if (auto) {
    const now = Date.now();
    db.autoLog = db.autoLog.filter((t) => now - t < 3600e3);
    if (db.autoLog.length >= AUTO_MAX) { it.status = 'draft'; it.draft = text; it.note = T('这一小时自动回得太多了，先等你批', 'Too many automatic replies this hour; waiting for you'); refresh(it); return; }
    db.autoLog.push(now);
  }
  let r: any;
  try {
    r = it.src === 'feishu' ? await lark.replyAsUser(it.msgId, text)
      : await dws.replyAsUser(it.chatType === 'group' && it.kind !== 'ding' ? { group: it.chatId } : { openId: it.fromId }, text, actor);
  } catch (e: any) { r = { error: e.message }; }
  // An external acknowledgement can arrive while a send is in flight. A late error must not re-open a stale draft.
  if (it.handledInDing && !r?.ok) return;
  if (r && r.ok) { it.status = 'replied'; it.sent = text; it.auto = !!auto; it.note = ''; }
  else { it.status = 'failed'; it.draft = text; it.note = clip(String((r && r.error) || 'error'), 200); }
  refresh(it);
  // 已经发给对方了：马上记下来，免得这会儿被强制关掉、重开后以为没回过又回一遍
  flush();
}
function refresh(it: Item, sendSnapshot = true) {
  if (it.src === 'dingtalk' && (it.handledInDing || it.dingUnreadCleared || it.status === 'replied' || (it.status === 'skipped' && it.note === SELF()))) remind.resolveInboxAlert(it.id);
  save();
  if (sendSnapshot) pushItems();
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
  if (it.handledInDing) return what === 'send' ? T('这条已在钉钉处理', 'Already handled in DingTalk') : null;
  if (what === 'skip') { it.status = 'skipped'; if (it.src === 'dingtalk') remind.resolveInboxAlert(it.id); refresh(it); return null; }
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

// Use provider identities and source times. Arrival order and display names do not prove that a message was handled.
const SELF = () => T('你自己回过了', 'You replied yourself');
const accountScope = (id: string, corp?: string) => id ? JSON.stringify([corp || '', id]) : '';
const isBusiness = (it: Item) => it.shape === 'approval' || it.shape === 'meeting' || !!it.meeting;
const dingHasWork = (it: Item) => isBusiness(it) || !!it.work || ['assigned', 'draft', 'failed'].includes(it.status);
const receiptKey = (...parts: string[]) => JSON.stringify(parts);
function remembered(owner: string, ...parts: string[]) { return db.dingReceipts?.[receiptKey(owner, ...parts)] || 0; }
function remember(owner: string, ts: number, ...parts: string[]) {
  if (!owner || !ts || parts.some(x => !x)) return false;
  const k = receiptKey(owner, ...parts), r = db.dingReceipts ||= {};
  if (r[k] && (ts === 1 || r[k] >= ts)) return false;
  r[k] = ts === 1 ? Date.now() : ts;
  // Keep recent evidence for out-of-order delivery even when no inbox item existed yet.
  // Items still in the inbox also retain their own persisted terminal state and stable source IDs.
  if (Object.keys(r).length > 4096) {
    for (const [old] of Object.entries(r).sort((a,b)=>a[1]-b[1]).slice(0,256)) delete r[old];
  }
  return true;
}
function wasHandled(it: Item) {
  if (it.src !== 'dingtalk') return false;
  if (it.handledInDing) return true;
  const owner = accountScope(it.dingOwner || '', it.dingCorp);
  if (!owner) return false;
  if (it.kind === 'dm' && !isBusiness(it) && it.chatId && it.ts > 0 && it.sourceTimeKnown !== false && remembered(owner, 'dm', it.chatId) > it.ts) return true;
  if (it.kind === 'ding' && it.msgId && remembered(owner, 'ding', it.msgId)) {
    it.dingUnreadCleared = true;
    if (!dingHasWork(it)) return true;
  }
  if (!isBusiness(it) && it.msgId && it.chatId && remembered(owner, 'message', it.chatId, it.msgId)) return true;
  if (it.shape === 'approval') {
    const a = dws.approvalRef(it.links || []);
    if (!a?.taskId || a.corpId && it.dingCorp && a.corpId !== it.dingCorp) return false;
    return !!remembered(owner, 'approval', a.taskId, a.instanceId, a.corpId || it.dingCorp || '*');
  }
  return false;
}
function closeInDing(it: Item, direct = false) {
  it.handledInDing = true;
  delete it.awaitingDingCheck;
  checkingAtStartup.delete(it.id);
  if (it.status !== 'replied') {
    it.status = 'skipped'; delete it.draft;
    it.note = it.kind === 'ding' && !isBusiness(it) ? T('此 DING 已不在未读提醒中', 'This DING is no longer unread') :
      direct || it.kind === 'dm' && it.shape === 'plain' ? SELF() : T('已在钉钉处理', 'Handled in DingTalk');
  }
}
// Receipts and source items are committed together in inbox.json before island and late model results can observe the transition.
function markHandled(signals: Handled[], uid: string, corp = '') {
  if (!signals.length || !uid) return;
  const owner = accountScope(uid, corp);
  const changed = new Set<Item>(), byId = new Set<string>(), meetings = new Map<string,dws.CalEvent>();
  let touched = false;
  for (const r of signals) {
    if (r.kind === 'dm') touched = remember(owner, r.ts, 'dm', r.chatId) || touched;
    if (r.kind === 'quote') touched = remember(owner, 1, 'message', r.chatId, r.msgId) || touched;
    if (r.kind === 'ding') touched = remember(owner, 1, 'ding', r.msgId) || touched;
    if (r.kind === 'approval') touched = remember(owner, 1, 'approval', r.taskId, r.instanceId || '*', r.corpId || corp || '*') || touched;
    if (r.kind === 'item') { byId.add(r.id); if (r.event) meetings.set(r.id,r.event); }
  }
  for (const id of byId) {
    const it = db.items.find(x => x.id === id);
    if (it?.src !== 'dingtalk' || it.shape !== 'approval' || it.dingOwner && uid !== it.dingOwner || it.dingCorp && corp !== it.dingCorp) continue;
    const a = dws.approvalRef(it.links || []);
    if (a?.taskId && a.instanceId) touched = remember(owner,1,'approval',a.taskId,a.instanceId,a.corpId || corp || '*') || touched;
  }
  for (const it of db.items) {
    if (it.src !== 'dingtalk' || it.dingOwner && uid !== it.dingOwner || it.dingCorp && corp !== it.dingCorp) continue;
    const calendar = meetings.get(it.id);
    if (it.meeting && calendar) {
      const before = JSON.stringify([it.meeting,it.links]);
      applyCalendar(it, calendar);
      if (before !== JSON.stringify([it.meeting,it.links]) || !it.shown?.length) changed.add(it);
    }
    if (it.handledInDing) continue;
    const unreadGone = it.kind === 'ding' && it.dingOwner === uid && (it.dingCorp || '') === corp && signals.some(r => r.kind === 'ding' && it.msgId === r.msgId);
    if (unreadGone && !it.dingUnreadCleared) { it.dingUnreadCleared = true; changed.add(it); }
    const bySource = signals.some(r => r.kind === 'dm' ? it.kind === 'dm' && !isBusiness(it) && it.chatId === r.chatId && it.ts > 0 && it.sourceTimeKnown !== false && r.ts > it.ts :
      r.kind === 'quote' ? !isBusiness(it) && it.kind !== 'ding' && it.chatId === r.chatId && it.msgId === r.msgId : r.kind === 'ding' && unreadGone && !dingHasWork(it));
    if (!byId.has(it.id) && !bySource && !wasHandled(it)) continue;
    if (uid && !it.dingOwner) it.dingOwner = uid;
    if (corp && !it.dingCorp) it.dingCorp = corp;
    if (it.msgId) {
      if (it.kind === 'ding') remember(owner, 1, 'ding', it.msgId);
      else if (it.chatId) remember(owner, 1, 'message', it.chatId, it.msgId);
    }
    if (it.awaitingDingCheck && it.meeting && !calendar) void lookMeeting(it).catch(() => {});
    closeInDing(it, bySource && it.kind !== 'ding'); changed.add(it);
  }
  if (changed.size || touched) { save(); flush(); }
  for (const it of changed) {
    if (it.meeting && meetings.has(it.id)) finishMeeting(it);
    refresh(it,false);
  }
  if (changed.size) pushItems();
}
function knownMs(v: unknown) {
  if (typeof v === 'string' && !/^\d+$/.test(v)) { const t = Date.parse(v); return Number.isFinite(t) && t>0 ? t : 0; }
  const n = Number(v);
  return Number.isFinite(n) && n > 1e9 && n < 1e14 ? (n > 1e12 ? n : n * 1000) : 0;
}
// Pending items are normally checked before their first snapshot. When a read-only provider request stalls,
// release the item after a short deadline; inconclusive or failed checks must never discard a genuine notice.
const checkDeadline = Math.max(200, Number(process.env.HOLA_DING_FIRST_CHECK_MS) || 5000);
const releaseTimers = new Map<string, NodeJS.Timeout>();
const firstChecks = new Set<string>();
const imCheckingChats = new Set<string>(), imCheckingItems = new Set<string>();
function firstImCheck(it: Item) {
  return it.awaitingDingCheck && it.kind !== 'ding' && !!it.chatId && !isBusiness(it) && !checkingAtStartup.has(it.id);
}
let firstTimer: NodeJS.Timeout | null = null, checking = false, rotate = 0;
function actionable(it: Item) {
  return !it.handledInDing && (['new','sorting','draft','failed'].includes(it.status) ||
    it.status === 'fyi' && it.ts >= Date.now()-2*3600e3 || it.kind === 'ding' && it.urgent && !it.dingUnreadCleared && it.status !== 'replied');
}
function releaseItem(it: Item) {
  const t = releaseTimers.get(it.id); if (t) clearTimeout(t); releaseTimers.delete(it.id);
  const initial = !!it.awaitingDingCheck, startup = checkingAtStartup.delete(it.id);
  if (initial) delete it.awaitingDingCheck;
  remind.inboxCheckReleased(it.id);
  if (it.handledInDing) return;
  if (initial) announce(it);
  else if (startup) { pushItems(); if (it.status === 'new') soon(BATCH_MS(it.src),it.src); }
}
function enqueueCheck(it: Item) {
  firstChecks.add(it.id);
  if (!releaseTimers.has(it.id)) {
    const timer = setTimeout(() => releaseItem(it), checkDeadline); timer.unref();
    releaseTimers.set(it.id, timer);
  }
}
function scheduleFirstChecks() {
  if (firstTimer || !firstChecks.size || !db.cfg.dingtalk) return;
  firstTimer = setTimeout(() => { firstTimer = null; void syncHandled(false); }, 5);
  firstTimer.unref();
}
function selectBatch(list: Item[]) {
  const groups = new Set<string>(), out: Item[] = [];
  for (const it of list) {
    const key = it.kind === 'ding' ? 'ding' : (it.chatId || it.id);
    if (!groups.has(key) && groups.size >= 6) continue;
    groups.add(key); out.push(it);
    if (out.length >= 40) break;
  }
  return out;
}
const followMeeting = (it:Item) => it.meeting?.rem && it.meeting.end > Date.now() && (!it.meeting.rem.off || remind.hasMeetingAlert(it.meeting.rem.id));
async function verifyDingItems(selected: Item[]) {
  const epoch = dingEpoch;
  for (const it of selected) firstChecks.delete(it.id);
  try {
    const me = await dws.me().catch(() => null);
    const eligible = selected.filter(it => (!it.handledInDing || followMeeting(it)) && (!it.dingOwner || me?.id === it.dingOwner) && (!it.dingCorp || me?.corpId === it.dingCorp));
    if (eligible.length && epoch === dingEpoch && db.cfg.dingtalk) {
      const handled = await dws.findHandled(eligible);
      if (epoch === dingEpoch && db.cfg.dingtalk) markHandled(handled, me?.id || '', me?.corpId || '');
    }
  } catch (_) { /* Offline, missing permissions or an older CLI: leave the item available. */ }
  finally {
    for (const it of selected) {
      if (db.cfg.dingtalk && epoch !== dingEpoch && (it.awaitingDingCheck || checkingAtStartup.has(it.id))) enqueueCheck(it);
      else releaseItem(it);
    }
  }
}
async function syncHandled(periodic: boolean) {
  if (!db.cfg.dingtalk) return;
  const waiting = db.items.filter(it => firstChecks.has(it.id));
  const queuedIds = new Set(waiting.map(it => it.id));
  for (const id of firstChecks) if (!queuedIds.has(id)) firstChecks.delete(id);
  // IM subscribers do not expose an ordering watermark across streams. Always check for a prior
  // reply, but don't make a new chat wait behind a calendar query or an unrelated slow chat.
  // Group only items that arrived before the read starts. Later arrivals must get a fresh read.
  const groups = new Map<string, Item[]>();
  for (const it of waiting) if (firstImCheck(it) && !imCheckingItems.has(it.id)) {
    const key = JSON.stringify([it.dingCorp, it.dingOwner, it.chatId]);
    if (imCheckingChats.has(key)) continue;
    const group = groups.get(key);
    if (group) group.push(it); else groups.set(key, [it]);
  }
  for (const [key, items] of groups) {
    if (imCheckingChats.size >= 2) break;
    imCheckingChats.add(key);
    for (const it of items) imCheckingItems.add(it.id);
    void verifyDingItems(items).finally(() => {
      imCheckingChats.delete(key);
      for (const it of items) imCheckingItems.delete(it.id);
      scheduleFirstChecks();
    });
  }
  if (checking) return;
  const background = (it: Item) => !firstImCheck(it) && !imCheckingItems.has(it.id);
  const regular = waiting.filter(background);
  const active = periodic ? db.items.filter(it => it.src === 'dingtalk' && background(it) && (actionable(it) || followMeeting(it))) : [];
  rotate = active.length ? rotate % active.length : 0;
  const candidates = [...new Set([...regular, ...active.slice(rotate), ...active.slice(0,rotate)])];
  const selected = selectBatch(candidates);
  if (!selected.length) return;
  if (periodic && active.length) rotate = (rotate + Math.max(1,selected.filter(it => !queuedIds.has(it.id)).length)) % active.length;
  checking = true;
  try { await verifyDingItems(selected); }
  finally { checking = false; scheduleFirstChecks(); }
}
let dingEpoch = 0;
async function onDingEvent(e: any, epoch = dingEpoch) {
  if (!db.cfg.dingtalk || epoch !== dingEpoch || e.type && e.type !== dws.EVENT_KEYS[e._kind]) return;
  const dm = e._kind === 'all-direct';
  const me = await dws.me().catch(() => null);
  const owner = me?.id || '';
  if (e._subscriberId && me?.id !== e._subscriberId || e._subscriberCorp && me?.corpId !== e._subscriberCorp || me?.corpId && e.corp_id && me.corpId !== e.corp_id) return;
  if (!db.cfg.dingtalk || epoch !== dingEpoch) return;
  if (e._kind === 'approval-finished' || e._kind === 'approval-redirected') {
    const processed = dws.handledApproval(e, me);
    if (processed) markHandled([processed], owner, me?.corpId || '');
    return;
  }
  const own = await dws.isOwnMessage(e, me).catch(() => false);
  if (!db.cfg.dingtalk || epoch !== dingEpoch) return;
  if (own) {
    const handled = dws.handledFromMessage(e, own);
    if (handled) markHandled([handled], owner, me?.corpId || '');
    return;
  }
  if (e._kind === 'sent-by-me') return;
  if (dm && dingNoise(String(e.sender || e.sender_name || ''), String(e.content || ''))) return;
  ingest({ src: 'dingtalk', dingOwner: owner, dingCorp: me?.corpId || '', sourceTimeKnown: !!knownMs(e.create_time || e.timestamp), kind: dm ? 'dm' : 'at', chat: e.conversation_title || e.conversation_name || e.chat_name || '', chatId: e.conversation_id || '', chatType: dm ? 'p2p' : 'group', fromName: e.sender || e.sender_name || '', fromId: e.sender_open_dingtalk_id || '', text: String(e.content || ''), ts: ms(e.create_time || e.timestamp), msgId: e.message_id || e.event_id || '' });
}
let lastUnreadPage: {scope:string; ids:Set<string>} | null = null;
async function pollDings(current: () => boolean) {
  if (!db.cfg.dingtalk || !db.cfg.ding) return false;
  const epoch = dingEpoch;
  const valid = () => current() && db.cfg.dingtalk && db.cfg.ding && epoch === dingEpoch;
  try {
    const me = await dws.me().catch(() => null), owner = me?.id || '';
    if (!owner || !valid()) return false;
    const {items:list, error} = await dws.readUnreadDings(me);
    if (!valid()) return false;
    if (error) { lastErr.dingtalk = clip(error,200); return false; }
    const scope = accountScope(owner, me.corpId), ids = new Set<string>();
    for (const d of list) {
      if (!d || typeof d !== 'object') continue;
      if (typeof d.openDingId === 'string' && d.openDingId) ids.add(d.openDingId);
      const s = d.sender || d.senderInfo || {};
      ingest({ src: 'dingtalk', dingOwner: owner, dingCorp: me?.corpId || '', sourceTimeKnown: !!knownMs(d.sendTime || d.createTime || d.create_time || d.gmtCreate), kind: 'ding', chat: '', chatId: '', chatType: 'p2p', fromName: (typeof s === 'string' ? s : s.name) || d.senderNick || d.senderName || d.creatorName || '', fromId: (typeof s === 'object' && (s.openDingTalkId || s.open_dingtalk_id)) || d.senderOpenDingTalkId || '', text: String(d.dingContent || d.content || d.text || ''), ts: ms(d.sendTime || d.createTime || d.create_time || d.gmtCreate), msgId: d.openDingId || d.dingId || '', urgent: true });
    }
    const previous = lastUnreadPage;
    lastUnreadPage = {scope,ids};
    if (previous?.scope === scope) {
      // A row falling off the first page may just have been pushed to page two.
      const missing = [...previous.ids].filter(id => !ids.has(id));
      if (missing.length) {
        const unread = await dws.completeUnreadDingIds(me);
        if (!valid()) return false;
        if (unread) markHandled(missing.filter(id => !unread.has(id)).map(msgId => ({kind:'ding',msgId})), owner, me.corpId);
      }
    }
    lastErr.dingtalk = '';
    return true;
  } catch (e: any) { if (valid()) lastErr.dingtalk = clip(String(e.message || e), 200); return false; }
}
const dingInterval = Number(process.env.HOLA_DING_POLL_MS || process.env.HOLA_INBOX_POLL_MS);
const dingPoll = createDingPoll(pollDings, Number.isFinite(dingInterval) && dingInterval > 0 ? Math.min(0x7fffffff, Math.max(100, dingInterval)) : DING_POLL_MS);
const configureDingPoll = () => dingPoll.setEnabled(verifyOnBoot && db.cfg.dingtalk && db.cfg.ding);
core.atExit(() => dingPoll.setEnabled(false));
let onState = () => {}, subscribedOwner = '';
let reconnectCheck: NodeJS.Timeout | null = null;
function recheckAfterReconnect() {
  if (reconnectCheck) return;
  reconnectCheck = setTimeout(() => {
    reconnectCheck = null;
    if (!db.cfg.dingtalk) return;
    for (const it of db.items) if (it.src === 'dingtalk' && actionable(it)) {
      checkingAtStartup.add(it.id); enqueueCheck(it);
    }
    if (firstChecks.size) { pushItems(); scheduleFirstChecks(); }
  }, 35);
  reconnectCheck.unref();
}
async function checkSubscriber() {
  if (!db.cfg.dingtalk || !subscribedOwner) return;
  const epoch = dingEpoch, actor = await dws.me().catch(() => null);
  if (epoch === dingEpoch && actor?.id && accountScope(actor.id,actor.corpId) !== subscribedOwner) await restartDing();
}
export async function restartDing() {
  const epoch = ++dingEpoch;
  const hadStreams = Object.keys(dws.streamState()).length > 0;
  subscribedOwner = ''; lastUnreadPage = null; dws.stop();
  if (hadStreams || !db.cfg.dingtalk) pushItems();
  if (!db.cfg.dingtalk) return;
  if (!(await dws.findCli())) return;
  const actor = await dws.me().catch(() => null);
  if (epoch !== dingEpoch || !db.cfg.dingtalk) return;
  subscribedOwner = actor?.id ? accountScope(actor.id,actor.corpId) : '';
  if (subscribedOwner) pushItems();
  if (hadStreams) recheckAfterReconnect();
  for (const kind of ['at-me','all-direct','sent-by-me','approval-finished','approval-redirected'] as const) {
    if (!db.cfg.dingtalk || epoch !== dingEpoch) return;
    let hadConnection = false, lost = false;
    await dws.listen(kind, e => {
      if (epoch === dingEpoch && !subscribedOwner && e._subscriberId) {
        subscribedOwner = accountScope(e._subscriberId,e._subscriberCorp);
        pushItems();
      }
      void onDingEvent(e,epoch).catch(() => {});
    }, () => {
      if (epoch !== dingEpoch) return;
      const ready = dws.streamState()[kind]?.ready;
      if (ready) { if (lost) recheckAfterReconnect(); hadConnection = true; lost = false; }
      else if (hadConnection) lost = true;
      onState();
    });
  }
}
// 接上了就有"钉钉助手 / 飞书助手"（5.8.0 新用户登录完侧栏里没有"消息"一栏：以前要等第一条外部消息来了才建）。
// 空的时候页面上说一句这里放什么，所以不另写系统消息（飞书助手里的系统消息会转发到老板的飞书）
export function openBoxes() { for (const ch of ['dingtalk', 'feishu'] as const) if (db.cfg[ch]) ensureAssist(ch); }
// 飞书还有"机器人连上 / 绑定了"这一条路，那个在 bridge.ts 里：它启动时换成自己的（drop = 关掉了的空助手可以拿掉；启动时不拿）
let boxSync = (_drop: boolean) => openBoxes();
export function setBoxSync(f: (drop: boolean) => void) { boxSync = f; }
export async function setCfg(o: any) {
  if (typeof o.feishu === 'boolean') { db.cfg.feishu = o.feishu; if (o.feishu) { db.cfg.feishuSince = db.cfg.feishuFrom = Date.now(); feishuMe = null; } }
  if (typeof o.ding === 'boolean') db.cfg.ding = o.ding;
  if (typeof o.dingtalk === 'boolean') {
    const enable = !db.cfg.dingtalk && o.dingtalk;
    db.cfg.dingtalk = o.dingtalk;
    if (enable) recheckAfterReconnect();
    await restartDing(); officeCli.refreshAlerts();
  }
  if (typeof o.dingtalk === 'boolean' || typeof o.ding === 'boolean') configureDingPoll();
  if (typeof o.autoReply === 'boolean') db.cfg.autoReply = o.autoReply;
  save();
  boxSync(true);
}
export const resetMe = () => { feishuMe = null; };

// 交给队友的活做完了（主脑私聊里出了"事项结果"）：带着结果替老板重新起草给对方的回复，等老板批
function afterReport(hub: any, t: any, rep: any) {
  const origin = t.origin && t.origin.msg;
  const items = db.items.filter((x) => !x.handledInDing && x.work && x.work === origin && !x.done);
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
  for (const it of db.items) if (it.src === 'dingtalk') {
    if (!it.shape) clean(it,it.text);
    if (it.handledInDing || it.dingUnreadCleared || it.status === 'replied') remind.resolveInboxAlert(it.id);
    if (verifyOnBoot && db.cfg.dingtalk && actionable(it)) { checkingAtStartup.add(it.id); enqueueCheck(it); }
    else { checkingAtStartup.delete(it.id); delete it.awaitingDingCheck; }
  }
  scheduleFirstChecks();
  engine.hubHooks.push(takeTags);
  engine.reportHooks.push(afterReport);
  try { moveOld(); } catch (e: any) { console.error('外部消息搬家失败', e && e.message); }
  // Older versions could attach different meetings with the same title and time to one reminder.
  for (const it of db.items) {
    const r = it.meeting?.rem && remind.byId(it.meeting.rem.id);
    if (r?.meet?.item && db.items.some(x => x.id === r.meet!.item) && !sameMeeting(it,r)) {
      delete it.meeting!.rem; attend(it); refresh(it);
    }
  }
  boxSync(false); // 以前接上了、还没来过消息的：启动时补上
  officeCli.setAtElsewhere(() => db.cfg.dingtalk);
  if (db.cfg.dingtalk) officeCli.refreshAlerts();
  if (DEMO && !process.env.HOLA_LARK_CLI && !process.env.HOLA_DWS_CLI) return;
  const every = Number(process.env.HOLA_INBOX_POLL_MS) || 60000;
  if (verifyOnBoot && db.cfg.dingtalk) void restartDing().catch(() => {});
  configureDingPoll();
  setInterval(() => { pollFeishu(); if (verifyOnBoot) { void checkSubscriber().catch(() => {}); void syncHandled(true); } }, every).unref();
  setTimeout(() => { pollFeishu(); }, Math.min(3000, every)).unref();
  // 上次关机前已经在整理的，重新整理一遍
  for (const x of db.items) if (x.status === 'sorting') x.status = 'new';
  for (const src of ['dingtalk','feishu'] as const) {
    if (db.items.some(x => x.src === src && x.status === 'new' && visibleInboxItem(x))) soon(5000,src);
  }
  // 以前收到、正文还是 mediaId 那串字的图片：最近 3 天的补下载一次
  setTimeout(() => { for (const x of db.items) if (Date.now() - x.ts < 3 * 86400e3 && takeMedia(x)) fetchMedia(x); }, 8000).unref();
  // 以前收到、正文里还带着大段链接 / mediaId 的：最近 14 天的重新整理一次（只改显示，不重新交给主脑；还没开的会照常看日历设提醒）
  setTimeout(() => { try { tidyOld(); } catch (e: any) { console.error('外部消息重新整理失败', e && e.message); } }, 2500).unref();
}
export function tidyOld() {
  let n = 0;
  for (const x of db.items) {
    if (x.raw != null || x.links || Date.now() - x.ts > 14 * 86400e3 || x.status === 'new' || x.status === 'sorting') continue;
    const orig = x.text;
    if (!clean(x, orig)) continue;
    n++;
    if (x.meeting && x.meeting.end > Date.now()) lookMeeting(x).finally(() => refresh(x));
    refresh(x);
  }
  return n;
}
