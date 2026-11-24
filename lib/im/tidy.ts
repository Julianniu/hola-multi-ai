// Hola · 外部消息的正文整理（老板 2026-11-24："不要出现大段的链接"）
// 钉钉 / 飞书推过来的正文里常常带着几百上千字的链接（dingtalk://…pcLink=https%3A%2F%2F…）和内部编号（mediaId=…、日程ID：…），
// 老板在卡片上看到的就是那一大串。这里只做一件事：把正文整理成"给人看的字 + 几个短按钮"——
//   链接从正文里拿出来，变成 links: [{ label, url }]（原样保留，一个字都不改，点按钮打开的就是它）
//   mediaId、fileId、日程ID 这类内部编号不显示
//   认出消息是哪一种：审批 approval / 会议邀请 meeting / 会议听记 minutes / 普通 plain（图片由 inbox.ts 自己认）
// 纯函数，不读写任何东西：inbox.ts 收消息时调用一次，原文另存在 Item.raw。
export type Link = { label: string; url: string; k: string; host?: string };
export type Meeting = { title: string; start: number; end: number; organizer?: string; eventId?: string };
export type Minutes = { title: string; duration?: string; organizer?: string; id?: string };
export type Tidy = { text: string; links: Link[]; shape: 'approval' | 'meeting' | 'minutes' | 'plain'; meeting?: Meeting; minutes?: Minutes };

const SCHEME = '(?:https?|dingtalk|lark|feishu)://';
const MD_LINK = new RegExp(`(!?)\\[([^\\]\\n]*)\\]\\(\\s*(${SCHEME}[^)\\s]+)\\s*\\)`, 'gi');
const BARE = new RegExp(`${SCHEME}[^\\s<>"'，。；、）】」\\u4e00-\\u9fff]+`, 'gi');
const SHORT = 60; // 正文里最多留这么长的普通网址，再长就只留按钮

const host = (u: string) => { try { return new URL(u).host; } catch (_) { return ''; } };
// 链接里套着的链接（pcLink=https%3A%2F%2F…）也算进去，只用来判断它是干什么的；打开时用的永远是最外面那条原文
function unfold(u: string) { let s = u; for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch (_) { break; } } return s; }

