// 飞书桥（5.1）的页面部分：设置 → 连接里的飞书卡（装命令行 → 扫码建机器人 / 填钥匙 → 配对 → 什么时候发到飞书）、
// 到点提醒弹系统通知、告诉后台"老板在看"（老板不在电脑前时，要他处理的事才发到飞书）。
// 卡片是老页面风格的一块固定结构（#feishuBox 在 dialogs.html 里），文字写中文，靠 i18n.js 的词典翻成英文
import { get, post, onEvent, type Json } from '../api.ts';
import { esc, toast } from './util.ts';
import { translateIn } from './i18n.ts';
import { openConv } from './actions.ts';

let fs: Json | null = null;
let ib: Json | null = null; // 外部消息（钉钉 / 飞书里找你的）的状态
let showKeys = false;
const box = () => document.getElementById('feishuBox');

const PUSH = [['away', '我不在电脑前时（推荐）'], ['always', '主脑私聊里的每条都发'], ['reply', '只回我在飞书里问的']];
function html(s: Json) {
  if (!s.installed) {
    return `<div class="fsrow"><span class="fsst">这台电脑还没装飞书命令行（飞书官方出的，装一次就行）</span></div>
      <div class="fsrow"><button type="button" class="btn pri" data-fs="install"${s.installing ? ' disabled' : ''}>${s.installing ? '正在安装…' : '一键安装'}</button></div>${s.error ? `<div class="fsst bad" data-raw>${esc(s.error)}</div>` : ''}`;
  }
  if (!s.app) {
    const c = s.creating;
    const scan = c && !c.done && c.url
      ? `<div class="fsrow"><span class="fsst">打开授权页，用飞书扫码确认，HolaBot 会自动建好你的机器人：</span></div><div class="fsrow"><a class="btn pri" href="${esc(c.url)}" target="_blank" rel="noopener">打开授权页</a><button type="button" class="btn" data-fs="cancel">取消</button></div>`
      : `<div class="fsrow"><button type="button" class="btn pri" data-fs="create">用飞书扫码，新建我的机器人</button><button type="button" class="btn" data-fs="keys">我有企业自建应用，填钥匙</button></div>${c && c.done && !c.ok && c.error ? `<div class="fsst bad" data-raw>${esc(c.error)}</div>` : ''}`;
    const keys = showKeys ? `<div class="fskeys"><input id="fsAppId" placeholder="App ID（cli_ 开头）" autocomplete="off"><input id="fsSecret" type="password" placeholder="App Secret" autocomplete="off"><button type="button" class="btn pri" data-fs="savekeys">连接</button></div><small>在飞书开放平台的应用里："凭证与基础信息"有 App ID 和 App Secret；"事件与回调"选"使用长连接接收事件"，添加"接收消息"事件；权限里开通机器人收发单聊消息；然后发布版本。</small>` : '';
    return scan + keys + (s.error && !c ? `<div class="fsst bad" data-raw>${esc(s.error)}</div>` : '');
  }
  const conn = s.listen && s.listen.ready ? '<span class="fsst ok">已连上飞书</span>' : s.on ? `<span class="fsst bad">${s.listen && s.listen.error ? '<span>飞书连接有问题：</span><span data-raw>' + esc(s.listen.error) + '</span>' : '正在连飞书…'}</span>` : '<span class="fsst">已关闭</span>';
  const head = `<div class="fsrow"><span class="fsst">应用 <span data-raw>${esc(s.app.appId)}</span></span>${conn}<label class="fsst"><input type="checkbox" data-fs="on"${s.on ? ' checked' : ''} style="width:auto;margin:0 4px 0 0">开启</label></div>`;
  if (!s.bound) {
    return head + `<div class="fsrow"><span class="fsst">在飞书里找到你的机器人，私聊发这 6 位数字完成绑定：</span></div><div class="fsrow"><span class="fspair" data-raw>${esc(s.pair)}</span></div><small>只有发对配对码的那个人能使唤 Hola，别人发的消息一律不理。</small>`;
  }
  const opts = PUSH.map(([v, l]) => `<option value="${v}"${s.push === v ? ' selected' : ''}>${l}</option>`).join('');
  // 5.1.9 草稿卡片上的"发送 / 不发"按钮：飞书要在应用里开"卡片回传交互"才把点击交给 Hola
  // 飞书命令行会给一个"扫码开通"的网址（open.feishu.cn/page/launcher?…），有就直接给这个
  const scanUrl = ((s.cards && s.cards.error) || '').match(/https:\/\/open\.feishu\.cn\/page\/launcher\?[^\s）)"'<>]+/);
  const cards = s.on && s.cards && !s.cards.ready && !s.cards.running
    ? `<div class="fsrow"><span class="fsst bad">飞书卡片上的按钮还点不了：要给这个应用开"卡片回传交互"。</span></div>${scanUrl
      ? `<small>点下面的按钮，用飞书扫码确认就开好了；开好后一分钟内自动连上，不用重启。</small><div class="fsrow"><a class="btn pri" href="${esc(scanUrl[0])}" target="_blank" rel="noopener">扫码开通卡片按钮</a></div>`
      : `<small>打开下面的链接 → 事件与回调 → 回调配置 → 订阅方式选"使用长连接接收回调" → 添加回调"卡片回传交互" → 发布版本。开好后一分钟内自动连上。</small><div class="fsrow"><a class="btn" href="https://open.feishu.cn/app/${esc(s.app.appId)}/event" target="_blank" rel="noopener">打开这个应用的事件与回调</a></div>`}`
    : s.cards && s.cards.ready ? `<div class="fsrow"><span class="fsst ok">卡片按钮已连上：草稿可以直接在飞书里点"发送"</span></div><small>点了没反应，就是应用里还没开"卡片回传交互"：事件与回调 → 回调配置 → 使用长连接接收回调 → 添加"卡片回传交互" → 发布版本。</small><div class="fsrow"><a class="btn" href="https://open.feishu.cn/app/${esc(s.app.appId)}/event" target="_blank" rel="noopener">打开这个应用的事件与回调</a></div>` : '';
  return head + cards + `<div class="fsrow"><span class="fsst ok">已绑定你的飞书</span></div>
    <div class="fsrow"><span class="fsst">什么时候发到飞书</span><select data-fs="push">${opts}</select></div>
    <div class="fsrow"><button type="button" class="btn" data-fs="test">发一条测试消息</button><button type="button" class="btn" data-fs="unbind">解除绑定</button></div>${s.error ? `<div class="fsst bad" data-raw>${esc(s.error)}</div>` : ''}` + groupsHTML(s);
}
// 5.7.3 飞书群里 @机器人：它是你自己的助手，你 @它 = 让它干活；别人 @它默认不理，按群放开后只回答问题
function groupsHTML(s: Json) {
  const g = s.groups || { groups: [], atAll: false };
  const rows = (g.groups || []).map((x: Json) => `<div class="fsrow fsgroup"><span class="fsst" data-raw>${esc(x.name || x.id)}</span><label class="fsst"><input type="checkbox" data-fsg="${esc(x.id)}"${x.open ? ' checked' : ''} style="width:auto;margin:0 4px 0 0">群友 @它也回答</label></div>`).join('');
  return `<div class="fsrow" id="fsGroups"><b class="fsst">在飞书群里 @它</b></div>
    <small>把机器人拉进群，在群里 @它就行。你 @它和私聊一样，它去干活，回复发在群里。别人 @它默认不理；在下面按群放开后，它只回答问题，不看你的邮件、消息和文件，也不替你做事，要你处理的会在飞书助手里记一笔。</small>
    ${rows || '<div class="fsrow"><span class="fsst">还没有群：在群里 @它一次，那个群就会出现在这里。</span></div>'}
    <div class="fsrow"><label class="fsst"><input type="checkbox" data-fs="atall"${g.atAll ? ' checked' : ''} style="width:auto;margin:0 4px 0 0">有人 @所有人 时也算叫它</label></div>`;
}
// 飞书卡下面：以你本人的身份接 @我、私聊我的消息
const sw = (k: string, on: boolean, label: string) => `<label class="fsst"><input type="checkbox" data-ib="${k}"${on ? ' checked' : ''} style="width:auto;margin:0 4px 0 0">${label}</label>`;
function feishuInboxHTML() {
  if (!fs || !fs.app || !ib) return '';
  const me = ib.feishu && ib.feishu.me, au = ib.feishu && ib.feishu.auth;
  const head = '<div class="fsrow"><b class="fsst">@我、私聊我的消息也交给 Hola</b></div>';
  if (me && ib.cfg.feishu) return head + `<div class="fsrow"><span class="fsst ok"><span>已授权：</span><span data-raw>${esc(me.name || '')}</span></span>${sw('feishu', true, '开启')}${sw('autoReply', ib.cfg.autoReply, '简单的（收到、好的）让 Hola 直接回')}</div>${ib.errors && ib.errors.feishu ? `<div class="fsst bad" data-raw>${esc(ib.errors.feishu)}</div>` : ''}`;
  if (me) return head + `<div class="fsrow">${sw('feishu', false, '开启')}</div>`;
  if (au && !au.done && au.url) return head + `<div class="fsrow"><span class="fsst">打开授权页，用飞书确认，Hola 就能看到 @你 和私聊你的消息，并以你的名义回复：</span></div><div class="fsrow"><a class="btn pri" href="${esc(au.url)}" target="_blank" rel="noopener">打开授权页</a></div>`;
  return head + `<div class="fsrow"><button type="button" class="btn" data-fs="userauth">授权读取</button><span class="fsst">机器人看不到它不在的群，所以要以你本人的身份读</span></div>${au && au.done && !au.ok && au.error ? `<div class="fsst bad" data-raw>${esc(au.error)}</div>` : ''}`;
}
function dingHTML() {
  if (!ib) return '';
  const d = ib.dingtalk || {};
  if (!d.installed) return `<div class="fsrow"><span class="fsst">这台电脑还没装钉钉命令行（钉钉官方出的）</span></div><div class="fsrow"><button type="button" class="btn pri" data-ding="install"${d.installing ? ' disabled' : ''}>${d.installing ? '正在安装…' : '一键安装'}</button></div>`;
  if (!d.loggedIn) {
    const l = d.login;
    if (l && !l.done && l.url) return `<div class="fsrow"><span class="fsst">打开登录页，用钉钉扫码确认：</span></div><div class="fsrow"><a class="btn pri" href="${esc(l.url)}" target="_blank" rel="noopener">打开登录页</a></div>`;
    return `<div class="fsrow"><button type="button" class="btn pri" data-ding="login">用钉钉扫码登录</button></div>${l && l.done && !l.ok && l.error ? `<div class="fsst bad" data-raw>${esc(l.error)}</div>` : ''}`;
  }
  const st = d.streams || {}, dm = st['all-direct'], at = st['at-me'], live = dm?.ready && at?.ready;
  const err = [dm,at].find(s => s?.error && !s.ready);
  const connecting = dm?.ready ? '私聊已连接，群 @ 正在连接…' : at?.ready ? '群 @ 已连接，私聊正在连接…' : '正在连钉钉…';
  return `<div class="fsrow"><span class="fsst ${ib.cfg.dingtalk ? (live ? 'ok' : err ? 'bad' : '') : ''}">${ib.cfg.dingtalk ? (live ? '已连上钉钉' : connecting) : '已登录'}</span>${sw('dingtalk', ib.cfg.dingtalk, '开启')}</div>
    ${ib.cfg.dingtalk && err ? `<div class="fsst bad" data-raw>${esc(err.error)}</div>` : ''}
    <div class="fsrow">${sw('ding', ib.cfg.ding, '未读的 DING 也交给 Hola（定期检查）')}${sw('autoReply', ib.cfg.autoReply, '简单的（收到、好的）让 Hola 直接回')}</div>${ib.errors && ib.errors.dingtalk ? `<div class="fsst bad" data-raw>${esc(ib.errors.dingtalk)}</div>` : ''}`;
}
function render() {
  const b = box();
  if (b && fs) {
    const f = document.getElementById('sFeishuField');
    if (f) f.hidden = false;
    b.innerHTML = html(fs) + feishuInboxHTML();
    translateIn(b);
  }
  const db = document.getElementById('dingBox');
  if (db && ib) {
    const f = document.getElementById('sDingField');
    if (f) f.hidden = false;
    db.innerHTML = dingHTML();
    translateIn(db);
  }
}
async function refresh() { try { [fs, ib] = await Promise.all([get('feishu'), get('inbox')]); render(); } catch (_) {} }
const ibAct = async (p: string, body: Json = {}) => {
  const j = await post('inbox/' + p, body);
  if (j.error) toast(j.error);
  if (j.inbox) { ib = j.inbox; render(); }
  return j;
};
const act = async (p: string, body: Json = {}) => {
  const j = await post('feishu/' + p, body);
  if (j.error) toast(j.error);
  if (j.feishu) { fs = j.feishu; render(); }
  return j;
};

function onClick(e: Event) {
  const b = (e.target as Element).closest('[data-fs]') as HTMLElement | null;
  if (!b || b.tagName === 'SELECT' || (b as HTMLInputElement).type === 'checkbox') return;
  const k = b.dataset.fs;
  if (k === 'install') { (b as HTMLButtonElement).disabled = true; b.textContent = '正在安装…'; act('install'); }
  else if (k === 'create') { (b as HTMLButtonElement).disabled = true; act('create').then((j) => { if (j.url) window.open(j.url, '_blank', 'noopener'); }); }
  else if (k === 'cancel') act('create/cancel');
  else if (k === 'keys') { showKeys = !showKeys; render(); }
  else if (k === 'savekeys') {
    const id = (document.getElementById('fsAppId') as HTMLInputElement).value.trim(), sec = (document.getElementById('fsSecret') as HTMLInputElement).value.trim();
    (b as HTMLButtonElement).disabled = true;
    act('keys', { appId: id, secret: sec }).then((j) => { if (!j.error) showKeys = false; (b as HTMLButtonElement).disabled = false; });
  }
  else if (k === 'test') act('test').then((j) => { if (j.ok) toast('发过去了，去飞书看看'); });
  else if (k === 'unbind') act('unbind');
  else if (k === 'userauth') { (b as HTMLButtonElement).disabled = true; ibAct('feishu-auth').then((j) => { if (j.url) window.open(j.url, '_blank', 'noopener'); }); }
}
function onDingClick(e: Event) {
  const b = (e.target as Element).closest('[data-ding]') as HTMLElement | null;
  if (!b) return;
  (b as HTMLButtonElement).disabled = true;
  if (b.dataset.ding === 'install') { b.textContent = '正在安装…'; ibAct('ding/install'); }
  if (b.dataset.ding === 'login') ibAct('ding/login').then((j) => { if (j.url) window.open(j.url, '_blank', 'noopener'); });
}
function onIbChange(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.dataset.ib) ibAct('set', { [t.dataset.ib]: t.checked });
}
function onChange(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.dataset.fs === 'on') act('set', { on: t.checked });
  if (t.dataset.fs === 'push') act('set', { push: t.value });
  if (t.dataset.fs === 'atall') act('groups/set', { atAll: t.checked });
  if (t.dataset.fsg) act('groups/set', { id: t.dataset.fsg, open: t.checked });
}

