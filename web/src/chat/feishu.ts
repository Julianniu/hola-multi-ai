// 飞书桥（5.1）的页面部分：设置 → 连接里的飞书卡（装命令行 → 扫码建机器人 / 填钥匙 → 配对 → 什么时候发到飞书）、
// 到点提醒弹系统通知、告诉后台"老板在看"（老板不在电脑前时，要他处理的事才发到飞书）。
// 卡片是老页面风格的一块固定结构（#feishuBox 在 dialogs.html 里），文字写中文，靠 i18n.js 的词典翻成英文
import { get, post, onEvent, type Json } from '../api.ts';
import { esc, toast } from './util.ts';
import { translateIn } from './i18n.ts';
import { openConv } from './actions.ts';

let fs: Json | null = null;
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
  return head + `<div class="fsrow"><span class="fsst ok">已绑定你的飞书</span></div>
    <div class="fsrow"><span class="fsst">什么时候发到飞书</span><select data-fs="push">${opts}</select></div>
    <div class="fsrow"><button type="button" class="btn" data-fs="test">发一条测试消息</button><button type="button" class="btn" data-fs="unbind">解除绑定</button></div>${s.error ? `<div class="fsst bad" data-raw>${esc(s.error)}</div>` : ''}`;
}
function render() {
  const b = box();
  if (!b || !fs) return;
  const f = document.getElementById('sFeishuField');
  if (f) f.hidden = false;
  b.innerHTML = html(fs);
  translateIn(b);
}
async function refresh() { try { fs = await get('feishu'); render(); } catch (_) {} }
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
}
function onChange(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.dataset.fs === 'on') act('set', { on: t.checked });
  if (t.dataset.fs === 'push') act('set', { push: t.value });
}

// 老板在看：页面在前台而且有焦点。每分钟报一次，切回来时马上报
let lastPing = 0;
function ping(force?: boolean) {
  const active = document.visibilityState === 'visible' && document.hasFocus();
  if (!active || (!force && Date.now() - lastPing < 20000)) return;
  lastPing = Date.now();
  post('presence', { active: true }).catch(() => {});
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
  if (b) { b.addEventListener('click', onClick); b.addEventListener('change', onChange); }
  onEvent((ev: Json) => {
    if (ev.type === 'feishu') { fs = ev.feishu; render(); }
    if (ev.type === 'notify') notify(ev);
    if (ev.type === 'init') refresh();
  });
  refresh();
  setInterval(() => ping(), 60000);
  window.addEventListener('focus', () => ping(true));
  document.addEventListener('visibilitychange', () => ping(true));
  ping(true);
}
