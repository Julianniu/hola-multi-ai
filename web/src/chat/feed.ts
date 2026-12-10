// 聊天记录：每条消息怎么画、流式更新时怎么就地换掉（从老页面 app.js 搬来，画出来的网页结构完全一样）。
// React 只摆出 #feed 这个空盒子，里面由这里自己管：消息更新得很频繁（边写边显示、过程步骤），整条换掉最稳
import { beforeSwap } from '../glass/look.ts';
import { S } from '../store.ts';
import { post, TOKEN, type Json } from '../api.ts';
import { C, bump } from './cstore.ts';
import { tz, translateIn } from './i18n.ts';
import { ibLinksHTML, ibCardHTML, msgLinksHTML } from './inboxCards.ts';
import {
  $, esc, EN, colorOf, nameOf, member, mainId, mainName, isMain, stillImg, avStillHTML, LOGO, fmtTime, timeOf, dur, size, fileUrl,
  usageLine, md, enabledMembers, orbHTML, groupWho, markSeen, toast, assistName,
} from './util.ts';

const nodes = new Map<string, HTMLElement>();
// 引用的小图标（回复箭头）
const QICO = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h9a7 7 0 0 1 7 7v3"/></svg>';
export const showProc = () => !!S().settings.showProcess;

const KIND: Record<string, string> = { think: '思考', tool: '动作', result: '结果', log: '日志', error: '出错', say: '说' };
// 平时不给老板看后台过程，用工地黑话包装一下；设置里打开"显示后台过程"才显示原始步骤
const FUN: Record<string, Record<string, string[]>> = {
  zh: { think: ['琢磨中', '抓耳挠腮中', '盯着天花板想事中', '灵光一闪中'], read: ['翻资料中', '埋头看文件中', '戴上老花镜中'], web: ['上网冲浪中', '出门打听消息中'],
    write: ['搬砖中', '码字中', '砌墙中'], build: ['打螺丝中', '抡锤子中', '拧扳手中', '焊接中'], stuck: ['被卡住了，换个姿势再来', '撞墙了，揉揉头继续'],
    reply: ['组织语言中', '打草稿中'], idle: ['摸鱼中（其实在等结果）', '去厕所了，马上回来', '泡杯茶先', '伸个懒腰'] },
  en: { think: ['Pondering', 'Scratching head', 'Staring at the ceiling', 'Lightbulb moment'], read: ['Digging through files', 'Reading the fine print', 'Putting on reading glasses'], web: ['Surfing the web', 'Asking around'],
    write: ['Hauling bricks', 'Typing away', 'Laying bricks'], build: ['Tightening screws', 'Swinging the hammer', 'Turning the wrench', 'Welding'], stuck: ['Hit a snag, trying another way', 'Bumped into a wall, carrying on'],
    reply: ['Finding the words', 'Drafting'], idle: ['Slacking off (actually waiting)', 'Bathroom break, back soon', 'Making a cup of tea', 'Stretching'] },
};
function stepCat(it: Json) {
  if (it.k === 'think') return 'think';
  if (it.k === 'error') return 'stuck';
  const x = it.t || '';
  if (/^(读取|查找文件|搜索内容)/.test(x)) return 'read';
  if (/^(联网搜索|打开网页|浏览网页)/.test(x)) return 'web';
  if (/^(写入|修改|记入)/.test(x)) return 'write';
  return 'build';
}
export function funLabel(m: Json) {
  const L = FUN[EN() ? 'en' : 'zh'];
  const steps = (m.process || []).filter((x: Json) => x.k === 'think' || x.k === 'tool' || x.k === 'error');
  const lastTs = Math.max(m.startedAt || 0, ...(m.process || []).map((x: Json) => x.ts || 0));
  const idle = Date.now() - (lastTs || Date.now());
  const cat = !steps.length ? (m.text ? 'reply' : 'think') : idle > 45000 ? (m.text ? 'reply' : 'idle') : stepCat(steps[steps.length - 1]);
  const pool = L[cat]; const i = cat === 'idle' ? Math.floor(idle / 20000) : steps.length;
  return pool[i % pool.length];
}
function friendlyErr(text: string) { return String(text || '').replace(/\n\n(错误信息：|Error:)\n[\s\S]*?(?=\n\n(常见原因|Common causes)|$)/, ''); }
function stepHTML(it: Json) { return `<div class="step ${it.k}"><span class="k">${KIND[it.k] || ''}</span><span data-raw>${esc(it.t)}</span></div>`; }

