// Hola · 飞书桥：让 Hola 住进老板的飞书。老板不在电脑前，也能在手机上找 Hola 办事。
// - 老板在飞书里私聊 Hola 机器人 = 在"飞书助手"里说话（5.7.2 起；以前是主脑私聊。同一套规矩：开工确认、拍板、插话改计划都照旧）
//   回"开工" / "先不做"就是点开工卡的两个按钮；有分歧等拍板时回"A" / "方案B"就是点那个方案
// - 主脑私聊里的回复、开工确认卡、等拍板的结论、事项结果、到点的提醒，按老板选的时机发到飞书：
//   away（默认）= 从飞书问的就在飞书答；老板不在电脑前（页面没开 / 5 分钟没动）时，要他处理的事也发过去
//   always = 主脑私聊里的每条都发；reply = 只答飞书里问的（提醒照发）
// - 只认绑定过的那一个人：HolaBot 里显示 6 位配对码，老板在飞书私聊机器人发"绑定 123456"才算数，别人发的一律不理
// 干活还是在这台电脑上的 HolaBot 里，飞书只是老板的遥控器和收件箱；电脑关了飞书里就找不到 Hola（会说明）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import core from '../core.js';
import convsMod from '../convs.js';
import engine from '../engine.js';
import * as lark from './lark.ts';
import * as remind from './remind.ts';
import * as inbox from './inbox.ts';
import * as groups from './groups.ts';

const { DATA_DIR, T, broadcast, tapBroadcast, clients, DEMO } = core;
const { convs, ensureHub, ensureAssist, findAssist, dropEmptyAssist, newMsg, update, nameOf, clip, quoteOf } = convsMod;

const FILE = path.join(DATA_DIR, 'feishu.json');
type State = { on: boolean; push: 'away' | 'always' | 'reply'; boss: { openId: string; at: number } | null; pair: string; tries: number };
const newPair = () => String(crypto.randomInt(100000, 1000000));
let st: State = { on: false, push: 'away', boss: null, pair: newPair(), tries: 0 };
try { st = { ...st, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (_) {}
function save() { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(st, null, 1)); fs.renameSync(FILE + '.tmp', FILE); } catch (_) {} }

let app: { appId: string; brand: string } | null = null;
let lastError = '';
export async function status(fresh?: boolean) {
  const cli = await lark.findCli(fresh);
  if (cli && (fresh || !app)) app = await lark.appConfig();
  return {
    installed: !!cli, installing: lark.isInstalling(), app, on: st.on, push: st.push,
    bound: !!st.boss, pair: st.boss ? '' : st.pair, creating: lark.createState(),
    listen: lark.listenState(), cards: lark.cardListenState(), error: lastError, away: away(), groups: groups.state(),
  };
}
const pushState = async () => broadcast({ type: 'feishu', feishu: await status() });
export function pushStateNow(err: string) { lastError = err; pushState(); }

// ---------------------------------------------------------------- 老板在不在电脑前
// 新页面每分钟报一次"我在看"（页面在前台、有焦点）；从没报过（旧页面）就按"开着页面 = 在"
let lastActive = 0;
export function presence(active: boolean) { if (active) lastActive = Date.now(); }
export function away() {
  if (!clients.size) return true;
  if (!lastActive) return false;
  return Date.now() - lastActive > (Number(process.env.HOLA_AWAY_MS) || 5 * 60000);
}

