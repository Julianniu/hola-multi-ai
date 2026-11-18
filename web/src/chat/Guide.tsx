// HolaBot 5.2.2 · 首次使用指引（老板在 Mac 上做的原型 https://claude.ai/artifact/SmPkkmCDdtJywc7SJXTB9W）
// 四步：① 认识 HolaBot ② 你的资料 ③ 接入 AI（电脑上已经有 AI 工具 → 直接用；什么都没装 → 粘一个聚合平台的 Key，或一键安装）
// ④ 钉钉、飞书（原型里没有，老板 2026-11-08 加的："引导还有钉钉和飞书那一页要做"；和 设置 → 连接 用同一套接口，只放最短的那条路）。
// 什么时候出现：后台 settings.guide === 'pending'（这台电脑上第一次登录、新注册或还没有能干活的队友时，由 /api/account/verify 打开；
// 设置 → 账号 → 再看一遍也会打开）。每一步都能跳过，跳过 / 看完都记成 done，以后不再弹。
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { get, post, onEvent, type Json } from '../api.ts';
import { useStore, useT } from '../store.ts';
import { useChat } from './cstore.ts';
import { ConnectDialog } from './ConnectAI.tsx';
import { openHub } from './actions.ts';
import { WORD_BOX } from '../ui/wordmark.ts';
import { LETTER_ZH, LETTER_EN, LETTER_SIGN, LETTER_PS } from './letter.ts';

export function startGuide() {
  if (document.getElementById('guideHost')) return;
  const host = document.createElement('div');
  host.id = 'guideHost';
  document.body.appendChild(host);
  createRoot(host).render(<Guide />);
  // 设置 → 通用 → 首次使用指引 → 再看一遍：关掉设置页，重新打开指引
  document.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest || !(e.target as HTMLElement).closest('#guideAgain')) return;
    document.getElementById('setBack')?.click();
    post('settings', { guide: 'pending' }).catch(() => {});
  });
}