// 附件和队友做的文件：图片、视频是一排缩略图；其他文件是小卡片（类型色块 + 名字 + 大小）
const FT: [RegExp, string][] = [[/^pdf$/, 'pdf'], [/^pptx?$|^key$/, 'ppt'], [/^docx?$|^rtf$|^pages$/, 'doc'], [/^xlsx?$|^csv$|^tsv$|^numbers$/, 'xls'], [/^(zip|rar|7z|tar|gz)$/, 'zip'], [/^(md|txt|json|log)$/, 'txt']];
export function fileKind(f: Json) {
  const ext = ((f.name.match(/\.([A-Za-z0-9]{1,8})$/) || [, ''])[1] as string).toLowerCase();
  const k = f.video ? 'vid' : f.audio ? 'aud' : (FT.find((x) => x[0].test(ext)) || [, 'etc'])[1];
  return { ext, k, label: (ext || 'FILE').slice(0, 4).toUpperCase() };
}
export function filesHTML(list: Json[], boss: boolean, conv?: string) {
  if (!list || !list.length) return '';
  const icon = (n: string) => `<svg class="i"><use href="#i-${n}"/></svg>`;
  const cvOf = (f: Json) => f.conv || conv || C().cur;
  const acts = (f: Json) => `<span class="aa"><a href="${fileUrl(f.path, true, cvOf(f))}" title="下载">${icon('down')}</a><button data-reveal="${esc(f.path)}" data-infolder="1" data-pconv="${cvOf(f)}" title="在文件夹中显示">${icon('folder')}</button></span>`;
  const tiles = list.filter((f) => f.image || f.video), cards = list.filter((f) => !f.image && !f.video);
  const tile = (f: Json) => f.image
    ? `<div class="tile"><a class="tm" href="${fileUrl(f.path, false, cvOf(f))}" data-img="${fileUrl(f.path, false, cvOf(f))}" data-rel="${esc(f.path)}" data-pconv="${cvOf(f)}" title="${esc(f.name)}"><img src="${fileUrl(f.path, false, cvOf(f))}" alt="${esc(f.name)}" loading="lazy"></a>${acts(f)}</div>`
    : `<div class="tile vid"><button class="tm" data-preview="${esc(f.path)}" data-pconv="${cvOf(f)}" title="${esc(f.name)}"><video muted preload="metadata" src="${fileUrl(f.path, false, cvOf(f))}#t=0.1"></video><span class="play"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span><small>${size(f.size || 0)}</small></button>${acts(f)}</div>`;
  const card = (f: Json) => {
    const t = fileKind(f), pv = f.preview || f.audio;
    return `<div class="att"><button class="am" data-pconv="${cvOf(f)}" ${pv ? `data-preview="${esc(f.path)}" title="预览"` : `data-reveal="${esc(f.path)}" title="打开"`}><span class="ft ${t.k}" aria-hidden="true"><svg class="i" viewBox="0 0 24 24"><path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5L14 3.5Z"/><path d="M14 3.5v5h5"/></svg></span><span class="an"><b data-raw>${esc(f.name)}</b><small data-raw>${esc(t.ext ? t.ext.toUpperCase() + ' · ' : '')}${size(f.size || 0)}</small></span></button>${acts(f)}</div>`;
  };
  return `<div class="files${boss ? ' mine' : ''}">${tiles.length ? `<div class="tiles">${tiles.map(tile).join('')}</div>` : ''}${cards.length ? `<div class="cards">${cards.map(card).join('')}</div>` : ''}</div>`;
}
// 讨论没谈拢时，结论下面列出方案让老板拍板
function decideHTML(m: Json) {
  if (!m.awaitDecision) return '';
  const open = !m.decided, opts = m.options || [];
  const head = open ? `<div class="decide-h">请你拍板</div>` : m.decided === 'other' ? '' : `<div class="decide-h done">${m.decided === 'custom' ? '你已拍板，队友按你的话执行' : '你已拍板，队友按这个方案执行'}</div>`;
  const list = opts.map((o: Json) => `<button class="opt${m.decided === o.key ? ' on' : ''}" ${open ? `data-decide="${m.id}" data-key="${esc(o.key)}"` : 'disabled'}><b>${esc(o.key)}</b><span data-raw>${esc(o.text)}</span></button>`).join('');
  const hint = '';
  return `<div class="decide${open ? ' open' : ''}">${head}${list}${hint}</div>`;
}
// 开工确认卡：主脑 / 团队结论要派活时，先列出分工，老板点"开工"才动（之后全自动）
// 主脑回复里设好的提醒（【提醒】那一行收起来变成这张卡），可以取消；到点后标"已提醒"，重复的显示下一次
const REPEAT: Record<string, string> = { daily: '每天', weekdays: '每个工作日', weekly: '每周', monthly: '每月' };
function remAt(at: number) {
  const d = new Date(at), now = new Date(), tm = new Date(now.getTime() + 864e5);
  const day = d.toDateString() === now.toDateString() ? '今天' : d.toDateString() === tm.toDateString() ? '明天' : (EN() ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : (d.getMonth() + 1) + '月' + d.getDate() + '日');
  return `<span>${day}</span> ${fmtTime(at)}`;
}
function remindHTML(m: Json) {
  const bell = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 7h18s-3 0-3-7"/><path d="M10.3 19a2 2 0 0 0 3.4 0"/></svg>';
  return (m.reminders || []).map((r: Json) => {
    const off = r.cancelled || r.done;
    return `<div class="remcard${off ? ' off' : ''}"><span class="rmi" aria-hidden="true">${bell}</span><span class="rmt"><b><span>${remAt(r.at)}</span> · <span data-raw>${esc(r.text)}</span></b></span>${off ? '' : `<button type="button" class="btn ghost small" data-remcancel="${esc(r.id)}" aria-label="取消">×</button>`}</div>`;
  }).join('');
}
// 5.1 钉钉 / 飞书里找老板的消息：Hola 整理后一条一行，等你批的带草稿和按钮（发送 / 不用回）。
// 5.7.4 草稿就在框里直接改（老板 2026-11-16："为啥不能直接在卡片的框里直接改回答呢，多一个改一下的按钮真的是多此一举"），
// 点"发送"发的就是框里现在的字；改完没发，点到别处时也先记下来（inbox/act draft）
const IB_ST: Record<string, string> = { fyi: '知会', draft: '等你批', replied: '已回', assigned: '已交办', skipped: '不用回', failed: '没发出去', sorting: '整理中', new: '新消息' };
function inboxHTML(m: Json) {
  if (!(m.inbox || []).length) return '';
  const rows = m.inbox.map((x: Json) => {
    const src = x.src === 'feishu' ? '飞书' : '钉钉';
    const where = x.kind === 'ding' ? 'DING' : x.kind === 'dm' ? '私聊' : '';
    const open = x.status === 'draft' || x.status === 'failed';
    const edRows = String(x.draft || '').split('\n').reduce((n: number, l: string) => n + Math.max(1, Math.ceil(l.length / 34)), 0);
    const reply = open ? `<textarea class="ibdraft ibed" rows="${Math.max(1, edRows)}" data-ibbody="${esc(x.id)}" aria-label="回复内容，可以直接改" title="可以直接改" data-raw>${esc(x.draft)}</textarea>${x.status === 'failed' && x.note ? `<div class="ibnote" data-raw>${esc(x.note)}</div>` : ''}<div class="ibbtns"><button type="button" class="btn pri small" data-ibsend="${esc(x.id)}">发送</button><div class="m2-swipe" data-ibswipe="${esc(x.id)}"><span class="sh" aria-hidden="true"><span>滑到头发送</span><i style="--n:0"></i><i style="--n:1"></i><i style="--n:2"></i></span><button type="button" class="sk" title="滑到头发送" aria-label="滑到头发送"><svg class="go" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12m-4-4 4 4-4 4"/></svg><svg class="dn" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg></button></div><button type="button" class="btn small" data-ibskip="${esc(x.id)}">不用回</button></div>`
      : x.status === 'replied' ? `<div class="ibsent"><span>${x.auto ? '已自动回' : '已回'}</span>：<span data-raw>${esc(x.sent)}</span></div>`
      : x.note ? `<div class="ibnote" data-raw>${esc(x.note)}</div>` : '';
    // 钉钉图片 / 文件：下载进主脑对话的"附件"后直接显示（lib/im/inbox.ts fetchMedia）；只有"[图片]"两个字时不再重复写
    const media = x.file ? filesHTML([x.file], false) : x.media ? `<div class="ibnote">${x.media === 'loading' ? '正在下载…' : '没下载下来'}</div>` : '';
    // 文件消息的正文就是"[文件] 文件名"：文件下载好了，下面的文件块已经写着名字，不再重复一行
    const textOnly = ((x.file || x.media) && /^\[[^\]]{1,6}\]$/.test(String(x.text || '').trim())) || (x.file && /^\[文件\][^\n]*$/.test(String(x.text || '').trim()));
    return `<div class="ibrow s-${x.status}${x.urgent ? ' urgent' : ''}" data-ibn="${Number(x.n)}"><div class="ibhead"><b>#${x.n}</b><span class="ibsrc"><img class="via-inl" src="/apps/${x.src === 'feishu' ? 'feishu' : 'dingtalk'}.png" alt="" aria-hidden="true"><span>${src}</span>${where ? ' · <span>' + where + '</span>' : ''}</span><span class="ibwho" data-raw>${esc(x.fromName || '')}${x.kind === 'at' && x.chat ? ' · ' + esc(x.chat) : ''}</span><span class="ibst"><span>${IB_ST[x.status] || ''}</span></span><button type="button" class="ibq" data-ibq="${Number(x.n)}" title="引用" aria-label="引用">${QICO}</button></div>${ibCardHTML(x) || (textOnly ? '' : `<div class="ibtext" data-raw>${esc(x.text)}</div>`)}${media}${ibLinksHTML(x, !open)}${reply}</div>`;
  }).join('');
  return `<div class="ibox">${rows}</div>`;
}
// 5.1.3 卡片式交互：队友回复里的【卡片】（待处理 / 草稿 / 事情 / 办事），按钮直接点（lib/im/cards.ts）
const HC_KIND: Record<string, [string, string]> = { reply: ['起草回复', '看原文'], doc: ['读给我听', '打开文档'], image: ['看图片', '让 Hola 说说'], audio: ['听一下', '转成文字'], video: ['看视频', '让 Hola 说说'], file: ['看文件', '让 Hola 说说'] };
const HC_DONE: Record<string, string> = { skip: '不用回', drafting: '草稿在下面', asked: '交给 Hola 了', replied: '已回复' };
function cardsHTML(m: Json) {
  const cs = m.cards || [];
  if (!cs.length) return '';
  const at = (i: number, extra = '') => `data-hcmsg="${esc(m.id)}" data-hccard="${i}"${extra}`;
  return cs.map((c: Json, i: number) => {
    if (c.type === 'todo') {
      const left = c.items.filter((x: Json) => !x.status || x.status === 'drafting').length;
      const rows = c.items.map((x: Json, j: number) => {
        const [a1, a2] = HC_KIND[x.kind] || HC_KIND.reply;
        const btns = x.status ? `<span class="hc-chip ${x.status === 'skip' ? 'muted' : x.status === 'drafting' ? 'warn' : 'ok'}">${HC_DONE[x.status] || '已处理'}</span>${x.status === 'skip' ? `<button type="button" class="btn ghost small" ${at(i, ` data-hcitem="${j}" data-hcact="undo"`)}>撤销</button>` : ''}`
          : `<button type="button" class="btn pri small" ${at(i, ` data-hcitem="${j}" data-hcact="reply"`)}>${a1}</button><button type="button" class="btn small" ${at(i, ` data-hcitem="${j}" data-hcact="look"`)}>${a2}</button><button type="button" class="btn ghost small" ${at(i, ` data-hcitem="${j}" data-hcact="skip"`)}>不用回</button>`;
        return `<div class="hc-row${x.status && x.status !== 'drafting' ? ' off' : ''}"><span class="hc-ava" aria-hidden="true" data-raw>${esc(String(x.who || '?').slice(0, 1))}</span><div class="hc-main"><div class="hc-meta"><b data-raw>${esc(x.who)}</b>${x.where ? `<span data-raw>${esc(x.where)}</span>` : ''}${x.when ? `<span data-raw>· ${esc(x.when)}</span>` : ''}${x.hot ? '<span class="hc-chip warn">要紧</span>' : ''}</div><div class="hc-text" data-raw>${esc(x.text)}</div></div><div class="hc-btns">${btns}</div></div>`;
      }).join('');
      const u = c.unsure;
      const unsure = u ? `<div class="hc-foot"><span class="hc-ftext"><span>拿不准</span>：<span data-raw>${esc(u.text)}</span></span>${u.status ? `<span class="hc-chip muted">${u.status === 'yes' ? '算回过了' : '加进待处理了'}</span>` : `<button type="button" class="btn small" ${at(i, ' data-hcact="unsure-yes"')}>算回过了</button><button type="button" class="btn small" ${at(i, ' data-hcact="unsure-no"')}>还没回</button>`}</div>` : '';
      return `<div class="hcard"><div class="hc-head"><b data-raw>${esc(c.title)}</b><span class="hc-chip ${left ? 'warn' : 'ok'}">${left ? '还有 ' + left + ' 条' : '都处理完了'}</span></div>${rows}${unsure}</div>`;
    }
    if (c.type === 'draft') {
      const open = c.status === 'open' || c.status === 'failed';
      const by = c.via === 'feishu' ? `<span class="hc-chip muted"><img class="via-inl" src="/apps/feishu.png" alt="" aria-hidden="true">在飞书里确认</span>` : c.feishuMsg && (c.status === 'open' || c.status === 'failed') ? `<span class="hc-chip muted"><img class="via-inl" src="/apps/feishu.png" alt="" aria-hidden="true">飞书里也能点发送</span>` : '';
      const st = (c.status === 'sending' ? '<span class="hc-chip warn">正在发…</span>' : c.status === 'sent' ? `<span class="hc-chip ok">已发送 · ${fmtTime(c.sentAt || Date.now())}</span>` : c.status === 'discarded' ? '<span class="hc-chip muted">已丢弃</span>' : c.status === 'redo' ? '<span class="hc-chip muted">在换说法</span>' : c.status === 'copied' ? '<span class="hc-chip muted">已复制</span>' : c.status === 'failed' ? '<span class="hc-chip bad">没发出去</span>' : '<span class="hc-chip warn">需要你确认</span>') + by;
      const canSend = !!c.target && (c.channel === 'dingtalk' || c.channel === 'feishu' || c.channel === 'mail');
      const meta = c.channel === 'mail'
        ? `<div class="hc-kv"><span>收件人</span><span data-raw>${esc((c.target && c.target.mail) || '（没写）')}</span><span>主题</span><span data-raw>${esc(String(c.to || '').replace(/^\s*主题\s*[:：]\s*/, '') || '（没写）')}</span><span>发件</span><span data-raw>${esc(c.from || '你绑的邮箱')}</span></div>`
        : `<div class="hc-kv"><span>发到</span><span data-raw>${esc(c.to || '（没写）')}</span><span>身份</span><span>你本人的账号</span></div>`;
      // 行数按全文算好（老的内核不认 field-sizing 时也能整封看到）
      const rows = String(c.text || '').split('\n').reduce((n: number, l: string) => n + Math.max(1, Math.ceil(l.length / 60)), 0) + 1;
      const body = open ? `<textarea class="hc-ed" rows="${Math.max(4, rows)}" data-hcbody="${esc(m.id)}:${i}" aria-label="消息内容" data-raw>${esc(c.text)}</textarea>${c.status === 'failed' && c.error ? `<div class="hc-err" data-raw>${esc(c.error)}</div>` : ''}<div class="hc-actrow">${canSend ? `<button type="button" class="btn pri small" ${at(i, ' data-hcsend="1"')}>发送</button>` : `<button type="button" class="btn pri small" title="这条 Hola 不能替你发，复制了自己发" ${at(i, ' data-hccopy="1"')}>复制内容</button>`}<button type="button" class="btn small" ${at(i, ' data-hcact="redo"')}>换个说法</button><button type="button" class="btn ghost small" ${at(i, ' data-hcact="discard"')}>丢弃</button><span class="hc-sp"></span></div>`
        : `<div class="hc-sent" data-raw>${esc(c.text)}</div>`;
      return `<div class="hcard" data-qcard="${i}"><div class="hc-head"><b data-raw>${esc(c.channelName || '消息')}</b>${st}</div><div class="hc-pad">${meta}${body}</div></div>`;
    }
    if (c.type === 'task') {
      const facts = c.facts || [], shown = facts.slice(0, 3), more = facts.slice(3);
      const kv = (a: string[][]) => a.map((f) => `<span data-raw>${esc(f[0])}</span><span data-raw>${esc(f[1])}</span>`).join('');
      const steps = (c.steps || []).map((s: Json, j: number) => `<div class="hc-step${s.status === 'done' ? ' done' : s.status === 'deferred' ? ' deferred' : ''}"><span class="hc-box" aria-hidden="true">${s.status === 'done' ? '✓' : ''}</span><span class="hc-st" data-raw>${esc(s.text)}</span>${s.status === 'asked' ? '<span class="hc-chip ok">交给 Hola 了</span>' : s.status === 'done' ? '<span class="hc-chip ok">完成</span>' : s.status === 'deferred' ? `<span class="hc-sbtns"><span class="hc-chip muted">已搁置</span><button type="button" class="btn ghost small" ${at(i, ` data-hcitem="${j}" data-hcact="undo"`)}>撤销</button></span>` : `<span class="hc-sbtns"><button type="button" class="btn pri small" ${at(i, ` data-hcitem="${j}" data-hcact="step"`)} data-raw>${esc(s.label)}</button><button type="button" class="btn small" ${at(i, ` data-hcitem="${j}" data-hcact="revise" data-hctitle="${esc(c.title || '')}" data-hcstep="${esc(s.text || '')}"`)}>修改方案</button><button type="button" class="btn ghost small" ${at(i, ` data-hcitem="${j}" data-hcact="defer"`)}>搁置</button></span>`}</div>`).join('');
      return `<div class="hcard"><div class="hc-pad"><div class="hc-tag"><span class="hc-chip blue">事情</span>${c.from ? `<small data-raw>${esc(c.from)}</small>` : ''}</div><div class="hc-title" data-raw>${esc(c.title)}</div>${shown.length ? `<div class="hc-kv">${kv(shown)}</div>` : ''}${more.length ? `<details class="hc-more"><summary>展开全部要点（还有 ${more.length} 项）</summary><div class="hc-kv">${kv(more)}</div></details>` : ''}</div>${steps ? `<div class="hc-steps"><small>下一步</small>${steps}</div>` : ''}</div>`;
    }
    if (c.type === 'action') {
      const st = c.status === 'done' ? `<span class="hc-chip ok">已完成</span>` : c.status === 'started' ? '<span class="hc-chip warn">在设置里完成授权</span>' : c.status === 'error' ? '<span class="hc-chip bad">没完成</span>' : '';
      const btn = c.status === 'done' ? '' : `<button type="button" class="btn ${c.status ? '' : 'pri '}small" ${at(i, ` data-hcact="go" data-hcgo="${esc(c.action)}"`)} data-raw>${esc(c.status === 'started' ? '去看看' : c.status === 'error' ? '再试一次' : c.label || '去办')}</button>`;
      return `<div class="hcard hc-actcard"><span class="hc-ico" aria-hidden="true">${c.status === 'done' ? '✓' : '!'}</span><div class="hc-main"><b data-raw>${esc(c.title)}</b><small data-raw>${esc(c.status === 'done' && c.done ? c.done : c.status === 'error' && c.error ? c.error : c.sub || '')}</small></div>${st}${btn}</div>`;
    }
    return '';
  }).join('');
}
// 5.1.4 回复里建的定时任务 / 监控（【定时】【监控】）：点"开启"才开始，之后在"动态"里管
function routineHTML(m: Json) {
  return (m.routineCards || []).map((r: Json) => {
    const st = r.status === 'on' ? `<span class="hc-chip ok">已开启${r.next ? ' · 下次 ' + fmtTime(r.next) : ''}</span>` : r.status === 'off' ? '<span class="hc-chip muted">停着</span>' : r.status === 'ended' ? '<span class="hc-chip muted">已到期</span>' : r.status === 'dropped' ? '<span class="hc-chip muted">没开启</span>' : '<span class="hc-chip warn">等你开启</span>';
    const btns = r.status === 'proposed' ? `<button type="button" class="btn pri small" data-rtid="${esc(r.id)}" data-rtact="on">开启</button><button type="button" class="btn small" data-rtid="${esc(r.id)}" data-rtact="off">不要</button>` : r.status === 'on' ? `<button type="button" class="btn ghost small" data-rtid="${esc(r.id)}" data-rtact="off">停用</button>` : '';
    const what = r.kind === 'watch' ? `<code class="rtcmd" data-raw>${esc(r.what)}</code>` : `<div class="hc-text" data-raw>${esc(r.what)}</div>`;
    return `<div class="hcard"><div class="hc-head"><b data-raw>${esc(r.name)}</b><span class="hc-chip blue">${r.kind === 'watch' ? '监控' : '定时'}</span>${st}</div><div class="hc-pad"><div class="hc-kv"><span>时间</span><span data-raw>${esc(r.when)}</span>${r.until ? `<span>截止</span><span>${new Date(r.until).getMonth() + 1}/${new Date(r.until).getDate()}</span>` : ''}<span>${r.kind === 'watch' ? '命令' : '到点做'}</span><span>${what}</span></div><div class="hc-actrow">${btns}<span class="hc-sp"></span></div></div></div>`;
  }).join('');
}
// 5.1 主脑私聊里：开了一块画布 / 画布那边出好的图（点一下去创作模式接着改）
function canvasHTML(m: Json) {
  const ref = m.canvasRef, cr = m.createRef;
  if (!ref && !cr) return '';
  const id = (ref && ref.canvas) || cr.canvas;
  const imgs = cr && (cr.files || []).length ? `<div class="cvres n${Math.min(4, cr.files.length)}">${cr.files.map((f: string) => /\.(mp4|webm|mov)$/i.test(f) ? '' : `<img src="/api/create/file?canvas=${encodeURIComponent(id)}&path=${encodeURIComponent(f)}&t=${encodeURIComponent(TOKEN)}" alt="">`).join('')}</div>` : '';
  const title = ref ? ref.title : '';
  return imgs + `<div class="nmcard"><span class="nmt"><b><span>${cr ? '画布里看' : '已开画布'}</span>${title ? ` <span data-raw>${esc(title)}</span>` : ''}</b><small>${ref && !cr ? '<span>Hola 在那边写提示词、出图，你可以过去接着改</span>' : '<span>在画布上继续改、换模型、出视频</span>'}</small></span><button type="button" class="btn pri small" data-opencanvas="${esc(id)}">去画布</button></div>`;
}
// 5.3.0 主脑回复里的【装技能】链接：Hola 下载、装进技能库，这里一条链接一张小卡片
function skillLinksHTML(m: Json) {
  return (m.skillLinks || []).map((x: Json) => {
    const done = x.status === 'done', bad = x.status === 'failed';
    const title = done ? '已装进技能库' : bad ? '技能没装上' : '正在装技能…';
    const sub = done ? (x.names || []).join('、') + (x.from ? ' · ' + x.from : '') + (x.more ? (EN() ? ` (+${x.more} more not installed; pick them in Skills → Import)` : `（还有 ${x.more} 个没装，到 技能库 → 导入 里粘贴链接选着装）`) : '') : bad ? (x.error || '') : x.url;
    return `<div class="hcard hc-actcard skl${done ? ' ok' : bad ? ' bad' : ''}"><span class="hc-ico" aria-hidden="true">${done ? '✓' : bad ? '!' : '…'}</span><div class="hc-main"><b>${title}</b><small data-raw>${esc(sub)}</small></div>${done ? '<button type="button" class="btn small" data-openskills>打开技能库</button>' : ''}</div>`;
  }).join('');
}
// 5.6 主脑回复里的【交接】：记忆共享给了谁、放过去哪些文件，一条一张小卡片
function handoversHTML(m: Json) {
  return (m.handovers || []).map((x: Json) => {
    const done = x.status === 'done';
    const kind = x.kind === 'dm' ? (EN() ? 'teammate' : '队友') : x.kind === 'group' ? (EN() ? 'group' : '群') : (EN() ? 'chat' : '对话');
    const title = done ? (EN() ? 'Handed over to ' : '已交接给') : (EN() ? 'Not handed over' : '没交接成');
    const files = x.files || [];
    const sub = done ? (EN() ? `Memory shared with this ${kind}` : `记忆已共享给这个${kind}`) + (files.length ? (EN() ? ` · ${files.length} file(s): ` : ` · 放过去 ${files.length} 个文件：`) + files.join('、') : (x.keywords || []).length ? (EN() ? ' · no matching file' : ' · 没找到对得上的文件') : '') : (x.error || '');
    const go = !done ? '' : x.kind === 'dm' && x.peer ? `<button type="button" class="btn small" data-gomate="${esc(x.peer)}">${EN() ? 'Open' : '去看看'}</button>` : `<button type="button" class="btn small" data-hoconv="${esc(x.conv)}">${EN() ? 'Open' : '去看看'}</button>`;
    return `<div class="hcard hc-actcard hov${done ? ' ok' : ' bad'}" data-raw><span class="hc-ico" aria-hidden="true">${done ? '✓' : '!'}</span><div class="hc-main"><b>${title}${done ? ' ' + esc(x.target) : ''}</b><small>${esc(sub)}</small></div>${go}</div>`;
  }).join('');
}
function planHTML(m: Json) {
  const p = m.plan; if (!p) return '';
  const open = p.status === 'proposed';
  const head = open ? '分工方案，等你开工' : ({ approved: '已开工', cancelled: '没有开工', changed: '你提了修改意见，正在调整', dropped: '方案没用上' } as any)[p.status] || '';
  const steps = (p.steps || []).map((s: Json) => `<div class="pstep" style="--mc:${colorOf(s.member)}"><i></i><b>${esc(nameOf(s.member))}</b><span data-raw>${esc(s.task || '按上面说的分工')}</span></div>`).join('');
  const btns = open ? `<div class="pbtns"><button class="btn pri" data-plan="${m.id}" data-act="go">开工</button><button class="btn" data-plan="${m.id}" data-act="cancel">先不做</button></div>` : '';
  return `<div class="plan${open ? ' open' : ''}"><div class="decide-h${open ? '' : ' done'}">${head}</div>${steps}${btns}</div>`;
}
// 主脑私聊里："已开工"的事项进度卡（读事项的任务板）、"已拉群讨论"卡
const T_ST: Record<string, string> = { queued: '排队', running: '打螺丝中', done: '完成', error: '出错', cancelled: '已取消', skipped: '跳过', stopped: '已停' };
function taskCardHTML(m: Json, conv?: string) {
  const k = C().kids.get(m.taskRef.conv), items = ((k && k.board && k.board.items) || []).filter((x: Json) => x.member);
  const open = items.some((x: Json) => x.status === 'queued' || x.status === 'running');
  const rows = items.map((x: Json) => '<button class="trow s-' + x.status + '" data-gomate="' + x.member + '">' + stillImg(x.member, 24) + '<span class="tn"><b data-raw>' + esc(nameOf(x.member)) + '</b><small data-raw>' + esc(x.title || '') + '</small></span>' + (x.status === 'running' ? '<span class="dots"><i></i><i></i><i></i></span>' : x.status === 'done' ? '<svg class="i ok"><use href="#i-check"/></svg>' : '') + '<span class="ts">' + (T_ST[x.status] || '') + '</span></button>').join('');
  return '<div class="tcard" data-conv="' + (conv || C().cur) + '" data-task="' + m.taskRef.conv + '"><div class="th"><b>' + (open ? '在办' : '事项') + ' · <span data-raw>' + esc(m.taskRef.title || '') + '</span></b></div>' + (rows || '<div class="sys">准备开工…</div>') + quoteWorkButton() + '</div>';
}
function quoteWorkButton() { return '<button type="button" class="btn" data-quote-work>' + tz('引用') + '</button>'; }
function meetCardHTML(m: Json, conv?: string) { return '<div class="tcard meetc" data-conv="' + (conv || C().cur) + '"><div class="th"><b data-raw>' + esc(m.text) + '</b><small data-raw>议题：' + esc(m.meetingRef.title || '') + '</small></div><button class="btn" data-openmeet="' + m.meetingRef.group + '">进群看看</button>' + quoteWorkButton() + '</div>'; }