// ---------------------------------------------------------------- 收：飞书 → 主脑私聊
const seen = new Set<string>();
let lastFromFeishu = 0;
function reply(text: string) { if (st.boss) lark.sendMarkdown(st.boss.openId, text).catch(() => {}); }
export function onEvent(e: any) {
  if (!e || e.type !== 'im.message.receive_v1' || e.sender_type === 'bot') return;
  // 5.7.3 群里 @机器人：交给 groups.ts（老板本人 = 在飞书助手里说话，回在群里；别人只在放开的群里、只答问题）
  if (e.chat_type !== 'p2p') {
    if (!st.boss) return;
    const gid = String(e.message_id || e.id || '');
    if (gid) { if (seen.has(gid)) return; seen.add(gid); if (seen.size > 500) seen.delete(seen.values().next().value); }
    groups.onGroupEvent(e).catch(() => {});
    return;
  }
  const id = String(e.message_id || e.id || '');
  if (id) { if (seen.has(id)) return; seen.add(id); if (seen.size > 500) seen.delete(seen.values().next().value); }
  const from = String(e.sender_id || '');
  const text = String(e.content || '').trim();
  if (!from) return;
  // 还没绑定：只认配对码（错 5 次换一个新码，防止有人乱试）
  if (!st.boss) {
    const code = text.replace(/\s+/g, '').match(/(\d{6})/);
    if (code && code[1] === st.pair) {
      st.boss = { openId: from, at: Date.now() };
      st.tries = 0;
      save();
      reply(T('绑定好了。以后在这里跟我说话，就和在 HolaBot 主脑私聊里一样。要我做的事我会先给你看分工，回"开工"就开始。', "Linked. Talking to me here is the same as the main chat in HolaBot. When I hand out work I'll show you the plan first; reply \"go\" to start."));
      newMsg(ensureAssist('feishu'), 'system', T('飞书已绑定：以后可以在飞书里找 Hola。', 'Feishu linked: you can now talk to Hola from Feishu.'));
      pushState();
    } else if (code) {
      if (++st.tries >= 5) { st.pair = newPair(); st.tries = 0; }
      save();
      pushState();
    }
    return;
  }
  if (from !== st.boss.openId) return; // 只听老板的
  if (!text) return;
  lark.ack(id);
  // 5.7.4 老板在飞书里"回复"了 Hola 发过去的某条消息：等于引用那一条（事件里的 reply_to 是被回复的那条的编号）
  bossSays(text, { quote: e.reply_to ? quoteByFeishu(String(e.reply_to)) : null });
}
// Hola 发到飞书的每条消息都记着飞书那边的编号（m.feishuMsg；草稿卡片记在卡片上）：按编号找回是哪一条
function quoteByFeishu(mid: string) {
  for (const src of [findAssist('feishu'), ensureHub(), findAssist('dingtalk')]) {
    if (!src) continue;
    for (const m of src.messages) {
      const ci = (m.cards || []).findIndex((k: any) => k.feishuMsg === mid);
      if (m.feishuMsg !== mid && ci < 0) continue;
      const q = quoteOf(src, ci >= 0 ? { msg: m.id, card: ci } : { msg: m.id });
      return q ? { ...q, conv: src.id } : null;
    }
  }
  return null;
}

// 老板在飞书里说的话：先看是不是在回开工卡 / 拍板，否则就是一条普通消息
const GO = /^(开工|开始|开始吧|开工吧|好|好的|可以|行|go|ok|yes|start)[!！。.]?$/i;
const NOGO = /^(先不做|不做|不做了|取消|算了|先放着|no|cancel|stop)[!！。.]?$/i;
// 老板在群里 @机器人说的话：回复要回到群里那条消息下面（记在消息上，见 consider）
type GroupRef = { chatId: string; msgId: string; name: string };
export function bossSays(text: string, o: { group?: GroupRef; quote?: any } = {}) {
  lastFromFeishu = Date.now();
  // 老板在飞书里说的话放进飞书助手（老板 2026-11-12 选的）。回"开工 / A"时，等他回的卡片可能在飞书助手，也可能在主脑私聊（会议的结论、别处派的活）
  const box = ensureAssist('feishu'), main = ensureHub();
  const planIn = engine.pendingPlan(box) ? box : engine.pendingPlan(main) ? main : null;
  const plan = planIn && engine.pendingPlan(planIn);
  if (plan && (GO.test(text) || NOGO.test(text))) {
    const err = engine.answerPlan(planIn, plan.id, GO.test(text));
    if (err) reply(err);
    return;
  }
  const hub = engine.pendingDecision(box) ? box : engine.pendingDecision(main) ? main : box;
  const concl = engine.pendingDecision(hub);
  const pick = concl && text.replace(/\s+/g, '').match(/^(?:选|就|按|用)?(?:方案)?([A-Za-z])(?:方案|吧|。|！|!)?$/);
  const opt = pick && (concl.options || []).find((o: any) => o.key.toUpperCase() === pick[1].toUpperCase());
  if (opt) {
    const what = opt.text.replace(/\s*[（(]\s*(支持|support)[^）)]*[）)]\s*$/i, '') || opt.text;
    newMsg(hub, 'boss', T(`拍板：选方案${opt.key}（${what}）`, `Decision: option ${opt.key} (${what})`), { reason: 'decision', via: 'feishu', ...(o.group ? { group: o.group } : {}) });
    engine.decide(hub, concl, opt.key);
    return;
  }
  const before = box.messages.length;
  engine.onBossMessage(box, text, [], '', o.quote ? { quote: o.quote } : undefined);
  tagLast(box, before, o.group);
}
// 标上"从飞书来的"（页面上显示一个小标记，回复也按这个发回飞书）
function tagLast(hub: any, before: number, group?: GroupRef) {
  const m = hub.messages.slice(before).find((x: any) => x.from === 'boss');
  if (m) { m.via = 'feishu'; if (group) m.group = group; update(hub, m); }
}