// 到点的提醒：页面不在前台时弹系统通知（桌面版 Mac / Windows 都行），点一下回到主脑私聊
function notify(ev: Json) {
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  const N = (window as any).Notification;
  if (!N) return;
  const show = () => { try { const n = new N(ev.title || 'HolaBot', { body: ev.body || '' }); n.onclick = () => { window.focus(); if (ev.conv) openConv(ev.conv); }; } catch (_) {} };
  if (N.permission === 'granted') show();
  else if (N.permission !== 'denied') N.requestPermission().then((p: string) => { if (p === 'granted') show(); });
}

let started = false;
export function startFeishu() {
  if (started) return;
  started = true;
  const b = box();
  if (b) { b.addEventListener('click', onClick); b.addEventListener('change', onChange); b.addEventListener('change', onIbChange); }
  const dbx = document.getElementById('dingBox');
  if (dbx) { dbx.addEventListener('click', onDingClick); dbx.addEventListener('change', onIbChange); }
  onEvent((ev: Json) => {
    if (ev.type === 'feishu') { fs = ev.feishu; render(); get('inbox').then((j) => { ib = j; render(); }).catch(() => {}); }
    if (ev.type === 'inbox') { ib = ev.inbox; render(); }
    if (ev.type === 'feishuGroups' && fs) { fs.groups = ev.groups; render(); }
    if (ev.type === 'notify') notify(ev);
    if (ev.type === 'init') refresh();
  });
  refresh();
}