export function msgHTML(m: Json, conv?: string): string {
  const running = m.status === 'running';
  const cur = C().cur;
  // 5.1 像聊天软件：队友还没开口之前不出空框，只在输入框上方显示"X 正在输入…"（「经典」对话、显示后台过程时照旧）
  // 5.1.7 嘴碎一点（老板 2026-11-07："我觉得嘴碎点回复的快点，让我的等待没那么难熬"）：队友动手前、干活中途说的话（m.says）各占一个气泡，
  // 马上就出来；最后的回复几段短话拆成几个气泡连着发（聊天模式；「经典」对话、显示后台过程时照旧）
  const chatty = !!(C().conv || {} as Json).kind && !showProc() && m.from !== 'boss' && m.from !== 'system';
  const says: string[] = chatty ? (m.says || []).map((x: Json) => String(x.t || '')).filter(Boolean) : [];
  if (running && !m.text && !m.draft && !says.length && m.from !== 'boss' && m.from !== 'system' && m.reason !== 'memory' && !!(C().conv || {} as Json).kind && !showProc()) return `<div class="row waiting" hidden data-wait="${esc(m.from)}"></div>`;
  if (m.from === 'system' && m.taskRef) return taskCardHTML(m, conv);
  if (m.from === 'system' && m.meetingRef) return meetCardHTML(m, conv);
  if (m.from === 'system' && !m.divider) return `<div class="sys">${esc(m.text)}</div>`;
  if (m.reason === 'memory') {
    // 后台整理的记忆：整理中、没变化、没成功都不打扰老板，只在真的记下了东西时留一行
    // 5.2.5 无感记忆（老板 2026-11-08："以后每次记忆更新也不要再显示了"）：整理中、整理完都不在聊天里出现，
    // 记了什么在顶栏「对话记忆」里看。「显示后台过程」打开时照旧显示（排查问题用）
    if (!showProc() || (m.quiet && (running || !m.memoryChanged))) return '<div class="memline" style="display:none"></div>';
    if (running) return `<div class="memline"><svg class="i"><use href="#i-brain"/></svg><span class="beam" style="color:${colorOf(m.from)}"></span>${esc(nameOf(m.from) + ' 正在整理对话记忆…')}</div>`;
    return `<div class="memline${m.status === 'error' ? ' err' : ''}" style="--mc:${colorOf(m.from)}"><svg class="i"><use href="#i-brain"/></svg><span>${m.memoryChanged ? '<b>对话记忆已更新</b>' + (EN() ? ': ' : '：') : ''}<span data-raw>${esc(m.text)}</span></span>${m.memoryChanged ? '<span class="link" data-openmem>查看</span>' : ''}</div>`;
  }
  if (m.reason === 'describe') {
    if (running) return `<div class="memline"><svg class="i"><use href="#i-image"/></svg><span class="beam" style="color:${colorOf(m.from)}"></span>${esc(nameOf(m.from) + ' 正在帮看不到图片的队友看图…')}</div>`;
    if (m.status !== 'done') return `<div class="memline err"><svg class="i"><use href="#i-image"/></svg><span data-raw>${esc(m.text)}</span></div>`;
    return `<div class="memline" style="--mc:${colorOf(m.from)}"><svg class="i"><use href="#i-image"/></svg><span><b>图片说明已写好</b>${EN() ? ': ' : '：'}<span data-raw>${esc(m.text)}</span>${EN() ? ` (by ${esc(nameOf(m.from))}, for teammates who can't see images)` : `（${esc(nameOf(m.from))} 看图后写的，给看不到图片的队友）`}</span></div>`;
  }
  if (m.reason === 'skill') {
    if (running) return `<div class="memline"><svg class="i"><use href="#i-book"/></svg><span class="beam" style="color:${colorOf(m.from)}"></span>${esc(nameOf(m.from) + ' 正在把这次的做法整理成技能…')}</div>`;
    if (m.status !== 'done') return `<div class="memline err"><svg class="i"><use href="#i-book"/></svg><span data-raw>${esc(m.text)}</span></div>`;
    return `<div class="memline" style="--mc:${colorOf(m.from)}"><svg class="i"><use href="#i-book"/></svg><span><b>${m.skillUpdated ? '技能已更新' : '已存为技能'}</b>${EN() ? ': ' : '：'}<b data-raw>${esc(m.skillName || '')}</b>${m.text ? ` · <span data-raw>${esc(m.text)}</span>` : ''}</span><span class="link" data-openskill="${esc(m.skillId || '')}">查看</span></div>`;
  }
  // 聊天模式里主脑叫 Hola（可改名）：分隔线里写的是它背后模型的名字，换成主脑的名字
  if (m.from === 'system' && m.divider) {
    const raw = member(mainId()).name, cv = C().convs.find((x) => x.id === (conv || cur)) || C().conv || {};
    const txt = (cv.kind || cv.parent) && raw && raw !== mainName() ? String(m.text).split('由 ' + raw + ' ').join('由 ' + mainName() + ' ').split(raw + ' 的回答').join(mainName() + ' 的回答') : m.text;
    return `<div class="divider"><span><i></i>${esc(txt)}</span></div>`;
  }
  const tag = m.from === 'boss' ? '' : ({ main: '', review: '验收', mention: '被你点名', handoff: `${esc(nameOf(m.by))} 交给 Ta`, initial: '独立作答', discuss: `讨论 · 第 ${m.round} 轮`, conclusion: '', decided: '按你的拍板执行', all: '依次发言', fix: '自查返工', replan: '按你的新要求调整', report: '事项结果', remind: '提醒', route: '派活', inbox: '外部消息', guest: '在飞书群里回答' } as any)[m.reason] || '';
  // 退回重做是一个红色小标签；通过时在正文上面流出一个水银对勾
  const reviewTag = m.reason === 'review' && m.status === 'done' && m.review === 'redo' ? `<span class="review redo">退回重做</span>` : '';
  const passed = m.reason === 'review' && m.status === 'done' && (m.review === 'pass' || m.review === 'fixed');
  const reviewHead = passed ? `<div class="rv"><canvas class="merc" data-merc="check" data-state="pass" data-colors="#22D39A" data-key="${esc(m.id)}" data-ts="${m.endedAt || ''}" aria-hidden="true"></canvas><b class="review ${m.review}">${m.review === 'pass' ? '验收通过' : '改好后通过'}</b>${m.skillHint && m.status === 'done' ? `<button class="save-skill" data-saveskill="${m.id}" title="这次的做法验收通过了：存成技能，下次同类的活直接照着做"><svg class="i"><use href="#i-book"/></svg>存为技能</button>` : ''}</div>` : '';
  const stance = m.reason === 'discuss' && m.status === 'done' && m.stance ? `<span class="stance ${m.stance}">${m.stance === 'agree' ? '同意' : '有异议'}</span>` : '';
  const concl = m.reason === 'conclusion';
  const conclHead = concl && !running ? `<div class="concl-head">${LOGO}团队结论<small>${m.consensus ? '大家达成共识' : m.awaitDecision ? (m.decided ? '老板已拍板' : '仍有分歧，等你拍板') : '仍有分歧，已写明'}</small>${m.status === 'done' ? `<button class="save-skill" data-saveskill="${m.id}" title="把这次的做法沉淀到技能库，下次同类任务直接用"><svg class="i"><use href="#i-book"/></svg>存为技能</button>` : ''}</div>` : '';
  let body: string;
  const WK: Record<string, string> = { main: '思考中', review: '验收中', handoff: '接手中', initial: '独立思考中', discuss: '读队友的观点，思考中', conclusion: '整理团队结论', decided: '按你的拍板分工', fix: '返工中', replan: '调整中' };
  const sp = showProc(), anySteps = (m.process || []).some((x: Json) => x.k !== 'say');
  const wlabel = !sp && anySteps ? `<span class="lbl" data-raw data-fun="${m.id}">${esc(funLabel(m))}</span>` : `<span class="lbl">${WK[m.reason] || '正在做'}</span>`;
  // 边写边显示：队友正在写的字（服务器每 0.25 秒推一次），写完换成正式回复
  // 5.1.9 从飞书 / 钉钉来的、发到飞书的：气泡角上挂个小 logo（老板 2026-11-07："用飞书或者钉钉传发布的消息还是要稍微区别下，比如框边有个小图标"）
  const memb0 = m.from !== 'boss';
  const viaApp = m.via === 'feishu' || m.via === 'dingtalk' ? m.via : memb0 && m.toFeishu ? 'feishu' : memb0 && m.toDingtalk ? 'dingtalk' : '';
  const viaTip = viaApp ? (memb0 ? (viaApp === 'feishu' ? '也发到了你的飞书' : '也发到了你的钉钉') : (viaApp === 'feishu' ? (m.group ? '从飞书群里发来的' : '从飞书发来的') : '从钉钉发来的')) : '';
  const viaIco = viaApp ? `<img class="via-ico" src="/apps/${viaApp}.png" alt="${viaTip}" title="${viaTip}">` : '';
  // 正在写的字里去掉已经单独发出去的那几句（Claude 的草稿是把每段话接在一起的）
  let draftLeft = String(m.draft || '');
  for (const s of says) { const i = draftLeft.indexOf(s.trim()); if (i >= 0) draftLeft = draftLeft.slice(0, i) + draftLeft.slice(i + s.trim().length); }
  draftLeft = draftLeft.trim();
  // 最后的回复：两到五段、每段都短、没有标题 / 列表 / 表格 / 代码，就一段一个气泡
  let mainText = String(m.text || '');
  let parts: string[] = [];
  if (chatty && !running && m.status === 'done' && !concl && m.reason !== 'review' && m.reason !== 'memory') {
    const ps = mainText.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
    if (ps.length >= 2 && ps.length <= 5 && ps.every((x) => x.length <= 160 && !/^\s*([#>|`*-]|\d+[.、)]|【)/m.test(x))) { parts = ps.slice(0, -1); mainText = ps[ps.length - 1]; }
  }
  const pre = [...says, ...parts].map((t) => `<div class="bubble say"><div class="md" data-raw>${md(t)}</div></div>`).join('');
  const quietWait = chatty && running && !m.text && says.length > 0 && !draftLeft;
  if (running && !m.text) body = chatty && says.length ? (draftLeft ? `<div class="md draft" data-raw>${md(draftLeft)}</div>` : '') : `<div class="working"><span class="beam"></span>${wlabel} · <span class="timer" data-start="${m.startedAt}">${dur(Date.now() - m.startedAt)}</span></div>` + (m.draft ? `<div class="md draft" data-raw>${md(m.draft)}</div>` : '');
  else body = conclHead + reviewHead + `<div class="md${viaIco && memb0 ? ' has-via' : ''}" data-raw>${md(m.status === 'error' && !sp ? friendlyErr(mainText) : mainText)}${memb0 ? viaIco : ''}</div>` + decideHTML(m) + planHTML(m) + cardsHTML(m) + routineHTML(m)
    + (m.replanned ? `<div class="mnote">已转到「<span data-raw>${esc(m.replanned.title)}</span>」那件事，按新要求调整</div>` : '')
    + (m.newMates || []).map((x: Json) => `<div class="nmcard">${stillImg(x.id, 34)}<span class="nmt"><b><span>已新建</span> <span data-raw>${esc(x.name)}</span></b><small><span>底座</span> <span data-raw>${esc(x.base)}${x.model ? ' · ' + esc(x.model) : ''}</span></small></span><button type="button" class="btn pri small" data-gomate="${esc(x.id)}">去私聊</button></div>`).join('')
    + (m.meetingRef && m.from !== 'system' ? `<button class="linkbtn" data-openmeet="${m.meetingRef.group}">看讨论过程</button>` : '')
    + remindHTML(m) + msgLinksHTML(m) + inboxHTML(m) + canvasHTML(m) + skillLinksHTML(m) + handoversHTML(m);
  const proc0 = m.process || [];
  const last = proc0.length ? proc0[proc0.length - 1] : null;
  const latest = !running ? '' : sp ? (last ? `<div class="latest" data-raw>${esc(tz(KIND[last.k] || ''))}　${esc(String(last.t).split('\n')[0])}</div>` : '') : (m.text ? `<div class="latest" data-raw data-fun="${m.id}">${esc(funLabel(m))}</div>` : '');
  const steps = proc0.filter((it: Json) => it.k !== 'say');
  const proc = !sp ? '' : steps.length ? `<details class="proc"><summary><svg class="i"><use href="#i-chev"/></svg>${'过程 ' + steps.length + ' 步' + (m.endedAt && m.startedAt ? ' · 用时 ' + dur(m.endedAt - m.startedAt) : '')}</summary><div class="steps">${steps.map(stepHTML).join('')}</div></details>` : '';
  const state = m.status === 'stopped' ? (m.interrupted ? ' · 已切到新指令' : ' · 已叫停') : m.status === 'error' ? ' · 出错' : '';
  const files = m.from === 'boss' ? filesHTML(m.attachments, true, conv) : '';
  const out = m.from !== 'boss' && m.files && m.files.length ? `<div class="filebar">${'产出 ' + m.files.length + ' 个文件'}</div>${filesHTML(m.files, false, conv)}` : '';
  const showBubble = (m.text || running || m.from !== 'boss') && !quietWait;
  const canMeet = m.reason === 'main' && m.status === 'done' && !m.escalated;
  const more = !running && m.text && memb0 && m.from !== 'system' ? `<button class="mmore" type="button" data-mmore="${m.id}" data-meet="${canMeet ? '1' : ''}" title="更多" aria-label="更多"><svg class="i"><use href="#p-dots"/></svg></button>` : '';
  // 6.0.0 回答旁边直接放一个复制（以前要先点 ⋯ 再点复制）。点了图标变成一个对勾（UI Moments 的 Copy Button）
  const copyB = more ? `<button class="mcopy" type="button" data-mcopy="${m.id}" title="复制" aria-label="复制"><svg class="clip" viewBox="0 0 20 20" aria-hidden="true"><rect x="6.5" y="6.5" width="10" height="10" rx="2.5"/><path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5"/></svg><svg class="check" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg></button>` : '';
  const memb = m.from !== 'boss';
  const pf = C().profile;
  const bossPic = !memb && pf.avatar ? ` pic" style="background-image:url('${pf.avatar}')` : '';
  // 引用（5.7.4）：这条是对着哪一条说的，画在气泡上方，点一下跳回原消息
  const q = m.quote;
  // 队友的名字按页面上的叫法写（主脑叫 Hola / 老板起的名字）；外部消息、卡片、事项用后台写好的说明
  const qlabel = !q ? '' : q.n ? String(q.label || '') + ' #' + q.n : q.card != null || q.task ? String(q.label || '') : q.from === 'boss' ? tz('你自己说的') : q.from === 'system' ? tz('系统提示') : nameOf(q.from);
  const qref = q && q.text ? `<button type="button" class="qref" data-qjump="${esc(q.id || '')}" data-qconv="${esc(q.conv || '')}"${q.n ? ` data-qrow="${Number(q.n)}"` : ''} title="跳到原消息"><b data-raw>${esc(qlabel)}</b><span data-raw>${esc(String(q.text).replace(/\s+/g, ' ').slice(0, 200))}</span></button>` : '';
  return `<div class="row ${memb ? 'mem' : 'boss'}${concl ? ' concl' : ''}${quietWait ? ' waiting' : ''}${m.status === 'stopped' && m.interrupted ? ' interrupted' : ''}" data-conv="${conv || cur}" data-ts="${m.ts}"${quietWait ? ` data-wait="${esc(m.from)}"` : ''}${memb ? ` style="--mc:${colorOf(m.from)}"` : ''}><span class="av ${memb ? 'mem' : 'boss'}${bossPic}">${memb ? avStillHTML(m.from) : ''}</span><div class="col">
    <div class="meta"><span class="who${isMain(m.from) ? ' mname' : ''}">${esc(nameOf(m.from))}</span>${tag ? `<span>${tag}</span>` : ''}${stance}${reviewTag}${(m.skills || []).map((k: Json) => `<span class="skilltag" data-openskill="${esc(k.id)}" title="用了技能库里的这个技能"><svg class="i"><use href="#i-book"/></svg><span data-raw>${esc(k.name)}</span></span>`).join('')}<span>${fmtTime(m.ts) + state}</span></div>
    ${files}${pre}${qref}${showBubble ? `<div class="bline"><div class="bubble${m.status === 'error' ? ' err' : ''}${!memb0 && viaIco ? ' has-via' : ''}">${body}${latest}${!memb0 ? viaIco : ''}</div>${copyB}${more}</div>` : ''}${out}${proc}</div></div>`;
}

// ---------------------------------------------------------------- 往 #feed 里放消息
const feedEl = () => $('#feed') as HTMLElement;
const scroller = () => $('#scroll') as HTMLElement;
export function nearBottom() { const s = scroller(); return !s || s.scrollHeight - s.scrollTop - s.clientHeight < 160; }
export function scrollDown() { const s = scroller(); if (s) s.scrollTop = s.scrollHeight; }
const htmlEl = (html: string) => { const w = document.createElement('div'); w.innerHTML = html; const el = w.firstElementChild as HTMLElement; translateIn(el); return el; };
const scan = (el: Element) => { const M = (window as any).Merc; if (M && M.scan) M.scan(el); };

export function convMsgs(conv: string): Json[] | null {
  const st = C();
  if (conv === st.cur) return st.conv && st.conv.messages;
  const k = st.kids.get(conv); return k ? (k.messages || (k.messages = [])) : null;
}
function meetBlockHTML(k: Json, inner = '') { return '<div class="meet" data-meet="' + k.id + '" data-conv="' + k.id + '"><div class="mtopic"><span>议题</span><b data-raw>' + esc(k.title || '') + '</b><small>' + timeOf(k.created) + '</small></div><div class="mfeed">' + inner + '</div></div>'; }
function feedFor(conv: string): HTMLElement {
  const st = C();
  if (conv === st.cur || !st.kids.has(conv) || !st.conv || st.conv.kind !== 'group') return feedEl();
  let box = feedEl().querySelector('.meet[data-meet="' + conv + '"] .mfeed') as HTMLElement | null;
  if (!box) { feedEl().appendChild(htmlEl(meetBlockHTML(st.kids.get(conv)!))); box = feedEl().querySelector('.meet[data-meet="' + conv + '"] .mfeed') as HTMLElement; }
  return box;
}
export function ensureMeetBlock(conv: string) { const g = feedEl().querySelector('.ghint'); if (g) g.remove(); hiddenMeets.delete(conv); feedFor(conv); }

// ---------------------------------------------------------------- 长对话只画最近的一段（5.2.3 流畅度）
// 老板的主脑私聊有上千条消息：一次全画出来要 1~2 秒、整页几万个节点（打开设置、切回来都卡）。
// 先画最后 WIN 条，往上翻到顶时再一段段补上（位置不跳）。没画出来的消息有更新时只改数据，不往页面上放
const WIN = 60, MORE = 50;
type Entry = { ts: number; m?: Json; conv?: string; k?: Json };
let older: Entry[] = [];
const hidden = new Set<string>(), hiddenMeets = new Set<string>();
const weight = (e: Entry) => (e.k ? Math.max(1, (e.k.messages || []).length) : 1);
// 一次拼好一段网页、一次放上去（以前一条一条放，每放一条就量一次高度，几百条就排几百次版）
function drawEntries(list: Entry[], atStart: boolean): HTMLElement[] {
  const f = feedEl();
  if (!f || !list.length) return [];
  const w = document.createElement('div');
  w.innerHTML = list.map((e) => (e.k ? meetBlockHTML(e.k, (e.k.messages || []).map((m: Json) => msgHTML(m, e.k!.id)).join('')) : msgHTML(e.m!, e.conv))).join('');
  translateIn(w);
  const els = [...w.children] as HTMLElement[];
  els.forEach((el, i) => {
    const e = list[i];
    if (e.k) {
      hiddenMeets.delete(e.k.id);
      const kids = el.querySelector('.mfeed')!.children;
      (e.k.messages || []).forEach((m: Json, j: number) => { const key = e.k!.id + ':' + m.id; hidden.delete(key); nodes.set(key, kids[j] as HTMLElement); });
    } else { const key = (e.conv || C().cur) + ':' + e.m!.id; hidden.delete(key); nodes.set(key, el); }
  });
  const frag = document.createDocumentFragment();
  frag.append(...els);
  const more = f.querySelector(':scope > .fmore');
  if (atStart) f.insertBefore(frag, more ? more.nextSibling : f.firstChild); else f.appendChild(frag);
  for (const el of els) scan(el);
  return els;
}
let moreIO: IntersectionObserver | null = null;
function syncMore() {
  const f = feedEl();
  let box = f.querySelector(':scope > .fmore') as HTMLElement | null;
  if (!older.length) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div'); box.className = 'fmore';
    box.innerHTML = `<button type="button" class="btn ghost small">${tz('更早的消息')}</button>`;
    box.querySelector('button')!.addEventListener('click', () => loadOlder());
    f.insertBefore(box, f.firstChild);
  }
  if (!moreIO) moreIO = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) requestAnimationFrame(() => loadOlder()); }, { root: scroller(), rootMargin: '800px 0px 0px 0px' });
  moreIO.disconnect(); moreIO.observe(box);
}
export function loadOlder(n = MORE) {
  if (!older.length) return;
  const s = scroller();
  let k = older.length, w = 0;
  while (k > 0 && w < n) { k--; w += weight(older[k]); }
  const chunk = older.splice(k);
  const before = s.scrollHeight, top = s.scrollTop;
  drawEntries(chunk, true);
  placeFolds();
  s.scrollTop = top + (s.scrollHeight - before);
  syncMore();
}
// 搜索结果、引用跳转要找的那条可能还没画：往上补到它出现为止
export function revealMsg(ts: number) {
  const sel = '.row[data-ts="' + Number(ts) + '"]';
  while (!feedEl().querySelector(sel) && older.length) loadOlder(MORE * 4);
  return feedEl().querySelector(sel) as HTMLElement | null;
}

export function putMsg(m: Json, stick?: boolean, conv?: string) {
  const st = C();
  if (!st.conv || !feedEl()) return;
  conv = conv || st.cur || '';
  const list = convMsgs(conv); if (!list) return;
  const i = list.findIndex((x) => x.id === m.id); if (i >= 0) list[i] = m; else list.push(m);
  const key = conv + ':' + m.id;
  // 还没画出来的老消息 / 老会议：只改数据，等翻上去再画
  if (hidden.has(key) || hiddenMeets.has(conv)) return;
  const keep = stick || nearBottom();
  if (feedEl().querySelector('.empty')) feedEl().innerHTML = '';
  const el = htmlEl(msgHTML(m, conv));
  const old = nodes.get(key);
  if (old && old.isConnected) {
    const od = old.querySelector('details.proc') as HTMLDetailsElement | null, nd = el.querySelector('details.proc') as HTMLDetailsElement | null;
    if (od && nd) { nd.open = od.open; (nd.querySelector('.steps') as HTMLElement).scrollTop = (od.querySelector('.steps') as HTMLElement).scrollTop; }
    markEnter(old, el);
    // 老板正在框里改的草稿（外部消息那一行、草稿卡片）：整条重画时把他打的字和光标带过去，别被旧内容盖掉
    let refocus: (() => void) | null = null;
    for (const ta of old.querySelectorAll<HTMLTextAreaElement>('textarea[data-ibbody],textarea[data-hcbody]')) {
      const active = document.activeElement === ta;
      if (ta.value === ta.defaultValue && !active) continue;
      const nt = el.querySelector<HTMLTextAreaElement>(ta.dataset.ibbody ? `textarea[data-ibbody="${ta.dataset.ibbody}"]` : `textarea[data-hcbody="${ta.dataset.hcbody}"]`);
      if (!nt) continue;
      nt.value = ta.value;
      if (active) { const a = ta.selectionStart, b = ta.selectionEnd; refocus = () => { try { nt.focus({ preventScroll: true }); nt.setSelectionRange(a, b); } catch (_) {} }; }
    }
    old.replaceWith(el);
    if (refocus) refocus();
  } else { if (!el.hidden) el.classList.add('enter'); const box = feedFor(conv); box.insertBefore(el, tailOf(box)); }
  nodes.set(key, el);
  scan(el);
  if (keep) scrollDown();
  typingSoon();
}
// 5.2.3 出现的动效只给"新出现"的东西：整条消息换掉重画时（边写边显示每 0.25 秒一次）不能每次都重播。
// 还没开口的空行变成第一句话、多出来的气泡 / 卡片 / 文件，才淡入
const ENTER_PARTS = '.bubble,.hcard,.nmcard,.plan,.decide,.remcard,.ibox,.files,.filebar,.rv';
function markEnter(old: HTMLElement, el: HTMLElement) {
  if (el.hidden) return;
  if (old.hidden || old.classList.contains('waiting')) { if (!el.classList.contains('waiting')) el.classList.add('enter'); return; }
  const before = new Map<string, number>();
  old.querySelectorAll(ENTER_PARTS).forEach((x) => { const k = x.className.split(' ')[0]; before.set(k, (before.get(k) || 0) + 1); });
  const seen = new Map<string, number>();
  el.querySelectorAll<HTMLElement>(ENTER_PARTS).forEach((x) => { const k = x.className.split(' ')[0]; const n = (seen.get(k) || 0) + 1; seen.set(k, n); if (n > (before.get(k) || 0)) x.classList.add('enter'); });
}
// 消息列表最后一行：现在谁在"输入"（还没开口的队友），像聊天软件那样
let typingT: any = null;
function typingSoon() { if (!typingT) typingT = setTimeout(() => { typingT = null; updateTyping(); }, 30); }
export function updateTyping() {
  const f = feedEl();
  if (!f) return;
  const ids = [...new Set([...f.querySelectorAll<HTMLElement>('.row.waiting')].map((x) => x.dataset.wait || ''))].filter(Boolean);
  let box = f.querySelector(':scope > #typing') as HTMLElement | null;
  if (!ids.length) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div'); box.id = 'typing'; box.className = 'typing enter'; box.setAttribute('aria-live', 'polite');
    // 5.2.7 淡入只播一次：以后被挪动（DOM 里拿出来再放回去）也不会重播，否则一边干活一边抖
    box.addEventListener('animationend', () => box!.classList.remove('enter'), { once: true });
  }
  const keep = nearBottom();
  if (f.lastElementChild !== box) f.appendChild(box);
  const names = ids.map((id) => (isMain(id) ? '<b class="mname">' + esc(mainName()) + '</b>' : esc(nameOf(id))));
  const html = `<span class="dots"><i></i><i></i><i></i></span><span data-raw>${names.slice(0, 3).join('、')}${names.length > 3 ? ' …' : ''}</span>`;
  box.setAttribute('aria-label', `${ids.map((id) => (isMain(id) ? mainName() : nameOf(id))).slice(0, 3).join('、')} ${EN() ? 'typing' : '正在输入'}`);
  if (box.dataset.k !== html) { box.innerHTML = html; box.dataset.k = html; }
  box.hidden = false;
  if (keep) scrollDown();
}