// ---------------------------------------------------------------- 发：主脑私聊 → 飞书
// 旁听推送：主脑私聊里的消息写完后等 1.2 秒（开工卡、【提醒】这些是写完紧接着补上的），再决定发不发
const timers = new Map<string, any>();
const sent = new Set<string>();
// guest / guestAsk：群里别人 @机器人的来回，已经在群里了，不再转给老板；guestPass（要老板处理的那一笔）照发，见 shouldSend
const NOISE = new Set(['memory', 'skill', 'describe', 'guest', 'guestAsk']);
function onBroadcast(evt: any) {
  if (!st.on || !st.boss || evt.type !== 'msg' || !evt.msg) return;
  const hub = convs.get(evt.conv);
  // 主脑私聊和飞书助手里的都看（飞书里说的话 5.7.2 起在飞书助手；钉钉助手的不往飞书发，除了要老板处理的草稿 / 等批，见 important）
  if (!hub || hub.kind !== 'hub' || (hub.channel && hub.channel !== 'feishu' && !(evt.msg && important(evt.msg)))) return;
  const m = evt.msg;
  if (m.from === 'boss' || m.status === 'running' || m.quiet || NOISE.has(m.reason) || sent.has(m.id)) return;
  clearTimeout(timers.get(m.id));
  const t = setTimeout(() => { timers.delete(m.id); consider(hub, m.id); }, Number(process.env.HOLA_FEISHU_SETTLE_MS) || 1200);
  if (t.unref) t.unref();
  timers.set(m.id, t);
}
// 这条回复是不是在答飞书里问的（往上找最近一条老板的话）
function fromFeishu(hub: any, m: any) {
  const b = askedBy(hub, m);
  return !!b && b.via === 'feishu';
}
function askedBy(hub: any, m: any) {
  const i = hub.messages.indexOf(m);
  for (let j = i - 1; j >= 0; j--) { const x = hub.messages[j]; if (x.from === 'boss') return x; }
  return null;
}
const important = (m: any) => m.reason === 'remind' || (m.cards || []).some((c: any) => c.type === 'draft' && c.status === 'open') || (m.reason === 'inbox' && (m.inbox || []).some((x: any) => x.status === 'draft' || x.urgent || x.status === 'failed')) || (m.plan && m.plan.status === 'proposed') || (m.awaitDecision && !m.decided) || m.reason === 'report';
export function shouldSend(hub: any, m: any) {
  if (!m || m.status === 'running' || m.from === 'boss' || m.quiet || NOISE.has(m.reason)) return false;
  if (!String(m.text || '').trim() && !m.plan) return false;
  if (m.reason === 'remind' || m.reason === 'guestPass') return true;
  const asked = fromFeishu(hub, m) && Date.now() - lastFromFeishu < 6 * 3600e3;
  if (st.push === 'always') return m.from !== 'system' || asked;
  if (asked) return true;
  if (st.push === 'reply') return false;
  return away() && important(m);
}
async function consider(hub: any, id: string) {
  const m = hub.messages.find((x: any) => x.id === id);
  if (!m || sent.has(id) || !shouldSend(hub, m)) return;
  sent.add(id);
  if (sent.size > 1000) sent.delete(sent.values().next().value);
  // 老板是在群里 @机器人问的：回到群里那条消息下面（以机器人的身份）
  const ask = askedBy(hub, m);
  // 只有队友的回复回到群里；系统提示、提醒、别的群友要老板处理的事，都私聊发给老板
  const grp = m.from !== 'system' && m.reason !== 'remind' && ask && ask.via === 'feishu' && ask.group && Date.now() - (ask.ts || 0) < 6 * 3600e3 ? ask.group : null;
  const r = grp ? await groups.replyInGroup(grp.msgId, render(hub, m)) : await lark.sendMarkdown(st.boss!.openId, render(hub, m));
  if (r.error) { lastError = r.error; pushState(); } else if (lastError) { lastError = ''; pushState(); }
  if (!r.error) { m.toFeishu = true; if ((r as any).id) m.feishuMsg = (r as any).id; update(hub, m); }
  // 5.1.9 草稿卡：整封原文 + "发送 / 不发"按钮发到飞书，老板在手机上就能确认（老板 2026-11-07："直接出带按钮的卡片"）
  for (const [i, c] of (m.cards || []).entries()) {
    if (c.type !== 'draft' || c.status !== 'open' || c.feishuMsg) continue;
    const s = await lark.sendCard(st.boss!.openId, draftCard(hub, m, i));
    if (s.id) { c.feishuMsg = s.id; update(hub, m); } else if (s.error) { lastError = s.error; pushState(); }
  }
}

