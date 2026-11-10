// 5.6 把主脑的记忆和成果通过聊天交给新队友 / 群 / 经典对话（老板 2026-11-10："主脑的记忆，和工作成果，我想通过聊天的方式继承给
// 新的队员或者群聊或者经典对话"，"就是记忆共享就行了，然后文件交付要人提供关键词后匹配合适的内容自动选择放进去就行了"）。
// 主脑的回复里单独一行写【交接】对象｜关键词，Hola 把这一行收起来，然后：
//   · 记忆共享：对方那个对话记上 c.inherit = { from: 主脑私聊 }。之后那边每次干活，提示词里都带着主脑私聊当时最新的记忆
//     和主脑记住的规矩（lib/prompts.js sharedText），不是抄一份，所以一直是同步的；
//   · 文件：按老板给的关键词，从主脑私聊和它派出去的事项里挑（文件名、带着这个文件的那条消息、事项标题、文件内容里有这个词），
//     最多 12 个，复制进对方的"附件"，对方那边出一条带着这些文件的消息。没给关键词就只共享记忆。
// 回复下面放一张卡片：交给了谁、放了哪些文件、去看看。
import fs from 'node:fs';
import path from 'node:path';
import core from '../core.js';
import convsMod from '../convs.js';
import membersMod from '../members.js';
import engine from '../engine.js';
import prompts from '../prompts.js';

const { T, settings } = core;
const { convs, childrenOf, ensureDm, createConv, convDir, saveConv, newMsg, update, finishAttachment, uniqueName, safeJoin, broadcastConvList, nameOf } = convsMod;
const { members, enabledIds } = membersMod;

const TAG = /^[ \t>*_-]*【\s*交接\s*】([^\n]*)\n?/gm;
const MAX_FILES = 12, MAX_BYTES = 300 * 1024 * 1024, READ_MAX = 400 * 1024;
const TEXT_EXT = /\.(md|markdown|txt|csv|tsv|json|html?)$/i;
const low = (s: any) => String(s || '').toLowerCase();

// 对象是谁：新对话：标题 → 开一个经典对话；群的名字；队友的名字；已有的经典对话
function target(hub: any, raw: string): { conv: any; kind: string; name: string } | null {
  const s = raw.replace(/^[「『"“【]|[」』"”】]$/g, '').trim();
  if (!s) return null;
  const neo = s.match(/^(?:新对话|新的对话|经典对话|经典|新建对话)\s*[:：]?\s*(.*)$/);
  if (neo) {
    const title = (neo[1] || '').trim().slice(0, 40) || T('主脑交接', 'Handed over by Hola');
    const old = [...convs.values()].find((c: any) => !c.kind && c.title === title);
    return { conv: old || createConv(title), kind: 'classic', name: title };
  }
  const groups = [...convs.values()].filter((c: any) => c.kind === 'group');
  const g = groups.find((c: any) => c.title === s) || groups.find((c: any) => low(c.title).includes(low(s)) || low(s).includes(low(c.title)));
  if (g) return { conv: g, kind: 'group', name: g.title };
  const main = settings.conclusionBy;
  const ids = enabledIds().filter((id: string) => id !== main);
  const id = ids.find((x: string) => low(members[x].name) === low(s)) || ids.find((x: string) => low(s).includes(low(members[x].name)) || low(members[x].name).includes(low(s)));
  if (id) return { conv: ensureDm(id), kind: 'dm', name: members[id].name };
  const classic = [...convs.values()].filter((c: any) => !c.kind);
  const c = classic.find((x: any) => x.title === s) || classic.find((x: any) => low(x.title).includes(low(s)));
  if (c) return { conv: c, kind: 'classic', name: c.title };
  return null;
}

// 按关键词挑文件：主脑私聊和它派出去的事项 / 开过的会里出现过的文件
function pick(hub: any, words: string[]) {
  const kws = words.map(low).filter(Boolean);
  if (!kws.length) return [];
  const seen = new Map<string, any>();
  for (const c of [hub, ...childrenOf(hub)]) {
    for (const m of c.messages || []) {
      // 队友做出来的在 files 里，老板发来的在 attachments 里
      for (const f of [...(m.files || []), ...(m.attachments || [])]) {
        if (!f || !f.path) continue;
        const owner = f.conv ? convs.get(f.conv) : c;
        const abs = owner && safeJoin(convDir(owner), f.path);
        if (!abs || abs.includes(path.sep + '.hola' + path.sep)) continue;
        let st; try { st = fs.statSync(abs); } catch (_) { continue; }
        if (!st.isFile()) continue;
        const name = low(f.name || path.basename(abs)), text = low(m.text), title = low((owner && owner.title) || '');
        let score = 0;
        for (const k of kws) { if (name.includes(k)) score += 5; if (text.includes(k)) score += 2; if (owner !== hub && title.includes(k)) score += 2; }
        const old = seen.get(abs);
        if (old) { old.score = Math.max(old.score, score); old.ts = Math.max(old.ts, m.ts || 0); continue; }
        seen.set(abs, { abs, name: f.name || path.basename(abs), size: st.size, ts: m.ts || 0, score, owner, rel: f.path, tv: f.textVersion, out: m.from !== 'boss' });
      }
    }
  }
  // 名字和消息里都没提到的：再看一眼文件内容（文字版，或者本来就是文字的小文件）
  for (const x of seen.values()) {
    if (x.score) continue;
    const src = x.tv ? safeJoin(convDir(x.owner), x.tv) : TEXT_EXT.test(x.abs) && x.size <= READ_MAX ? x.abs : null;
    if (!src) continue;
    let body = ''; try { body = low(fs.readFileSync(src, 'utf8').slice(0, READ_MAX)); } catch (_) {}
    for (const k of kws) if (body.includes(k)) x.score += 1;
  }
  const list = [...seen.values()].filter((x) => x.score > 0).sort((a, b) => b.score - a.score || Number(b.out) - Number(a.out) || b.ts - a.ts);
  const out: any[] = []; let bytes = 0; const names = new Set<string>();
  for (const x of list) {
    if (out.length >= MAX_FILES) break;
    if (names.has(x.name + ':' + x.size) || bytes + x.size > MAX_BYTES) continue;
    names.add(x.name + ':' + x.size); bytes += x.size; out.push(x);
  }
  return out;
}