// 消息流的尾巴：等你点头的卡片、正在输入。新消息插在它们前面
function tailOf(box: HTMLElement): Node | null {
  if (box !== feedEl()) return null;
  return box.querySelector(':scope > #askCards') || box.querySelector(':scope > #typing');
}

// ---------------------------------------------------------------- 等你点头（5.2.7，老板："获取权限的那个按钮全屏的时候太靠下了，做进对话瀑布流或者做成卡片"）
// 队友要在内置浏览器里点、用外部工具改东西、用飞书 / 钉钉命令发消息时，这个对话的请求画成卡片，接在最新一条消息下面；
// 别的对话来的请求还在输入框上面（#bAsks，写着来自哪个对话）
let asksNow: Json[] = [];
const askMine = (a: Json) => { const st = C(); return !!st.cur && (a.conv === st.cur || st.kids.has(a.conv)); };
export function setAsks(list: Json[]) { asksNow = list || []; drawAsks(); }
export const asksElsewhere = () => asksNow.filter((a) => !askMine(a));
const ASK_WHAT: Record<string, string> = { mcp: '想用外部工具', cli: '想用飞书 / 钉钉命令改东西' };
function askHTML(a: Json) {
  return `<div class="bask hcard" data-id="${esc(a.id)}"><div class="bq"><b data-raw>${esc(a.name)}</b> <span>${esc(tz(ASK_WHAT[a.kind] || '想在内置浏览器里操作'))}</span><span class="tag">${esc(tz('等你点头'))}</span></div><div class="bd" data-raw>${esc(a.detail)}</div><div class="bb"><button class="btn pri" data-bans="once">${esc(tz('允许'))}</button><div class="m2-swipe" data-btn='[data-bans="once"]'><span class="sh" aria-hidden="true"><span>${esc(tz('滑到头允许'))}</span><i style="--n:0"></i><i style="--n:1"></i><i style="--n:2"></i></span><button type="button" class="sk" aria-label="滑到头允许"><svg class="go" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12m-4-4 4 4-4 4"/></svg><svg class="dn" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg></button></div><button class="btn" data-bans="conv">${esc(tz('这个对话都允许'))}</button><label class="m2-also"><input type="checkbox" data-alsoconv><span>${esc(tz('这个对话里都允许'))}</span></label><button class="btn" data-bans="no">${esc(tz('不允许'))}</button></div></div>`;
}
function drawAsks() {
  const f = feedEl();
  if (!f) return;
  const mine = asksNow.filter(askMine);
  let box = f.querySelector(':scope > #askCards') as HTMLElement | null;
  if (!mine.length) { if (box) box.remove(); return; }
  const keep = nearBottom();
  if (!box) { box = document.createElement('div'); box.id = 'askCards'; box.className = 'askcards enter'; box.addEventListener('animationend', () => box!.classList.remove('enter'), { once: true }); }
  const k = mine.map((a) => a.id).join(',');
  const changed = box.dataset.k !== k;
  if (changed) { box.innerHTML = mine.map(askHTML).join(''); box.dataset.k = k; }
  const ty = f.querySelector(':scope > #typing');
  if (ty) { if (box.nextElementSibling !== ty) f.insertBefore(box, ty); } else if (f.lastElementChild !== box) f.appendChild(box);
  if (keep || changed) scrollDown();
}
export function addStep(id: string, item: Json, conv?: string) {
  const st = C();
  conv = conv || st.cur || '';
  if (!st.conv) return; const m = (convMsgs(conv) || []).find((x) => x.id === id); if (!m) return;
  (m.process || (m.process = [])).push(item); const el = nodes.get(conv + ':' + id); if (!el || item.k === 'say') return;
  if (!showProc()) {
    if (!el.querySelector('[data-fun]')) { putMsg(m, false, conv); return; }
    el.querySelectorAll('[data-fun]').forEach((x) => { x.textContent = funLabel(m); }); return;
  }
  const keep = nearBottom(); const det = el.querySelector('details.proc');
  if (!det) { putMsg(m, false, conv); return; }
  const n = m.process.filter((x: Json) => x.k !== 'say').length;
  det.querySelector('summary')!.innerHTML = `<svg class="i"><use href="#i-chev"/></svg>${esc(tz('过程 ' + n + ' 步'))}`;
  const sts = det.querySelector('.steps') as HTMLElement; const atEnd = sts.scrollHeight - sts.scrollTop - sts.clientHeight < 40;
  const se = htmlEl(stepHTML(item)); sts.appendChild(se); if (atEnd) sts.scrollTop = sts.scrollHeight;
  let lt = el.querySelector('.latest'); if (!lt) { lt = document.createElement('div'); lt.className = 'latest'; el.querySelector('.bubble')?.appendChild(lt); }
  lt.setAttribute('data-raw', '');
  lt.textContent = tz(KIND[item.k] || '') + '　' + String(item.t).split('\n')[0];
  if (keep) scrollDown();
}
export function refreshTaskCards() { const st = C(); if (!st.conv) return; for (const m of st.conv.messages) if (m.taskRef && m.from === 'system') putMsg(m); }