// ---------------------------------------------------------------- 5.1.9 飞书里的草稿卡片
const CH: Record<string, string> = { mail: '邮件', dingtalk: '钉钉消息', feishu: '飞书消息' };
const fmtT = (t: number) => { const d = new Date(t || Date.now()); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export function draftCard(hub: any, m: any, i: number) {
  const c = (m.cards || [])[i] || {};
  const open = c.status === 'open' || c.status === 'failed';
  const head = c.status === 'sent' ? T(`已发送 · ${fmtT(c.sentAt)}`, `Sent · ${fmtT(c.sentAt)}`) : c.status === 'discarded' ? T('没发，丢掉了', 'Discarded') : c.status === 'redo' ? T('在换说法', 'Rewording') : c.status === 'copied' ? T('已复制', 'Copied') : c.status === 'failed' ? T('没发出去', 'Not sent') : T('需要你确认', 'Needs your OK');
  const meta = c.channel === 'mail'
    ? [`**${T('收件人', 'To')}**：${(c.target && c.target.mail) || ''}`, `**${T('主题', 'Subject')}**：${String(c.to || '').replace(/^\s*主题\s*[:：]\s*/, '')}`, `**${T('发件', 'From')}**：${c.from || ''}`]
    : [`**${T('发到', 'To')}**：${c.to || ''}`, `**${T('身份', 'As')}**：${T('你本人的账号', 'your own account')}`];
  const v = (h: string) => ({ hola: 'draft', h, c: hub.id, m: m.id, i: String(i) });
  const elements: any[] = [
    { tag: 'div', text: { tag: 'lark_md', content: meta.join('\n') } },
    { tag: 'hr' },
    { tag: 'div', text: { tag: 'plain_text', content: String(c.text || '') } },
  ];
  if (c.status === 'failed' && c.error) elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: T('没发出去：', 'Not sent: ') + String(c.error).slice(0, 300) }] });
  if (open) {
    elements.push({ tag: 'action', actions: [
      { tag: 'button', text: { tag: 'plain_text', content: T('发送', 'Send') }, type: 'primary', value: v('send') },
      { tag: 'button', text: { tag: 'plain_text', content: T('不发', "Don't send") }, type: 'default', value: v('discard') },
    ] });
    elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: T('点"发送"才发出去。想改内容，直接回我怎么改。', 'Nothing is sent until you tap Send. To change it, just tell me how.') }] });
  } else elements.push({ tag: 'note', elements: [{ tag: 'plain_text', content: head + (c.via === 'feishu' ? T('（在飞书里确认的）', ' (confirmed in Feishu)') : c.via === 'app' ? T('（在电脑上确认的）', ' (confirmed on the computer)') : '') }] });
  return {
    config: { wide_screen_mode: true, update_multi: true },
    header: { template: c.status === 'sent' ? 'green' : c.status === 'failed' ? 'red' : open ? 'orange' : 'grey', title: { tag: 'plain_text', content: `${T(CH[c.channel] || '消息', c.channel === 'mail' ? 'Mail' : 'Message')} · ${head}` } },
    elements,
  };
}
// 卡片状态变了（在电脑上点了发送 / 丢弃，或者在飞书里点的）：飞书里那张跟着变
export async function syncDraft(hub: any, m: any, i: number) {
  const c = (m.cards || [])[i];
  if (!c || !c.feishuMsg) return;
  const r = await lark.patchCard(c.feishuMsg, draftCard(hub, m, i));
  if (r.error) { lastError = r.error; pushState(); }
}
// 点了飞书卡片上的按钮：只认绑定的老板本人，而且必须是 Hola 发出去的那张卡（按钮里的编号对得上）
let cardHandler: ((v: { h: string; conv: string; msg: string; card: number }) => Promise<string | null>) | null = null;
export function setCardHandler(fn: typeof cardHandler) { cardHandler = fn; }
const seenAct = new Set<string>();
export async function onCardEvent(e: any) {
  if (!e || e.type !== 'card.action.trigger' || !st.boss || !cardHandler) return;
  if (String(e.operator_id || '') !== st.boss.openId) return; // 别人点的不算
  const key = String(e.event_id || '') || `${e.message_id}:${e.action_value}`;
  if (seenAct.has(key)) return;
  seenAct.add(key);
  if (seenAct.size > 500) seenAct.delete(seenAct.values().next().value);
  let v: any = {};
  try { v = typeof e.action_value === 'string' ? JSON.parse(e.action_value) : e.action_value || {}; } catch (_) { return; }
  if (v.hola !== 'draft' || !['send', 'discard'].includes(v.h)) return;
  const hub = convs.get(String(v.c || ''));
  const m = hub && hub.messages.find((x: any) => x.id === v.m);
  const c = m && (m.cards || [])[Number(v.i)];
  if (!c || c.feishuMsg !== e.message_id) return;
  const err = await cardHandler({ h: v.h, conv: hub.id, msg: m.id, card: Number(v.i) });
  if (err) reply(T('没办成：', "Couldn't do it: ") + err);
}

