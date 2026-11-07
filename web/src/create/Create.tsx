// 创作模式：左边画布列表和素材，中间无限画布（节点 + 连线），右边选中节点的设置。
// 画布用 React Flow（MIT）。节点：图片 / 视频素材、文字（便签）、分组框、图片生成、视频生成。
// 生成节点的历史结果都留在节点里，能往前翻；结果图也能连到下一个生成节点当参考图 / 首帧
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, Handle, Position, NodeResizer, applyNodeChanges, applyEdgeChanges, addEdge, useReactFlow, type Node, type Edge, type NodeChange, type EdgeChange, type Connection, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { post, type Json } from '../api.ts';
import { useT, t as tr } from '../store.ts';
import { Icon, MercButton, MercBar } from '../ui/merc.tsx';
import { ask } from '../ui/ask.ts';
import { toast } from '../code/actions.ts';
import { HolaChat } from './HolaChat.tsx';
import { useCreate, C, loadList, loadProviders, openCanvas, newCanvas, saveSoon, flush, patchNode, newId, fileUrl, isImg, isVid, upload } from './state.ts';

const RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16'];

// ---------------------------------------------------------------- 左边

export function CreateSide() {
  const canvases = useCreate((s) => s.canvases);
  const id = useCreate((s) => s.id);
  const nodes = useCreate((s) => s.nodes);
  const t = useT();
  useEffect(() => {
    loadProviders();
    loadList().then((list) => {
      if (C().id || !list.length) return;
      let last = '';
      try { last = localStorage.getItem('hola5.canvas') || ''; } catch (_) {}
      openCanvas((list.find((x: Json) => x.id === last) || list[0]).id);
    });
  }, []);
  const assets = nodes.filter((n) => n.type === 'asset' && (n.data as any).file);
  const del = async (c: Json) => {
    if (!(await ask(t(`删除画布「${c.title}」？\n\n画布、素材和生成的图片视频会一起删掉，找不回来。`, `Delete "${c.title}"?\n\nThe canvas, its assets and results are deleted for good.`), { ok: t('删除', 'Delete'), tone: 'danger' }))) return;
    await post('create/delete', { id: c.id });
    if (C().id === c.id) C().set({ id: '', nodes: [], edges: [], title: '' });
  };
  return (
    <div className="side-body">
      <div className="convs" style={{ flex: 'none', overflow: 'visible' }}>
        <div className="sechead"><span>{t('画布', 'Canvases')}</span><button title={t('新画布', 'New canvas')} aria-label={t('新画布', 'New canvas')} onClick={() => newCanvas()}><Icon id="i-plus" /></button></div>
        {canvases.map((c) => (
          <div key={c.id} className={'cvrow' + (c.id === id ? ' on' : '')} role="button" tabIndex={0} onClick={() => openCanvas(c.id)} onKeyDown={(e) => { if (e.key === 'Enter') openCanvas(c.id); }}>
            <span className="th" style={c.thumb ? { backgroundImage: `url("${fileUrl(c.id, c.thumb)}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: 'linear-gradient(135deg,var(--wash2),var(--wash))' }} />
            <span className="cvt">{c.title}</span>
            <button className="px" title={t('删除画布', 'Delete canvas')} aria-label={t('删除画布', 'Delete canvas')} onClick={(e) => { e.stopPropagation(); del(c); }}><Icon id="i-x" /></button>
          </div>
        ))}
        {!canvases.length ? <button className="openbig" onClick={() => newCanvas()}><Icon id="p-spark" />{t('新建一块画布', 'New canvas')}</button> : null}
        {id ? <div className="sechead"><span>{t('这块画布的素材', 'Assets on this canvas')}</span></div> : null}
      </div>
      {id ? (
        <>
          <div className="assets">
            {assets.slice(0, 11).map((n) => {
              const f = (n.data as any).file;
              return isImg(f) ? <span key={n.id} style={{ backgroundImage: `url("${fileUrl(id, f)}")`, backgroundSize: 'cover', backgroundPosition: 'center' }} title={f} /> : <span key={n.id} className="vid" title={f}><Icon id="p-video" /></span>;
            })}
            <UploadTile />
          </div>
          <div className="where">{t('图、视频和画布都存在你电脑上：', 'Everything is stored on your computer:')}<br /><button className="lk" onClick={() => post('create/reveal', { canvas: id })}>{t('打开这块画布的文件夹', 'Open this canvas folder')}</button></div>
        </>
      ) : null}
      <div style={{ flex: 1 }} />
      <div style={{ padding: '0 10px 6px' }}><button className="btn" style={{ width: '100%' }} onClick={() => C().set({ settings: true })}><Icon id="i-gear" style={{ width: 15, height: 15, verticalAlign: -3, marginRight: 6 }} />{t('创作模型（填 Key）', 'Create models (keys)')}</button></div>
    </div>
  );
}

function UploadTile() {
  const t = useT();
  const inp = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="up" onClick={() => inp.current!.click()}>{t('上传', 'Upload')}</button>
      <input ref={inp} type="file" multiple accept="image/*,video/*" hidden onChange={(e) => { addFiles([...(e.target.files || [])]); e.target.value = ''; }} />
    </>
  );
}

// 放素材：上传，然后在画布上摆一个素材节点
export async function addFiles(files: File[], at?: { x: number; y: number }) {
  const s = C();
  if (!s.id) return;
  let y = at ? at.y : 80 + s.nodes.length * 12;
  for (const f of files.slice(0, 20)) {
    try {
      const rel = await upload(f);
      const node: Node = { id: newId('a'), type: 'asset', position: { x: at ? at.x : 60, y }, data: { file: rel, name: f.name }, selected: true };
      C().set({ nodes: [...C().nodes.map((x) => ({ ...x, selected: false })), node], sel: node.id });
      y += 220;
    } catch (e: any) { toast(e.message); }
  }
  saveSoon();
  loadList();
}

// ---------------------------------------------------------------- 节点

// 选中节点时右上角出一个删除按钮（老板 2026-11-07：节点没有删除键，只知道键盘 Delete 的人找不到）
function NodeX({ id }: { id: string }) {
  const rf = useReactFlow();
  const t = useT();
  return <button className="nodrag ndel" title={t('删除这个节点（Delete 键也行）', 'Delete this node (or press Delete)')} aria-label={t('删除节点', 'Delete node')} onClick={(e) => { e.stopPropagation(); rf.deleteElements({ nodes: [{ id }] }); }}><Icon id="i-x" /></button>;
}

function Port({ type }: { type: 'source' | 'target' }) {
  return <Handle type={type} position={type === 'source' ? Position.Right : Position.Left} className={'port ' + type}>{type === 'source' ? '+' : ''}</Handle>;
}

function AssetNode({ id, data, selected }: NodeProps) {
  const cid = useCreate((s) => s.id);
  const d = data as any;
  const t = useT();
  return (
    <div className={'nd' + (selected ? ' sel' : '')} style={{ width: 210 }}>
      <div className="nh"><Icon id={isVid(d.file) ? 'p-video' : 'i-image'} /><span className="nt">{d.label || d.name || d.file}</span>{selected ? <NodeX id={id} /> : null}</div>
      <div className="nb">{isImg(d.file) ? <img className="ph" src={fileUrl(cid, d.file)} alt={d.name || ''} draggable={false} /> : isVid(d.file) ? <video className="ph" src={fileUrl(cid, d.file)} controls muted /> : <div className="ph empty">{t('文件不在了', 'Missing')}</div>}</div>
      <Port type="source" />
    </div>
  );
}

function NoteNode({ id, data, selected }: NodeProps) {
  const d = data as any;
  const t = useT();
  return (
    <div className={'nd note' + (selected ? ' sel' : '')} style={{ width: '100%', height: '100%', minWidth: 180, minHeight: 90 }}>
      <NodeResizer isVisible={selected} minWidth={180} minHeight={90} lineClassName="rz" handleClassName="rzh" />
      <div className="nh"><Icon id="p-note" />{t('文字', 'Text')}{selected ? <NodeX id={id} /> : null}</div>
      <textarea className="nodrag nowheel ntext" value={d.text || ''} placeholder={t('写点什么：卖点、要求、台词……连到生成节点，会接在提示词后面', 'Notes, requirements… connect to a generator to add them to its prompt')} onChange={(e) => patchNode(id, { text: e.target.value })} />
      <Port type="source" />
    </div>
  );
}

function FrameNode({ id, data, selected }: NodeProps) {
  const d = data as any;
  const t = useT();
  return (
    <div className={'frame' + (selected ? ' sel' : '')} style={{ width: '100%', height: '100%' }}>
      <NodeResizer isVisible={selected} minWidth={200} minHeight={140} lineClassName="rz" handleClassName="rzh" />
      <input className="nodrag ftitle" value={d.title || ''} placeholder={t('分组', 'Group')} onChange={(e) => patchNode(id, { title: e.target.value })} aria-label={t('分组名', 'Group name')} />
      {selected ? <span className="fdel"><NodeX id={id} /></span> : null}
    </div>
  );
}

function GenNode({ id, data, selected }: NodeProps) {
  const d = data as any;
  const cid = useCreate((s) => s.id);
  const providers = useCreate((s) => s.providers);
  const edges = useCreate((s) => s.edges);
  const t = useT();
  const runs: Json[] = d.runs || [];
  const cur = Math.min(runs.length - 1, d.cur ?? runs.length - 1);
  const last = runs[runs.length - 1];
  const running = !!(last && (last.status === 'running' || last.status === 'queued'));
  const show = running ? null : runs[cur];
  const [pid, mid] = String(d.model || '').split(':');
  const prov = providers.find((p) => p.id === pid);
  const model = prov && prov.models.find((m: Json) => m.id === mid);
  const ins = edges.filter((e) => e.target === id).length;
  return (
    <div className={'nd gen' + (selected ? ' sel' : '')} style={{ width: 280 }}>
      <Port type="target" />
      <div className="nh" style={{ color: 'var(--accent)' }}><Icon id={d.kind === 'video' ? 'p-video' : 'p-spark'} />{d.kind === 'video' ? t('视频生成', 'Video') : t('图片生成', 'Image')}{d.name ? <b className="gname">{d.name}</b> : null}<span className="sp" /><span className="mn">{model ? model.name : t('还没选模型', 'No model')}</span>{selected ? <NodeX id={id} /> : null}</div>
      <div className="nb">
        <div className="prompt">{d.prompt ? d.prompt : <span className="muted">{t('在右边写提示词', 'Write the prompt on the right')}</span>}</div>
        <div className="tags">{ins ? <span className="chipx">{t(`连进来 ${ins} 个`, `${ins} inputs`)}</span> : null}<span className="chipx">{d.ratio || '1:1'}{d.kind === 'video' ? ` · ${d.duration || 5}s` : ` · ${d.n || 1} ${t('张', '')}`}</span></div>
        {running ? <div className="wait"><MercBar mode="downloading" p={0.6} /><span>{t('正在生成…', 'Generating…')}</span></div> : null}
        {show && show.status === 'done' ? (
          <div className={'grid n' + Math.min(4, show.files.length)}>
            {show.files.map((f: string, i: number) => isVid(f) ? <video key={f} className="ph" src={fileUrl(cid, f)} controls muted /> : (
              <button key={f} className={'phb nodrag' + ((d.pick || 0) === i ? ' pick' : '')} title={t('点一下：连到下一个节点时用这张', 'Use this one downstream')} onClick={() => patchNode(id, { pick: i })}><img className="ph" src={fileUrl(cid, f)} alt="" draggable={false} /></button>
            ))}
          </div>
        ) : null}
        {show && (show.status === 'error' || show.status === 'stopped') ? <div className="err">{show.error || t('没成功', 'Failed')}</div> : null}
        <div className="stat">
          <MercButton className="nodrag" busy={running} aria-label={t('生成', 'Generate')} title={running ? t('叫停', 'Stop') : t('生成', 'Generate')} onClick={() => (running ? post('create/stop', { canvas: cid, node: id }) : runNode(id))}><Icon id={running ? 'i-stop' : 'p-spark'} /></MercButton>
          <span>{running ? t('生成中，点水银叫停', 'Generating; tap to stop') : show ? t(`第 ${cur + 1}/${runs.length} 次`, `Run ${cur + 1}/${runs.length}`) + (show.ms ? ` · ${Math.round(show.ms / 1000)}s` : '') : t('点水银生成', 'Tap to generate')}</span>
          <span className="sp" />
          {runs.length > 1 && !running ? <span className="pager nodrag"><button onClick={() => patchNode(id, { cur: Math.max(0, cur - 1), pick: 0 })} aria-label={t('上一次', 'Previous')}><Icon id="i-back" /></button><button onClick={() => patchNode(id, { cur: Math.min(runs.length - 1, cur + 1), pick: 0 })} aria-label={t('下一次', 'Next')}><Icon id="i-fwd" /></button></span> : null}
        </div>
      </div>
      <Port type="source" />
    </div>
  );
}

export async function runNode(id: string) {
  await flush();
  const s = C();
  const j = await post('create/run', { canvas: s.id, node: id });
  if (j.error) toast(j.error);
}

const NODE_TYPES = { asset: AssetNode, note: NoteNode, gen: GenNode, frame: FrameNode };

// ---------------------------------------------------------------- 中间：画布

export function CreateMain() {
  const id = useCreate((s) => s.id);
  const settings = useCreate((s) => s.settings);
  const t = useT();
  if (settings) return <ModelSettings />;
  if (!id) return <main><div className="welcome"><Icon id="p-spark" className="i big" /><h2>{t('创作', 'Create')}</h2><p>{t('一块无限画布：放上商品图、写几句卖点，连到“图片生成 / 视频生成”节点，用你自己在各家拿的 Key 出图出视频。每次的结果都留在节点里，还能接着连到下一个节点。', 'An infinite canvas: drop in product shots and notes, wire them into image / video generators that use your own keys. Every result stays in the node and can feed the next one.')}</p><button className="btn pri" onClick={() => newCanvas()}>{t('新建一块画布', 'New canvas')}</button></div></main>;
  return <main className="cvmain"><ReactFlowProvider><Board key={id} /></ReactFlowProvider></main>;
}

function Board() {
  const nodes = useCreate((s) => s.nodes);
  const edges = useCreate((s) => s.edges);
  const title = useCreate((s) => s.title);
  const viewport = useCreate((s) => s.viewport);
  const providers = useCreate((s) => s.providers);
  const rf = useReactFlow();
  const t = useT();
  const onNodesChange = useCallback((ch: NodeChange[]) => { C().set({ nodes: applyNodeChanges(ch, C().nodes) }); if (ch.some((c) => c.type !== 'select' && c.type !== 'dimensions')) saveSoon(); const sel = ch.find((c) => c.type === 'select' && (c as any).selected); if (sel) C().set({ sel: (sel as any).id }); }, []);
  const onEdgesChange = useCallback((ch: EdgeChange[]) => { C().set({ edges: applyEdgeChanges(ch, C().edges) }); if (ch.some((c) => c.type !== 'select')) saveSoon(); }, []);
  const onConnect = useCallback((c: Connection) => { if (c.source === c.target) return; C().set({ edges: addEdge({ ...c, id: newId('e') }, C().edges) }); saveSoon(); }, []);
  const center = () => { const r = document.querySelector('.cvmain')!.getBoundingClientRect(); return rf.screenToFlowPosition({ x: r.left + r.width / 2 - 120, y: r.top + r.height / 2 - 80 }); };
  const firstModel = (kind: string) => { const p = providers.find((x) => x.ready && x.enabled && x.models.some((m: Json) => m.kind === kind)); const m = p && p.models.find((x: Json) => x.kind === kind); return p && m ? p.id + ':' + m.id : ''; };
  const add = (type: string, data: Json = {}, at?: { x: number; y: number }) => {
    // 新节点摆在选中的节点右边（没选中就放在画面中间），不会叠在一起
    const cur = C().nodes.find((x) => x.selected);
    const pos = at || (cur ? { x: cur.position.x + ((cur.measured && cur.measured.width) || cur.width || 240) + 90, y: cur.position.y } : center());
    const n: Node = { id: newId(type[0]), type, position: pos, data, ...(type === 'note' ? { width: 220, height: 130 } : type === 'frame' ? { width: 520, height: 360, zIndex: -1 } : {}) };
    C().set({ nodes: [...C().nodes.map((x) => ({ ...x, selected: false })), { ...n, selected: true }], sel: n.id });
    saveSoon();
  };
  const addGen = (kind: 'image' | 'video') => add('gen', { kind, model: firstModel(kind), prompt: '', ratio: kind === 'video' ? '16:9' : '1:1', n: kind === 'video' ? 1 : 2, duration: 5 });
  const inp = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  return (
    <div className="cv" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const files = [...e.dataTransfer.files]; if (files.length) addFiles(files, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })); }}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
        defaultViewport={viewport && viewport.zoom ? viewport : { x: 40, y: 40, zoom: 0.85 }} onMoveEnd={(_, vp) => { C().set({ viewport: vp }); saveSoon(); }}
        onPaneClick={() => C().set({ sel: '' })} onDoubleClick={(e) => { if ((e.target as HTMLElement).classList.contains('react-flow__pane')) add('note', { text: '' }, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })); }}
        deleteKeyCode={['Delete', 'Backspace']} minZoom={0.1} maxZoom={2.5} proOptions={{ hideAttribution: true }} zoomOnDoubleClick={false} connectionRadius={36}>
        <Background gap={22} size={1.4} color="var(--dotc)" />
        <Controls showInteractive={false} position="top-right" />
      </ReactFlow>
      <div className="cvbar" style={{ top: 14, left: 14 }}>
        {editing ? <input className="cvtitle" autoFocus defaultValue={title} onBlur={(e) => { C().set({ title: e.target.value.trim() || title }); setEditing(false); saveSoon(); setTimeout(loadList, 800); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} aria-label={t('画布名字', 'Canvas name')} />
          : <b role="button" tabIndex={0} title={t('点一下改名', 'Click to rename')} onClick={() => setEditing(true)}>{title}</b>}
        <span className="sep" />
        <button className="ibtn" title={t('文字', 'Text')} aria-label={t('文字', 'Text')} onClick={() => add('note', { text: '' })}><Icon id="p-note" /></button>
        <button className="ibtn" title={t('分组框', 'Group')} aria-label={t('分组框', 'Group')} onClick={() => add('frame', { title: '' })}><Icon id="p-frame" /></button>
        <button className="ibtn" title={t('上传图片或视频', 'Upload')} aria-label={t('上传图片或视频', 'Upload')} onClick={() => inp.current!.click()}><Icon id="p-upload" /></button>
        <input ref={inp} type="file" multiple accept="image/*,video/*" hidden onChange={(e) => { addFiles([...(e.target.files || [])], center()); e.target.value = ''; }} />
      </div>
      <div className="cvbar addbar">
        <button className="btn" onClick={() => inp.current!.click()}>+ {t('图片 / 视频', 'Image / video')}</button>
        <button className="btn" onClick={() => add('note', { text: '' })}>+ {t('文字', 'Text')}</button>
        <button className="btn pri" onClick={() => addGen('image')}>+ {t('图片生成', 'Image generator')}</button>
        <button className="btn pri" onClick={() => addGen('video')}>+ {t('视频生成', 'Video generator')}</button>
        <span className="hint">{t('双击空白处加文字 · 从节点右边的 + 拖出连线', 'Double-click to add text · drag from + to connect')}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 右边：选中节点的设置

// 右边：Hola 对话框（5.1）和选中节点的设置，两个标签。点画布上的节点就切到"节点设置"
export function Inspector() {
  const id = useCreate((s) => s.id);
  const settings = useCreate((s) => s.settings);
  const sel = useCreate((s) => s.sel);
  const tab = useCreate((s) => s.tab);
  const t = useT();
  useEffect(() => { if (sel) C().set({ tab: 'node' }); }, [sel]);
  if (settings || !id) return null;
  return (
    <section className="split insp cvside" aria-label={tab === 'hola' ? 'Hola' : t('节点设置', 'Node settings')}>
      <div className="cvtabs" role="tablist">
        <button type="button" role="tab" id="cvTabHola" aria-selected={tab === 'hola'} className={tab === 'hola' ? 'on' : ''} onClick={() => C().set({ tab: 'hola' })}>Hola</button>
        <button type="button" role="tab" id="cvTabNode" aria-selected={tab !== 'hola'} className={tab !== 'hola' ? 'on' : ''} onClick={() => C().set({ tab: 'node' })}>{t('节点设置', 'Node settings')}</button>
      </div>
      {tab === 'hola' ? <HolaChat /> : <NodePanel />}
    </section>
  );
}

function NodePanel() {
  const sel = useCreate((s) => s.sel);
  const nodes = useCreate((s) => s.nodes);
  const edges = useCreate((s) => s.edges);
  const providers = useCreate((s) => s.providers);
  const id = useCreate((s) => s.id);
  const settings = useCreate((s) => s.settings);
  const t = useT();
  const [pick, setPick] = useState(false);
  const n = nodes.find((x) => x.id === sel);
  if (settings || !id) return null;
  if (!n || n.type !== 'gen') {
    return (
      <>
        <div className="sph"><b>{n ? (n.type === 'asset' ? t('素材', 'Asset') : n.type === 'note' ? t('文字', 'Text') : t('分组框', 'Group')) : t('画布', 'Canvas')}</b></div>
        <div className="ib">
          {!n ? <div className="ihint">
            <p>{t('点一个“生成”节点，在这里选模型、写提示词、点生成。', 'Select a generator node to pick a model, write a prompt and generate.')}</p>
            <ol>
              <li>{t('放素材：上传商品图，或者直接把图片拖进画布', 'Add assets: upload or drag images onto the canvas')}</li>
              <li>{t('加一个“图片生成”，从素材右边的 + 拖一根线连过去：它就是参考图', 'Add an image generator and connect the asset to it as a reference')}</li>
              <li>{t('写提示词，点水银生成；满意的结果再连到“视频生成”当首帧', 'Write a prompt and generate; feed a result into a video generator as the first frame')}</li>
            </ol>
          </div> : n.type === 'asset' ? <div className="ihint"><p>{(n.data as any).name || (n.data as any).file}</p><p className="muted">{t('从右边的 + 拖线连到生成节点：图片当参考图，视频生成里第一张当首帧。', 'Connect it to a generator: images become references; for video the first one is the first frame.')}</p></div>
            : <div className="ihint"><p className="muted">{n.type === 'note' ? t('直接在画布上的框里打字。连到生成节点后，这段文字会接在提示词后面。', 'Type in the box on the canvas. Connected to a generator, the text is appended to its prompt.') : t('拖动边角改大小；把节点放进框里整理画布。', 'Drag corners to resize; put nodes inside to organise.')}</p></div>}
        </div>
      </>
    );
  }
  const d = n.data as any;
  const [pid, mid] = String(d.model || '').split(':');
  const prov = providers.find((p) => p.id === pid);
  const model = prov && prov.models.find((m: Json) => m.id === mid);
  const runs: Json[] = d.runs || [];
  const running = runs.length && ['running', 'queued'].includes(runs[runs.length - 1].status);
  const ins = edges.filter((e) => e.target === n.id).map((e) => nodes.find((x) => x.id === e.source)).filter(Boolean) as Node[];
  let imgNo = 0;
  const ratios = (model && model.ratios) || RATIOS;
  return (
    <>
      <div className="sph"><b>{d.kind === 'video' ? t('视频生成', 'Video generator') : t('图片生成', 'Image generator')}</b><span className="chipx" style={{ fontFamily: 'var(--ui)' }}>{t('选中的节点', 'Selected')}</span></div>
      <div className="ib">
        <div className="field"><label>{t('模型', 'Model')}</label>
          <button className="msel" type="button" aria-haspopup="menu" onClick={() => setPick((v) => !v)}>
            <span className="dt" style={{ background: prov ? prov.color : 'var(--ink3)' }} />
            <span>{model ? `${model.name}（${prov.name}）` : t('选一个模型', 'Pick a model')}</span>
            {prov ? <span className={prov.ready ? 'ok' : 'no'}>{prov.ready ? t('Key 已填', 'Key set') : t('没填 Key', 'No key')}</span> : null}
            <Icon id="i-chev" />
          </button>
        </div>
        {pick ? (
          <div className="popmenu mpick" role="menu">
            {providers.filter((p) => p.models.some((m: Json) => m.kind === d.kind)).map((p) => (
              <div key={p.id}>
                <h6><span>{p.name}{p.tested ? '' : t('（未实测）', ' (untested)')}</span><span className={p.ready ? 'ok' : ''}>{p.ready ? t('Key 已填', 'Key set') : t('还没填 Key', 'No key')}</span></h6>
                {p.models.filter((m: Json) => m.kind === d.kind).map((m: Json) => (
                  <button key={m.id} type="button" disabled={!p.ready} className={d.model === p.id + ':' + m.id ? 'on' : ''} onClick={() => { patchNode(n.id, { model: p.id + ':' + m.id }); setPick(false); }}>
                    <span className="dt" style={{ background: p.color }} />{m.name}<span className="k">{m.note || ''}</span>
                  </button>
                ))}
              </div>
            ))}
            <button type="button" style={{ color: 'var(--link)' }} onClick={() => { setPick(false); C().set({ settings: true }); }}>{t('去填各家的 Key →', 'Set up keys →')}</button>
          </div>
        ) : null}
        <div className="field"><label>{t('连进来的东西', 'Inputs')}</label>
          <div className="ins">
            {ins.length ? ins.map((x) => {
              const dd = x.data as any;
              const isImage = x.type === 'asset' ? isImg(dd.file || '') : x.type === 'gen';
              const label = x.type === 'note' ? t('文字', 'Text') : isImage ? t(`图片${++imgNo}`, `Image ${imgNo}`) : t('视频', 'Video');
              const what = x.type === 'note' ? t('接在提示词后面', 'appended to the prompt') : isImage ? (d.kind === 'video' ? (imgNo === 1 ? t('当首帧', 'first frame') : imgNo === 2 ? t('当尾帧', 'last frame') : t('用不上', 'unused')) : t('当参考图', 'reference image')) : t('视频不能当输入', 'videos can’t be inputs');
              return <span key={x.id}><span className="chipx">{label}</span>{x.type === 'note' ? String(dd.text || '').slice(0, 24) : dd.name || dd.file || t('上一个生成节点的结果', 'result of a generator')} → {what}</span>;
            }) : <span className="muted">{t('还没有。从图片或文字节点右边的 + 拖一根线连过来。', 'None yet. Drag a line from an image or text node’s +.')}</span>}
          </div>
        </div>
        <div className="field"><label htmlFor="prompt">{t('提示词', 'Prompt')}</label><textarea id="prompt" rows={6} value={d.prompt || ''} placeholder={t('想要什么样的画面：主体、场景、光线、风格、文字……', 'Describe the picture: subject, scene, light, style, text…')} onChange={(e) => patchNode(n.id, { prompt: e.target.value })} /></div>
        <div className="field"><label>{t('比例', 'Ratio')}</label><div className="seg">{ratios.map((r: string) => <button key={r} type="button" className={(d.ratio || '1:1') === r ? 'on' : ''} onClick={() => patchNode(n.id, { ratio: r })}>{r}</button>)}</div></div>
        {d.kind === 'video' ? (
          <div className="field"><label>{t('时长', 'Duration')}</label><div className="seg">{((model && model.durations) || [5, 10]).map((x: number) => <button key={x} type="button" className={(d.duration || 5) === x ? 'on' : ''} onClick={() => patchNode(n.id, { duration: x })}>{x}s</button>)}</div></div>
        ) : (
          <div className="field" style={{ display: 'flex', alignItems: 'center' }}><label style={{ flex: 1, margin: 0 }}>{t('一次出几张', 'Images per run')}</label><span className="stepper"><button className="ibtn" aria-label={t('少一张', 'Fewer')} onClick={() => patchNode(n.id, { n: Math.max(1, (d.n || 1) - 1) })}>−</button><b>{d.n || 1}</b><button className="ibtn" aria-label={t('多一张', 'More')} onClick={() => patchNode(n.id, { n: Math.min((model && model.maxN) || 4, (d.n || 1) + 1) })}>+</button></span></div>
        )}
      </div>
      <div className="go">
        {running ? <button className="btn" onClick={() => post('create/stop', { canvas: id, node: n.id })}>{t('叫停', 'Stop')}</button>
          : <button className="btn pri" disabled={!model || !prov.ready} onClick={() => runNode(n.id)}>{d.kind === 'video' ? t('生成视频', 'Generate video') : t(`生成 ${d.n || 1} 张`, `Generate ${d.n || 1}`)}</button>}
        <small>{prov ? t(`用你自己的 ${prov.name} Key，钱扣在你那边的账户，HolaBot 不经手。每次的结果都留在这个节点里。`, `Uses your own ${prov.name} key; billed by them, not HolaBot. Every result stays in the node.`) : t('先选一个模型。', 'Pick a model first.')}</small>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- 设置 › 创作模型

function ModelSettings() {
  const providers = useCreate((s) => s.providers);
  const t = useT();
  const [open, setOpen] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [busy, setBusy] = useState(false);
  const p = providers.find((x) => x.id === open);
  const pick = (x: Json) => { setOpen(x.id === open ? '' : x.id); setVals(Object.fromEntries(x.fields.map((f: Json) => [f.key, f.value || '']))); };
  const save = async (test: boolean) => {
    if (!p) return;
    setBusy(true);
    const fields: Json = {};
    for (const f of p.fields) fields[f.key] = f.secret && vals[f.key] === f.value ? { keep: true } : vals[f.key] || '';
    const j = await post('create/key', { provider: p.id, fields });
    if (j.providers) C().set({ providers: j.providers });
    if (test) {
      const r = await post('create/test', { provider: p.id });
      setMsg((m) => ({ ...m, [p.id]: r.error ? { ok: false, text: r.error } : { ok: true, text: r.note || t('能用', 'Works') } }));
      loadProviders();
    } else setMsg((m) => ({ ...m, [p.id]: { ok: true, text: t('已保存', 'Saved') } }));
    setBusy(false);
  };
  const ready = providers.filter((x) => x.ready).length;
  return (
    <section className="setpage" style={{ display: 'flex' }}>
      <div className="setbody">
        <dialog open><div className="dlg">
          <h3>{t('创作模型', 'Create models')}</h3>
          <p>{t('出图、出视频用的模型。填你自己在各家拿的 Key，钱直接扣在你那边的账户，HolaBot 不经手。Key 只存在这台电脑上，页面上只露末尾 4 位。', 'Image and video models. Use your own keys; you are billed by each provider, not HolaBot. Keys stay on this computer and only the last 4 characters are shown.')}</p>
          <div className="mkhead"><b>{t(`已接好 ${ready} 家`, `${ready} ready`)}</b><span>{t('点一张卡片填 Key', 'Click a card to add a key')}</span><span className="sp" /><button className="btn" onClick={() => C().set({ settings: false })}>{t('回到画布', 'Back to canvas')}</button></div>
          <div className="provgrid">
            {providers.map((x) => (
              <button key={x.id} type="button" className={'mkcard prov' + (open === x.id ? ' on' : '')} onClick={() => pick(x)}>
                <span className="lg" style={{ background: x.color }}>{x.mark}</span>
                <span className="mkt1"><b>{x.name}</b><span>{x.models.map((m: Json) => m.name).join(' · ') || t('自己填模型名', 'Your own models')}</span></span>
                <i className={x.ready ? 'ok' : 'no'}>{x.ready ? t('已接好', 'Ready') : x.tested ? t('没填 Key', 'No key') : t('没填 Key · 未实测', 'No key · untested')}</i>
              </button>
            ))}
          </div>
          {p ? (
            <div className="pdet">
              <h4><span className="lg" style={{ width: 28, height: 28, borderRadius: 9, display: 'grid', placeItems: 'center', color: '#fff', fontSize: 12, background: p.color }}>{p.mark}</span>{p.name}</h4>
              {p.fields.map((f: Json) => (
                <div className="field" key={f.key}><label htmlFor={'f-' + f.key}>{f.label}{f.optional ? t('（可不填）', ' (optional)') : ''}</label>
                  <input id={'f-' + f.key} value={vals[f.key] || ''} placeholder={f.placeholder || (f.secret ? t('粘贴 Key', 'Paste key') : '')} onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))} autoComplete="off" spellCheck={false} />
                </div>
              ))}
              {p.models.length ? <p className="muted" style={{ fontSize: 12.5 }}>{t('能用：', 'Models: ')}{p.models.map((m: Json) => `${m.name}（${m.kind === 'video' ? t('视频', 'video') : t('图片', 'image')}）`).join('，')}</p> : null}
              <div className="row2">
                <button className="btn pri" disabled={busy} onClick={() => save(true)}>{busy ? t('测试中…', 'Testing…') : t('保存并测试', 'Save and test')}</button>
                <button className="btn" disabled={busy} onClick={() => save(false)}>{t('只保存', 'Save only')}</button>
                {p.get ? <a className="lk" href={p.get} target="_blank" rel="noreferrer">{t('去拿 Key ↗', 'Get a key ↗')}</a> : null}
                {msg[p.id] ? <span className="msg" style={{ color: msg[p.id].ok ? 'var(--ok)' : 'var(--bad)' }}>{msg[p.id].text}</span> : null}
              </div>
              <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>{p.hint || t('“保存并测试”会真的生成一张很小的测试图（大约花几分钱）；只有视频模型的不测。', '“Save and test” makes one small test image (costs a little); video-only providers are not tested.')}</p>
            </div>
          ) : null}
        </div></dialog>
      </div>
    </section>
  );
}
