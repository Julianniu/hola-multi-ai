// 外部消息那一行里的新东西（老板 2026-11-24："不要出现大段的链接"）：
//   链接按钮（去审批 / 入会 / 看听记 / 在钉钉里打开…）——正文里不再有大段链接，点按钮由电脑打开那条原链接（POST /api/inbox/open）
//   会议卡：标题、时间、组织人、老板在日历里的状态、"开始前 10 分钟提醒"（可以取消）
//   纪要卡：标题、时长、发起人，下面是 Hola 整理的 结论 / 待办 / 负责人；没读到逐字稿就照实写没读到和原因
// 数据都是服务端整理好的（lib/im/tidy.ts、lib/im/inbox.ts 的 pub），这里只管画。
import { type Json } from '../api.ts';
import { esc, EN, fmtTime } from './util.ts';

// 按钮上的字是固定的那几种（词典里有英文）；发消息的人自己起的链接名字原样显示
const FIXED = new Set(['join', 'approve', 'minutes', 'savedoc', 'calendar', 'group', 'doc', 'dingtalk', 'feishu', 'link']);
function btn(l: Json, i: number, at: string, pri: boolean) {
  const raw = !FIXED.has(String(l.k || ''));
  return `<button type="button" class="btn small${pri ? ' pri' : ''}" data-iblink="${i}" ${at}${l.host ? ` title="${esc(l.host)}"` : ''}${raw ? ' data-raw' : ''}>${esc(l.label)}</button>`;
}
// 一条外部消息的链接按钮。pri = 第一个按钮用主色（这一行没有"发送"按钮的时候）
export function ibLinksHTML(x: Json, pri: boolean) {
  const ls: Json[] = x.links || [];
  if (!ls.length) return '';
  return `<div class="iblinks">${ls.map((l, i) => btn(l, i, `data-ibid="${esc(x.id)}"`, pri && i === 0)).join('')}</div>`;
}
// 到点提醒那条消息下面的按钮（入会）
export function msgLinksHTML(m: Json) {
  const ls: Json[] = m.links || [];
  if (m.reason !== 'remind' || !ls.length) return '';
  return `<div class="iblinks msgl">${ls.map((l, i) => btn(l, i, `data-ibmsg="${esc(m.id)}"`, i === 0)).join('')}</div>`;
}

function dayOf(at: number) {
  const d = new Date(at), now = new Date(), tm = new Date(now.getTime() + 864e5);
  const day = d.toDateString() === now.toDateString() ? '今天' : d.toDateString() === tm.toDateString() ? '明天' : (EN() ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : (d.getMonth() + 1) + '月' + d.getDate() + '日');
  return `<span>${day}</span>`;
}
function rangeHTML(start: number, end: number) {
  const same = new Date(start).toDateString() === new Date(end).toDateString();
  return `${dayOf(start)} ${fmtTime(start)} – ${same ? '' : dayOf(end) + ' '}${fmtTime(end)}`;
}
const MINE: Record<string, [string, string]> = { accepted: ['已接受', 'ok'], declined: ['已拒绝', 'muted'], tentative: ['暂定', 'warn'], needsAction: ['还没回应', 'warn'] };
export function meetingHTML(x: Json) {
  const m = x.meeting;
  if (!m) return '';
  const over = m.end <= Date.now();
  const chip = m.cancelled ? ['会议已取消', 'muted'] : over ? ['已结束', 'muted'] : MINE[m.mine] || null;
  const r = m.rem;
  const rem = !r ? '' : r.off === 'cancelled' ? `<div class="ibrem off"><span>提醒已取消</span></div>`
    : r.off === 'done' ? `<div class="ibrem off"><span aria-hidden="true">⏰</span> <span>已提醒</span></div>`
    : r.off === 'off' ? `<div class="ibrem off"><span>会议取消了或你已拒绝，不提醒了</span></div>`
    : r.off ? ''
    : `<div class="ibrem"><span aria-hidden="true">⏰</span> <span>开始前 10 分钟提醒你</span> · ${fmtTime(r.at)}<button type="button" class="btn ghost small" data-remcancel="${esc(r.id)}">取消</button></div>`;
  return `<div class="ibcard ibmeet${over || m.cancelled ? ' off' : ''}"><span class="ibci" aria-hidden="true">📅</span><div class="ibcm"><div class="ibct"><b data-raw>${esc(m.title)}</b>${chip ? `<span class="hc-chip ${chip[1]}">${chip[0]}</span>` : ''}</div><div class="ibcs">${rangeHTML(m.start, m.end)}${m.organizer ? ` · <span>组织人</span> <span data-raw>${esc(m.organizer)}</span>` : ''}</div>${rem}</div></div>`;
}

// "00:07:17" → 7 分钟；"01:20:05" → 1 小时 20 分钟
function durHTML(s: string) {
  const p = String(s || '').split(':').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return `<span data-raw>${esc(s)}</span>`;
  const h = p[0], mi = p[1] + (p[2] >= 30 && !h && !p[1] ? 1 : 0);
  if (EN()) return `<span data-raw>${h ? h + ' h ' : ''}${mi} min</span>`;
  return `<span data-raw>${h ? h + ' 小时 ' : ''}${mi} 分钟</span>`;
}
export function minutesHTML(x: Json) {
  const m = x.minutes;
  if (!m) return '';
  const sec = (title: string, list: string[]) => `<div class="ibsec"><b>${title}</b>${(list || []).length ? `<ul>${list.map((s) => `<li data-raw>${esc(s)}</li>`).join('')}</ul>` : `<small><span>无</span></small>`}</div>`;
  const body = m.sum ? sec('结论', m.sum.conclusions) + sec('待办', m.sum.todos) + sec('负责人', m.sum.owners)
    : m.state === 'failed' ? `<div class="ibnote"><span>Hola 没读到这场会的逐字稿，所以没有整理纪要</span>${m.err ? `：<span data-raw>${esc(m.err)}</span>` : ''}</div>`
    : m.state === 'loading' ? `<div class="ibnote"><span>正在读听记…</span></div>`
    : m.state === 'ok' && (x.status === 'new' || x.status === 'sorting') ? `<div class="ibnote"><span>逐字稿读到了，正在整理纪要…</span></div>` : '';
  return `<div class="ibcard ibmin"><span class="ibci" aria-hidden="true">📝</span><div class="ibcm"><div class="ibct"><b data-raw>${esc(m.title || '')}</b><span class="hc-chip blue">${x.src === 'feishu' ? '妙记' : 'AI 听记'}</span></div><div class="ibcs">${m.duration ? `<span>时长</span> ${durHTML(m.duration)}` : ''}${m.duration && m.organizer ? ' · ' : ''}${m.organizer ? `<span>发起人</span> <span data-raw>${esc(m.organizer)}</span>` : ''}</div>${body}</div></div>`;
}
// 这一行的正文要不要换成卡片（会议邀请 / 会议听记）
export const ibCardHTML = (x: Json) => (x.meeting ? meetingHTML(x) : x.minutes ? minutesHTML(x) : '');
