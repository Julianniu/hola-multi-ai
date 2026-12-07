// 6.1.4 创作模式：与主聊天保持一致的 PRISM 极简工作台
// 亮点：点任意节点右侧 +（或拖线松在空白处）直接弹出快捷建卡菜单并自动连线；
// 去掉旧版水银按钮与高斯模糊卡顿；全节点 React.memo；大图预览与一键下游派生；联动独立桌面灵动岛
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, ReactFlowProvider, Background, Controls, Handle, Position, NodeResizer, applyNodeChanges, applyEdgeChanges, addEdge, useReactFlow, type Node, type Edge, type NodeChange, type EdgeChange, type Connection, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { post, type Json } from '../api.ts';
import { useT, useStore } from '../store.ts';
import { Icon } from '../ui/merc.tsx';
import { ask } from '../ui/ask.ts';
import { toast } from '../code/actions.ts';
import { HolaChat } from './HolaChat.tsx';
import { NodePanel, flushNodePanel } from './NodePanel.tsx';
import { ProviderKeys, hasReady, openKeys } from './Keys.tsx';
import { useCreate, C, loadList, loadProviders, openCanvas, newCanvas, saveSoon, flush, patchNode, newId, fileUrl, isImg, isVid, upload } from './state.ts';

type PreviewReq = { file: string; nodeId: string; title?: string; isVideo?: boolean };
type PortMenuReq = { sourceId: string; clientX: number; clientY: number; flowPos?: { x: number; y: number } };

const CanvasCtx = createContext<{
  openPortMenu: (req: PortMenuReq) => void;
  openPreview: (req: PreviewReq) => void;
}>({
  openPortMenu: () => {},
  openPreview: () => {},
});

// ---------------------------------------------------------------- 左边：画布列表与素材

