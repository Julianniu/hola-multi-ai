// 6.1.4 创作画布右侧：与主聊天页保持一致的 PRISM 极简对话助手（去水银、单色实心发送钮、支持新建独立节点与一键跳转）
import { useEffect, useRef, useState } from 'react';
import { get, post, onEvent, type Json } from '../api.ts';
import { useStore, useT } from '../store.ts';
import { Icon } from '../ui/merc.tsx';
import { Md } from '../ui/md.tsx';
import { toast } from '../code/actions.ts';
import { useCreate, C, fileUrl, isVid } from './state.ts';
import { hasReady, openKeys } from './Keys.tsx';

const STARTERS_ZH = [
  '新建一个极简产品静物主图节点',
  '做一张高级感竖版品牌海报（3:4）',
  '基于画布素材延展 2 个不同风格的新节点',
  '新建一个 5 秒产品展示短视频节点',
];
const STARTERS_EN = [
  'Create a minimalist studio product shot node',
  'Design a vertical editorial brand poster (3:4)',
  'Create 2 new nodes exploring distinct art styles',
  'Create a 5s product showcase video node',
];

export function HolaChat() {
  const id = useCreate((s) => s.id);
  const providers = useCreate((s) => s.providers);
  const members = useStore((s) => s.members);
  const settings = useStore((s) => s.settings);
  const t = useT();
  const mainName = String((settings || {}).mainName || 'Hola');
  const [conv, setConv] = useState<Json | null>(null);
  const [text, setText] = useState('');
  const feed = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setConv(null);
    if (!id) return;
    let alive = true;
    get('create/chat?canvas=' + encodeURIComponent(id)).then(async (j) => {
      if (!alive || !j.conv) return;
      const r = await fetch('/api/conv/' + j.conv);
      if (alive && r.ok) setConv(await r.json());
    });
    return () => { alive = false; };
  }, [id]);

  useEffect(() => onEvent((ev: Json) => {
    setConv((c) => {
      if (!c) return c;
      if (ev.type === 'msg' && ev.conv === c.id) {
        const list = [...c.messages];
        const i = list.findIndex((m: Json) => m.id === ev.msg.id);
        if (i >= 0) list[i] = { ...ev.msg, draft: list[i].draft && ev.msg.status === 'running' ? list[i].draft : undefined };
        else list.push(ev.msg);
        return { ...c, messages: list };
      }
      if (ev.type === 'draft') {
        return c.messages.some((m: Json) => m.id === ev.id && m.status === 'running')
          ? { ...c, messages: c.messages.map((m: Json) => (m.id === ev.id && m.status === 'running' ? { ...m, draft: ev.text } : m)) }
          : c;
      }
      if (ev.type === 'state' && ev.conv && ev.conv.id === c.id) return { ...c, running: ev.conv.running };
      return c;
    });
  }), []);

  useEffect(() => {
    const f = feed.current;
    if (f) f.scrollTop = f.scrollHeight;
  }, [conv && conv.messages.length, conv && conv.messages[conv.messages.length - 1]?.draft]);

  const running = !!(conv && (conv.running || conv.messages.some((m: Json) => m.status === 'running')));
  const main = members.find((m) => m.id === settings.conclusionBy) || members[0];

  const sendText = async (raw: string) => {
    const v = raw.trim();
    if (!v) return;
    setText('');
    if (taRef.current) taRef.current.style.height = 'auto';
    const j = await post('create/chat/send', { canvas: id, text: v });
    if (j.error) { toast(j.error); setText(v); }
  };

  const go = () => sendText(text);

  const focusNode = (node: string) => {
    C().set({
      sel: node,
      tab: 'node',
      nodes: C().nodes.map((n) => ({ ...n, selected: n.id === node })),
    });
  };

  const all = (conv ? conv.messages : []).filter((m: Json) => m.from !== 'system' || m.text);
  const msgs = all.filter((m: Json) => !(m.status === 'running' && !m.text && !m.draft));
  const typing = all.length !== msgs.length;
  const starters = t('zh', 'en') === 'zh' ? STARTERS_ZH : STARTERS_EN;

  return (
    <>
      <div className="afeed cv-feed" ref={feed}>
        {!msgs.length ? (
          <div className="cv-empty">
            <div className="cv-empty-mark">{mainName.slice(0, 1)}</div>
            <b>{t(`告诉 ${mainName} 你想创作什么`, `Tell ${mainName} what to create`)}</b>
            <p>{t('说「新建节点」会独立创建新卡片并自动生成，也可随时让你修改已有节点或联动参考图。', 'Ask to create a new node or iterate on existing cards with reference images.')}</p>
            <div className="cv-starters">
              {starters.map((s) => (
                <button key={s} type="button" className="cv-starter" onClick={() => sendText(s)}>
                  <span>{s}</span>
                  <Icon id="i-send" />
                </button>
              ))}
            </div>
          </div>
        ) : msgs.map((m: Json) => <Msg key={m.id} m={m} canvas={id} members={members} onNode={focusNode} />)}
      </div>

      {providers.length && !hasReady(providers) ? (
        <div className="nokey bar" id="cvNoKey">
          <span>{t('还没接能出图、出视频的平台，现在只能先帮你想画面。', 'No image or video provider yet — add a key to generate directly.')}</span>
          <button type="button" className="btn pri small" data-gokeys onClick={() => openKeys()}>{t('去填 Key', 'Add a key')}</button>
        </div>
      ) : null}

      {typing ? (
        <div className="typing cv-typing" aria-label={t(`${mainName} 正在思考`, `${mainName} is thinking`)}>
          <span className="dots"><i /><i /><i /></span>
          <span data-raw>{mainName}</span>
        </div>
      ) : null}

      <div className="composer-wrap">
        <div className="composer cv-composer">
          <div className="inrow">
            <textarea
              ref={taRef}
              id="canvasInput"
              rows={1}
              value={text}
              placeholder={running
                ? t('继续补充这项任务…', 'Add details to this task…')
                : t(`给 ${mainName} 派创作任务，如「新建一个节点画…」`, `Ask ${mainName} to create or edit nodes…`)}
              aria-label={t(`给 ${mainName} 的话`, 'Message')}
              onChange={(e) => {
                setText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = Math.min(180, e.target.scrollHeight) + 'px';
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  go();
                }
              }}
            />
            {running && conv ? (
              <button type="button" className="cv-stop" onClick={() => post('stop', { conv: conv.id })} title={t('叫停', 'Stop')}>
                <Icon id="i-stop" />
                <span>{t('叫停', 'Stop')}</span>
              </button>
            ) : null}
            <button
              type="button"
              className={'cv-send' + (text.trim() ? ' ready' : '')}
              disabled={!text.trim() || !main}
              onClick={go}
              aria-label={running ? t('发送补充', 'Send additional details') : t('发送', 'Send')}
              title={running ? t('发送补充', 'Send additional details') : t('发送', 'Send')}
            >
              <Icon id="i-send" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function Msg({ m, canvas, members, onNode }: { m: Json; canvas: string; members: Json[]; onNode: (id: string) => void }) {
  const t = useT();
  const mainName = useStore((s) => (s.settings || {}).mainName) || 'Hola';
  const settings = useStore((s) => s.settings);
  if (m.from === 'boss') {
    return (
      <div className="row boss">
        <div className="col"><div className="bubble"><Md text={m.text} /></div></div>
      </div>
    );
  }
  const who = members.find((x) => x.id === m.from);
  const running = m.status === 'running';
  const ref = m.createRef;
  const name = m.from === settings.conclusionBy ? mainName : who ? who.name : m.from;
  return (
    <div className={'row mem' + (m.status === 'stopped' && m.interrupted ? ' interrupted' : '')}>
      <span className="cv-av" aria-hidden="true">{String(name || 'H').slice(0, 1)}</span>
      <div className="col">
        <div className="meta">
          <span className={'who' + (m.from === settings.conclusionBy ? ' mname' : '')}>{name}</span>
          <span>
            {new Date(m.ts).toTimeString().slice(0, 5)}
            {m.status === 'stopped' ? (m.interrupted ? t(' · 已切到新指令', ' · interrupted') : t(' · 已叫停', ' · stopped')) : ''}
          </span>
        </div>
        <div className="bubble">
          {running ? (m.draft ? <Md text={m.draft} /> : <div className="working"><span>{t('构思画面中', 'Planning')}</span><span className="beam" /></div>) : <Md text={m.text} />}
        </div>
        {(m.canvasOps || []).length ? (
          <div className="cvops">
            {m.canvasOps.map((o: Json) => (
              <button key={o.node} type="button" className="chipx" onClick={() => onNode(o.node)}>
                <Icon id="p-spark" />
                <span>{t(`节点「${o.name}」`, `Node "${o.name}"`)}</span>
              </button>
            ))}
          </div>
        ) : null}
        {ref && ref.files && ref.files.length ? (
          <div className={'cvres n' + Math.min(4, ref.files.length)}>
            {ref.files.map((f: string) => (isVid(f)
              ? <video key={f} src={fileUrl(canvas, f)} controls muted />
              : <button key={f} type="button" className="phb" title={t('在画布上查看该节点', 'Focus node on canvas')} onClick={() => onNode(ref.node)}><img src={fileUrl(canvas, f)} alt="" /></button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
