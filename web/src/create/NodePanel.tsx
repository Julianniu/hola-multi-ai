// 6.1.4 创作模式右侧：高性能零卡顿节点设置面板（细粒度订阅 + 本地缓冲输入 + 完整创作参数）
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Node } from '@xyflow/react';
import { post, type Json } from '../api.ts';
import { useT } from '../store.ts';
import { Icon } from '../ui/merc.tsx';
import { toast } from '../code/actions.ts';
import { useCreate, C, patchNode, saveSoon, newId, fileUrl, isImg, isVid } from './state.ts';

const DEFAULT_RATIOS = ['1:1', '3:4', '4:3', '3:2', '2:3', '16:9', '9:16'];

const RATIO_META: Record<string, { w: number; h: number; px: Record<string, string> }> = {
  '1:1':  { w: 14, h: 14, px: { standard: '1024×1024', hd: '1536×1536', ultra: '2048×2048' } },
  '3:4':  { w: 12, h: 16, px: { standard: '864×1152',  hd: '1248×1664', ultra: '1728×2304' } },
  '4:3':  { w: 16, h: 12, px: { standard: '1152×864',  hd: '1664×1248', ultra: '2304×1728' } },
  '3:2':  { w: 16, h: 11, px: { standard: '1248×832',  hd: '1536×1024', ultra: '2496×1664' } },
  '2:3':  { w: 11, h: 16, px: { standard: '832×1248',  hd: '1024×1536', ultra: '1664×2496' } },
  '16:9': { w: 18, h: 10, px: { standard: '1280×720',  hd: '1920×1080', ultra: '2560×1440' } },
  '9:16': { w: 10, h: 18, px: { standard: '720×1280',  hd: '1080×1920', ultra: '1440×2560' } },
};

const IMG_TAGS_ZH = ['电影光影', '极简静物', '胶片质感', '产品摄影', '柔光特写', '3D 渲染', '留白构图', '画面无文字'];
const IMG_TAGS_EN = ['Cinematic light', 'Minimal still life', 'Film grain', 'Product shot', 'Soft close-up', '3D render', 'Negative space', 'No text'];
const VID_TAGS_ZH = ['平滑推镜', '电影运镜', '自然慢动作', '柔光氛围', '固定机位', '微距特写'];
const VID_TAGS_EN = ['Smooth dolly-in', 'Cinematic camera', 'Slow motion', 'Soft lighting', 'Static shot', 'Macro close-up'];

const STYLE_PRESETS = [
  { id: '', zh: '默认', en: 'Auto' },
  { id: 'Photorealistic studio photography, crisp natural lighting', zh: '写实摄影', en: 'Photo' },
  { id: 'Minimalist editorial commercial design, clean negative space', zh: '商业极简', en: 'Minimal' },
  { id: 'Cinematic film still, dramatic lighting, shallow depth of field', zh: '电影质感', en: 'Cinema' },
  { id: 'Refined editorial illustration, rich textures, art direction', zh: '插画艺术', en: 'Art' },
  { id: 'High-end 3D product render, octane materials, soft studio rim light', zh: '3D 材质', en: '3D' },
];

// 供 runNode 在发起生成前立刻把尚未落盘的缓冲输入写回 Zustand，避免防抖窗口丢失最后一个字
let pendingFlush: (() => void) | null = null;
export function flushNodePanel() {
  if (pendingFlush) pendingFlush();
}

function estimatePx(ratio: string, quality: string, kind: 'image' | 'video', resolution?: string) {
  if (kind === 'video') return resolution === '1080p' ? '1080p HD' : '720p';
  const m = RATIO_META[ratio];
  if (m) return m.px[quality] || m.px.hd;
  return ratio;
}

function ratioGlyph(ratio: string) {
  const m = RATIO_META[ratio];
  if (m) return { width: m.w, height: m.h };
  const [a, b] = String(ratio || '1:1').split(':').map(Number);
  if (!a || !b) return { width: 14, height: 14 };
  if (a >= b) return { width: 16, height: Math.max(8, Math.round((16 * b) / a)) };
  return { width: Math.max(8, Math.round((16 * a) / b)), height: 16 };
}

function disconnectEdge(edgeId: string) {
  const s = C();
  s.set({ edges: s.edges.filter((e) => e.id !== edgeId) });
  saveSoon();
}

function deleteNodeById(nodeId: string) {
  const s = C();
  s.set({
    nodes: s.nodes.filter((x) => x.id !== nodeId),
    edges: s.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    sel: s.sel === nodeId ? '' : s.sel,
  });
  saveSoon();
}