function hand(hub: any, body: string) {
  const [who, ...rest] = body.split(/[｜|]/).map((s) => s.trim());
  const words = rest.join(' ').split(/[\s,，、;；]+/).map((s) => s.trim()).filter((s) => s && !/^(无|没有|不带文件|none)$/i.test(s)).slice(0, 8);
  const t = target(hub, who || '');
  if (!t) return { status: 'failed', target: who || '', error: T(`没找到「${who}」：对象要写队友的名字、群的名字，或者"新对话：标题"`, `Couldn't find "${who}": use a teammate's name, a group's name, or "新对话：title"`) };
  if (t.conv.id === hub.id) return { status: 'failed', target: t.name, error: T('这就是主脑自己的对话', "That is the main brain's own chat") };
  // 记忆共享：记一笔就行，之后那边的提示词每次都读主脑私聊最新的记忆
  t.conv.inherit = { from: hub.id, at: Date.now() };
  const files: any[] = [];
  const dir = path.join(convDir(t.conv), '附件');
  for (const x of pick(hub, words)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const name = uniqueName(dir, x.name);
      fs.copyFileSync(x.abs, path.join(dir, name));
      files.push(finishAttachment(t.conv, '附件/' + name));
    } catch (_) {}
  }
  saveConv(t.conv);
  const main = settings.conclusionBy && members[settings.conclusionBy] ? settings.conclusionBy : 'system';
  const mainName = settings.mainName || (main !== 'system' ? nameOf(main) : 'Hola');
  const note = files.length
    ? T(`${mainName} 把它那边的记忆共享到了这里，并按「${words.join(' ')}」放进来 ${files.length} 个文件（在附件里）。之后在这里干活，都会带着这些记忆。`, `${mainName} now shares its memory with this chat and put in ${files.length} file(s) matching "${words.join(' ')}" (under 附件). Work here will carry that memory from now on.`)
    : T(`${mainName} 把它那边的记忆共享到了这里。之后在这里干活，都会带着这些记忆。${words.length ? `按「${words.join(' ')}」没有找到对得上的文件。` : ''}`, `${mainName} now shares its memory with this chat. Work here will carry that memory from now on.${words.length ? ` No file matched "${words.join(' ')}".` : ''}`);
  newMsg(t.conv, main, note, { reason: 'handover', files, handFrom: hub.id });
  broadcastConvList();
  return { status: 'done', target: t.name, kind: t.kind, conv: t.conv.id, peer: t.conv.peer || '', keywords: words, files: files.map((f) => f.name) };
}

function take(hub: any, msg: any) {
  if (!msg || msg.status !== 'done' || !TAG.test(msg.text || '')) { TAG.lastIndex = 0; return; }
  TAG.lastIndex = 0;
  const bodies: string[] = [];
  msg.text = String(msg.text).replace(TAG, (_x: string, body: string) => { if (bodies.length < 4) bodies.push(String(body)); return ''; }).trim() || msg.text;
  if (!bodies.length) return;
  msg.handovers = bodies.map((b) => { try { return hand(hub, b); } catch (e: any) { return { status: 'failed', target: b.split(/[｜|]/)[0].trim(), error: String((e && e.message) || e).slice(0, 200) }; } });
  update(hub, msg);
}

// 只在主脑私聊的普通回合里告诉主脑有这一行可写（会议、别的对话的提示词不变）
prompts.addTailHook((c: any, _m: any, turn: any) => {
  if (c.kind !== 'hub' || turn.reason !== 'main') return '';
  return `

【交接】老板要把你这边的记忆和做出来的成果交给某位队友、某个群，或者带到一个新的对话里时，在回复里单独起一行写：
【交接】对象｜关键词
对象写队友的名字、群的名字，或者"新对话：标题"（开一个经典对话）。关键词是老板说要带过去的内容（项目名、文件名里的词，几个词用空格隔开）；老板没说要带文件就不写关键词。
Hola 会把你的记忆共享给对方（之后一直同步，不用你抄一遍），并按关键词从你和队友做过的文件里挑出相关的放过去，在你的回复下面告诉老板放了哪些。你只说一句"交过去了"就行，不要自己复制文件。`;
});

let started = false;
export function startHandover() {
  if (started) return;
  started = true;
  engine.hubHooks.push(take);
}