// 按钮上的字：按链接是干什么的来定；认不出来的，钉钉 / 飞书自己的链接写"在钉钉里打开 / 在飞书里打开"，别的写"打开链接"
// 数字是排序用的（小的在前）
const KINDS: Array<[string, string, number, RegExp]> = [
  ['join', '入会', 1, /shanhui\.dingtalk\.com|meetingFromCalendar|\/page\/(?:video|tele)conf|vc\.feishu\.cn\/j\/|meetings\.feishu\.cn|vc\.larksuite\.com\/j\//i],
  ['approve', '去审批', 1, /aflow\.dingtalk\.com|procInstId=|\/approval\/|approval\.feishu\.cn/i],
  ['minutes', '看听记', 1, /flash_minutes_detail/i],
  ['minutes', '看妙记', 1, /(?:feishu\.cn|larksuite\.com)\/minutes\//i],
  ['savedoc', '存为文档', 6, /dingdocSelector/i],
  ['minutes', '看听记', 2, /flash_minutes|shanji\.dingtalk\.com/i],
  ['calendar', '看日程', 3, /calendar_detail|calendar\/detail|\/calendar\/event/i],
  ['group', '进群', 2, /qr\.dingtalk\.com\/action\/joingroup|\/joingroup|applink\.feishu\.cn\/client\/chat\/chatter\/add_by_link/i],
  ['doc', '打开文档', 4, /alidocs\.dingtalk\.com|(?:feishu\.cn|larksuite\.com)\/(?:docx?|sheets|base|wiki|file|slides|mindnotes)\//i],
];
export function linkOf(url: string): Link & { rank: number } {
  const all = unfold(url);
  for (const [k, label, rank, re] of KINDS) if (re.test(all)) return { label, url, k, rank };
  if (/^dingtalk:\/\//i.test(url) || /(?:^|\.)dingtalk\.com$/i.test(host(url))) return { label: '在钉钉里打开', url, k: 'dingtalk', rank: 5 };
  if (/^(?:lark|feishu):\/\//i.test(url) || /(?:^|\.)(?:feishu\.cn|larksuite\.com)$/i.test(host(url))) return { label: '在飞书里打开', url, k: 'feishu', rank: 5 };
  return { label: '打开链接', url, k: 'link', rank: 5, host: host(url) };
}

// "2026-11-23 19:00 - 20:00"、"2026-11-23 19:00 - 2026-11-24 10:00"、"2026年11月25日 14:00-15:00 (GMT+08:00)"、"11月25日（周三）14:00 - 15:00"
// 按电脑的本地时间算（钉钉 / 飞书给老板看的就是他那边的时间）
const DATE = '(?:(\\d{4})\\s*[-/.年]\\s*)?(\\d{1,2})\\s*[-/.月]\\s*(\\d{1,2})\\s*日?';
const WEEK = '(?:\\s*[（(][^）)\\n]{1,8}[）)])?';
const TIME = '(\\d{1,2})\\s*[:：]\\s*(\\d{2})';
const RANGE = new RegExp(`${DATE}${WEEK}\\s*${TIME}\\s*(?:[-–—~～至到]+\\s*(?:${DATE}${WEEK}\\s*)?${TIME})?`);
export function parseRange(s: string, now = Date.now()): { start: number; end: number } | null {
  const m = String(s || '').match(RANGE);
  if (!m) return null;
  const y = m[1] ? +m[1] : new Date(now).getFullYear();
  const a = new Date(y, +m[2] - 1, +m[3], +m[4], +m[5], 0, 0);
  if (isNaN(a.getTime()) || a.getMonth() !== +m[2] - 1 || +m[4] > 23 || +m[5] > 59) return null;
  let b = new Date(a.getTime() + 3600e3);
  if (m[9] != null) {
    b = m[7] ? new Date(m[6] ? +m[6] : y, +m[7] - 1, +m[8], +m[9], +m[10], 0, 0) : new Date(y, +m[2] - 1, +m[3], +m[9], +m[10], 0, 0);
    if (isNaN(b.getTime())) b = new Date(a.getTime() + 3600e3);
    if (b.getTime() <= a.getTime()) b = new Date(b.getTime() + 86400e3); // 23:00 - 01:00：跨到第二天
  }
  return { start: a.getTime(), end: b.getTime() };
}
const p2 = (n: number) => String(n).padStart(2, '0');
export function rangeText(start: number, end: number) {
  const a = new Date(start), b = new Date(end);
  const day = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, tm = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return `${day(a)} ${tm(a)} - ${day(a) === day(b) ? '' : day(b) + ' '}${tm(b)}`;
}

function meetingOf(t: string, now: number): Meeting | null {
  const title = (t.match(/^[ \t]*(?:日程|会议主题|主题|会议名称)[ \t]*[:：][ \t]*(.+)$/m) || [])[1];
  const when = (t.match(/^[ \t]*(?:会议时间|时间|日程时间)[ \t]*[:：][ \t]*(.+)$/m) || [])[1];
  if (!title || !when) return null;
  const r = parseRange(when, now);
  if (!r) return null;
  const org = (t.match(/^[ \t]*(?:组织人|组织者|发起人|主持人)[ \t]*[:：][ \t]*(.+)$/m) || t.match(/^[ \t]*(\S{1,20}?)[ \t]*邀请(?:您|你)参加/m) || [])[1];
  const eventId = (t.match(/日程\s*ID[ \t]*[:：][ \t]*(\S+)/i) || [])[1];
  return { title: title.trim().slice(0, 120), start: r.start, end: r.end, ...(org ? { organizer: org.trim().slice(0, 40) } : {}), ...(eventId ? { eventId: eventId.slice(0, 120) } : {}) };
}
// 钉钉"AI 听记"的通知：第一行标题，接着时长（00:07:17）、发起人，后面是十几种语言的"前往 AI 听记"和几条链接
function minutesOf(lines: string[], links: Link[]): Minutes | null {
  const detail = links.find((l) => l.k === 'minutes');
  if (!detail) return null;
  const all = unfold(links.filter((l) => l.k === 'minutes').map((l) => l.url).join(' '));
  const id = (all.match(/minutesId=([\w%.~-]{6,120})/) || all.match(/\/minutes\/(\w{6,60})/) || [])[1];
  const rows = lines.map((s) => s.trim()).filter(Boolean);
  const di = rows.findIndex((s) => /^\d{1,3}:\d{2}:\d{2}$/.test(s));
  const title = rows[0] || '';
  const who = di >= 0 && rows[di + 1] && rows[di + 1].length <= 20 && !/听记|AI|[:：]/.test(rows[di + 1]) ? rows[di + 1] : '';
  return { title: title.slice(0, 120), ...(di >= 0 ? { duration: rows[di] } : {}), ...(who ? { organizer: who } : {}), ...(id ? { id } : {}) };
}

export function tidy(raw: string, now = Date.now()): Tidy {
  const src = String(raw || '');
  const found: Array<Link & { rank: number }> = [];
  const take = (url: string, label?: string) => {
    const u = url.replace(/[)\].,;!?]+$/, '');
    if (found.some((x) => x.url === u)) return;
    const l = linkOf(u);
    // 发消息的人自己给链接起了名字（[报价单](https://…)）：普通链接用他的名字
    if (label && (l.k === 'link' || l.k === 'doc' || l.k === 'dingtalk' || l.k === 'feishu')) { l.label = label; l.k = 'named'; delete l.host; }
    found.push(l);
  };
  let t = src;
  // 0. 钉钉有的卡片推过来是一整行 JSON（[{"text":{"items":[{"data":{"text":"…"}}…]）：只留里面给人看的字，链接照样拿出来
  t = t.split('\n').map((line) => {
    const s = line.trim();
    if (s.length < 60 || !/^[\[{]\s*["{\[]/.test(s)) return line;
    let j: any; try { j = JSON.parse(s); } catch (_) { return line; }
    const parts: string[] = [];
    const walk = (v: any, key: string) => {
      if (typeof v === 'string') { if (new RegExp('^' + SCHEME, 'i').test(v)) take(v); else if (key === 'text' || key === 'title' || key === 'content') parts.push(v); return; }
      if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
      if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], k);
    };
    walk(j, '');
    return parts.length ? parts.join('') : line;
  }).join('\n');
  const forMeeting = t;
  // 1. [文字](链接)、![图](链接)
  t = t.replace(MD_LINK, (_x, bang: string, label: string, url: string) => {
    const name = label.trim();
    const isUrl = !name || new RegExp('^' + SCHEME, 'i').test(name) || name === url;
    if (bang) { if (!/img\.alicdn\.com|\.(?:png|jpe?g|gif|webp)(?:[?#]|$)/i.test(url)) take(url); return ''; }
    take(url, isUrl ? undefined : name.slice(0, 16));
    return isUrl ? '' : name;
  });
  // 2. 内部编号：mediaId / fileId / 日程ID，和"如需下载使用 dws … 命令下载"那句
  t = t.replace(/\[([^\]\s]{1,6}?)(?:消息)?\]\(mediaId=[^)\s]*\)/g, '[$1]')
    .replace(/[（(]\s*mediaId=[^)）\s]*\s*[)）]/g, '')
    .replace(/[（(]?注意[:：][^\n]*?dws[^\n]*?下载[^\n）)]*[)）]?/g, '')
    .replace(/[ \t]*fileId[:：][ \t]*[\w-]{6,80}/g, '')
    .replace(/^[ \t]*日程\s*ID[ \t]*[:：][^\n]*$/gim, '');
  // 3. 直接写在正文里的链接：短的普通网址留着（也给一个按钮），长的和钉钉 / 飞书自己的只留按钮
  t = t.replace(BARE, (u0: string) => {
    const u = u0.replace(/[)\].,;!?]+$/, ''), tail = u0.slice(u.length);
    take(u);
    return (/^https?:/i.test(u) && u.length <= SHORT ? u : '\u0001') + tail;
  });
  // 拿走链接后只剩"入会："这样的空标签的行、只剩括号的行，整行不要；句子中间的换成"[链接]"
  let lines = t.split('\n').map((line) => {
    if (!line.includes('\u0001')) return line;
    const rest = line.replace(/\u0001/g, '').replace(/[\[\]()（）]/g, '').trim();
    if (!rest || /^[^\s:：]{1,10}[ \t]*[:：]$/.test(rest)) return null;
    return line.replace(/[ \t]*\u0001[ \t]*$/, '').replace(/\u0001/g, '[链接]');
  }).filter((x) => x != null) as string[];
  lines = lines.map((s) => s.replace(/\[\s*\]\(\s*\)/g, '').replace(/[ \t]+$/, '')).filter((s) => !/^[\s\[\]()]+$/.test(s) || !s.trim() );
  // 卡片类消息（带链接的）同一行常常用十几种语言各写一遍：一模一样的行只留第一行
  if (found.length) { const seen = new Set<string>(); lines = lines.filter((s) => { const k = s.trim(); if (!k) return true; if (seen.has(k)) return false; seen.add(k); return true; }); }

  // 同一个用处的按钮只留一个（听记通知里同一场会有四条链接），最多 4 个
  found.sort((a, b) => a.rank - b.rank);
  const links: Link[] = [];
  for (const l of found) {
    if (l.k !== 'link' && l.k !== 'named' && l.k !== 'doc' && links.some((x) => x.label === l.label)) continue;
    if (links.length >= 4) break;
    links.push({ label: l.label, url: l.url, k: l.k, ...(l.host ? { host: l.host } : {}) });
  }

  const out: Tidy = { text: '', links, shape: 'plain' };
  const meeting = meetingOf(forMeeting, now);
  const minutes = !meeting && (/听记|妙记|会议纪要|AI\s*Minutes/i.test(src) || links.some((l) => l.k === 'minutes' && /detail|\/minutes\//i.test(unfold(l.url)))) ? minutesOf(lines, links) : null;
  if (meeting) {
    out.shape = 'meeting'; out.meeting = meeting;
    out.links = links.filter((l) => l.k === 'join' || l.k === 'calendar').concat(links.filter((l) => l.k !== 'join' && l.k !== 'calendar')).slice(0, 3);
    out.text = `[日程] ${meeting.title}（${rangeText(meeting.start, meeting.end)}）`;
  } else if (minutes) {
    out.shape = 'minutes'; out.minutes = minutes;
    out.links = links.filter((l) => l.k === 'minutes').slice(0, 1);
    out.text = `[AI 听记] ${minutes.title}${minutes.duration ? `（${minutes.duration}${minutes.organizer ? '，' + minutes.organizer : ''}）` : ''}`;
  } else {
    if (links.some((l) => l.k === 'approve')) out.shape = 'approval';
    out.text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() || (links.length ? '[链接]' : '');
  }
  return out;
}
