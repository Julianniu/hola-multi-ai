// 5.3.0 在主脑私聊里把技能链接交给 Hola（老板 2026-11-09："我去 github 上找个 skill 或者 huggingface 找一个 skill 直接把链接给 hola，然后安装好，我在技能库能看见"）。
// 主脑的回复里单独一行写【装技能】链接，Hola 把这一行收起来，下载链接里的技能、整个文件夹装进技能库，回复下面放一张卡片（装好了哪些 / 没装上的原因）。
// 下载和导入在 lib/skills.js（fetchSkillUrl / importSkillDirs），和 技能库 → 导入 → 粘贴链接 是同一套。
import core from '../core.js';
import convsMod from '../convs.js';
import engine from '../engine.js';
import prompts from '../prompts.js';
import skills from '../skills.js';

const { T } = core;
const { update } = convsMod;

const TAG = /^[ \t>*_-]*【\s*装技能\s*】[ \t]*(\S+)[^\n]*\n?/gm;
const URL_RE = /https?:\/\/[^\s<>"'）)】]+/;

function take(hub: any, msg: any) {
  if (!msg || msg.status !== 'done' || !TAG.test(msg.text || '')) { TAG.lastIndex = 0; return; }
  TAG.lastIndex = 0;
  const urls: string[] = [];
  msg.text = String(msg.text).replace(TAG, (_x: string, body: string) => {
    const m = String(body).match(URL_RE);
    if (m && urls.length < 5 && !urls.includes(m[0])) urls.push(m[0].replace(/[。，,.;；]+$/, ''));
    return '';
  }).trim() || msg.text;
  if (!urls.length) { update(hub, msg); return; }
  msg.skillLinks = urls.map((url) => ({ url, status: 'loading' }));
  update(hub, msg);
  urls.forEach((url, i) => {
    skills.installSkillUrl(url).then((r: any) => {
      const names = (r.imported || []).map((x: any) => x.name);
      const bad = (r.failed || []).map((x: any) => x.error).filter(Boolean);
      msg.skillLinks[i] = names.length
        ? { url, status: 'done', from: r.from, names, ids: (r.imported || []).map((x: any) => x.id), more: Math.max(0, r.found - 30), note: bad.length ? bad[0] : '' }
        : { url, status: 'failed', from: r.from, error: bad[0] || T('没装上', 'Nothing was installed') };
    }, (e: any) => {
      msg.skillLinks[i] = { url, status: 'failed', error: String((e && e.message) || e).slice(0, 300) };
    }).finally(() => update(hub, msg));
  });
}

// 只在主脑私聊的普通回合里告诉主脑有这一行可写（会议、别的对话的提示词不变）
prompts.addTailHook((c: any, _m: any, turn: any) => {
  if (c.kind !== 'hub' || turn.reason !== 'main') return '';
  return `

【装技能】老板发来 GitHub / Hugging Face 上某个技能（skill）的链接、要装进技能库时，在回复里单独起一行写：
【装技能】链接
Hola 会下载链接里带 SKILL.md 的技能文件夹（连脚本一起）装进技能库，并在你的回复下面告诉老板装好了哪些。你只说一句"我来装"就行，不用自己下载、不用解释怎么装。`;
});

let started = false;
export function startSkillLinks() {
  if (started) return;
  started = true;
  engine.hubHooks.push(take);
}