const box: React.CSSProperties = { border: '1px solid var(--line)', borderRadius: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--paper)', minWidth: 0 };
const sub: React.CSSProperties = { margin: 0, fontSize: 14.5, lineHeight: 1.65, color: 'var(--ink2)' };
const tile = (size = 42): React.CSSProperties => ({ width: size, height: size, borderRadius: size * 0.28, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', background: 'color-mix(in srgb, var(--btn) 12%, transparent)', color: 'var(--btn)' });
const mono = (c: string, size = 40): React.CSSProperties => ({ width: size, height: size, borderRadius: size * 0.28, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: size * 0.4, color: '#fff', background: c, flex: 'none' });
const sec: React.CSSProperties = { fontSize: 13, fontWeight: 700, color: 'var(--ink2)', letterSpacing: 0.5 };
const ok: React.CSSProperties = { fontSize: 13, color: '#15803D', display: 'flex', alignItems: 'center', gap: 6 };

const Ico = ({ d }: { d: string }) => <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{d.split('|').map((p, i) => <path key={i} d={p} />)}</svg>;
const Tick = ({ size = 14 }: { size?: number }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5 9-10" /></svg>;

function Guide() {
  const t = useT();
  const pending = useStore((s) => (s.settings || {}).guide === 'pending');
  const signedOut = useStore((s) => !!(s.account && s.account.required && !s.account.user));
  // 第 0 步 = 开发者致辞（5.2.5），然后才是四步
  const [step, setStep] = useState(0);
  const [saveProfile, setSaveProfile] = useState<null | (() => Promise<void>)>(null);
  useEffect(() => { if (pending) setStep(0); }, [pending]);
  if (!pending || signedOut) return null;
  const finish = async () => { await post('settings', { guide: 'done' }).catch(() => {}); openHub().catch(() => {}); };
  const next = async () => {
    if (step === 2 && saveProfile) await saveProfile();
    setStep(step + 1);
  };
  const STEPS = [t('认识 HolaBot', 'Meet HolaBot'), t('你的资料', 'About you'), t('接入 AI', 'Connect AI'), t('钉钉、飞书', 'DingTalk & Feishu')];
  const last = step === STEPS.length;
  return (
    <div id="guide" role="dialog" aria-modal="true" aria-label={t('首次使用指引', 'Getting started')} data-step={step}>
      <div className="gd-card">
        <div className="gd-head">
          <svg className="gd-word" viewBox={WORD_BOX} role="img" aria-label="HolaBot"><use href="#hola-word" /></svg>
          <ol className="gd-steps" hidden={step === 0}>
            {STEPS.map((s, i) => (
              <li key={i} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''}>
                <span className="n">{i + 1 < step ? <Tick /> : i + 1}</span>{s}
              </li>
            ))}
          </ol>
          <span className="gd-skipall">{!last ? <button type="button" className="lnk" id="gdSkipAll" onClick={finish}>{t('跳过指引', 'Skip')}</button> : null}</span>
        </div>
        <div className="gd-body">
          {step === 0 ? <Letter /> : step === 1 ? <Intro /> : step === 2 ? <Profile onSaver={(f) => setSaveProfile(() => f)} /> : step === 3 ? <Connect /> : <Office />}
        </div>
        <div className="gd-foot">
          {step === 0 ? <span /> : step > 1 ? <button type="button" className="lnk gd-back" onClick={() => setStep(step - 1)}>‹ {t('上一步', 'Back')}</button> : <span />}
          <span className="gd-acts">
            {step === 0 ? null : <span className="gd-count"><Count step={step} /></span>}
            {step === 0 ? <button type="button" className="btn pri" id="gdLetterGo" onClick={() => setStep(1)}>{t(LETTER_ZH.go, LETTER_EN.go)}</button> : !last ? <>
              <button type="button" className="btn" id="gdSkip" onClick={() => setStep(step + 1)}>{t('跳过', 'Skip')}</button>
              <button type="button" className="btn pri" id="gdNext" onClick={next}>{t('下一步', 'Next')}</button>
            </> : <>
              <button type="button" className="btn" id="gdLater" onClick={finish}>{t('以后再说', 'Later')}</button>
              <button type="button" className="btn pri" id="gdStart" onClick={finish}>{t('开始使用', 'Start')}</button>
            </>}
          </span>
        </div>
      </div>
    </div>
  );
}

function Count({ step }: { step: number }) {
  const t = useT();
  const n = useStore((s) => (s.members || []).filter((m: Json) => m.online).length);
  if (step !== 3) return <>{t(`第 ${step} 步，共 4 步`, `Step ${step} of 4`)}</>;
  return <>{n ? t(`已有 ${n} 位队友可以干活`, `${n} teammate${n > 1 ? 's' : ''} ready to work`) : t('还没有能干活的队友', 'No teammate ready yet')}</>;
}

// ⓪ 开发者致辞：一封信，衬线字（中文 HolaLetterSC = 思源宋体裁字，英文 HolaSerif = Fraunces）
function Letter() {
  const en = useStore((s) => s.lang) === 'en';
  const L = en ? LETTER_EN : LETTER_ZH;
  const rich = (s: string) => s.split(/\*\*(.+?)\*\*/).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  return (
    <article className={'gd-letter' + (en ? ' en' : '')}>
      <div className="lt-kicker">{L.kicker}</div>
      <h1 className="lt-title">{L.title}</h1>
      {L.body.map((p, i) => {
        const lines = p.split('\n');
        const items = lines.filter((x) => x.startsWith('- '));
        if (!items.length) return <p key={i}>{rich(p)}</p>;
        return <div key={i}><p>{rich(lines[0])}</p><ul>{items.map((x, j) => <li key={j}>{rich(x.slice(2))}</li>)}</ul></div>;
      })}
      <p className="lt-sign" data-raw>{LETTER_SIGN}</p>
      <p className="lt-ps" data-raw>{LETTER_PS}</p>
    </article>
  );
}

// ① 认识 HolaBot
function Intro() {
  const t = useT();
  const cards: Array<[string, string, string]> = [
    ['M22 2 11 13|M22 2 15 22l-4-9-9-4z', t('派活给队友', 'Hand out work'), t('说一句要什么，主脑拆成小活分给队友，谁在做什么、做到哪了，随时看得到。', 'Say what you want: the main brain splits it up and hands it to teammates, and you can always see who is doing what.')],
    ['M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-4.6A8.5 8.5 0 1 1 21 11.5z|M8 11h.01|M12 11h.01|M16 11h.01', t('开会出结论', 'Meet and decide'), t('拿不准的事，拉几位 AI 一起讨论，各说各的理由，最后给你一个结论。', "When you're unsure, several AIs discuss it, each with its reasons, and you get one conclusion.")],
    ['M12 20h9|M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z', t('创作', 'Create'), t('写文案、做 PPT、出图片和视频，在一个地方做完，不用来回切软件。', 'Copy, slides, images and video, all in one place without switching apps.')],
    ['M16 18l6-6-6-6|M8 6l-6 6 6 6', t('编程', 'Code'), t('让会写代码的队友直接在你的项目里改，每一步改了什么都摆在你眼前。', 'Coding teammates work right in your project, and every change is laid out for you.')],
    ['M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9|M13.7 21a2 2 0 0 1-3.4 0', t('飞书、钉钉消息', 'Feishu & DingTalk'), t('有人 @你、私聊你，Hola 帮你整理好；回复起草好等你点头。', 'When someone @s or DMs you, Hola sums it up and drafts replies for your OK.')],
    ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18|M12 7v5l3 2', t('记得你，按时做事', 'Remembers, on schedule'), t('你说过的习惯和偏好它都记着；也能定时帮你做事，比如每天早上整理邮件。', 'It remembers your habits and preferences, and can work on a schedule, like sorting your mail every morning.')],
  ];
  return (
    <div className="gd-intro">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--btn)' }}>{t('欢迎来到 HolaBot', 'Welcome to HolaBot')}</div>
        <h1 className="gd-h1">{t('一个主脑，带着一群 AI 队友替你干活', 'One main brain and a team of AI teammates, working for you')}</h1>
        <p style={sub}>{t('你只要说想要什么。主脑会把活派给最合适的队友，做完交给你过目。下面是它能帮你做的事。', 'Just say what you want. The main brain hands the work to the right teammate and brings you the result. Here is what it can do.')}</p>
      </div>
      <div className="gd-grid">
        {cards.map(([d, h, p]) => (
          <div key={h} style={box}>
            <span style={tile(44)}><Ico d={d} /></span>
            <div style={{ fontSize: 16.5, fontWeight: 700 }}>{h}</div>
            <div style={{ fontSize: 13.5, lineHeight: 1.6, color: 'var(--ink2)' }}>{p}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ② 你的资料：只存老板动过的那几项（/api/profile 收到的每个字符串都会覆盖；选了的偏好会写进每次干活的提示里，所以默认一个都不选）
const TEXTS: Array<[string, string, string, string, string]> = [
  ['name', '名字', 'Name', '比如：王小明', 'e.g. Alex Wang'],
  ['callMe', '希望队友怎么称呼你', 'What teammates should call you', '比如：老王、小明、王总', 'e.g. Alex, boss'],
  ['title', '职位', 'Job title', '比如：运营负责人', 'e.g. Head of operations'],
  ['org', '公司 / 团队', 'Company / team', '比如：XX 电商直播部', 'e.g. Live commerce team'],
];
const PREFS: Array<[string, string, string, Array<[string, string, string]>]> = [
  ['detail', '回答长短', 'Answer length', [['brief', '简短', 'Short'], ['balanced', '适中', 'Medium'], ['thorough', '详细', 'Detailed']]],
  ['tone', '说话语气', 'Tone', [['pro', '正式', 'Formal'], ['casual', '随和', 'Casual']]],
  ['language', '默认语言', 'Language', [['zh', '中文', '中文'], ['en', 'English', 'English']]],
];
function Profile({ onSaver }: { onSaver: (f: () => Promise<void>) => void }) {
  const t = useT();
  const profile = useChat((s) => s.profile) || {};
  const account = useStore((s) => s.account);
  const [vals, setVals] = useState<Json>({});
  const touched = useRef<Set<string>>(new Set());
  const [ava, setAva] = useState('');
  const [avaErr, setAvaErr] = useState('');
  const file = useRef<HTMLInputElement>(null);
  // 登录时"欢迎加入"那一步填的称呼已经写进了资料（callMe）和账号名，这里接着用，不让老板再填一遍
  const fromProfile = (k: string) => (profile[k] != null && profile[k] !== '' ? String(profile[k]) : k === 'name' ? String((account && account.user && account.user.name) || profile.callMe || '') : '');
  const val = (k: string) => (touched.current.has(k) ? vals[k] : fromProfile(k));
  const set = (k: string, v: string) => { touched.current.add(k); setVals((o) => ({ ...o, [k]: v })); };
  const latest = useRef({ vals, profile, account });
  latest.current = { vals, profile, account };
  useEffect(() => {
    onSaver(async () => {
      const { vals: v, account: ac } = latest.current;
      const prof: Json = {};
      for (const k of touched.current) prof[k] = v[k] ?? '';
      // 名字没动过、资料里也没有，但登录时填过账号名：一起存下，队友才知道你是谁
      if (!touched.current.has('name') && !latest.current.profile.name && ac && ac.user && ac.user.name) prof.name = ac.user.name;
      if (!Object.keys(prof).length) return;
      const j = await post('profile', { profile: prof }).catch(() => null);
      if (j && j.profile) useChat.getState().set({ profile: j.profile });
    });
  }, []);
  const pick = async (f: File) => {
    setAvaErr('');
    try {
      const img = await new Promise<HTMLImageElement>((res, bad) => { const i = new Image(); i.onload = () => res(i); i.onerror = bad; i.src = URL.createObjectURL(f); });
      const side = Math.min(img.naturalWidth, img.naturalHeight), cv = document.createElement('canvas'); cv.width = cv.height = 256;
      cv.getContext('2d')!.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
      const blob = await new Promise<Blob | null>((ok2) => cv.toBlob(ok2, 'image/png'));
      const r = await fetch('/api/profile/avatar', { method: 'POST', headers: { 'X-Hola': '1', 'Content-Type': 'image/png' }, body: blob });
      const j = await r.json(); if (!r.ok) throw new Error();
      useChat.getState().set({ profile: j.profile }); useStore.getState().set({ avatar: j.profile.avatar || '' }); setAva(j.profile.avatar || '');
    } catch (_) { setAvaErr(t('这张图片读不了，换一张 PNG 或 JPG 试试', "Can't read this image; try a PNG or JPG")); }
  };
  const shown = ava || profile.avatar || '';
  return (
    <div className="gd-profile">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h1 className="gd-h1 sm">{t('介绍一下你自己', 'Tell us about yourself')}</h1>
        <p style={sub}>{t('队友干活时会参考这些，比如怎么称呼你、写东西用什么口吻。都可以不填，以后在 个人主页 里随时改。', 'Teammates use this when they work, like what to call you and what tone to write in. All optional; change it any time in your profile.')}</p>
      </div>
      <div className="gd-pf">
        <div className="gd-ava">
          <span className="gd-avimg" style={shown ? { backgroundImage: `url('${shown}')` } : undefined}>{shown ? null : <svg aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>}</span>
          <button type="button" className="btn" onClick={() => file.current && file.current.click()}>{t('换头像', 'Change photo')}</button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) pick(f); }} />
          {avaErr ? <div style={{ fontSize: 12, color: 'var(--bad)', textAlign: 'center' }}>{avaErr}</div> : null}
        </div>
        <div className="gd-fields">
          {TEXTS.map(([k, zh, en, phZh, phEn]) => (
            <label key={k}>{t(zh, en)}<input id={'gd_' + k} maxLength={k === 'name' || k === 'callMe' ? 40 : 60} value={val(k)} placeholder={t(phZh, phEn)} onChange={(e) => set(k, e.target.value)} /></label>
          ))}
          <label className="wide">{t('关于我', 'About me')}<textarea id="gd_bio" rows={2} value={val('bio')} placeholder={t('平时做什么、在意什么，比如：负责抖音直播，常要写脚本和复盘数据', 'What you do and care about, e.g. I run live-stream sales and often write scripts and reviews')} onChange={(e) => set('bio', e.target.value)} /></label>
        </div>
      </div>
      <div className="gd-prefs">
        {PREFS.map(([k, zh, en, opts]) => (
          <div key={k} className="gd-pref">
            <div className="lab">{t(zh, en)}</div>
            <div className="seg2" data-pref={k}>
              {opts.map(([v, oz, oe]) => {
                const on = val(k) === v;
                // 语言的名字用它自己的文字写（中文 / English），不翻译
                return <button key={v} type="button" aria-pressed={on} className={on ? 'on' : ''} data-v={v} data-raw={k === 'language' ? '' : undefined} onClick={() => set(k, on ? '' : v)}>{t(oz, oe)}</button>;
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ③ 接入 AI：先看电脑上装了哪些 AI 工具（GET /api/ai），有就直接用，没有就推荐一个聚合平台：粘 Key → 读模型 → 配好队友 → 每位试通才加入
function Connect() {
  const t = useT();
  const [st, setSt] = useState<Json | null>(null);
  const [open, setOpen] = useState<Json | null>(null);
  const load = () => get('ai').then((j) => { if (j && j.platforms) setSt(j); }).catch(() => {});
  useEffect(() => {
    load();
    return onEvent((ev) => { if (ev.type === 'aiConnect' && ev.state) setSt(ev.state); else if (ev.type === 'members') load(); });
  }, []);
  if (!st) return <div style={sub}>{t('Hola 正在看你电脑上有哪些 AI 工具…', 'Hola is checking which AI tools are on your computer…')}</div>;
  const clis: Json[] = st.clis.ready;
  const found = clis.filter((c) => c.installed || c.online);
  const missing = clis.filter((c) => !c.installed && !c.online);
  const aggs: Json[] = st.platforms.filter((p: Json) => p.kind === 'agg');
  const rec = aggs.find((p) => p.rec) || aggs[0];
  // ConnectDialog 是全屏固定定位，画在指引里面就会盖住指引
  const dlg = open ? <ConnectDialog p={open} st={st} onClose={() => { setOpen(null); load(); }} /> : null;
  if (found.length) {
    const extra = [rec, aggs.find((p) => p.oauth && p !== rec)].filter(Boolean) as Json[];
    return (
      <div className="gd-connect" data-layout="found">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <h1 className="gd-h1 sm">{t('让 AI 队友上岗', 'Put your AI teammates to work')}</h1>
          <p style={sub}>{t('Hola 看了一下你的电脑，找到了下面这些 AI 工具。登录好的已经是你的队友，不用再配置。', 'Hola found these AI tools on your computer. The signed-in ones are already your teammates, nothing to set up.')}</p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={sec}>{t('在你电脑上找到的', 'Found on your computer')}</div>
          {found.map((c) => <CliRow key={c.id} c={c} />)}
          {missing.length ? (
            <div className="gd-missing">
              <span>{t('还没装的：', 'Not installed: ')}</span>
              {missing.map((c) => <InstallChip key={c.id} c={c} />)}
            </div>
          ) : null}
        </div>
        {extra.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={sec}>{t('再加几位便宜好用的队友（可选）', 'Add a few low-cost teammates (optional)')}</div>
            <div className="gd-two">
              {extra.map((p) => (
                <div key={p.id} style={{ ...box, flexDirection: 'row', alignItems: 'center', gap: 14 }} data-platform={p.id}>
                  <div aria-hidden="true" data-raw style={mono(p.color, 42)}>{p.mono}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700 }} data-raw>{p.name}</div>
                    <div style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.5 }}>{p.oauth ? t('在浏览器里登录授权就行', 'Just sign in in your browser') : t('一个 Key，很多家模型都能用', 'One key, many models')}</div>
                  </div>
                  <button type="button" className={(p.teammates || []).length ? 'btn' : 'btn pri'} onClick={() => setOpen(p)}>{(p.teammates || []).length ? t('再加队友', 'Add more') : p.oauth ? t('登录授权', 'Sign in') : t('接入', 'Connect')}</button>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink2)' }}>{t('还有 DeepSeek、Kimi、智谱等官方渠道，以后在 设置 → 接入 AI 里加。', 'DeepSeek, Kimi, Zhipu and other official APIs: add them later in Settings → Connect AI.')}</div>
          </div>
        ) : null}
        {dlg}
      </div>
    );
  }
  return (
    <div className="gd-connect" data-layout="new">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h1 className="gd-h1 sm">{t('先给 Hola 接上一个 AI', 'Connect Hola to an AI first')}</h1>
        <p style={sub}>{rec ? t(`你的电脑上还没有 AI 工具。最快的办法是接一个${rec.name}的 Key，一分钟就好；想要会写代码的队友，可以在右边一键安装。`, `There are no AI tools on your computer yet. The quickest way is a ${rec.name} key, about a minute; for coding teammates, install one on the right.`) : t('你的电脑上还没有 AI 工具，可以在右边一键安装。', 'There are no AI tools on your computer yet; install one on the right.')}</p>
      </div>
      <div className="gd-split">
        {rec ? <QuickKey p={rec} mainOnline={!!st.mainOnline} /> : null}
        <div style={{ ...box, flex: '2 1 0', gap: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 16.5, fontWeight: 700 }}>{t('要会写代码的队友？', 'Want coding teammates?')}</span>
            <span style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>{t('这些工具自己会动手改文件、跑命令。装好后点登录，用对应的账号登录。', 'These tools edit files and run commands themselves. After installing, sign in with the matching account.')}</span>
          </div>
          {clis.map((c) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 12 }} data-cli={c.id}>
              <div aria-hidden="true" data-raw style={mono(c.color, 36)}>{c.mono}</div>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: 15, fontWeight: 500 }} data-raw>{c.name}</span>
                <span style={{ fontSize: 12, color: c.error ? 'var(--bad)' : 'var(--ink2)', wordBreak: 'break-all' }} data-raw>{c.error || (c.busy ? c.log || t('正在安装…', 'Installing…') : `${c.maker} · ${c.pay}`)}</span>
              </div>
              <InstallChip c={c} big />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function CliRow({ c }: { c: Json }) {
  const t = useT();
  return (
    <div style={{ ...box, flexDirection: 'row', alignItems: 'center', gap: 16, padding: '14px 18px' }} data-cli={c.id}>
      <div aria-hidden="true" data-raw style={mono(c.color, 42)}>{c.mono}</div>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 16, fontWeight: 700 }} data-raw>{c.name}</span>
          {c.isMain && c.online ? <span className="gd-tag">{t('主脑', 'Main brain')}</span> : null}
        </div>
        {c.online ? <div style={ok}><Tick />{t('已登录，已加入团队', 'Signed in, on the team')}</div>
          : <div style={{ fontSize: 13, color: '#B45309' }}>{c.error || (c.busy ? c.log || t('正在处理…', 'Working…') : t('已经装好了，还差登录一下', 'Installed, just needs a sign-in'))}</div>}
      </div>
      {!c.online && c.installed ? <button type="button" className="btn pri" onClick={() => post('ai/cli/login', { id: c.id })}>{t('登录', 'Sign in')}</button> : null}
    </div>
  );
}

function InstallChip({ c, big }: { c: Json; big?: boolean }) {
  const t = useT();
  if (c.online) return <span style={ok}><Tick />{t('已就绪', 'Ready')}</span>;
  if (c.busy) return <span style={{ fontSize: 13, color: 'var(--ink2)' }}>{t('安装中…', 'Installing…')}</span>;
  if (c.installed) return <button type="button" className="btn" onClick={() => post('ai/cli/login', { id: c.id })}>{t('登录', 'Sign in')}</button>;
  if (!c.canInstall) return null;
  return <button type="button" className={big ? 'btn' : 'btn gd-chip'} data-install={c.id} onClick={() => post('ai/cli/install', { id: c.id })}>{big ? t('一键安装', 'Install') : <span data-raw>{c.name}</span>}</button>;
}

const ROLE: Record<string, [string, string]> = { main: ['主脑', 'Main brain'], brain: ['大脑', 'Brain'], helper: ['帮手', 'Helper'] };
function QuickKey({ p, mainOnline }: { p: Json; mainOnline: boolean }) {
  const t = useT();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<Json | null>(null);
  const links: Json[] = p.links || [];
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const m = await post('ai/models', { platform: p.id, key });
      if (m.error) { setErr(m.error); return; }
      const picks = (m.picks || []).map(({ model, name, role }: Json) => ({ model, name, role, vision: ((m.models || []).find((x: Json) => x.id === model) || {}).vision }));
      if (!picks.length) { setErr(t('这把 Key 读不到能聊天的模型', 'No chat models found for this key')); return; }
      const r = await post('ai/join', { platform: p.id, key, makeMain: !mainOnline, picks });
      if (r.error) setErr(r.error); else setDone({ ...r, results: (r.results || []).map((x: Json) => ({ ...x, role: (picks.find((pk: Json) => pk.model === x.model) || {}).role })) });
    } finally { setBusy(false); }
  };
  const good = done ? done.results.filter((r: Json) => r.ok) : [];
  return (
    <div style={{ ...box, flex: '3 1 0', gap: 16, borderColor: 'color-mix(in srgb, var(--btn) 30%, var(--line))', background: 'color-mix(in srgb, var(--btn) 4%, var(--paper))' }} data-platform={p.id} id="gdQuick">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div aria-hidden="true" data-raw style={mono(p.color, 42)}>{p.mono}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ fontSize: 17, fontWeight: 700 }} data-raw>{p.name}</span><span className="gd-tag pri">{t('最快', 'Fastest')}</span></div>
          <span style={{ fontSize: 13, color: 'var(--ink2)' }}>{p.desc || t('一个 Key，很多家模型都能用', 'One key, many models')}</span>
        </div>
      </div>
      {done && good.length ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} id="gdJoined">
          <div style={{ ...ok, fontSize: 15, fontWeight: 500 }}><Tick size={16} />{t(`Key 有效，帮你挑好了 ${good.length} 位队友`, `Key works: ${good.length} teammate${good.length > 1 ? 's' : ''} added`)}</div>
          {done.results.map((r: Json, i: number) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--paper)', border: '1px solid var(--line)', borderRadius: 12, padding: '10px 14px', opacity: r.ok ? 1 : 0.7 }}>
              {r.ok && r.role && ROLE[r.role] ? <span className="gd-tag">{t(...ROLE[r.role])}</span> : null}
              <span style={{ fontSize: 15, fontWeight: 500, flex: 1, minWidth: 0 }} data-raw>{r.ok ? r.name : r.model}</span>
              <span style={{ fontSize: 12.5, color: r.ok ? 'var(--ink2)' : 'var(--bad)' }} data-raw>{r.ok ? r.model : t('没试通，没加', "Didn't pass the test, not added")}</span>
            </div>
          ))}
          <div style={{ fontSize: 13, color: 'var(--ink2)' }}>{t('想换别的模型，以后在 设置 → 接入 AI 里改。', 'To switch models later: Settings → Connect AI.')}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="gd-num"><span>1</span><div>{t(`注册一个${p.name}账号`, `Sign up for ${p.name}`)}{links[0] ? <> <a href={links[0].url} target="_blank" rel="noreferrer">{t('打开注册页 ↗', 'Open sign-up ↗')}</a></> : null}</div></div>
          <div className="gd-num"><span>2</span><div>{t('新建一个 API 密钥，复制它', 'Create an API key and copy it')}{links[1] ? <> <a href={links[1].url} target="_blank" rel="noreferrer">{t('去拿 Key ↗', 'Get a key ↗')}</a></> : null}</div></div>
          <div className="gd-num"><span>3</span>
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label htmlFor="gdKey">{t('粘贴到这里', 'Paste it here')}</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <input id="gdKey" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && key && !busy) go(); }} placeholder="sk-…" style={{ flex: 1, minWidth: 0 }} />
                <button type="button" className="btn pri" id="gdConnect" disabled={!key.trim() || busy} onClick={go}>{busy ? t('正在试…', 'Testing…') : t('接入', 'Connect')}</button>
              </div>
              {err ? <div style={{ color: 'var(--bad)', fontSize: 13 }} data-raw>{err}</div> : null}
              {busy ? <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>{t('读出能用的模型，挑几位不同家的队友，每位先试一句话，通了才加进团队', 'Reading the models, picking teammates from different makers and testing each before adding it')}</div> : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ④ 钉钉、飞书：和 设置 → 连接 里飞书卡 / 钉钉卡（feishu.ts）同一套接口，只放最短的那条路：
// 飞书 = 装命令行 → 扫码建机器人 → 私聊机器人发配对码（之后还能授权 @我、私聊我的消息）；钉钉 = 装命令行 → 扫码登录（登录好就自动开始接 @我、私聊我、DING）。
// 填企业自建应用的钥匙、什么时候发到飞书、自动回复这些留在设置里（老板定过：回复都等他点头）。
function Office() {
  const t = useT();
  const [fs, setFs] = useState<Json | null>(null);
  const [ib, setIb] = useState<Json | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    Promise.all([get('feishu'), get('inbox')]).then(([a, b]) => { setFs(a); setIb(b); }).catch(() => {});
    return onEvent((ev) => {
      if (ev.type === 'feishu' && ev.feishu) { setFs(ev.feishu); get('inbox').then(setIb).catch(() => {}); }
      if (ev.type === 'inbox' && ev.inbox) setIb(ev.inbox);
    });
  }, []);
  // 点了按钮：发请求，带回来的状态直接换上；有网址（扫码页、授权页）就在浏览器里打开
  const run = async (k: string, path: string, body: Json = {}) => {
    setBusy(k); setErr('');
    try {
      const j = await post(path, body);
      if (j.feishu) setFs(j.feishu);
      if (j.inbox) setIb(j.inbox);
      if (j.error) setErr(j.error);
      if (j.url) window.open(j.url, '_blank', 'noopener');
    } catch (e: any) { setErr(String((e && e.message) || e)); } finally { setBusy(''); }
  };
  if (!fs || !ib) return <div style={sub}>{t('Hola 正在看你电脑上的飞书、钉钉…', 'Hola is checking Feishu and DingTalk on this computer…')}</div>;
  const ding = ib.dingtalk || {}, cfg = ib.cfg || {};
  const me = ib.feishu && ib.feishu.me, au = ib.feishu && ib.feishu.auth;
  const btn = (k: string, label: string, onClick: () => void, pri = true) => <button type="button" className={pri ? 'btn pri' : 'btn'} data-office={k} disabled={!!busy} onClick={onClick}>{busy === k ? t('请稍等…', 'One moment…') : label}</button>;
  const link = (url: string, label: string) => <a className="btn pri" href={url} target="_blank" rel="noopener noreferrer">{label}</a>;
  const done = (text: string) => <div style={ok}><Tick />{text}</div>;
  const note = (text: string) => <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--ink2)' }}>{text}</div>;

  // 飞书：每次只给下一步
  let fsNow: React.ReactNode;
  const c = fs.creating;
  if (!fs.installed) fsNow = <>{note(t('先装飞书官方的命令行工具，装一次就行。', "First install Feishu's official command-line tool, once."))}<div>{fs.installing ? note(t('正在安装…', 'Installing…')) : btn('fsInstall', t('一键安装', 'Install'), () => run('fsInstall', 'feishu/install'))}</div></>;
  else if (!fs.app) fsNow = c && !c.done && c.url
    ? <>{note(t('打开授权页，用飞书扫码确认，HolaBot 会自动建好你的机器人。', 'Open the page and confirm with Feishu; HolaBot creates your bot.'))}<div style={{ display: 'flex', gap: 8 }}>{link(c.url, t('打开授权页', 'Open the page'))}{btn('fsCancel', t('取消', 'Cancel'), () => run('fsCancel', 'feishu/create/cancel'), false)}</div></>
    : <>{note(t('用飞书扫一下码，HolaBot 自动给你建一个机器人，不用去开发者后台。', 'Scan with Feishu and HolaBot creates a bot for you, no developer console needed.'))}<div>{btn('fsCreate', t('用飞书扫码，新建我的机器人', 'Scan with Feishu to create my bot'), () => run('fsCreate', 'feishu/create'))}</div></>;
  // 应用早就有了（以前配过飞书命令行，或在"连接"里登录过飞书），可 HolaBot 这边的飞书开关还关着：这时发配对码没人收，先打开
  else if (!fs.on) fsNow = <>{note(t('你的飞书机器人已经有了，打开后就能绑定。', 'Your Feishu bot already exists. Turn it on to link it.'))}<div>{btn('fsOn', t('打开', 'Turn on'), () => run('fsOn', 'feishu/set', { on: true }))}</div></>;
  else if (!fs.bound) fsNow = <>{note(t('在飞书里找到你的机器人，私聊发这 6 位数字，就绑好了。只有你能使唤它。', 'Find your bot in Feishu and DM it these 6 digits. Only you can use it.'))}<div className="gd-pair" data-raw>{fs.pair}</div></>;
  else fsNow = <>
    {done(t('已绑定：在飞书里私聊机器人，就是在跟 Hola 说话', "Linked: DM the bot in Feishu and you're talking to Hola"))}
    {me && cfg.feishu ? done(t('@你、私聊你的消息也交给 Hola 了', 'Messages that @ or DM you go to Hola too'))
      : au && !au.done && au.url ? <>{note(t('打开授权页，用飞书确认：', 'Open the page and confirm in Feishu:'))}<div>{link(au.url, t('打开授权页', 'Open the page'))}</div></>
      : <>{note(t('可选：别人 @你、私聊你的消息也交给 Hola 整理（要以你本人的身份授权）。', 'Optional: let Hola sort messages that @ or DM you (needs your own authorization).'))}<div>{me ? btn('fsInbox', t('开启', 'Turn on'), () => run('fsInbox', 'inbox/set', { feishu: true }), false) : btn('fsAuth', t('授权读取', 'Authorize'), () => run('fsAuth', 'inbox/feishu-auth'), false)}</div></>}
  </>;

  // 钉钉：装好、扫码登录，登录好就自动开始接消息
  let dingNow: React.ReactNode;
  const l = ding.login;
  if (!ding.installed) dingNow = <>{note(t('先装钉钉官方的命令行工具。它比较大，要装几分钟，可以先去做别的。', "First install DingTalk's official command-line tool. It's large and takes a few minutes; you can carry on meanwhile."))}<div>{ding.installing ? note(t('正在安装…', 'Installing…')) : btn('dingInstall', t('一键安装', 'Install'), () => run('dingInstall', 'inbox/ding/install'))}</div></>;
  else if (!ding.loggedIn) dingNow = l && !l.done && l.url
    ? <>{note(t('打开登录页，用钉钉扫码确认：', 'Open the sign-in page and confirm with DingTalk:'))}<div>{link(l.url, t('打开登录页', 'Open sign-in'))}</div></>
    : <>{note(t('用你自己的钉钉账号扫码登录。', 'Sign in with your own DingTalk account.'))}<div>{btn('dingLogin', t('用钉钉扫码登录', 'Sign in with DingTalk'), () => run('dingLogin', 'inbox/ding/login'))}</div></>;
  else if (!cfg.dingtalk) dingNow = <>{done(t('已登录', 'Signed in'))}<div>{btn('dingOn', t('开始接消息', 'Turn on'), () => run('dingOn', 'inbox/set', { dingtalk: true }))}</div></>;
  else dingNow = done(t('已连上：@你、私聊你、DING 你的消息交给 Hola 了', 'Connected: messages that @, DM or DING you go to Hola'));

  const card = (id: string, logo: string, name: string, what: string, now: React.ReactNode) => (
    <div style={{ ...box, flex: '1 1 0', gap: 14 }} data-office-card={id}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <img src={logo} alt="" width={42} height={42} style={{ borderRadius: 12, flex: 'none' }} />
        <span style={{ fontSize: 17, fontWeight: 700 }}>{name}</span>
      </div>
      <div style={{ fontSize: 14, lineHeight: 1.65 }}>{what}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 'auto' }}>{now}</div>
    </div>
  );
  return (
    <div className="gd-connect gd-office">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h1 className="gd-h1 sm">{t('不在电脑前，也能找 Hola', "Reach Hola when you're away from your desk")}</h1>
        <p style={sub}>{t('连上你平时用的飞书或钉钉，在手机上就能派活、收结果；找你的消息 Hola 先帮你整理，回复先起草好，等你点头才发。都可以跳过，以后在 设置 → 连接 里再弄。', 'Link the Feishu or DingTalk you already use: hand out work and get results from your phone; Hola sorts the messages for you and drafts replies that wait for your OK. Both optional; set them up later in Settings → Connections.')}</p>
      </div>
      <div className="gd-split">
        {card('feishu', '/apps/feishu.png', t('飞书', 'Feishu'), t('在飞书里私聊你的机器人，就是在跟 Hola 说话：派活、问进度，结果和提醒也发到飞书。', 'DM your bot in Feishu to talk to Hola: hand out work, check progress, and get results and reminders there.'), fsNow)}
        {card('dingtalk', '/apps/dingtalk.png', t('钉钉', 'DingTalk'), t('同事 @你、私聊你、DING 你，Hola 帮你汇总成几句话，该回的先写好草稿。', 'When colleagues @, DM or DING you, Hola sums it up in a few lines and drafts the replies.'), dingNow)}
      </div>
      {err ? <div style={{ color: 'var(--bad)', fontSize: 13 }} data-raw>{err}</div> : null}
    </div>
  );
}