export function CreateSide() {
  const canvases = useCreate((s) => s.canvases);
  const id = useCreate((s) => s.id);
  const nodes = useCreate((s) => s.nodes);
  const assets = useMemo(() => nodes.filter((n) => n.type === 'asset' && (n.data as any).file), [nodes]);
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
  const del = async (c: Json) => {
    if (!(await ask(t(`删除画布「${c.title}」？\n\n画布、素材和生成的图片视频会一起删掉，找不回来。`, `Delete "${c.title}"?\n\nThe canvas, its assets and results are deleted for good.`), { ok: t('删除', 'Delete'), tone: 'danger' }))) return;
    await post('create/delete', { id: c.id });
    if (C().id === c.id) C().set({ id: '', nodes: [], edges: [], title: '' });
  };
  return (
    <div className="side-body">
      <div className="convs" style={{ flex: 'none', overflow: 'visible' }}>
        {canvases.map((c) => (
          <div key={c.id} className={'cvrow' + (c.id === id ? ' on' : '')} role="button" tabIndex={0} onClick={() => { if (c.id === id && C().settings) C().set({ settings: false }); else openCanvas(c.id); }} onKeyDown={(e) => { if (e.key === 'Enter') { if (c.id === id && C().settings) C().set({ settings: false }); else openCanvas(c.id); } }}>
            <span className="th" style={c.thumb ? { backgroundImage: `url("${fileUrl(c.id, c.thumb)}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : { background: 'linear-gradient(135deg,var(--wash2),var(--wash))' }} />
            <span className="cvt">{c.title}</span>
            <button className="px" title={t('删除画布', 'Delete canvas')} aria-label={t('删除画布', 'Delete canvas')} onClick={(e) => { e.stopPropagation(); del(c); }}><Icon id="i-x" /></button>
          </div>
        ))}
        {!canvases.length ? <button className="openbig" onClick={() => newCanvas()}><Icon id="p-spark" />{t('新建一块画布', 'New canvas')}</button> : null}
        {id ? <div className="cvsep" /> : null}
      </div>
      {id ? (
        <div className="assets">
          {assets.slice(0, 11).map((n) => {
            const f = (n.data as any).file;
            return isImg(f) ? <span key={n.id} style={{ backgroundImage: `url("${fileUrl(id, f)}")`, backgroundSize: 'cover', backgroundPosition: 'center' }} title={f} /> : <span key={n.id} className="vid" title={f}><Icon id="p-video" /></span>;
          })}
          <UploadTile />
        </div>
      ) : null}
      <div style={{ flex: 1 }} />
    </div>
  );
}

function UploadTile() {
  const t = useT();
  const inp = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="up" title={t('上传图片或视频', 'Upload')} aria-label={t('上传图片或视频', 'Upload')} onClick={() => inp.current!.click()}><Icon id="i-plus" /></button>
      <input ref={inp} type="file" multiple accept="image/*,video/*" hidden onChange={(e) => { addFiles([...(e.target.files || [])]); e.target.value = ''; }} />
    </>
  );
}

export async function addFiles(files: File[], at?: { x: number; y: number }) {
  const s = C();
  if (!s.id) return;
  let y = at ? at.y : 80 + s.nodes.length * 12;
  for (const f of files.slice(0, 20)) {
    try {
      const rel = await upload(f);
      const node: Node = { id: newId('a'), type: 'asset', position: { x: at ? at.x : 60, y }, data: { file: rel, name: f.name }, selected: true };
      C().set({ nodes: [...C().nodes.map((x) => ({ ...x, selected: false })), node], sel: node.id, tab: 'node' });
      y += 220;
    } catch (e: any) { toast(e.message); }
  }
  saveSoon();
  loadList();
}

// ---------------------------------------------------------------- 画布节点（全 memo + 直觉化 + 号出口）

function NodeX({ id }: { id: string }) {
  const rf = useReactFlow();
  const t = useT();
  return <button className="nodrag ndel" title={t('删除节点（Delete）', 'Delete node (Delete)')} aria-label={t('删除节点', 'Delete node')} onClick={(e) => { e.stopPropagation(); rf.deleteElements({ nodes: [{ id }] }); }}><Icon id="i-x" /></button>;
}

function Port({ type, nodeId }: { type: 'source' | 'target'; nodeId: string }) {
  const { openPortMenu } = useContext(CanvasCtx);
  const t = useT();
  const downAt = useRef<{ x: number; y: number } | null>(null);
  if (type === 'target') {
    return <Handle type="target" position={Position.Left} className="port target" />;
  }
  return (
    <Handle
      type="source"
      position={Position.Right}
      className="port source"
      title={t('点一下新建并连线，或拖线连到已有节点', 'Click to spawn connected node, or drag to link')}
      onMouseDown={(e) => { downAt.current = { x: e.clientX, y: e.clientY }; }}
      onClick={(e) => {
        e.stopPropagation();
        // 区分真正点击与拖拽连线：移动距离 < 6px 视为点击 + 号，直接弹出快捷创建菜单！
        const d0 = downAt.current;
        if (d0 && Math.hypot(e.clientX - d0.x, e.clientY - d0.y) > 6) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        openPortMenu({ sourceId: nodeId, clientX: r.right + 10, clientY: r.top + r.height / 2 });
      }}
    >
      +
    </Handle>
  );
}

const AssetNode = memo(function AssetNode({ id, data, selected }: NodeProps) {
  const cid = useCreate((s) => s.id);
  const { openPreview } = useContext(CanvasCtx);
  const d = data as any;
  const t = useT();
  const img = isImg(d.file || '');
  const vid = isVid(d.file || '');
  return (
    <div className={'nd cv-nd' + (selected ? ' sel' : '')} style={{ width: 220 }}>
      <div className="nh">
        <Icon id={vid ? 'p-video' : 'i-image'} />
        <span className="nt">{d.label || d.name || d.file}</span>
        {selected ? <NodeX id={id} /> : null}
      </div>
      <div className="nb">
        {img ? (
          <div className="cv-media-wrap">
            <img className="ph" src={fileUrl(cid, d.file)} alt={d.name || ''} draggable={false} onDoubleClick={() => openPreview({ file: d.file, nodeId: id, title: d.label || d.name })} />
            <button type="button" className="cv-zoom nodrag" title={t('查看大图', 'Preview')} onClick={(e) => { e.stopPropagation(); openPreview({ file: d.file, nodeId: id, title: d.label || d.name }); }}>
              <Icon id="i-max" />
            </button>
          </div>
        ) : vid ? (
          <video className="ph" src={fileUrl(cid, d.file)} controls muted />
        ) : (
          <div className="ph empty">{t('文件不在了', 'Missing')}</div>
        )}
      </div>
      <Port type="source" nodeId={id} />
    </div>
  );
});

const NoteNode = memo(function NoteNode({ id, data, selected }: NodeProps) {
  const d = data as any;
  const t = useT();
  return (
    <div className={'nd cv-nd note' + (selected ? ' sel' : '')} style={{ width: '100%', height: '100%', minWidth: 190, minHeight: 96 }}>
      <NodeResizer isVisible={selected} minWidth={190} minHeight={96} lineClassName="rz" handleClassName="rzh" />
      <div className="nh"><Icon id="p-note" /><span className="nt">{t('文字', 'Text')}</span>{selected ? <NodeX id={id} /> : null}</div>
      <textarea className="nodrag nowheel ntext" value={d.text || ''} placeholder={t('写点要求、卖点或台词… 点右侧 + 可直接新建生图节点', 'Write notes… click + on the right to spawn a generator')} onChange={(e) => patchNode(id, { text: e.target.value })} />
      <Port type="source" nodeId={id} />
    </div>
  );
});

const FrameNode = memo(function FrameNode({ id, data, selected }: NodeProps) {
  const d = data as any;
  const t = useT();
  return (
    <div className={'frame' + (selected ? ' sel' : '')} style={{ width: '100%', height: '100%' }}>
      <NodeResizer isVisible={selected} minWidth={200} minHeight={140} lineClassName="rz" handleClassName="rzh" />
      <input className="nodrag ftitle" value={d.title || ''} placeholder={t('分组', 'Group')} onChange={(e) => patchNode(id, { title: e.target.value })} aria-label={t('分组名', 'Group name')} />
      {selected ? <span className="fdel"><NodeX id={id} /></span> : null}
    </div>
  );
});

const GenNode = memo(function GenNode({ id, data, selected }: NodeProps) {
  const d = data as any;
  const cid = useCreate((s) => s.id);
  const providers = useCreate((s) => s.providers);
  const ins = useCreate((s) => s.edges.filter((e) => e.target === id).length);
  const { openPreview } = useContext(CanvasCtx);
  const t = useT();
  const runs: Json[] = d.runs || [];
  const cur = Math.min(runs.length - 1, d.cur ?? runs.length - 1);
  const last = runs[runs.length - 1];
  const running = !!(last && (last.status === 'running' || last.status === 'queued'));
  const show = running ? null : runs[cur];
  const [pid, mid] = String(d.model || '').split(':');
  const prov = providers.find((p) => p.id === pid);
  const model = prov && prov.models.find((m: Json) => m.id === mid);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!running || !last?.at) { setElapsed(0); return; }
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - Number(last.at)) / 1000)));
    tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [running, last?.at]);

  const kind: 'image' | 'video' = d.kind === 'video' ? 'video' : 'image';
  const qualLabel = d.quality === 'ultra' ? '4K' : d.quality === 'standard' ? '1K' : '2K';

  return (
    <div className={'nd cv-nd gen' + (selected ? ' sel' : '') + (running ? ' is-running' : '')} style={{ width: 296 }}>
      <Port type="target" nodeId={id} />
      <div className="nh">
        <span className="cv-nd-ic"><Icon id={kind === 'video' ? 'p-video' : 'p-spark'} /></span>
        <span className="nt">
          {d.name ? <b className="gname">{d.name}</b> : (kind === 'video' ? t('视频生成', 'Video') : t('图片生成', 'Image'))}
        </span>
        <span className="mn">{model ? model.name : t('未选模型', 'No model')}</span>
        {selected ? <NodeX id={id} /> : null}
      </div>

      <div className="nb">
        {!hasReady(providers, kind) ? (
          <div className="nokey">
            <span>{kind === 'video' ? t('还没接能出视频的平台', 'No video provider yet') : t('还没接能出图的平台', 'No image provider yet')}</span>
            <button type="button" className="btn pri small nodrag" data-gokeys onClick={() => openKeys()}>{t('去填 Key', 'Add a key')}</button>
          </div>
        ) : null}

        <div className="prompt">
          {d.prompt ? d.prompt : <span className="muted">{t('选中后在右侧写提示词…', 'Select to write prompt on the right…')}</span>}
        </div>

        <div className="tags">
          {ins ? <span className="chipx">{t(`参考 ${ins}`, `${ins} ref`)}</span> : null}
          <span className="chipx">{d.ratio || (kind === 'video' ? '16:9' : '1:1')}</span>
          <span className="chipx">{kind === 'video' ? `${d.duration || 5}s · ${d.resolution || '720p'}` : `${qualLabel} · ${d.n || 1}${t('张', '×')}`}</span>
        </div>

        {running ? (
          <div className="cv-wait">
            <div className="cv-shimmer"><i /></div>
            <div className="cv-wait-row">
              <span>{kind === 'video' ? t('视频生成中…', 'Generating video…') : t('画面生成中…', 'Generating image…')}</span>
              <b>{elapsed}s</b>
            </div>
          </div>
        ) : null}

        {show && show.status === 'done' ? (
          <div className={'grid n' + Math.min(4, show.files.length)}>
            {show.files.map((f: string, i: number) => (isVid(f) ? (
              <div key={f} className="cv-media-wrap">
                <video className="ph" src={fileUrl(cid, f)} controls muted />
                <button type="button" className="cv-zoom nodrag" title={t('放大查看', 'Preview')} onClick={(e) => { e.stopPropagation(); openPreview({ file: f, nodeId: id, title: d.name, isVideo: true }); }}>
                  <Icon id="i-max" />
                </button>
              </div>
            ) : (
              <div key={f} className="cv-media-wrap">
                <button
                  type="button"
                  className={'phb nodrag' + ((d.pick || 0) === i ? ' pick' : '')}
                  title={t('单击设为下游参考，双击查看大图', 'Click to pick for downstream, double-click to preview')}
                  onClick={() => patchNode(id, { pick: i })}
                  onDoubleClick={(e) => { e.stopPropagation(); openPreview({ file: f, nodeId: id, title: d.name }); }}
                >
                  <img className="ph" src={fileUrl(cid, f)} alt="" draggable={false} />
                </button>
                <button type="button" className="cv-zoom nodrag" title={t('查看大图', 'Preview')} onClick={(e) => { e.stopPropagation(); openPreview({ file: f, nodeId: id, title: d.name }); }}>
                  <Icon id="i-max" />
                </button>
              </div>
            )))}
          </div>
        ) : null}

        {show && (show.status === 'error' || show.status === 'stopped') ? (
          <div className="err">{show.error || t('没成功', 'Failed')}</div>
        ) : null}

        <div className="stat cv-stat">
          <button
            type="button"
            className={'cv-runbtn nodrag' + (running ? ' stop' : '')}
            aria-label={running ? t('叫停', 'Stop') : t('生成', 'Generate')}
            title={running ? t('叫停', 'Stop') : t('生成', 'Generate')}
            onClick={(e) => {
              e.stopPropagation();
              if (running) post('create/stop', { canvas: cid, node: id });
              else runNode(id);
            }}
          >
            <Icon id={running ? 'i-stop' : 'p-spark'} />
            <span>{running ? t('叫停', 'Stop') : t('生成', 'Run')}</span>
          </button>
          <span className="cv-stat-txt">
            {running
              ? t('后台运行 · 切出看灵动岛', 'Running · live in Island')
              : show
                ? `${cur + 1}/${runs.length}${show.ms ? ` · ${Math.round(show.ms / 1000)}s` : ''}`
                : t('点右侧 + 继续延展', 'Click + to branch')}
          </span>
          <span className="sp" />
          {runs.length > 1 && !running ? (
            <span className="pager nodrag">
              <button type="button" onClick={(e) => { e.stopPropagation(); patchNode(id, { cur: Math.max(0, cur - 1), pick: 0 }); }} aria-label={t('上一次', 'Previous')}><Icon id="i-back" /></button>
              <button type="button" onClick={(e) => { e.stopPropagation(); patchNode(id, { cur: Math.min(runs.length - 1, cur + 1), pick: 0 }); }} aria-label={t('下一次', 'Next')}><Icon id="i-fwd" /></button>
            </span>
          ) : null}
        </div>
      </div>
      <Port type="source" nodeId={id} />
    </div>
  );
});

export async function runNode(id: string) {
  flushNodePanel();
  await flush();
  const s = C();
  const j = await post('create/run', { canvas: s.id, node: id });
  if (j.error) toast(j.error);
}

const NODE_TYPES = { asset: AssetNode, note: NoteNode, gen: GenNode, frame: FrameNode };

// ---------------------------------------------------------------- 中间：画布主区

export function CreateMain() {
  const id = useCreate((s) => s.id);
  const settings = useCreate((s) => s.settings);
  const t = useT();
  if (settings) return <ModelSettings />;
  if (!id) {
    return (
      <main>
        <div className="welcome">
          <Icon id="p-spark" className="i big" />
          <h2>{t('创作工作台', 'Create Studio')}</h2>
          <p style={{ color: 'var(--ink3)', fontSize: 13.5, margin: '4px 0 14px' }}>
            {t('节点式生图与视频流水线 · 实时联动桌面灵动岛', 'Node-based image & video workflow synced with Dynamic Island')}
          </p>
          <button className="btn pri" onClick={() => newCanvas()}>{t('新建一块画布', 'New canvas')}</button>
        </div>
      </main>
    );
  }
  return <main className="cvmain"><ReactFlowProvider><Board key={id} /></ReactFlowProvider></main>;
}

function Board() {
  const nodes = useCreate((s) => s.nodes);
  const edges = useCreate((s) => s.edges);
  const title = useCreate((s) => s.title);
  const cid = useCreate((s) => s.id);
  const viewport = useCreate((s) => s.viewport);
  const providers = useCreate((s) => s.providers);
  const rf = useReactFlow();
  const t = useT();

  const [portMenu, setPortMenu] = useState<PortMenuReq | null>(null);
  const [preview, setPreview] = useState<PreviewReq | null>(null);
  const [editing, setEditing] = useState(false);
  const cvRef = useRef<HTMLDivElement>(null);
  const inp = useRef<HTMLInputElement>(null);
  const connectSrc = useRef<string>('');
  const didConnect = useRef<boolean>(false);

  const onNodesChange = useCallback((ch: NodeChange[]) => {
    C().set({ nodes: applyNodeChanges(ch, C().nodes) });
    if (ch.some((c) => c.type !== 'select' && c.type !== 'dimensions')) saveSoon();
    const sel = ch.find((c) => c.type === 'select' && (c as any).selected);
    if (sel) C().set({ sel: (sel as any).id, tab: 'node' });
  }, []);

  const onEdgesChange = useCallback((ch: EdgeChange[]) => {
    C().set({ edges: applyEdgeChanges(ch, C().edges) });
    if (ch.some((c) => c.type !== 'select')) saveSoon();
  }, []);

  const onConnect = useCallback((c: Connection) => {
    if (c.source === c.target) return;
    didConnect.current = true;
    C().set({ edges: addEdge({ ...c, id: newId('e') }, C().edges) });
    saveSoon();
  }, []);

  const onConnectStart = useCallback((_: any, params: any) => {
    didConnect.current = false;
    connectSrc.current = params && params.handleType === 'source' && params.nodeId ? String(params.nodeId) : '';
  }, []);

  // 从节点 + 拖出连线后松手在空白画布上：直接原地弹出建卡菜单并自动连线！
  const onConnectEnd = useCallback((event: any) => {
    const src = connectSrc.current;
    connectSrc.current = '';
    if (!src || didConnect.current) return;
    const target = event?.target as HTMLElement | null;
    if (!target || !target.closest('.react-flow__pane')) return;
    const clientX = Number(event.clientX ?? event.changedTouches?.[0]?.clientX ?? 0);
    const clientY = Number(event.clientY ?? event.changedTouches?.[0]?.clientY ?? 0);
    if (!clientX && !clientY) return;
    const flowPos = rf.screenToFlowPosition({ x: clientX, y: clientY });
    setPortMenu({ sourceId: src, clientX, clientY, flowPos });
  }, [rf]);

  const center = () => {
    const r = document.querySelector('.cvmain')!.getBoundingClientRect();
    return rf.screenToFlowPosition({ x: r.left + r.width / 2 - 140, y: r.top + r.height / 2 - 90 });
  };

  const firstModel = useCallback((kind: string) => {
    const p = providers.find((x) => x.ready && x.enabled && x.models.some((m: Json) => m.kind === kind))
      || providers.find((x) => x.models.some((m: Json) => m.kind === kind));
    const m = p && p.models.find((x: Json) => x.kind === kind);
    return p && m ? p.id + ':' + m.id : '';
  }, [providers]);

  const add = useCallback((type: string, data: Json = {}, opts?: { at?: { x: number; y: number }; linkFrom?: string }) => {
    const s = C();
    const anchor = opts?.linkFrom ? s.nodes.find((x) => x.id === opts.linkFrom) : s.nodes.find((x) => x.selected);
    const pos = opts?.at || (anchor
      ? { x: anchor.position.x + ((anchor.measured && anchor.measured.width) || anchor.width || 296) + 86, y: anchor.position.y }
      : center());
    const n: Node = {
      id: newId(type[0]),
      type,
      position: pos,
      data,
      ...(type === 'note' ? { width: 220, height: 130 } : type === 'frame' ? { width: 520, height: 360, zIndex: -1 } : {}),
    };
    const nextEdges = opts?.linkFrom && type === 'gen'
      ? [...s.edges, { id: newId('e'), source: opts.linkFrom, target: n.id }]
      : s.edges;
    s.set({
      nodes: [...s.nodes.map((x) => ({ ...x, selected: false })), { ...n, selected: true }],
      edges: nextEdges,
      sel: n.id,
      tab: 'node',
    });
    saveSoon();
    return n;
  }, [rf]);

  const addGen = useCallback((kind: 'image' | 'video', opts?: { at?: { x: number; y: number }; linkFrom?: string }) => {
    return add('gen', {
      kind,
      model: firstModel(kind),
      prompt: '',
      ratio: kind === 'video' ? '16:9' : '1:1',
      quality: 'hd',
      resolution: kind === 'video' ? '720p' : '2K',
      n: 1,
      duration: 5,
      audio: true,
    }, opts);
  }, [add, firstModel]);

  const spawnFromMenu = (choice: 'image' | 'video' | 'note' | 'upload' | 'frame') => {
    const pm = portMenu;
    setPortMenu(null);
    if (!pm) return;
    if (choice === 'upload') { inp.current?.click(); return; }
    const opts = { at: pm.flowPos, linkFrom: pm.sourceId || undefined };
    if (choice === 'image' || choice === 'video') addGen(choice, opts);
    else if (choice === 'note') add('note', { text: '' }, opts);
    else if (choice === 'frame') add('frame', { title: '' }, opts);
  };

  // Esc 关闭快捷菜单与预览灯箱
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setPortMenu(null); setPreview(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 相对画布容器 cvRef 精准定位：紧贴 + 号右侧 8px 弹出（靠右边缘时自动翻到左侧，绝不偏移飘远）
  const menuStyle = (() => {
    if (!portMenu) return undefined;
    const rect = cvRef.current?.getBoundingClientRect();
    const menuW = 232;
    const menuH = portMenu.sourceId ? 196 : 290;
    const relX = rect ? portMenu.clientX - rect.left : portMenu.clientX;
    const relY = rect ? portMenu.clientY - rect.top : portMenu.clientY;
    const maxW = rect ? rect.width : window.innerWidth;
    const maxH = rect ? rect.height : window.innerHeight;
    let x = relX;
    if (x + menuW + 12 > maxW) x = relX - menuW - 36;
    x = Math.min(maxW - menuW - 10, Math.max(10, x));
    const y = Math.min(maxH - menuH - 12, Math.max(12, relY - 28));
    return { left: Math.round(x), top: Math.round(y) };
  })();

  return (
    <CanvasCtx.Provider value={{ openPortMenu: setPortMenu, openPreview: setPreview }}>
      <div
        ref={cvRef}
        className="cv"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const files = [...e.dataTransfer.files];
          if (files.length) addFiles(files, rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          defaultViewport={viewport && viewport.zoom ? viewport : { x: 40, y: 40, zoom: 0.85 }}
          onMoveEnd={(_, vp) => { C().set({ viewport: vp }); saveSoon(); }}
          onPaneClick={() => { setPortMenu(null); C().set({ sel: '' }); }}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).classList.contains('react-flow__pane')) {
              const flowPos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
              setPortMenu({ sourceId: '', clientX: e.clientX, clientY: e.clientY, flowPos });
            }
          }}
          deleteKeyCode={['Delete', 'Backspace']}
          minZoom={0.15}
          maxZoom={2.5}
          proOptions={{ hideAttribution: true }}
          zoomOnDoubleClick={false}
          connectionRadius={38}
        >
          <Background gap={22} size={1.25} color="var(--dotc)" />
          <Controls showInteractive={false} position="top-right" />
        </ReactFlow>

        {/* 左上角画布顶栏 */}
        <div className="cvbar cv-top" style={{ top: 14, left: 14 }}>
          {editing ? (
            <input
              className="cvtitle"
              autoFocus
              defaultValue={title}
              onBlur={(e) => { C().set({ title: e.target.value.trim() || title }); setEditing(false); saveSoon(); setTimeout(loadList, 800); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              aria-label={t('画布名字', 'Canvas name')}
            />
          ) : (
            <b role="button" tabIndex={0} title={t('点一下改名', 'Click to rename')} onClick={() => setEditing(true)}>{title}</b>
          )}
          <span className="sep" />
          <button className="ibtn" title={t('新建画布', 'New canvas')} aria-label={t('新建画布', 'New canvas')} onClick={() => newCanvas()}><Icon id="i-plus" /></button>
          <button className="ibtn" id="cvKeys" title={t('创作模型与 Key', 'Create models & keys')} aria-label={t('创作模型与 Key', 'Create models & keys')} onClick={() => C().set({ settings: true })}><Icon id="p-key" /></button>
          <button className="ibtn" id="cvFolder" title={t('打开画布文件夹', 'Open canvas folder')} aria-label={t('打开画布文件夹', 'Open canvas folder')} onClick={() => post('create/reveal', { canvas: C().id })}><Icon id="p-folder" /></button>
          <input ref={inp} type="file" multiple accept="image/*,video/*" hidden onChange={(e) => { addFiles([...(e.target.files || [])], center()); e.target.value = ''; }} />
        </div>

        {/* 底部直觉工具坞：图标 + 短标签，所见即所得 */}
        <div className="cvbar addbar cv-dock">
          <button type="button" className="cv-dock-btn" title={t('上传参考图片或视频', 'Upload image or video')} onClick={() => inp.current!.click()}>
            <Icon id="p-upload" /><span>{t('素材', 'Media')}</span>
          </button>
          <button type="button" className="cv-dock-btn" title={t('新建文字便签', 'Add text note')} onClick={() => add('note', { text: '' })}>
            <Icon id="p-note" /><span>{t('文字', 'Note')}</span>
          </button>
          <button type="button" className="cv-dock-btn pri" title={t('新建图片生成节点', 'Add image generator')} onClick={() => addGen('image')}>
            <Icon id="p-spark" /><span>{t('生图', 'Image')}</span>
          </button>
          <button type="button" className="cv-dock-btn" title={t('新建视频生成节点', 'Add video generator')} onClick={() => addGen('video')}>
            <Icon id="p-video" /><span>{t('生视频', 'Video')}</span>
          </button>
          <button type="button" className="cv-dock-btn" title={t('新建分组框', 'Add group frame')} onClick={() => add('frame', { title: '' })}>
            <Icon id="p-frame" /><span>{t('分组', 'Group')}</span>
          </button>
          <span className="sep" />
          <button type="button" className="ibtn" title={t('适配全部节点到视野', 'Fit view')} aria-label={t('适配视野', 'Fit view')} onClick={() => rf.fitView({ padding: 0.2, duration: 240 })}>
            <Icon id="i-max" />
          </button>
        </div>

        {/* 点击 + 号 / 拖线松手 / 双击空白处 弹出的快捷创建菜单 */}
        {portMenu ? (
          <div className="cv-qmenu" style={menuStyle} onClick={(e) => e.stopPropagation()}>
            <div className="cv-qm-h">
              {portMenu.sourceId ? t('新建下游节点并自动连线', 'Spawn & link downstream') : t('在此处新建节点', 'Add node here')}
            </div>
            <button type="button" onClick={() => spawnFromMenu('image')}>
              <span className="cv-qm-ic"><Icon id="p-spark" /></span>
              <span className="cv-qm-t">
                <b>{t('图片生成', 'Image generator')}</b>
                <small>{portMenu.sourceId ? t('自动连入作为参考图 / 提示词', 'Linked as reference / prompt') : t('文生图或连线图生图', 'Text or image to image')}</small>
              </span>
            </button>
            <button type="button" onClick={() => spawnFromMenu('video')}>
              <span className="cv-qm-ic"><Icon id="p-video" /></span>
              <span className="cv-qm-t">
                <b>{t('视频生成', 'Video generator')}</b>
                <small>{portMenu.sourceId ? t('自动连入作为首帧 / 镜头描述', 'Linked as first frame / prompt') : t('文生视频或首尾帧生视频', 'Text or image to video')}</small>
              </span>
            </button>
            <button type="button" onClick={() => spawnFromMenu('note')}>
              <span className="cv-qm-ic"><Icon id="p-note" /></span>
              <span className="cv-qm-t">
                <b>{t('文字便签', 'Text note')}</b>
                <small>{t('写需求、文案或风格词', 'Notes or reusable prompt snippet')}</small>
              </span>
            </button>
            {!portMenu.sourceId ? (
              <>
                <button type="button" onClick={() => spawnFromMenu('upload')}>
                  <span className="cv-qm-ic"><Icon id="p-upload" /></span>
                  <span className="cv-qm-t">
                    <b>{t('上传素材', 'Upload media')}</b>
                    <small>{t('导入本地图片或视频', 'Import local image or video')}</small>
                  </span>
                </button>
                <button type="button" onClick={() => spawnFromMenu('frame')}>
                  <span className="cv-qm-ic"><Icon id="p-frame" /></span>
                  <span className="cv-qm-t">
                    <b>{t('分组框', 'Group frame')}</b>
                    <small>{t('整理同一方案的多个节点', 'Organize related nodes')}</small>
                  </span>
                </button>
              </>
            ) : null}
          </div>
        ) : null}

        {/* 成品大图预览灯箱（支持一键派生下游图生图 / 图生视频 / 系统打开） */}
        {preview ? (
          <div className="cv-lightbox" onClick={() => setPreview(null)}>
            <div className="cv-lb-box" onClick={(e) => e.stopPropagation()}>
              <div className="cv-lb-head">
                <b>{preview.title || t('成品预览', 'Preview')}</b>
                <span className="sp" />
                {!preview.isVideo ? (
                  <>
                    <button type="button" className="btn small" onClick={() => { const nid = preview.nodeId; setPreview(null); addGen('image', { linkFrom: nid }); }}>
                      {t('以此图继续生图', 'Iterate image')}
                    </button>
                    <button type="button" className="btn small" onClick={() => { const nid = preview.nodeId; setPreview(null); addGen('video', { linkFrom: nid }); }}>
                      {t('以此图生视频', 'Animate to video')}
                    </button>
                  </>
                ) : null}
                <button type="button" className="btn small" onClick={() => post('create/reveal', { canvas: cid, path: preview.file })}>
                  {t('在系统中打开', 'Open file')}
                </button>
                <button type="button" className="ibtn" aria-label={t('关闭', 'Close')} onClick={() => setPreview(null)}>
                  <Icon id="i-x" />
                </button>
              </div>
              <div className="cv-lb-media">
                {preview.isVideo
                  ? <video src={fileUrl(cid, preview.file)} controls autoPlay />
                  : <img src={fileUrl(cid, preview.file)} alt={preview.title || ''} />}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </CanvasCtx.Provider>
  );
}

// ---------------------------------------------------------------- 右边：对话助手 / 节点设置

export function Inspector() {
  const id = useCreate((s) => s.id);
  const settings = useCreate((s) => s.settings);
  const sel = useCreate((s) => s.sel);
  const tab = useCreate((s) => s.tab);
  const t = useT();
  const mainName = useStore((s) => (s.settings || {}).mainName) || 'Hola';
  useEffect(() => { if (sel) C().set({ tab: 'node' }); }, [sel]);
  if (settings || !id) return null;
  return (
    <section className="split insp cvside" aria-label={tab === 'hola' ? mainName : t('节点设置', 'Node settings')}>
      <div className="cvtabs" role="tablist">
        <button type="button" role="tab" id="cvTabHola" aria-selected={tab === 'hola'} className={'mname' + (tab === 'hola' ? ' on' : '')} onClick={() => C().set({ tab: 'hola' })} data-raw>{mainName}</button>
        <button type="button" role="tab" id="cvTabNode" aria-selected={tab !== 'hola'} className={tab !== 'hola' ? 'on' : ''} onClick={() => C().set({ tab: 'node' })}>{t('节点设置', 'Node settings')}</button>
      </div>
      {tab === 'hola' ? <HolaChat /> : <NodePanel onRun={runNode} />}
    </section>
  );
}

// ---------------------------------------------------------------- 设置 › 创作模型

function ModelSettings() {
  const providers = useCreate((s) => s.providers);
  const t = useT();
  const ready = providers.filter((x) => x.ready).length;
  return (
    <section className="setpage" style={{ display: 'flex' }}>
      <div className="setbody">
        <dialog open><div className="dlg">
          <h3>{t('创作模型', 'Create models')}</h3>
          <div className="mkhead"><b>{t(`已接好 ${ready} 家`, `${ready} ready`)}</b><span className="sp" /><button className="btn" onClick={() => C().set({ settings: false })}>{t('回到画布', 'Back to canvas')}</button></div>
          <ProviderKeys />
        </div></dialog>
      </div>
    </section>
  );
}