// 飞书里看到的样子：正文 + 开工卡 / 拍板选项 / 事项结果的文件 / 提醒，最后告诉老板怎么回
const MAX = 6000;
export function render(hub: any, m: any) {
  // 飞书里的机器人就是 Hola（主脑），主脑说的不用再署名；别的队友（比如事项结果由验收人交回）才写名字
  const who = m.from === 'system' || m.from === engine.mainBrain(hub) ? '' : nameOf(m.from);
  let body = String(m.text || '').trim();
  if (body.length > MAX) body = body.slice(0, MAX) + T('\n\n……（太长了，完整内容在 HolaBot 里）', '\n\n… (too long; the full text is in HolaBot)');
  const parts: string[] = [];
  if (m.reason === 'report') parts.push(`**${T('事项有结果了', 'Task update')}：${(m.taskRef && m.taskRef.title) || ''}**`);
  else if (m.reason === 'conclusion') parts.push(`**${T('团队结论', 'Team conclusion')}**`);
  if (m.reason !== 'remind' && who && m.reason !== 'report') parts.push(`**${who}**`);
  if (body) parts.push(body);
  if (m.files && m.files.length) parts.push(T('交了这些文件（在电脑上的 HolaBot 里打开）：', 'Files (open them in HolaBot on the computer):') + '\n' + m.files.slice(0, 8).map((f: any) => `- ${f.name || path.basename(f.path || '')}`).join('\n'));
  if (m.inbox && m.inbox.length) {
    const ST: any = { fyi: T('知会', 'FYI'), draft: T('等你批', 'Needs you'), replied: T('已回', 'Replied'), assigned: T('已交办', 'Handed out'), skipped: T('不用回', 'No reply'), failed: T('没发出去', 'Not sent') };
    parts.push(m.inbox.map((x: any) => `- **#${x.n}** ${x.src === 'feishu' ? T('飞书', 'Feishu') : T('钉钉', 'DingTalk')} · ${x.fromName}：${clip(String(x.text).replace(/\s+/g, ' '), 80)}\n　${ST[x.status] || ''}${x.status === 'draft' ? '：' + x.draft : x.status === 'replied' ? '：' + x.sent : ''}`).join('\n'));
    if (m.inbox.some((x: any) => x.status === 'draft')) parts.push(T('要发就回"第 N 条发"，想改直接说怎么改，不用回就说"第 N 条不用回"。', 'Reply "send #N" to send, say how to change it, or "#N no reply".'));
  }
  if (m.reminders && m.reminders.length) parts.push(m.reminders.map((r: any) => `⏰ ${T('已设提醒', 'Reminder set')}：${remind.fmt(r.at)}${r.repeat ? `（${remind.repeatName(r.repeat)}）` : ''} ${r.text}`).join('\n'));
  if (m.plan && m.plan.status === 'proposed') {
    parts.push(`**${T('分工方案', 'Plan')}**\n` + m.plan.steps.map((s: any, i: number) => `${i + 1}. ${nameOf(s.member)}：${clip(String(s.task || '').replace(/\s+/g, ' '), 80)}`).join('\n'));
    parts.push(T('回"开工"就开始，回"先不做"就先放着；想改直接说怎么改。', 'Reply "go" to start or "no" to hold it; or just say what to change.'));
  }
  if (m.awaitDecision && !m.decided && (m.options || []).length) {
    parts.push((m.options || []).map((o: any) => `- **${T('方案', 'Option ')}${o.key}**：${o.text}`).join('\n'));
    parts.push(T(`大家没谈拢，等你拍板：回 ${m.options.map((o: any) => o.key).join(' / ')}，或者直接说你的想法。`, `No consensus; your call: reply ${m.options.map((o: any) => o.key).join(' / ')}, or say what you think.`));
  }
  return parts.join('\n\n');
}