// ---------------------------------------------------------------- 整个对话重画
function renderEmpty() {
  const st = C(), k = st.conv && st.conv.kind, pf = st.profile, f = feedEl();
  if (k === 'hub' && st.conv!.channel) {
    // 5.7.2 飞书助手 / 钉钉助手还没有消息：说一句这里放什么
    const ch = st.conv!.channel, app = ch === 'feishu' ? '飞书' : '钉钉';
    f.innerHTML = '<div class="empty"><img class="appglow" src="/apps/' + esc(ch) + '.png" alt="" aria-hidden="true"><h2>' + esc(assistName(ch)) + '</h2><p>' + esc(tz(app + '里有人 @你、私聊你的消息会在这里，' + mainName() + ' 帮你整理、起草回复。')) + '</p></div>';
    translateIn(f.firstElementChild);
    return;
  }
  if (k === 'dm' || k === 'hub') {
    const who = k === 'hub' ? mainName() : member(st.conv!.peer).name;
    f.innerHTML = '<div class="empty"><svg class="glow" viewBox="0 0 256 256" aria-hidden="true"><use href="#hola-logo"/></svg><h2>' + esc((pf.callMe ? pf.callMe + '，' : '') + (k === 'hub' ? '今天要做什么？' : '找 ' + who + ' 做什么？')) + '</h2></div>';
    translateIn(f.firstElementChild);
    return;
  }
  const tries = ['新品耳机首发，定价 399 还是 499 更合适？说说理由',
    '@Gemini 先查最近耳机类小红书爆款笔记的风格，@Claude 再据此写 5 篇文案，@Codex 最后整理成 Excel 表',
    '我发了一张竞品海报，大家分别从文案、视觉、卖点三个角度点评一下',
    '@Codex 做一个网页小工具：输入活动预算和达人报价，自动算出投放组合'];
  f.innerHTML = `<div class="empty"><svg class="glow" viewBox="0 0 256 256" aria-hidden="true"><use href="#hola-logo"/></svg>
    <h2>${esc((pf.callMe ? pf.callMe + '，' : '') + '今天让大家一起做什么？')}</h2>
    <div class="tries">${tries.map((t) => `<button data-try>${esc(t)}</button>`).join('')}</div></div>`;
  translateIn(f.firstElementChild);
}
export function renderFeed() {
  const st = C(), f = feedEl();
  if (!f) return;
  f.innerHTML = ''; nodes.clear(); hidden.clear(); hiddenMeets.clear(); older = [];
  const c = st.conv;
  let all: Entry[] = [];
  if (c && c.kind === 'group') {
    const meets = [...st.kids.values()].filter((x) => x.kind === 'meeting');
    // 5.1.12 空群不再写一段用法说明
    if (!meets.length && !(c.messages || []).length) f.innerHTML = '<div class="ghint"></div>';
    // 5.1 群里既有直接干的活（群自己的消息），也有开过的会：按时间排在一起
    all = [...meets.map((k) => ({ ts: k.created || 0, k })), ...(c.messages || []).map((m: Json) => ({ ts: m.ts || 0, m, conv: st.cur || '' }))].sort((a, b) => a.ts - b.ts);
  } else if (!c || !c.messages.length) renderEmpty();
  else all = c.messages.map((m: Json) => ({ ts: m.ts || 0, m, conv: st.cur || '' }));
  if (all.length) {
    let k = all.length, w = 0;
    while (k > 0 && w < WIN) { k--; w += weight(all[k]); }
    older = all.slice(0, k);
    for (const e of older) {
      if (e.k) { hiddenMeets.add(e.k.id); for (const m of e.k.messages || []) hidden.add(e.k.id + ':' + m.id); }
      else hidden.add(e.conv + ':' + e.m!.id);
    }
    drawEntries(all.slice(k), false);
    syncMore();
  }
  f.classList.remove('swap'); void f.offsetWidth; f.classList.add('swap');
  scrollDown();
  if (c && c.kind === 'dm') loadFolds();
  drawAsks();
  typingSoon();
}

