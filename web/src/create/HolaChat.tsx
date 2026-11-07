// 5.1 创作画布右边的 Hola 对话框：跟 Hola 说要什么画面，它在画布上建生成节点、写好提示词、用你的 Key 生成，图出来后贴在这里。
// 每块画布一个对话（后台 kind 'canvas'），消息走 /api/conv/:id 和 SSE（msg / draft / state）
import { useEffect, useRef, useState } from 'react';
import { get, post, onEvent, type Json } from '../api.ts';
import { useStore, useT } from '../store.ts';
import { Still, Icon, MercButton, vendorOf } from '../ui/merc.tsx';
import { Md } from '../ui/md.tsx';
import { toast } from '../code/actions.ts';
import { useCreate, C, fileUrl, isVid } from './state.ts';

export function HolaChat() {
  const id = useCreate((s) => s.id);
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
      if (ev.type === 'draft') return c.messages.some((m: Json) => m.id === ev.id) ? { ...c, messages: c.messages.map((m: Json) => (m.id === ev.id ? { ...m, draft: ev.text } : m)) } : c;
      if (ev.type === 'state' && ev.conv && ev.conv.id === c.id) return { ...c, running: ev.conv.running };
      return c;
    });
  }), []);
  useEffect(() => { const f = feed.current; if (f) f.scrollTop = f.scrollHeight; }, [conv && conv.messages.length, conv && conv.messages[conv.messages.length - 1]?.draft]);
  const running = !!(conv && (conv.running || conv.messages.some((m: Json) => m.status === 'running')));
  const main = members.find((m) => m.id === settings.conclusionBy) || members[0];
  const go = async () => {
    const v = text.trim();
    if (!v || running) return;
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
          <div className="ahint">
            <p>{t('跟 Hola 说你要什么画面，它在画布上写好提示词、用你的 Key 生成，比如：', 'Tell Hola what you want; it writes the prompts on the canvas and generates with your key, e.g.:')}</p>
            <ul>
              <li>{t('给这款耳机做一张小红书封面，暖色调，留出标题位置', 'A cover for this headphone, warm tones, room for a title')}</li>
              <li>{t('用左边的产品图出三个不同场景的主图', 'Three product shots in different scenes from the photo on the left')}</li>
              <li>{t('第二张背景换成蓝色，再出两张', 'Make the second one blue and do two more')}</li>
            </ul>
            <p className="muted">{t('拖进来的图片会当素材，Hola 能拿来当参考。', 'Images you drop on the canvas become assets Hola can use as references.')}</p>
          </div>
        ) : msgs.map((m: Json) => <Msg key={m.id} m={m} canvas={id} members={members} onNode={focusNode} />)}
      </div>
      {typing ? <div className="typing"><span className="dots"><i /><i /><i /></span><span>{t('Hola 正在输入…', 'Hola is typing…')}</span></div> : null}
      <div className="composer-wrap">
        <div className="composer"><div className="inrow">
          <textarea id="canvasInput" rows={1} value={text} placeholder={t('跟 Hola 说要什么画面…', 'Tell Hola what to make…')} aria-label={t('给 Hola 的话', 'Message')}
            onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(200, e.target.scrollHeight) + 'px'; }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
          {running && conv ? <button className="stop" onClick={() => post('stop', { conv: conv.id })}><Icon id="i-stop" />{t('叫停', 'Stop')}</button> : null}
          <MercButton className="send" busy={running} disabled={!text.trim() || running || !main} onClick={go} aria-label={t('发送', 'Send')} title={t('发送', 'Send')}><Icon id="i-send" /></MercButton>
        </div></div>
        <div className="under"><span>{t('出图花的是你自己的 Key；生成的图都存在这块画布的"结果"文件夹里', 'Generating uses your own key; results are saved in this canvas’s results folder')}</span></div>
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
    <div className="row mem">
      <Still size={36} vendor={vendorOf(who)} />
      <div className="col">
        <div className="meta"><span className="who">{name}</span><span>{new Date(m.ts).toTimeString().slice(0, 5)}</span></div>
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
