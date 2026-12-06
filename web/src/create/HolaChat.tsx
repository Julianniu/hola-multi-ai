// 5.1 创作画布右边的 Hola 对话框：跟 Hola 说要什么画面，它在画布上建生成节点、写好提示词、用你的 Key 生成，图出来后贴在这里。
// 每块画布一个对话（后台 kind 'canvas'），消息走 /api/conv/:id 和 SSE（msg / draft / state）
import { useEffect, useRef, useState } from 'react';
import { get, post, onEvent, type Json } from '../api.ts';
import { useStore, useT } from '../store.ts';
import { Still, Icon, MercButton, vendorOf } from '../ui/merc.tsx';
import { Md } from '../ui/md.tsx';
import { toast } from '../code/actions.ts';
import { useCreate, C, fileUrl, isVid } from './state.ts';
import { hasReady, openKeys } from './Keys.tsx';

export function HolaChat() {
  const id = useCreate((s) => s.id);
  const providers = useCreate((s) => s.providers);
  const members = useStore((s) => s.members);
  const settings = useStore((s) => s.settings);
  const t = useT();
  const [conv, setConv] = useState<Json | null>(null);
  const [text, setText] = useState('');
  const feed = useRef<HTMLDivElement>(null);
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
        if (i >= 0) list[i] = { ...ev.msg, draft: list[i].draft && ev.msg.status === 'running' ? list[i].draft : undefined }; else list.push(ev.msg);
        return { ...c, messages: list };
      }
      if (ev.type === 'draft') return c.messages.some((m: Json) => m.id === ev.id && m.status === 'running') ? { ...c, messages: c.messages.map((m: Json) => (m.id === ev.id && m.status === 'running' ? { ...m, draft: ev.text } : m)) } : c;
      if (ev.type === 'state' && ev.conv && ev.conv.id === c.id) return { ...c, running: ev.conv.running };
      return c;
    });
  }), []);
  useEffect(() => { const f = feed.current; if (f) f.scrollTop = f.scrollHeight; }, [conv && conv.messages.length, conv && conv.messages[conv.messages.length - 1]?.draft]);
  const running = !!(conv && (conv.running || conv.messages.some((m: Json) => m.status === 'running')));
  const main = members.find((m) => m.id === settings.conclusionBy) || members[0];
  const go = async () => {
    const v = text.trim();
    if (!v) return;
    setText('');
    const j = await post('create/chat/send', { canvas: id, text: v });
    if (j.error) { toast(j.error); setText(v); }
  };
  const focusNode = (node: string) => C().set({ sel: node, nodes: C().nodes.map((n) => ({ ...n, selected: n.id === node })) });
  const all = (conv ? conv.messages : []).filter((m: Json) => m.from !== 'system' || m.text);
  // 还没开口的不出空框，底下显示"Hola 正在输入…"
  const msgs = all.filter((m: Json) => !(m.status === 'running' && !m.text && !m.draft));
  const typing = all.length !== msgs.length;
  return (
    <>
      <div className="afeed" ref={feed}>
        {!msgs.length ? (
          <div className="ahint" />
        ) : msgs.map((m: Json) => <Msg key={m.id} m={m} canvas={id} members={members} onNode={focusNode} />)}
      </div>
      {providers.length && !hasReady(providers) ? <div className="nokey bar" id="cvNoKey"><span>{t('还没接能出图、出视频的平台，Hola 现在只能帮你想画面。', 'No image or video provider yet, so Hola can only help plan the picture.')}</span><button type="button" className="btn pri small" data-gokeys onClick={() => openKeys()}>{t('去填 Key', 'Add a key')}</button></div> : null}
      {typing ? <div className="typing" aria-label={t('Hola 正在输入', 'Hola is typing')}><span className="dots"><i /><i /><i /></span><span data-raw>Hola</span></div> : null}
      <div className="composer-wrap">
        <div className="composer"><div className="inrow">
          <textarea id="canvasInput" rows={1} value={text} placeholder={running ? t('插嘴发新指令，Hola 会立即停下…', 'Send a new instruction to interrupt…') : t('跟 Hola 说…', 'Tell Hola…')} aria-label={t('给 Hola 的话', 'Message')}
            onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(200, e.target.scrollHeight) + 'px'; }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
          {running && conv ? <button className="stop" onClick={() => post('stop', { conv: conv.id })}><Icon id="i-stop" />{t('叫停', 'Stop')}</button> : null}
          <MercButton className="send" busy={running} disabled={!text.trim() || !main} onClick={go} aria-label={t('发送', 'Send')} title={running ? t('插嘴并立即执行新指令', 'Interrupt and run new instruction') : t('发送', 'Send')}><Icon id="i-send" /></MercButton>
        </div></div>
      </div>
    </>
  );
}

function Msg({ m, canvas, members, onNode }: { m: Json; canvas: string; members: Json[]; onNode: (id: string) => void }) {
  const t = useT();
  const mainName = useStore((s) => (s.settings || {}).mainName) || 'Hola';
  const settings = useStore((s) => s.settings);
  if (m.from === 'boss') return <div className="row boss"><span className="av boss" /><div className="col"><div className="bubble"><Md text={m.text} /></div></div></div>;
  const who = members.find((x) => x.id === m.from);
  const running = m.status === 'running';
  const ref = m.createRef;
  const name = m.from === settings.conclusionBy ? mainName : who ? who.name : m.from;
  return (
    <div className={'row mem' + (m.status === 'stopped' && m.interrupted ? ' interrupted' : '')}>
      <Still size={36} vendor={vendorOf(who)} />
      <div className="col">
        <div className="meta"><span className={'who' + (m.from === settings.conclusionBy ? ' mname' : '')}>{name}</span><span>{new Date(m.ts).toTimeString().slice(0, 5)}{m.status === 'stopped' ? (m.interrupted ? t(' · 已切到新指令', ' · interrupted') : t(' · 已叫停', ' · stopped')) : ''}</span></div>
        <div className="bubble">
          {running ? (m.draft ? <Md text={m.draft} /> : <div className="working"><span>{t('想画面中', 'Thinking')}</span><span className="beam" /></div>) : <Md text={m.text} />}
        </div>
        {(m.canvasOps || []).length ? <div className="cvops">{m.canvasOps.map((o: Json) => <button key={o.node} className="chipx" onClick={() => onNode(o.node)}><Icon id="p-spark" />{t(`在「${o.name}」上生成`, `Generating "${o.name}"`)}</button>)}</div> : null}
        {ref && ref.files && ref.files.length ? (
          <div className={'cvres n' + Math.min(4, ref.files.length)}>
            {ref.files.map((f: string) => isVid(f) ? <video key={f} src={fileUrl(canvas, f)} controls muted /> : <button key={f} className="phb" title={t('在画布上看这个节点', 'Show the node on the canvas')} onClick={() => onNode(ref.node)}><img src={fileUrl(canvas, f)} alt="" /></button>)}
          </div>
        ) : null}
      </div>
    </div>
  );
}