// 队友私聊：主脑和这位队友的工作往来折叠成一行，点开才看
// 按开始时间插到聊天记录里；比已经画出来的最早一条还早时先放在最上面（翻上去补消息后再挪到对的位置）
function placeFold(el: HTMLElement) {
  const feed = feedEl(), t = +(el.dataset.created || 0);
  const after = [...feed.children].find((r) => r !== el && (r as HTMLElement).dataset && (r as HTMLElement).dataset.ts && +(r as HTMLElement).dataset.ts! > t);
  if (after) feed.insertBefore(el, after); else feed.appendChild(el);
}
function placeFolds() { feedEl().querySelectorAll<HTMLElement>(':scope > .fold').forEach(placeFold); }
const foldOpen = new Set<string>(); let foldT: any = 0;
export function foldsSoon() { const c = C().conv; if (c && c.kind === 'dm') { clearTimeout(foldT); foldT = setTimeout(loadFolds, 300); } }
const F_ST: Record<string, string> = { working: '打螺丝中', waiting: '等前面的人', review: '等验收', done: '已完成' };
async function loadFolds() {
  const st = C();
  if (!st.conv || st.conv.kind !== 'dm') return;
  const cid = st.cur, peer = st.conv.peer;
  let j: Json; try { j = await (await fetch('/api/dm/work?member=' + encodeURIComponent(peer))).json(); } catch (_) { return; }
  if (C().cur !== cid) return;
  const feed = feedEl(); feed.querySelectorAll(':scope > .fold').forEach((x) => x.remove());
  if ((j.tasks || []).length && feed.querySelector('.empty')) feed.innerHTML = '';
  for (const t of j.tasks || []) {
    C().kids.set(t.id, t);
    const open = foldOpen.has(t.id);
    const html = '<div class="fold" data-task="' + t.id + '" data-conv="' + t.id + '" data-created="' + (t.created || 0) + '"><button class="foldbtn" aria-expanded="' + open + '"><span>' + esc(t.messages.length + ' 条消息往来：') + '</span>' + stillImg(mainId(), 20) + '<b class="mname" data-raw>' + esc(mainName()) + '</b><span class="fst">· ' + (F_ST[t.state] || '') + '</span><svg class="i chev' + (open ? ' up' : '') + '"><use href="#i-chev"/></svg></button><div class="foldbody"' + (open ? '' : ' hidden') + '>' + t.messages.map((m: Json) => msgHTML(m, t.id)).join('') + '</div></div>';
    const el = htmlEl(html);
    placeFold(el);
    el.querySelector('.foldbtn')!.addEventListener('click', () => {
      const body = el.querySelector('.foldbody') as HTMLElement, op = !!body.hidden; body.hidden = !op;
      el.querySelector('.foldbtn')!.setAttribute('aria-expanded', String(op)); el.querySelector('.chev')!.classList.toggle('up', op);
      if (op) foldOpen.add(t.id); else foldOpen.delete(t.id);
    });
    scan(el);
  }
}