// ---------------------------------------------------------------- 开关
export async function start() {
  if (DEMO && !process.env.HOLA_LARK_CLI) return;
  lastError = '';
  if (!st.on) { lark.stopListen(); return; }
  if (!(await lark.findCli())) { lastError = T('这台电脑还没装飞书命令行', 'The Feishu CLI is not installed'); return; }
  app = await lark.appConfig();
  if (!app) { lastError = T('还没连上飞书应用', 'No Feishu app connected yet'); return; }
  syncBoxes(false); // 机器人连上了就有飞书助手（还没配对也先放着）
  await lark.listen(onEvent, () => { pushState(); });
  groups.learnBot().catch(() => {});
  // 卡片按钮的点击：应用里没开"卡片回传交互"时这条连不上，只影响按钮，收发消息照常
  await lark.listenCards((e) => { onCardEvent(e).catch(() => {}); }, () => { pushState(); });
}
export async function setOptions(o: { on?: boolean; push?: string }) {
  if (typeof o.on === 'boolean') st.on = o.on;
  if (o.push && ['away', 'always', 'reply'].includes(o.push)) st.push = o.push as any;
  save();
  if (typeof o.on === 'boolean') { await start(); syncBoxes(true); }
  pushState();
}
export function unbind() { st.boss = null; st.pair = newPair(); st.tries = 0; save(); syncBoxes(true); pushState(); }

// 钉钉助手 / 飞书助手跟着"接没接上"走（5.8.0 新用户登录完侧栏里没有"消息"一栏：以前要等第一条外部消息来了才建）：
// 钉钉 = 收消息开着；飞书 = "@我"开着，或者机器人开着、连上了应用，或者已经绑定。接上就建；
// 关掉了、里面是空的就拿掉（drop）。启动时只补不拿：那时飞书应用还没读出来，不能当成"没接"
function syncBoxes(drop: boolean) {
  const c = inbox.cfg();
  const want = { dingtalk: !!c.dingtalk, feishu: !!c.feishu || (st.on && !!app) || !!st.boss };
  for (const ch of ['dingtalk', 'feishu'] as const) { if (want[ch]) ensureAssist(ch); else if (drop) dropEmptyAssist(ch); }
}
export async function test() {
  if (!st.boss) return { error: T('还没绑定：先在飞书里给机器人发配对码', 'Not linked yet: send the pairing code to the bot in Feishu first') };
  const r = await lark.sendMarkdown(st.boss.openId, T('这是一条测试消息：HolaBot 能找到你了。', 'Test message: HolaBot can reach you.'));
  return r.error ? { error: r.error } : { ok: true };
}
export const isOn = () => st.on && !!st.boss;

let started = false;
export function startBridge() {
  if (started) return;
  started = true;
  tapBroadcast(onBroadcast);
  groups.setBridge({ isBoss: (id: string) => !!st.boss && id === st.boss.openId, bossSays });
  remind.startReminders();
  inbox.setBoxSync(syncBoxes);
  inbox.startInbox(() => { pushState(); });
  start().catch(() => {});
}
export function stopBridge() { lark.stopListen(); }