function duplicateGenNode(n: Node) {
  flushNodePanel();
  const s = C();
  const cur = s.nodes.find((x) => x.id === n.id) || n;
  const { runs: _runs, cur: _cur, pick: _pick, ...rest } = (cur.data as any) || {};
  const copy: Node = {
    id: newId('g'),
    type: 'gen',
    position: { x: cur.position.x + 48, y: cur.position.y + 48 },
    data: { ...rest },
    selected: true,
  };
  s.set({
    nodes: [...s.nodes.map((x) => ({ ...x, selected: false })), copy],
    sel: copy.id,
  });
  saveSoon();
}

export function NodePanel({ onRun }: { onRun: (id: string) => void }) {
  const sel = useCreate((s) => s.sel);
  const id = useCreate((s) => s.id);
  const settings = useCreate((s) => s.settings);
  const providers = useCreate((s) => s.providers);
  // 细粒度订阅：只盯住当前选中的单个节点，别的节点拖动/状态变化不触发本面板重渲染
  const n = useCreate((s) => (s.sel ? s.nodes.find((x) => x.id === s.sel) || null : null));
  const edges = useCreate((s) => s.edges);
  const t = useT();

  const [pick, setPick] = useState(false);
  const [advOpen, setAdvOpen] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [prevPrompt, setPrevPrompt] = useState<string | null>(null);

  // 本地缓冲输入：打字 120fps 零卡顿，200ms 后防抖回写画布节点，失焦或点生成立刻落盘
  const [bufPrompt, setBufPrompt] = useState('');
  const [bufNeg, setBufNeg] = useState('');
  const [bufName, setBufName] = useState('');
  const [bufNote, setBufNote] = useState('');
  const [bufSeed, setBufSeed] = useState('');
  const syncTimer = useRef<any>(null);
  const dirtyRef = useRef<{ nodeId: string; patch: Json } | null>(null);

  const commitDirty = () => {
    clearTimeout(syncTimer.current);
    syncTimer.current = null;
    const item = dirtyRef.current;
    dirtyRef.current = null;
    if (item && Object.keys(item.patch).length) patchNode(item.nodeId, item.patch);
  };

  const queuePatch = (nodeId: string, patch: Json) => {
    if (dirtyRef.current && dirtyRef.current.nodeId !== nodeId) commitDirty();
    dirtyRef.current = { nodeId, patch: { ...(dirtyRef.current?.patch || {}), ...patch } };
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(commitDirty, 200);
  };

  useEffect(() => {
    pendingFlush = commitDirty;
    return () => {
      commitDirty();
      if (pendingFlush === commitDirty) pendingFlush = null;
    };
  }, []);

  // 切换节点或外部（如 Hola 对话框）更新提示词时同步本地缓冲
  const nd = (n?.data as any) || {};
  useEffect(() => {
    commitDirty();
    setPick(false);
    setOptimizing(false);
    setPrevPrompt(null);
    setBufPrompt(String(nd.prompt || ''));
    setBufNeg(String(nd.negativePrompt || ''));
    setBufName(String(nd.name || nd.label || nd.title || ''));
    setBufNote(String(nd.text || ''));
    setBufSeed(nd.seed != null && nd.seed !== '' ? String(nd.seed) : '');
    setAdvOpen(!!(nd.style || nd.negativePrompt || (nd.seed != null && nd.seed !== '')));
  }, [n?.id]);

  // 当 Hola 对话框在后台替用户改了同一节点的提示词时同步进来（仅在当前没有未提交输入时）
  useEffect(() => {
    if (!n || dirtyRef.current) return;
    if (n.type === 'gen' && String(nd.prompt || '') !== bufPrompt) setBufPrompt(String(nd.prompt || ''));
    if (n.type === 'note' && String(nd.text || '') !== bufNote) setBufNote(String(nd.text || ''));
  }, [nd.prompt, nd.text]);

  // 只计算连入当前节点的边与源节点（避免为整个画布重算）
  const incoming = useMemo(() => {
    if (!n || n.type !== 'gen') return [];
    const allNodes = C().nodes;
    return edges
      .filter((e) => e.target === n.id)
      .map((e) => ({ edge: e, src: allNodes.find((x) => x.id === e.source) || null }))
      .filter((x) => x.src);
  }, [n?.id, n?.type, edges]);

  if (settings || !id) return null;

  if (!n) {
    return (
      <div className="np-empty">
        <div className="np-empty-ic"><Icon id="p-spark" /></div>
        <b>{t('点选画布上的节点', 'Select a node on canvas')}</b>
        <p>{t('选中图片/视频生成节点后，可在这里调整模型、比例、画质、风格、负向提示词与历史版本。', 'Click any generator, asset, or note node to configure model, ratio, quality, style, and history.')}</p>
      </div>
    );
  }

  // 非生成节点（文字 / 素材 / 分组框）的完整轻量设置
  if (n.type !== 'gen') {
    const isNote = n.type === 'note';
    const isAsset = n.type === 'asset';
    const isFrame = n.type === 'frame';
    return (
      <>
        <div className="np-head">
          <span className="np-kind">{isNote ? t('文字便签', 'Text note') : isAsset ? t('素材节点', 'Asset') : t('分组框', 'Group')}</span>
          <span className="sp" />
          <button type="button" className="np-icbtn danger" title={t('删除节点', 'Delete node')} aria-label={t('删除节点', 'Delete node')} onClick={() => deleteNodeById(n.id)}>
            <Icon id="i-x" />
          </button>
        </div>
        <div className="ib np-body">
          {isNote ? (
            <div className="np-sec">
              <div className="np-sec-h">
                <label htmlFor="noteInspector">{t('便签内容', 'Note text')}</label>
                <span className="np-meta">{bufNote.length} {t('字', 'chars')}</span>
              </div>
              <textarea
                id="noteInspector"
                className="np-ta"
                rows={8}
                value={bufNote}
                placeholder={t('写点卖点、要求或台词，连线到生成节点就会自动拼接进提示词…', 'Notes or copy to append to any connected generator prompt…')}
                onChange={(e) => { setBufNote(e.target.value); queuePatch(n.id, { text: e.target.value }); }}
                onBlur={commitDirty}
              />
            </div>
          ) : isAsset ? (
            <>
              {nd.file && isImg(nd.file) ? (
                <div className="np-asset-prev"><img src={fileUrl(id, nd.file)} alt={nd.name || ''} /></div>
              ) : nd.file && isVid(nd.file) ? (
                <div className="np-asset-prev"><video src={fileUrl(id, nd.file)} controls muted /></div>
              ) : null}
              <div className="np-sec">
                <div className="np-sec-h"><label htmlFor="assetName">{t('显示名称', 'Label')}</label></div>
                <input
                  id="assetName"
                  className="np-in"
                  value={bufName}
                  placeholder={nd.file || ''}
                  onChange={(e) => { setBufName(e.target.value); queuePatch(n.id, { label: e.target.value }); }}
                  onBlur={commitDirty}
                />
                {nd.file ? <div className="np-subhint">{nd.file}</div> : null}
              </div>
            </>
          ) : isFrame ? (
            <div className="np-sec">
              <div className="np-sec-h"><label htmlFor="frameName">{t('分组名称', 'Group title')}</label></div>
              <input
                id="frameName"
                className="np-in"
                value={bufName}
                placeholder={t('例如：主图方案 A', 'e.g. Hero visuals')}
                onChange={(e) => { setBufName(e.target.value); queuePatch(n.id, { title: e.target.value }); }}
                onBlur={commitDirty}
              />
            </div>
          ) : null}
        </div>
      </>
    );
  }

  // 生成节点完整设置面板
  const d = nd;
  const kind: 'image' | 'video' = d.kind === 'video' ? 'video' : 'image';
  const [pid, mid] = String(d.model || '').split(':');
  const prov = providers.find((p) => p.id === pid);
  const model = prov && prov.models.find((m: Json) => m.id === mid);
  const runs: Json[] = d.runs || [];
  const curIdx = Math.min(runs.length - 1, d.cur ?? runs.length - 1);
  const running = !!(runs.length && ['running', 'queued'].includes(runs[runs.length - 1].status));

  const baseRatios: string[] = (model && model.ratios && model.ratios.length) ? model.ratios : DEFAULT_RATIOS;
  const activeRatio = d.ratio || (kind === 'video' ? '16:9' : '1:1');
  // 若当前节点比例（如 AI 写入的 3:4）不在默认清单里，动态并入展示，保证永远有清晰高亮选中态
  const ratios = baseRatios.includes(activeRatio) ? baseRatios : [...baseRatios, activeRatio];

  const quality: 'standard' | 'hd' | 'ultra' = (d.quality === 'standard' || d.quality === 'ultra') ? d.quality : 'hd';
  const resolution: string = d.resolution || (kind === 'video' ? ((model && model.resolutions && model.resolutions[0]) || '720p') : (quality === 'ultra' ? '4K' : quality === 'standard' ? '1K' : '2K'));
  const maxN = Math.max(1, Number((model && model.maxN) || 4));
  const countN = Math.max(1, Math.min(maxN, Number(d.n) || 1));
  const durations: number[] = (model && model.durations && model.durations.length) ? model.durations : [5, 10];
  const duration = Number(d.duration) || durations[0] || 5;
  const audioOn = d.audio !== false;
  const showAudio = kind === 'video' && (!model || model.audio !== false);
  const videoResList: string[] = (model && model.resolutions && model.resolutions.length) ? model.resolutions : ['720p', '1080p'];

  const quickTags = kind === 'video'
    ? (t('zh', 'en') === 'zh' ? VID_TAGS_ZH : VID_TAGS_EN)
    : (t('zh', 'en') === 'zh' ? IMG_TAGS_ZH : IMG_TAGS_EN);

  const toggleTag = (tag: string) => {
    const cur = bufPrompt.trim();
    let next: string;
    if (cur.includes(tag)) {
      next = cur.replace(new RegExp(`([，,、\\s]*)${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g'), '').replace(/^[，,、\s]+/, '').trim();
    } else {
      next = cur ? `${cur}${/[，,。！!？?]$/.test(cur) ? ' ' : '，'}${tag}` : tag;
    }
    setBufPrompt(next);
    patchNode(n.id, { prompt: next });
  };

  const switchKind = (nextKind: 'image' | 'video') => {
    if (nextKind === kind || running) return;
    const p = providers.find((x) => x.ready && x.enabled && x.models.some((m: Json) => m.kind === nextKind))
      || providers.find((x) => x.models.some((m: Json) => m.kind === nextKind));
    const m = p && p.models.find((x: Json) => x.kind === nextKind);
    patchNode(n.id, {
      kind: nextKind,
      model: p && m ? `${p.id}:${m.id}` : '',
      ratio: nextKind === 'video' ? '16:9' : '1:1',
      n: 1,
      duration: (m && m.durations && m.durations[0]) || 5,
      resolution: nextKind === 'video' ? '720p' : '2K',
    });
    setPick(false);
  };

  const optimizeWithAgent = async () => {
    if (optimizing) return;
    commitDirty();
    const raw = bufPrompt.trim();
    if (!raw && !incoming.length) {
      toast(t('先写几个关键词，或连入一张参考图/文字便签', 'Enter a few keywords or link a reference first'));
      return;
    }
    setOptimizing(true);
    try {
      const r = await post('create/optimize', {
        canvas: id,
        node: n.id,
        kind,
        model: d.model || '',
        ratio: activeRatio,
        duration,
        audio: audioOn,
        style: d.style || '',
        negativePrompt: bufNeg.trim(),
        prompt: raw,
      });
      if (r.error || !r.prompt) {
        toast(r.error || t('优化失败，请稍后再试', 'Optimization failed'));
      } else {
        setPrevPrompt(bufPrompt);
        setBufPrompt(r.prompt);
        patchNode(n.id, { prompt: r.prompt });
        toast(t(`已由 ${r.agent || 'Agent'} 优化提示词`, `Prompt refined by ${r.agent || 'Agent'}`));
      }
    } catch (e: any) {
      toast(String((e && e.message) || t('优化失败', 'Optimization failed')));
    } finally {
      setOptimizing(false);
    }
  };

  const readyProvs = providers.filter((p) => p.models.some((m: Json) => m.kind === kind));
  // 已就绪的模型排在前面，方便一眼选中
  const sortedProvs = [...readyProvs].sort((a, b) => Number(!!b.ready) - Number(!!a.ready));

  let imgNo = 0;
  const provStatusText = prov
    ? (prov.ready ? (prov.noKey ? t('免 Key', 'No key') : t('已就绪', 'Ready')) : t('未配置', 'Setup'))
    : '';
  const summaryLine = [
    model ? model.name : t('未选模型', 'No model'),
    activeRatio,
    kind === 'video' ? `${duration}s · ${resolution}` : `${quality === 'ultra' ? t('超清', '4K') : quality === 'standard' ? t('标准', 'Std') : t('高清', 'HD')} · ${countN}${t('张', '×')}`,
  ].join(' · ');

  return (
    <>
      {/* 顶栏：类型切换 + 可编辑节点名 + 复制/删除 */}
      <div className="np-head">
        <div className="np-kind-seg" role="group" aria-label={t('生成类型', 'Generator kind')}>
          <button type="button" className={kind === 'image' ? 'on' : ''} disabled={running} onClick={() => switchKind('image')}>
            <Icon id="p-spark" /><span>{t('图片', 'Image')}</span>
          </button>
          <button type="button" className={kind === 'video' ? 'on' : ''} disabled={running} onClick={() => switchKind('video')}>
            <Icon id="p-video" /><span>{t('视频', 'Video')}</span>
          </button>
        </div>
        <input
          className="np-title-in"
          value={bufName}
          placeholder={kind === 'video' ? t('未命名视频节点', 'Untitled video') : t('未命名生图节点', 'Untitled image')}
          aria-label={t('节点名称', 'Node name')}
          onChange={(e) => { setBufName(e.target.value); queuePatch(n.id, { name: e.target.value }); }}
          onBlur={commitDirty}
        />
        <button type="button" className="np-icbtn" title={t('复制一个相同节点', 'Duplicate node')} aria-label={t('复制节点', 'Duplicate node')} onClick={() => duplicateGenNode(n)}>
          <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
        </button>
        <button type="button" className="np-icbtn danger" title={t('删除节点', 'Delete node')} aria-label={t('删除节点', 'Delete node')} onClick={() => deleteNodeById(n.id)}>
          <Icon id="i-x" />
        </button>
      </div>

      <div className="ib np-body">
        {/* 1. 模型选择器 */}
        <div className="np-sec">
          <div className="np-sec-h">
            <label>{t('模型', 'Model')}</label>
            {model ? (
              <span className="np-caps">
                {kind === 'video'
                  ? (model.note || t('文生 / 首尾帧', 'Text / I2V'))
                  : (model.refs ? `${t('参考图', 'Refs')} ≤${model.refs}` : t('纯文本', 'Text only'))}
                {kind === 'image' && model.maxN ? ` · ${t('最多', 'Max')} ${model.maxN}${t('张', '')}` : ''}
              </span>
            ) : null}
          </div>
          <button type="button" className={'np-msel msel' + (pick ? ' open' : '')} aria-expanded={pick} onClick={() => setPick((v) => !v)}>
            <span className="dt" style={{ background: prov ? prov.color : 'var(--ink3)' }} />
            <span className="np-msel-txt">
              <b>{model ? model.name : t('请选择模型', 'Pick a model')}</b>
              <small>{prov ? prov.name : t('点击展开可用平台', 'Click to browse providers')}</small>
            </span>
            {prov ? <span className={'np-pill ' + (prov.ready ? 'ok' : 'no')}>{provStatusText}</span> : null}
            <Icon id="i-chev" />
          </button>

          {pick ? (
            <div className="np-mpick mpick" role="menu">
              {sortedProvs.map((p) => (
                <div key={p.id} className="np-mp-grp">
                  <div className="np-mp-gh">
                    <span>{p.name}</span>
                    <span className={p.ready ? 'ok' : 'no'}>{p.ready ? (p.noKey ? t('免 Key', 'No key') : t('已就绪', 'Ready')) : t('未填 Key', 'No key')}</span>
                  </div>
                  {p.models.filter((m: Json) => m.kind === kind).map((m: Json) => {
                    const active = d.model === `${p.id}:${m.id}`;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!p.ready}
                        className={'np-mp-it' + (active ? ' on' : '')}
                        onClick={() => {
                          const nextPatch: Json = { model: `${p.id}:${m.id}` };
                          if (m.maxN && countN > m.maxN) nextPatch.n = m.maxN;
                          if (m.ratios && m.ratios.length && !m.ratios.includes(activeRatio)) nextPatch.ratio = m.ratios[0];
                          if (m.durations && m.durations.length && !m.durations.includes(duration)) nextPatch.duration = m.durations[0];
                          patchNode(n.id, nextPatch);
                          setPick(false);
                        }}
                      >
                        <span className="dt" style={{ background: p.color }} />
                        <span className="np-mp-name">{m.name}</span>
                        {m.note ? <span className="np-mp-note">{m.note}</span> : null}
                        {active ? <span className="np-mp-chk">✓</span> : null}
                      </button>
                    );
                  })}
                </div>
              ))}
              <button type="button" className="np-mp-keys" onClick={() => { setPick(false); C().set({ settings: true }); }}>
                {t('管理创作模型与 API Key →', 'Manage providers & API keys →')}
              </button>
            </div>
          ) : null}
        </div>

        {/* 2. 提示词 + Agent 一键优化 + 快捷风格词条 */}
        <div className="np-sec">
          <div className="np-sec-h">
            <label htmlFor="prompt">{t('提示词', 'Prompt')}</label>
            <div className="np-acts">
              {prevPrompt !== null ? (
                <button type="button" className="np-link" onClick={() => { setBufPrompt(prevPrompt); patchNode(n.id, { prompt: prevPrompt }); setPrevPrompt(null); }}>
                  {t('撤销', 'Undo')}
                </button>
              ) : null}
              {bufPrompt ? (
                <>
                  <button type="button" className="np-link" onClick={() => { navigator.clipboard?.writeText(bufPrompt).then(() => toast(t('已复制提示词', 'Prompt copied'))).catch(() => {}); }}>
                    {t('复制', 'Copy')}
                  </button>
                  <button type="button" className="np-link" onClick={() => { setPrevPrompt(bufPrompt); setBufPrompt(''); patchNode(n.id, { prompt: '' }); }}>
                    {t('清空', 'Clear')}
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className={'np-optbtn' + (optimizing ? ' busy' : '')}
                disabled={optimizing || (!bufPrompt.trim() && !incoming.length)}
                onClick={optimizeWithAgent}
                title={t('让当前主脑 Agent 结合模型特点与参考图帮你润色成专业提示词', 'Let your main AI agent refine this prompt for the selected model & references')}
              >
                <Icon id="p-spark" />
                <span>{optimizing ? t('优化中…', 'Refining…') : (!bufPrompt.trim() && incoming.length ? t('看图写词', 'From ref') : t('AI 优化', 'Refine'))}</span>
              </button>
            </div>
          </div>
          <textarea
            id="prompt"
            className="np-ta"
            rows={5}
            value={bufPrompt}
            placeholder={kind === 'video'
              ? t('描述镜头运动、主体动作、光线氛围与画面节奏…', 'Describe camera movement, motion, lighting, and pacing…')
              : t('描述主体、场景、材质、光线、构图与色调…', 'Describe subject, scene, materials, lighting, and composition…')}
            onChange={(e) => { setBufPrompt(e.target.value); queuePatch(n.id, { prompt: e.target.value }); }}
            onBlur={commitDirty}
          />
          <div className="np-tags" aria-label={t('快捷词条', 'Quick tags')}>
            {quickTags.map((tag) => {
              const hit = bufPrompt.includes(tag);
              return (
                <button key={tag} type="button" className={'np-tag' + (hit ? ' on' : '')} onClick={() => toggleTag(tag)}>
                  {hit ? '✓ ' : '+ '}{tag}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. 画面比例（带几何框缩略图标 + 实时尺寸参考） */}
        <div className="np-sec">
          <div className="np-sec-h">
            <label>{t('画面比例', 'Aspect ratio')}</label>
            <span className="np-meta">{estimatePx(activeRatio, quality, kind, resolution)}</span>
          </div>
          <div className="np-ratios">
            {ratios.map((r) => {
              const on = activeRatio === r;
              const g = ratioGlyph(r);
              return (
                <button
                  key={r}
                  type="button"
                  className={'np-rbtn' + (on ? ' on' : '')}
                  aria-pressed={on}
                  onClick={() => patchNode(n.id, { ratio: r })}
                >
                  <span className="np-rglyph-box"><i className="np-rglyph" style={g} /></span>
                  <span>{r}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 4. 画质/清晰度 + 数量/时长/声音 */}
        {kind === 'image' ? (
          <div className="np-grid2">
            <div className="np-sec">
              <div className="np-sec-h"><label>{t('画质精度', 'Quality')}</label></div>
              <div className="np-seg">
                {([
                  ['standard', '1K', t('标准', 'Std')],
                  ['hd', '2K', t('高清', 'HD')],
                  ['ultra', '4K', t('超清', '4K')],
                ] as const).map(([q, res, label]) => (
                  <button
                    key={q}
                    type="button"
                    className={quality === q ? 'on' : ''}
                    onClick={() => patchNode(n.id, { quality: q, resolution: res })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="np-sec">
              <div className="np-sec-h">
                <label>{t('出图张数', 'Count')}</label>
                {maxN === 1 ? <span className="np-meta">{t('单张', 'Max 1')}</span> : null}
              </div>
              <div className="np-seg">
                {[1, 2, 3, 4].map((num) => (
                  <button
                    key={num}
                    type="button"
                    disabled={num > maxN}
                    className={countN === num ? 'on' : ''}
                    onClick={() => patchNode(n.id, { n: num })}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="np-grid2">
              <div className="np-sec">
                <div className="np-sec-h"><label>{t('视频时长', 'Duration')}</label></div>
                <div className="np-seg">
                  {durations.map((sec) => (
                    <button key={sec} type="button" className={duration === sec ? 'on' : ''} onClick={() => patchNode(n.id, { duration: sec })}>
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
              <div className="np-sec">
                <div className="np-sec-h"><label>{t('清晰度', 'Resolution')}</label></div>
                <div className="np-seg">
                  {videoResList.map((res) => (
                    <button key={res} type="button" className={resolution === res ? 'on' : ''} onClick={() => patchNode(n.id, { resolution: res })}>
                      {res}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {showAudio ? (
              <div className="np-row-toggle">
                <div>
                  <b>{t('同步生成音频', 'Generate audio')}</b>
                  <small>{t('模型支持时自动配环境音与音效', 'Add native ambient sound when supported')}</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={audioOn}
                  className={'np-sw' + (audioOn ? ' on' : '')}
                  onClick={() => patchNode(n.id, { audio: !audioOn })}
                >
                  <i />
                </button>
              </div>
            ) : null}
          </>
        )}

        {/* 5. 输入参考（带缩略图与一键断开） */}
        <div className="np-sec">
          <div className="np-sec-h">
            <label>{t('输入参考', 'Inputs')}</label>
            <span className="np-meta">{incoming.length ? `${incoming.length} ${t('项已连', 'linked')}` : t('拖线连接', 'Drag + to link')}</span>
          </div>
          {incoming.length ? (
            <div className="np-ins">
              {incoming.map(({ edge, src }) => {
                if (!src) return null;
                const dd = (src.data as any) || {};
                const isImage = src.type === 'asset' ? isImg(dd.file || '') : src.type === 'gen';
                let thumb = '';
                if (src.type === 'asset' && dd.file && isImg(dd.file)) thumb = fileUrl(id, dd.file);
                else if (src.type === 'gen') {
                  const sRuns: Json[] = dd.runs || [];
                  const r = sRuns[Math.min(sRuns.length - 1, dd.cur ?? sRuns.length - 1)];
                  const f = r && r.files && r.files[Math.min(r.files.length - 1, dd.pick || 0)];
                  if (f && isImg(f)) thumb = fileUrl(id, f);
                }
                const role = src.type === 'note'
                  ? t('文字拼接', 'Prompt text')
                  : isImage
                    ? (kind === 'video' ? (++imgNo === 1 ? t('首帧', 'First frame') : imgNo === 2 ? t('尾帧', 'Last frame') : t('备用', 'Extra')) : t(`参考图 ${++imgNo}`, `Ref ${imgNo}`))
                    : t('不支持视频', 'Unsupported');
                const title = src.type === 'note' ? String(dd.text || '').slice(0, 32) || t('空便签', 'Empty note') : dd.label || dd.name || dd.file || t('上游生成结果', 'Upstream result');
                return (
                  <div key={edge.id} className="np-in-row">
                    {thumb ? <img className="np-in-th" src={thumb} alt="" /> : <span className="np-in-th ic"><Icon id={src.type === 'note' ? 'p-note' : 'i-image'} /></span>}
                    <div className="np-in-info">
                      <b>{title}</b>
                      <span>{role}</span>
                    </div>
                    <button type="button" className="np-icbtn" title={t('断开连接', 'Disconnect')} aria-label={t('断开连接', 'Disconnect')} onClick={() => disconnectEdge(edge.id)}>
                      <Icon id="i-x" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="np-ins-empty">{t('从画布上任意图片或文字节点右侧 + 拖线连入，可作参考图、首尾帧或补充提示词。', 'Drag from any image or note node’s + port to use as reference, first/last frame, or extra prompt.')}</div>
          )}
        </div>

        {/* 6. 高级参数（可折叠：画面风格 / 排除元素 / 随机种子） */}
        <div className="np-adv">
          <button type="button" className="np-adv-btn" aria-expanded={advOpen} onClick={() => setAdvOpen((v) => !v)}>
            <span>{t('高级参数', 'Advanced')}</span>
            <span className="np-adv-sum">
              {[
                d.style ? (STYLE_PRESETS.find((x) => x.id === d.style)?.[t('zh', 'en') as 'zh' | 'en'] || t('自定义风格', 'Style')) : '',
                bufNeg.trim() ? t('已设排除词', 'Negative') : '',
                bufSeed.trim() ? `Seed ${bufSeed.trim()}` : '',
              ].filter(Boolean).join(' · ') || t('风格 · 排除词 · 种子', 'Style · Negative · Seed')}
            </span>
            <Icon id="i-chev" className={'i' + (advOpen ? ' rot' : '')} />
          </button>
          {advOpen ? (
            <div className="np-adv-body">
              <div className="np-sec">
                <div className="np-sec-h"><label>{t('画面风格', 'Visual style')}</label></div>
                <div className="np-style-grid">
                  {STYLE_PRESETS.map((st) => (
                    <button
                      key={st.id || 'auto'}
                      type="button"
                      className={(d.style || '') === st.id ? 'on' : ''}
                      onClick={() => patchNode(n.id, { style: st.id })}
                    >
                      {t(st.zh, st.en)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="np-sec">
                <div className="np-sec-h"><label htmlFor="negPrompt">{t('排除元素（负向提示词）', 'Exclude / Negative prompt')}</label></div>
                <input
                  id="negPrompt"
                  className="np-in"
                  value={bufNeg}
                  placeholder={t('例如：水印、多余文字、模糊、杂乱背景…', 'e.g. watermark, extra text, blurry, cluttered background…')}
                  onChange={(e) => { setBufNeg(e.target.value); queuePatch(n.id, { negativePrompt: e.target.value }); }}
                  onBlur={commitDirty}
                />
              </div>
              <div className="np-sec">
                <div className="np-sec-h">
                  <label htmlFor="seedInput">{t('随机种子（可选）', 'Seed (optional)')}</label>
                  <button
                    type="button"
                    className="np-link"
                    onClick={() => {
                      const rnd = String(Math.floor(Math.random() * 2147483647));
                      setBufSeed(rnd);
                      patchNode(n.id, { seed: Number(rnd) });
                    }}
                  >
                    {t('随机一个', 'Random')}
                  </button>
                </div>
                <div className="np-seed-row">
                  <input
                    id="seedInput"
                    className="np-in"
                    inputMode="numeric"
                    value={bufSeed}
                    placeholder={t('留空表示每次随机', 'Leave blank for random')}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^\d]/g, '').slice(0, 10);
                      setBufSeed(v);
                      queuePatch(n.id, { seed: v ? Number(v) : '' });
                    }}
                    onBlur={commitDirty}
                  />
                  {bufSeed ? (
                    <button type="button" className="np-icbtn" title={t('清空种子', 'Clear seed')} onClick={() => { setBufSeed(''); patchNode(n.id, { seed: '' }); }}>
                      <Icon id="i-x" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* 7. 历史生成记录 */}
        {runs.length > 0 ? (
          <div className="np-sec">
            <div className="np-sec-h">
              <label>{t('生成记录', 'History')}</label>
              <span className="np-meta">{t(`共 ${runs.length} 次`, `${runs.length} runs`)}</span>
            </div>
            <div className="np-hist">
              {runs.map((r, i) => {
                const f = r.files && r.files[0];
                const isCur = i === curIdx;
                return (
                  <button
                    key={r.id || i}
                    type="button"
                    className={'np-hitem' + (isCur ? ' on' : '') + (r.status === 'error' ? ' err' : '')}
                    onClick={() => patchNode(n.id, { cur: i, pick: 0 })}
                    title={r.error || (r.ms ? `${Math.round(r.ms / 1000)}s` : r.status)}
                  >
                    {f && isImg(f) ? <img src={fileUrl(id, f)} alt="" /> : (
                      <span className="np-hstat">{r.status === 'running' ? '…' : r.status === 'error' ? '!' : r.status === 'stopped' ? '■' : '▶'}</span>
                    )}
                    <small>#{i + 1}{r.ms ? ` · ${Math.round(r.ms / 1000)}s` : ''}</small>
                  </button>
                );
              }).reverse()}
            </div>
          </div>
        ) : null}
      </div>

      {/* 吸底行动栏 */}
      <div className="go np-foot">
        <div className="np-sum">{summaryLine}</div>
        {running ? (
          <button type="button" className="btn np-stop" onClick={() => post('create/stop', { canvas: id, node: n.id })}>
            <Icon id="i-stop" /><span>{t('叫停生成', 'Stop generation')}</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn pri np-go"
            disabled={!model || !prov || !prov.ready}
            onClick={() => { commitDirty(); onRun(n.id); }}
          >
            <Icon id={kind === 'video' ? 'p-video' : 'p-spark'} />
            <span>{kind === 'video' ? t('生成视频', 'Generate video') : t(`生成 ${countN} 张图片`, `Generate ${countN}`)}</span>
          </button>
        )}
      </div>
    </>
  );
}