// 每秒：计时器走字、黑话标签换一换
setInterval(() => {
  document.querySelectorAll<HTMLElement>('#feed .timer, #board .timer').forEach((t) => { t.textContent = dur(Date.now() - Number(t.dataset.start)); });
  const c = C().conv;
  if (c) document.querySelectorAll<HTMLElement>('#feed [data-fun]').forEach((x) => { const m = c.messages.find((y: Json) => y.id === x.dataset.fun); if (m) { const v = funLabel(m); if (x.textContent !== v) x.textContent = v; } });
}, 1000);

// ---------------------------------------------------------------- 消息里的按钮（一个监听管全部）
export type FeedHooks = { openConv: (id: string) => void; openMate: (id: string) => void; openFile: (rel: string, conv: string) => void; openPreview: (rel: string, conv: string) => void; setInput: (text: string) => void; openMemory: () => void; openSkill: (k: Json) => void; distillSkill: (msg: string) => void };
const convAt = (b: Element) => { const r = b.closest('[data-conv]') as HTMLElement | null; return (r && r.dataset.conv) || C().cur || ''; };
// 每条回复右边的 ⋯：引用、复制；主脑的回答还能「让大家讨论一下」（其他大脑先各自独立作答，再和主脑一起讨论出团队结论）
// 5.7.4 同一个菜单也用在右键上：任何一条消息、外部消息的某一行、草稿卡片，右键 → 引用 / 复制
function showMenu(html: string, at: HTMLElement | { x: number; y: number }, pick: (k: string) => void) {
  let m = document.getElementById('msgMenu');
  if (!m) { m = document.createElement('div'); m.id = 'msgMenu'; m.className = 'popmenu msgmenu'; m.setAttribute('role', 'menu'); document.body.appendChild(m); }
  const box = m;
  box.innerHTML = html;
  box.hidden = false; box.classList.add('show');
  const w = box.offsetWidth, hh = box.offsetHeight;
  if (at instanceof HTMLElement) {
    const r = at.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    box.style.top = (r.bottom + 4 + hh > innerHeight ? Math.max(8, r.top - hh - 4) : r.bottom + 4) + 'px';
  } else {
    box.style.left = Math.max(8, Math.min(at.x, innerWidth - w - 8)) + 'px';
    box.style.top = (at.y + hh + 8 > innerHeight ? Math.max(8, at.y - hh) : at.y) + 'px';
  }
  const shut = () => { box.hidden = true; box.classList.remove('show'); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', key, true); };
  const off = (e: Event) => { if (!box.contains(e.target as Node)) shut(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
  setTimeout(() => { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', key, true); }, 0);
  box.onclick = (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-mm]'); if (!b) return; shut(); pick(b.dataset.mm || ''); };
}
const mi = (k: string, ico: string, label: string) => `<button type="button" role="menuitem" data-mm="${k}">${ico}<span>${tz(label)}</span></button>`;
const MI_QUOTE = () => mi('quote', QICO, '引用');
const MI_COPY = () => mi('copy', '<svg class="i"><use href="#p-copy"/></svg>', '复制');
const copyOut = (s: string) => navigator.clipboard.writeText(s).then(() => toast('已复制'), () => toast('复制不了'));
function msgMenu(btn: HTMLElement) {
  const id = btn.dataset.mmore || '', conv = convAt(btn);
  const msg = (convMsgs(conv) || []).find((x) => x.id === id);
  const q = msg ? quotePreview(conv, msg) : null;
  showMenu((btn.dataset.meet ? mi('meet', '<svg class="i"><use href="#i-meet"/></svg>', '让大家讨论一下') : '') + (q ? MI_QUOTE() : '') + MI_COPY(), btn, (k) => {
    if (k === 'copy') { copyOut(String((msg && msg.text) || '')); return; }
    if (k === 'quote') { setQuote(q); return; }
    btn.dataset.meet = '';
    post('discuss', { conv, msg: id }).then((j) => { if (j.error) { toast(j.error); btn.dataset.meet = '1'; } });
  });
}

// ---------------------------------------------------------------- 引用（5.7.4）
// 老板 2026-11-12："我要回复的内容可能需要指定一下我是对哪一句进行的回答，类似微信的引用"。
// 选好的那一条放在聊天数据里（quote），输入框上方出一条小条（Chat.tsx），发出去时带上编号，后台按编号取原文。
// 这个元素属于哪条消息（#feed 里每条消息一个节点，记在 nodes 里）
function msgOf(el: Element): { conv: string; msg: Json } | null {
  for (const [key, node] of nodes) {
    if (node !== el && !node.contains(el)) continue;
    const i = key.indexOf(':'), conv = key.slice(0, i), id = key.slice(i + 1);
    const msg = (convMsgs(conv) || []).find((x) => x.id === id);
    return msg ? { conv, msg } : null;
  }
  return null;
}
// 小条上先显示的"引用了什么"（发出去以后以后台取到的为准）。row = 外部消息的编号，card = 第几张卡片
function quotePreview(conv: string, m: Json, row?: number, card?: number): Json | null {
  if (m.status === 'running') return null;
  const cur = C().cur || '';
  const base: Json = { forConv: cur, msg: m.id, ...(conv && conv !== cur ? { conv } : {}) };
  if (row != null) {
    const x = (m.inbox || []).find((r: Json) => Number(r.n) === Number(row));
    return x ? { ...base, row: x.n, label: `${tz(x.src === 'feishu' ? '飞书' : '钉钉')} · ${x.fromName || ''} #${x.n}`, text: String(x.text || '') } : null;
  }
  if (card != null) {
    const k = (m.cards || [])[card];
    return k && (k.text || k.title) ? { ...base, card, label: k.type === 'draft' ? `${tz('草稿')} · ${k.to || k.channelName || ''}` : tz('卡片'), text: String(k.text || k.title) } : null;
  }
  const files = [...(m.files || []), ...(m.attachments || [])].map((f: Json) => f.name).filter(Boolean);
  const text = String(m.text || '').trim() || (files.length ? files.slice(0, 3).join('、') : (m.taskRef && m.taskRef.title) || '');
  if (!text) return null;
  const label = m.taskRef ? `${tz('事项')}「${m.taskRef.title || ''}」` : m.meetingRef ? m.meetingRef.title : m.from === 'boss' ? tz('你自己说的') : m.from === 'system' ? tz('系统提示') : nameOf(m.from);
  return { ...base, label, text };
}
export function setQuote(q: Json | null) {
  C().set({ quote: q });
  if (q) setTimeout(() => { try { (document.getElementById('input') as HTMLTextAreaElement).focus(); } catch (_) {} }, 0);
}
// 右键：点在哪条消息（哪一行外部消息、哪张草稿）上，就引用 / 复制哪一条。输入框和链接上不拦，留给系统自己的菜单
export function onFeedMenu(e: MouseEvent) {
  const t = e.target as Element;
  if (!t || !t.closest || t.closest('textarea,input,[contenteditable="true"],a[href]')) return;
  const hit = msgOf(t);
  if (!hit) return;
  const rowEl = t.closest('.ibrow[data-ibn]') as HTMLElement | null, cardEl = t.closest('[data-qcard]') as HTMLElement | null;
  const row = rowEl ? Number(rowEl.dataset.ibn) : undefined, card = !rowEl && cardEl ? Number(cardEl.dataset.qcard) : undefined;
  const q = quotePreview(hit.conv, hit.msg, row, card);
  const picked = String(window.getSelection ? window.getSelection() : '').trim();
  const text = picked || (q ? String(q.text || '') : String(hit.msg.text || ''));
  if (!q && !text) return;
  e.preventDefault();
  showMenu((q ? MI_QUOTE() : '') + (text ? MI_COPY() : ''), { x: e.clientX, y: e.clientY }, (k) => { if (k === 'quote') setQuote(q); else if (k === 'copy') copyOut(text); });
}
// 侧栏"任务"里点了主脑派出去的那件事：停在这件事的卡片上（卡片是一条带 taskRef 的系统消息）
export function revealTask(task: string) {
  const st = C();
  const m = st.conv && (st.conv.messages || []).find((x: Json) => x.from === 'system' && x.taskRef && x.taskRef.conv === task);
  if (m) jumpToQuote(st.cur || '', m.id);
}
// 点气泡上方的那块引用：跳回原消息（还没画出来的老消息先往上补），亮一下
function jumpToQuote(conv: string, id: string, row?: string) {
  const key = conv + ':' + id;
  const node = () => { const n = nodes.get(key); return n && n.isConnected ? n : null; };
  while (!node() && older.length) loadOlder(MORE * 4);
  const el = node();
  if (!el) { toast('原消息不在这个对话里'); return; }
  const target = (row && (el.querySelector(`.ibrow[data-ibn="${Number(row)}"]`) as HTMLElement | null)) || el;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.add('qhit');
  setTimeout(() => target.classList.remove('qhit'), 2000);
}

// 在草稿框里改完、点到别处：先把改过的字记到后台（不重画；老板可能正要点"发送"）
export function onFeedBlur(e: FocusEvent) {
  const ta = e.target as HTMLTextAreaElement | null;
  if (!ta || !ta.dataset || !ta.dataset.ibbody || ta.value === ta.defaultValue || !ta.value.trim()) return;
  const v = ta.value.trim();
  ta.defaultValue = ta.value;
  const hit = msgOf(ta);
  const row = hit && (hit.msg.inbox || []).find((x: Json) => x.id === ta.dataset.ibbody);
  if (row) row.draft = v;
  post('inbox/act', { id: ta.dataset.ibbody, act: 'draft', text: v }).catch(() => {});
}
export function onFeedClick(e: MouseEvent, h: FeedHooks) {
  const t = e.target as Element;
  const ban = t.closest('#askCards [data-bans]') as HTMLElement | null;
  if (ban) { const card = ban.closest('.bask') as HTMLElement; card.classList.add('done'); post('browser/answer', { id: card.dataset.id, answer: ban.dataset.bans }); return; }
  const mc = t.closest('[data-mcopy]') as HTMLElement | null;
  if (mc) {
    const msg = (convMsgs(convAt(mc)) || []).find((x) => x.id === mc.dataset.mcopy);
    navigator.clipboard.writeText(String((msg && msg.text) || '')).then(() => { mc.dataset.done = ''; setTimeout(() => { delete mc.dataset.done; }, 1500); }, () => toast('复制不了'));
    return;
  }
  const mm = t.closest('[data-mmore]') as HTMLElement | null;
  if (mm) { msgMenu(mm); return; }
  const qj = t.closest('[data-qjump]') as HTMLElement | null;
  if (qj) { jumpToQuote(qj.dataset.qconv || convAt(qj), qj.dataset.qjump || '', qj.dataset.qrow); return; }
  const ibq = t.closest('[data-ibq]') as HTMLElement | null;
  if (ibq) { const hit = msgOf(ibq); if (hit) setQuote(quotePreview(hit.conv, hit.msg, Number(ibq.dataset.ibq))); return; }
  if (t.closest('[data-quote-work]')) { const hit = msgOf(t); if (hit) setQuote(quotePreview(hit.conv, hit.msg)); return; }
  const b = t.closest('[data-try],[data-escalate],[data-decide],[data-plan],[data-openmem],[data-img],a.flink,[data-reveal],[data-preview],[data-openmeet],[data-gomate],[data-openskill],[data-saveskill],[data-remcancel],[data-iblink],[data-ibsend],[data-ibskip],[data-opencanvas],[data-hcmsg],[data-rtid],[data-openskills],[data-hoconv]') as HTMLElement | null;
  if (!b) return;
  const d = b.dataset;
  if (d.try !== undefined) { h.setInput(b.textContent || ''); return; }
  if (d.escalate) { (b as HTMLButtonElement).disabled = true; post('discuss', { conv: convAt(b), msg: d.escalate }).then((j) => { if (j.error) { toast(j.error); (b as HTMLButtonElement).disabled = false; } }); return; }
  if (d.decide) {
    const row = b.closest('.row') || b.parentElement!;
    row.querySelectorAll<HTMLButtonElement>('[data-decide]').forEach((x) => { x.disabled = true; });
    post('decide', { conv: convAt(b), msg: d.decide, option: d.key }).then((j) => { if (j.error) { toast(j.error); row.querySelectorAll<HTMLButtonElement>('[data-decide]').forEach((x) => { x.disabled = false; }); } });
    return;
  }
  if (d.plan) {
    const row = b.closest('.row') || b.parentElement!;
    row.querySelectorAll<HTMLButtonElement>('[data-plan]').forEach((x) => { x.disabled = true; });
    post('plan', { conv: convAt(b), msg: d.plan, action: d.act }).then((j) => { if (j.error) { toast(j.error); row.querySelectorAll<HTMLButtonElement>('[data-plan]').forEach((x) => { x.disabled = false; }); } });
    return;
  }
  if (d.openmem !== undefined) { h.openMemory(); return; }
  if (d.img) { e.preventDefault(); h.openPreview(d.rel || '', d.pconv || convAt(b)); return; }
  if (b.matches('a.flink')) { e.preventDefault(); h.openFile(d.file || '', C().cur || ''); return; }
  if (d.reveal) { post('open', { conv: d.pconv || convAt(b), file: d.reveal, reveal: d.infolder ? true : undefined }); return; }
  if (d.preview) { h.openPreview(d.preview, d.pconv || convAt(b)); return; }
  if (d.openmeet) { h.openConv(d.openmeet); return; }
  if (d.gomate) { h.openMate(d.gomate); return; }
  if (d.hoconv) { h.openConv(d.hoconv); return; }
  if (d.openskill !== undefined) { const k = C().skills.find((x) => x.id === d.openskill); if (k) h.openSkill(k); else toast('这个技能已经不在技能库里了'); return; }
  if (d.saveskill) { h.distillSkill(d.saveskill); return; }
  // 外部消息上的链接按钮（去审批 / 入会 / 看听记…）：让电脑打开那条原链接，钉钉的会跳到钉钉里
  if (d.iblink) { post('inbox/open', d.ibid ? { id: d.ibid, i: Number(d.iblink) } : { conv: convAt(b), msg: d.ibmsg, i: Number(d.iblink) }).then((j) => { if (j.error) toast(j.error); }); return; }
  if (d.ibsend || d.ibskip) {
    const row = b.closest('.ibrow') || b.parentElement!;
    row.querySelectorAll<HTMLButtonElement>('button').forEach((x) => { x.disabled = true; });
    // 发的是框里现在的字（老板可能直接在框里改过）
    const ed = d.ibsend ? (row.querySelector('textarea[data-ibbody]') as HTMLTextAreaElement | null) : null;
    post('inbox/act', { id: d.ibsend || d.ibskip, act: d.ibsend ? 'send' : 'skip', ...(ed && ed.value.trim() ? { text: ed.value.trim() } : {}) }).then((j) => { if (j.error) { toast(j.error); row.querySelectorAll<HTMLButtonElement>('button').forEach((x) => { x.disabled = false; }); } });
    return;
  }
  if (d.openskills !== undefined) { const g = (window as any).goSet; if (typeof g === 'function') g('skills'); return; }
  if (d.opencanvas) { try { localStorage.setItem('hola5.canvas', d.opencanvas); } catch (_) {} beforeSwap('create'); location.hash = 'create'; location.reload(); return; }
  if (d.rtid) {
    const card = b.closest('.hcard') || b.parentElement!;
    card.querySelectorAll<HTMLButtonElement>('button').forEach((x) => { x.disabled = true; });
    post('routines/act', { id: d.rtid, act: d.rtact }).then((j) => { if (j.error) { toast(j.error); card.querySelectorAll<HTMLButtonElement>('button').forEach((x) => { x.disabled = false; }); } });
    return;
  }
  if (d.hcmsg) {
    const card = b.closest('.hcard') || b.parentElement!;
    const ed = card.querySelector('textarea.hc-ed') as HTMLTextAreaElement | null;
    const base = { conv: convAt(b), msg: d.hcmsg, card: Number(d.hccard) };
    const lock = (on: boolean) => card.querySelectorAll<HTMLButtonElement>('button').forEach((x) => { x.disabled = on; });
    if (d.hcact === 'revise') {
      const title = d.hctitle || '事情';
      const step = d.hcstep || '';
      C().set({
        quote: {
          forConv: C().cur,
          msg: d.hcmsg,
          conv: convAt(b),
          card: Number(d.hccard),
          label: `${tz('修改方案')} · ${title}`,
          text: step || title,
        },
      });
      const inp = document.getElementById('input') as HTMLTextAreaElement | null;
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'nearest' }); }
      return;
    }
    if (d.hccopy) { const txt = ed ? ed.value : ''; navigator.clipboard.writeText(txt).then(() => toast('已复制，去发吧'), () => toast('复制没成功，手动选中复制一下')); post('card/act', { ...base, act: 'copied' }); return; }
    // 办事卡：登录类的同时打开设置 → 连接，让老板看到授权网址
    // 5.2.6 出图 / 视频还没填 Key：打开 设置 → 接入 AI，滚到 ④ 出图 · 视频
    if (d.hcgo === 'open-create-keys') { const g = (window as any).goSet; if (typeof g === 'function') { g('ai'); setTimeout(() => document.getElementById('aiCreate')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 300); } post('card/act', { ...base, act: 'go' }); return; }
    if (d.hcgo) { const g = (window as any).goSet; if (typeof g === 'function') g('connect'); if (d.hcgo === 'open-connect' || b.textContent === '去看看') { if (d.hcgo === 'open-connect') post('card/act', { ...base, act: 'go' }); return; } }
    lock(true);
    const p = d.hcsend ? post('card/send', { ...base, text: ed ? ed.value : undefined }) : post('card/act', { ...base, act: d.hcact, item: d.hcitem != null ? Number(d.hcitem) : undefined });
    p.then((j) => { if (j.error) { toast(j.error); lock(false); } });
    return;
  }
  if (d.remcancel) { (b as HTMLButtonElement).disabled = true; post('remind/cancel', { id: d.remcancel }).then((j) => { if (j.error) { toast(j.error); (b as HTMLButtonElement).disabled = false; } }); return; }
}

export function markRead() { markSeen(C().cur); bump(); }
