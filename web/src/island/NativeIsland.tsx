// Hola 6.0 · 独立原生桌面灵动岛界面（运行在独立透明置顶窗口 /#island 中）
// 核心定位：后台提醒雷达 · 钉钉/飞书原地快回 · 零切换拍板放行 · 随时派活与拖拽投喂
// 渲染架构：双层预挂载纯 GPU 合成动画（仅动画 transform / opacity，0 布局重排，0 逐帧 IPC）
import { useEffect, useMemo, useRef, useState } from 'react';
import { connect, get, onEvent, post, TOKEN, type Json } from '../api.ts';
import { NotificationSync } from './notification-sync.ts';
import './island.css';

type Form = 'notch' | 'mac-capsule' | 'win-capsule';

type IslandEnv = {
  enabled: boolean;
  style: 'auto' | 'notch' | 'capsule';
  followCursor: boolean;
  idleHide: boolean;
  shortcut: string;
  platform: string;
  display: {
    id: string;
    form: Form;
    hwNotch: boolean;
    topInset: number;
    notchHeight: number;
    notchWidth: number;
    notchDeadWidth?: number;
    offsetX: number;
  };
  mainFocused: boolean;
  theme: 'light' | 'dark';
};

type BrowserAsk = {
  id: string;
  kind?: string;
  conv: string;
  convTitle?: string;
  name: string;
  detail: string;
};

type AlertLink = { label: string; url: string; k?: string };

type AlertItem = {
  id: string;
  kind: 'remind' | 'meeting' | 'routine' | 'ding';
  title: string;
  body: string;
  conv: string;
  at: number;
  repeat?: string;
  links?: AlertLink[];
  remId?: string;
  inboxId?: string;
};

type InboxItem = {
  id: string;
  n: number;
  src: 'dingtalk' | 'feishu';
  kind: 'at' | 'dm' | 'ding';
  chat: string;
  fromName: string;
  text: string;
  ts: number;
  status: 'new' | 'sorting' | 'fyi' | 'draft' | 'replied' | 'assigned' | 'skipped' | 'failed';
  draft?: string;
  urgent?: boolean;
  note?: string;
  conv: string;
  links?: AlertLink[];
};

type UpcomingReminder = {
  inboxId?: string;
  id: string;
  at: number;
  text: string;
  repeat?: string;
};

type PendingItem =
  | { kind: 'ask'; id: string; conv: string; title: string; who: string; detail: string; askKind: string }
  | { kind: 'plan'; id: string; conv: string; msgId: string; title: string; steps: { member: string; task: string }[] }
  | { kind: 'decision'; id: string; conv: string; msgId: string; title: string; summary: string; options: { key: string; text: string }[] };

type RecentFile = {
  key: string;
  conv: string;
  fileConv: string;
  name: string;
  path: string;
  from: string;
  ts: number;
};

type StagedFile = {
  id: string;
  name: string;
  path: string;
  done: boolean;
  error?: boolean;
};

type IslandReply = {
  convId: string;
  sentAt: number;
  prompt: string;
  whoId: string;
  whoName: string;
  msgId: string;
  status: 'waiting' | 'streaming' | 'done' | 'error';
  text: string;
  files: { name: string; path: string; conv: string }[];
  unseen?: boolean;
};

type CreateJob = {
  key: string;
  canvas: string;
  canvasTitle: string;
  node: string;
  nodeName: string;
  kind: 'image' | 'video';
  modelName: string;
  at: number;
};

type CreateResult = {
  key: string;
  canvas: string;
  canvasTitle: string;
  node: string;
  nodeName: string;
  kind: 'image' | 'video';
  status: 'done' | 'error';
  files: string[];
  error?: string;
  ms?: number;
  ts: number;
};

const BRIDGE = () => (window as any).holaIsland as {
  platform: string;
  getEnv: () => Promise<IslandEnv | null>;
  setPref: (patch: Json) => Promise<IslandEnv | null>;
  setHitRect: (rect: { x: number; y: number; width: number; height: number } | null, expanded: boolean) => void;
  setInteractive: (on: boolean) => void;
  setInputFocus: (on: boolean) => void;
  openMain: (convId?: string) => void;
  openExternal: (url: string) => void;
  drag: (op: 'start' | 'move' | 'end', screenX?: number) => void;
  onEnv: (fn: (env: IslandEnv) => void) => () => void;
  onCmd: (fn: (cmd: { op: string }) => void) => () => void;
} | undefined;

const PHASE_ZH: Record<string, string> = {
  initial: '思考中',
  discuss: '讨论中',
  conclusion: '整理结论',
  working: '干活中',
  review: '验收中',
};

const PHASE_EN: Record<string, string> = {
  initial: 'Thinking',
  discuss: 'Discussing',
  conclusion: 'Summarizing',
  working: 'Working',
  review: 'Reviewing',
};

function shortFile(p: string) {
  const s = String(p || '').split('/').pop() || p;
  return s.length > 26 ? s.slice(0, 16) + '…' + s.slice(-8) : s;
}

function fmtHM(ts: number) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function NativeIsland() {
  const [env, setEnv] = useState<IslandEnv | null>(null);
  const [lang, setLang] = useState<'zh' | 'en'>('zh');
  const [mainName, setMainName] = useState('Hola');
  const [hubId, setHubId] = useState('');
  const [members, setMembers] = useState<Json[]>([]);
  const [convs, setConvs] = useState<Json[]>([]);
  const [asks, setAsks] = useState<BrowserAsk[]>([]);
  const [convPending, setConvPending] = useState<PendingItem[]>([]);
  const [syncSeq, setSyncSeq] = useState(0);

  // 新增：定时提醒 / 定时任务强提醒 + 钉钉/飞书快速回复队列 + 即将到来的提醒
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [inboxItems, setInboxItems] = useState<InboxItem[]>([]);
  const [dismissedIm, setDismissedIm] = useState<Record<string, boolean>>({});
  const [imIdx, setImIdx] = useState(0);
  const [imReplies, setImReplies] = useState<Record<string, string>>({});
  const [upcoming, setUpcoming] = useState<UpcomingReminder[]>([]);

  const [recentFiles, setRecentFiles] = useState<RecentFile[]>([]);
  const [doneBanner, setDoneBanner] = useState<{ title: string; conv: string; files: number; ts: number } | null>(null);
  const [reply, setReply] = useState<IslandReply | null>(null);
  const [createJobs, setCreateJobs] = useState<CreateJob[]>([]);
  const [createDone, setCreateDone] = useState<CreateResult | null>(null);

  const [expanded, setExpanded] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [targetMenuOpen, setTargetMenuOpen] = useState(false);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [target, setTarget] = useState<string>('hub');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [flash, setFlash] = useState('');
  const [busyAction, setBusyAction] = useState('');

  const compactRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const replyBodyRef = useRef<HTMLDivElement>(null);
  const replyRef = useRef<IslandReply | null>(null);
  const membersRef = useRef<Json[]>([]);
  const expandedRef = useRef(false);
  const hoverOpenTimer = useRef<number | null>(null);
  const hoverCloseTimer = useRef<number | null>(null);
  const dragCounter = useRef(0);
  const prevRunningRef = useRef<Map<string, string>>(new Map());
  const feed = useRef(new NotificationSync());
  const autoRaised = useRef(false);
  const seenAlertIds = useRef<Set<string>>(new Set());
  const envRef = useRef<IslandEnv | null>(null);
  const draggingWin = useRef(false);
  const focusedRef = useRef(false);
  const composingRef = useRef(false);
  const onPointerEnterRef = useRef<() => void>(() => {});
  const onPointerLeaveRef = useRef<() => void>(() => {});

  envRef.current = env;
  replyRef.current = reply;
  membersRef.current = members;
  expandedRef.current = expanded;
  const t = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const nameOf = (id: string) => {
    const m = members.find((x) => x.id === id);
    return (m && m.name) || id;
  };

  // 拉取提醒队列 + 钉钉/飞书未处理消息 + 即将到来的提醒 + 正在进行的创作出图/视频任务
  function removeHandled(ids: string[]) {
    if (!ids.length) return;
    feed.current.close(ids);
    const open = (id?: string) => feed.current.open(id);
    setInboxItems(prev => prev.filter(it => open(it.id)));
    setAlerts(prev => prev.filter(it => open(it.inboxId)));
    setUpcoming(prev => prev.filter(it => open(it.inboxId)));
    setImReplies(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => open(id))));
  }
  const hydrateAlerts = () => {
    const ticket = feed.current.begin();
    get('alerts').then((j) => {
      if (!j || j.status >= 400) return;
      if (Array.isArray(j.alerts) && feed.current.current(ticket, 'alerts')) {
        const list: AlertItem[] = j.alerts.filter((it: AlertItem) => feed.current.open(it.inboxId));
        for (const a of list) seenAlertIds.current.add(a.id);
        setAlerts(list);
      }
      if (Array.isArray(j.inbox) && feed.current.current(ticket, 'inbox')) setInboxItems(j.inbox.filter((it: InboxItem) => feed.current.open(it.id)));
      if (Array.isArray(j.reminders) && feed.current.current(ticket, 'reminders')) setUpcoming(j.reminders.filter((it: UpcomingReminder) => feed.current.open(it.inboxId)));
    }).catch(() => {});
    get('create/active').then((j) => {
      if (!j || !Array.isArray(j.jobs)) return;
      setCreateJobs(j.jobs.map((x: Json) => ({
        key: `${x.canvas}:${x.node}`,
        canvas: String(x.canvas || ''),
        canvasTitle: String(x.canvasTitle || ''),
        node: String(x.node || ''),
        nodeName: String(x.nodeName || ''),
        kind: x.kind === 'video' ? 'video' : 'image',
        modelName: String(x.modelName || ''),
        at: Number(x.at) || Date.now(),
      })));
    }).catch(() => {});
  };

  // 1. 订阅桌面壳环境与命令（屏幕形态、主窗口焦点、全局快捷键）
  useEffect(() => {
    const b = BRIDGE();
    if (!b) return;
    b.getEnv().then((e) => { if (e) setEnv(e); }).catch(() => {});
    const offEnv = b.onEnv((e) => setEnv(e));
    const offCmd = b.onCmd((cmd) => {
      if (!cmd) return;
      if (cmd.op === 'quick-input') {
        if (envRef.current?.mainFocused) return;
        setShowPrefs(false);
        setTargetMenuOpen(false);
        setExpanded(true);
        b.setInputFocus(true);
        focusedRef.current = true;
        setTimeout(() => inputRef.current?.focus(), 60);
      } else if (cmd.op === 'expand') {
        if (envRef.current?.mainFocused) return;
        setExpanded(true);
      } else if (cmd.op === 'toggle-expand') {
        if (envRef.current?.mainFocused) return;
        setExpanded((v) => !v);
      } else if (cmd.op === 'pointer-enter') {
        onPointerEnterRef.current();
      } else if (cmd.op === 'pointer-leave') {
        onPointerLeaveRef.current();
      } else if (cmd.op === 'blur-dismiss') {
        // 点击岛外任意处或切回主界面：立刻退出输入态并丝滑收起
        cancelHoverTimers();
        focusedRef.current = false;
        composingRef.current = false;
        setTargetMenuOpen(false);
        setShowPrefs(false);
        setDraggingFiles(false);
        (document.activeElement as HTMLElement | null)?.blur?.();
        setExpanded(false);
      }
    });
    return () => { offEnv(); offCmd(); };
  }, []);

  // 同步深浅色主题到 html
  useEffect(() => {
    const th = env?.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = th;
  }, [env?.theme]);

  // 每次离开主界面切回灵动岛时（mainFocused: true -> false）主动同步一次后台最新待办/提醒，绝不残留主界面已完成的决策
  const prevMainFocused = useRef<boolean | null>(null);
  useEffect(() => {
    if (!env) return;
    if (prevMainFocused.current === true && !env.mainFocused) {
      hydrateAlerts();
      setSyncSeq((n) => n + 1);
    }
    prevMainFocused.current = env.mainFocused;
  }, [env?.mainFocused]);

  // 2. 连接 Hola 后台 SSE 实时事件流（完全独立于主窗口！）
  useEffect(() => {
    const off = onEvent((ev: Json) => {
      switch (ev.type) {
        case 'init': {
          const s = ev.settings || {};
          setLang(s.uiLang === 'en' ? 'en' : 'zh');
          setMainName(String(s.mainName || 'Hola'));
          setMembers(ev.members || []);
          setConvs(ev.convs || []);
          setAsks((ev.browser && ev.browser.asks) || []);
          const hc = (ev.convs || []).find((c: Json) => c.kind === 'hub' && !c.channel);
          if (hc) setHubId(hc.id);
          else post('hub').then((j) => { if (j && j.hub) setHubId(j.hub); }).catch(() => {});
          hydrateAlerts();
          break;
        }
        case 'members': setMembers(ev.members || []); break;
        case 'settings': {
          const s = ev.settings || {};
          setLang(s.uiLang === 'en' ? 'en' : 'zh');
          if (s.mainName) setMainName(String(s.mainName));
          break;
        }
        case 'convs': setConvs(ev.convs || []); break;
        case 'alerts': {
          if (!Array.isArray(ev.alerts)) break;
          feed.current.changed('alerts');
          const list: AlertItem[] = ev.alerts.filter((a: AlertItem) => feed.current.open(a.inboxId));
          let hasFresh = false;
          for (const a of list) {
            if (!seenAlertIds.current.has(a.id)) { seenAlertIds.current.add(a.id); hasFresh = true; }
          }
          setAlerts(list);
          // 新提醒 / 定时任务到点且主窗口不在前台：自动丝滑弹出，等待用户确认到位！
          if (hasFresh && !envRef.current?.mainFocused) {
            if (!expandedRef.current && list.some(a => a.inboxId)) autoRaised.current = true;
            setShowPrefs(false);
            setExpanded(true);
          }
          break;
        }
        case 'reminders': {
          if (Array.isArray(ev.reminders)) {
            feed.current.changed('reminders');
            setUpcoming(ev.reminders.filter((it: UpcomingReminder) => feed.current.open(it.inboxId)));
          }
          break;
        }
        case 'inboxItems': {
          if (Array.isArray(ev.items)) {
            feed.current.changed('inbox');
            const done = ev.items.filter((it: InboxItem) => it.status === 'replied' || it.status === 'skipped');
            removeHandled(done.map((it: InboxItem) => it.id));
            setInboxItems(ev.items.filter((it: InboxItem) => feed.current.open(it.id)));
          }
          break;
        }
        case 'state': {
          if (!ev.conv) break;
          setConvs((prev) => {
            const idx = prev.findIndex((x) => x.id === ev.conv.id);
            if (idx < 0) return [ev.conv, ...prev];
            const next = [...prev];
            next[idx] = ev.conv;
            return next;
          });
          const cid = String(ev.conv.id);
          const wasRunning = prevRunningRef.current.has(cid);
          if (ev.conv.running) {
            prevRunningRef.current.set(cid, String(ev.conv.title || mainName));
          } else if (wasRunning) {
            const prevTitle = prevRunningRef.current.get(cid) || String(ev.conv.title || mainName);
            prevRunningRef.current.delete(cid);
            setDoneBanner({ title: prevTitle, conv: cid, files: 0, ts: Date.now() });
          }
          break;
        }
        case 'browser': setAsks((ev.browser && ev.browser.asks) || []); break;
        case 'createRun': {
          const r = ev.run;
          if (!r || !ev.canvas || !ev.node) break;
          const key = `${ev.canvas}:${ev.node}`;
          const kind: 'image' | 'video' = ev.kind === 'video' ? 'video' : 'image';
          if (r.status === 'running' || r.status === 'queued') {
            const job: CreateJob = {
              key,
              canvas: String(ev.canvas),
              canvasTitle: String(ev.canvasTitle || ''),
              node: String(ev.node),
              nodeName: String(ev.nodeName || ''),
              kind,
              modelName: String(ev.modelName || ''),
              at: Number(r.at) || Date.now(),
            };
            setCreateJobs((prev) => [job, ...prev.filter((x) => x.key !== key)].slice(0, 6));
          } else {
            setCreateJobs((prev) => prev.filter((x) => x.key !== key));
            if (r.status === 'done' || r.status === 'error') {
              const files = Array.isArray(r.files) ? r.files.map(String) : [];
              setCreateDone({
                key,
                canvas: String(ev.canvas),
                canvasTitle: String(ev.canvasTitle || ''),
                node: String(ev.node),
                nodeName: String(ev.nodeName || ''),
                kind,
                status: r.status === 'done' ? 'done' : 'error',
                files,
                error: r.error ? String(r.error) : undefined,
                ms: Number(r.ms) || undefined,
                ts: Date.now(),
              });
              if (!envRef.current?.mainFocused) setExpanded(true);
            }
          }
          break;
        }
        case 'draft': {
          const cur = replyRef.current;
          if (!cur || ev.conv !== cur.convId) break;
          if (cur.msgId && ev.id && ev.id !== cur.msgId) break;
          const txt = String(ev.text || '');
          if (!txt) break;
          setReply((prev) => (prev && prev.convId === ev.conv ? {
            ...prev,
            msgId: prev.msgId || String(ev.id || ''),
            status: 'streaming',
            text: txt,
          } : prev));
          break;
        }
        case 'msg': {
          const m = ev.msg;
          if (!m) break;
          // 实时同步主界面已完成的决策 / 开工确认 / 老板新发消息：一经处理立刻从灵动岛移除，绝不卡死
          if (m.from === 'boss') {
            setConvPending((prev) => prev.filter((x) => x.conv !== String(ev.conv)));
          } else {
            if (m.plan && m.plan.status !== 'proposed') {
              const pid = `plan:${ev.conv}:${m.id}`;
              setConvPending((prev) => prev.filter((x) => x.id !== pid));
            }
            if (m.decided) {
              const did = `dec:${ev.conv}:${m.id}`;
              setConvPending((prev) => prev.filter((x) => x.id !== did));
            }
            if ((m.plan && m.plan.status === 'proposed') || (m.awaitDecision && !m.decided)) {
              setSyncSeq((n) => n + 1);
            }
          }
          if (Array.isArray(m.inbox)) {
            removeHandled(m.inbox.filter((x: Json) => x.status === 'replied' || x.status === 'skipped').map((x: Json) => String(x.id)));
          }
          // 灵动岛主动发出的消息：把对应队友的实时回复直接呈现在灵动岛里！
          const cur = replyRef.current;
          const skipReason = m.reason === 'memory' || m.reason === 'skill' || m.reason === 'describe';
          if (cur && ev.conv === cur.convId && m.from !== 'boss' && m.from !== 'system' && !skipReason && (m.ts || Date.now()) >= cur.sentAt - 3000) {
            const mName = ((membersRef.current || []).find((x) => x.id === m.from) || {}).name || cur.whoName || String(m.from || '');
            const mFiles = Array.isArray(m.files) ? m.files.slice(-4).map((f: Json) => ({
              name: String(f.name || shortFile(f.path)),
              path: String(f.path),
              conv: String(f.conv || ev.conv),
            })) : [];
            if (m.status === 'running') {
              setReply((prev) => (prev && prev.convId === ev.conv ? {
                ...prev,
                msgId: String(m.id || prev.msgId),
                whoId: String(m.from || prev.whoId),
                whoName: mName,
                status: m.draft ? 'streaming' : 'waiting',
                text: String(m.draft || prev.text || ''),
              } : prev));
            } else if (m.status === 'done' || m.status === 'error' || m.status === 'stopped') {
              const finalText = String(m.text || m.draft || '').trim();
              if (finalText || mFiles.length) {
                const isErr = m.status === 'error';
                setReply((prev) => (prev && prev.convId === ev.conv ? {
                  ...prev,
                  msgId: String(m.id || prev.msgId),
                  whoId: String(m.from || prev.whoId),
                  whoName: mName,
                  status: isErr ? 'error' : 'done',
                  text: finalText || (mFiles.length ? t(`已生成 ${mFiles.length} 个文件`, `Generated ${mFiles.length} file(s)`) : ''),
                  files: mFiles,
                  unseen: !expandedRef.current,
                } : prev));
                // 如果等待回复期间用户收起了灵动岛：回复到达且主窗口不在前台时丝滑弹出来递到眼前！
                if (!expandedRef.current && !envRef.current?.mainFocused) {
                  setShowPrefs(false);
                  setExpanded(true);
                }
              }
            }
          }
          if (m.status === 'done' && Array.isArray(m.files) && m.files.length > 0 && m.from !== 'boss') {
            const now = Date.now();
            const added: RecentFile[] = m.files.slice(-4).map((f: Json) => ({
              key: `${ev.conv}:${f.path}:${now}`,
              conv: String(ev.conv),
              fileConv: String(f.conv || ev.conv),
              name: String(f.name || shortFile(f.path)),
              path: String(f.path),
              from: String(m.from || ''),
              ts: now,
            }));
            setRecentFiles((prev) => {
              const map = new Map<string, RecentFile>();
              for (const x of [...added, ...prev]) {
                const k = `${x.fileConv}:${x.path}`;
                if (!map.has(k)) map.set(k, x);
              }
              return [...map.values()].slice(0, 6);
            });
            setDoneBanner({ title: added[0].name, conv: String(ev.conv), files: added.length, ts: now });
          }
          break;
        }
      }
    });
    connect();
    return off;
  }, []);

  // 9 秒后自动收起“刚完成”短横幅
  useEffect(() => {
    if (!doneBanner) return;
    const id = window.setTimeout(() => {
      setDoneBanner((cur) => (cur && cur.ts === doneBanner.ts ? null : cur));
    }, 9000);
    return () => clearTimeout(id);
  }, [doneBanner]);

  // 3. 拉取 waiting > 0 对话里的真实「开工确认 / 老板拍板」内容
  const waitingKey = useMemo(
    () => convs.filter((c) => (c.waiting || 0) > 0).map((c) => `${c.id}:${c.waiting}:${c.updated}`).join('|'),
    [convs]
  );

  useEffect(() => {
    const waitingConvs = convs.filter((c) => (c.waiting || 0) > 0).slice(0, 4);
    if (!waitingConvs.length) { setConvPending([]); return; }
    let cancelled = false;
    Promise.all(waitingConvs.map(async (c) => {
      try {
        const r = await fetch('/api/conv/' + c.id);
        if (!r.ok) return [];
        const full = await r.json();
        const items: PendingItem[] = [];
        const allChats = full.kind === 'group' && Array.isArray(full.children) ? [full, ...full.children] : [full];
        for (const ch of allChats) {
          // 严格与后台 pendingPlan / pendingDecision 对齐：从最新消息倒查，遇到老板已说话即止，不把主界面已跳过的旧方案/旧决策翻出来
          const msgs = ch.messages || [];
          let sawPlan = false, sawDec = false;
          for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (m.from === 'boss') break;
            if (!sawPlan && m.plan) {
              sawPlan = true;
              if (m.plan.status === 'proposed') {
                items.push({
                  kind: 'plan',
                  id: `plan:${ch.id}:${m.id}`,
                  conv: String(ch.id),
                  msgId: String(m.id),
                  title: ch.kind === 'hub' ? mainName : String(ch.title || mainName),
                  steps: Array.isArray(m.plan.steps) ? m.plan.steps : [],
                });
              }
            }
            if (!sawDec && (m.reason === 'conclusion' || m.awaitDecision)) {
              sawDec = true;
              if (m.awaitDecision && !m.decided && Array.isArray(m.options) && m.options.length > 0) {
                items.push({
                  kind: 'decision',
                  id: `dec:${ch.id}:${m.id}`,
                  conv: String(ch.id),
                  msgId: String(m.id),
                  title: ch.kind === 'hub' ? mainName : String(ch.title || mainName),
                  summary: String(m.text || '').replace(/[#*_`>\n]+/g, ' ').trim().slice(0, 90),
                  options: m.options.map((o: Json) => ({ key: String(o.key), text: String(o.text || '') })),
                });
              }
            }
            if (sawPlan && sawDec) break;
          }
        }
        return items;
      } catch (_) { return []; }
    })).then((nested) => {
      if (!cancelled) setConvPending(nested.flat());
    });
    return () => { cancelled = true; };
  }, [waitingKey, mainName, syncSeq]);

  // 合并待老板拍板 / 授权项
  const pendingItems: PendingItem[] = useMemo(() => {
    const askItems: PendingItem[] = asks.map((a) => ({
      kind: 'ask',
      id: `ask:${a.id}`,
      conv: a.conv,
      title: a.convTitle || mainName,
      who: a.name,
      detail: a.detail,
      askKind: a.kind || 'browser',
    }));
    return [...askItems, ...convPending];
  }, [asks, convPending, mainName]);

  // 可在灵动岛里快速查看/回复的钉钉 & 飞书消息（过滤掉本地已点「知道了」的知会类消息）
  const activeIm = useMemo(
    () => inboxItems.filter((x) => !dismissedIm[x.id] && x.status !== 'replied' && x.status !== 'skipped'),
    [inboxItems, dismissedIm]
  );
  const safeImIdx = activeIm.length ? Math.min(imIdx, activeIm.length - 1) : 0;
  const curIm = activeIm[safeImIdx] || null;

  // 2 小时内即将到来的下一条提醒
  const nextUp = useMemo(() => {
    const now = Date.now();
    return upcoming.find((r) => r.at > now && r.at - now <= 2 * 3600e3) || null;
  }, [upcoming]);

  const runningConvs = useMemo(() => convs.filter((c) => c.running || (c.working && c.working.length > 0)), [convs]);
  const workingMates = useMemo(() => {
    const ids = new Set<string>();
    for (const c of runningConvs) for (const w of (c.working || [])) ids.add(String(w));
    return [...ids].map((id) => ({ id, name: nameOf(id) }));
  }, [runningConvs, members]);
  const onlineMates = useMemo(() => members.filter((m) => m.enabled && m.online), [members]);

  // 硬件形态与优先级状态机（铁律：主界面在前台时灵动岛绝对隐身且不可唤醒）
  const form: Form = env?.display.form || (BRIDGE()?.platform === 'darwin' ? 'mac-capsule' : 'win-capsule');
  const isNotch = form === 'notch';
  const hasUrgent = alerts.length > 0 || activeIm.length > 0 || pendingItems.length > 0;
  const tuckedByMain = !!(env && env.mainFocused);

  const activity: 'drop' | 'alert' | 'im' | 'pending' | 'working' | 'done' | 'idle' =
    draggingFiles || staged.length > 0 ? 'drop'
      : alerts.length > 0 ? 'alert'
      : activeIm.length > 0 ? 'im'
      : pendingItems.length > 0 ? 'pending'
      : (reply && (reply.status === 'waiting' || reply.status === 'streaming')) || runningConvs.length > 0 || createJobs.length > 0 ? 'working'
      : (reply && reply.status === 'done' && reply.unseen) || createDone || doneBanner ? 'done'
      : 'idle';

  // Only close a sheet we opened for a notification. Preserve other work and any input in progress.
  useEffect(() => {
    if (!autoRaised.current || !expanded || activity !== 'idle' || focusedRef.current || showPrefs || draft || staged.length) return;
    autoRaised.current = false;
    setExpanded(false);
  }, [activity, expanded, showPrefs, draft, staged.length]);
  useEffect(() => { if (!expanded) autoRaised.current = false; }, [expanded]);

  // 流式输出时自动滚动回复框到底部
  useEffect(() => {
    const el = replyBodyRef.current;
    if (el && reply && (reply.status === 'streaming' || reply.status === 'done')) {
      el.scrollTop = el.scrollHeight;
    }
  }, [reply?.text, reply?.status]);

  // 展开查看回复时清掉未读标记
  useEffect(() => {
    if (expanded && reply && reply.unseen) {
      setReply((prev) => (prev ? { ...prev, unseen: false } : prev));
    }
  }, [expanded, reply?.unseen]);

  const activityRef = useRef(activity);
  activityRef.current = activity;
  const showActiveCompact = !tuckedByMain && activity !== 'idle';
  const showIdleWhisper = !tuckedByMain && activity === 'idle' && !isNotch && (env?.idleHide !== false);

  // 4. 零逐帧 IPC：仅在状态切换时用未缩放布局盒计算一次最终 hitRect，彻底告别 ResizeObserver 掉帧！
  useEffect(() => {
    const b = BRIDGE();
    if (!b) return;
    const raf = requestAnimationFrame(() => {
      if (tuckedByMain && !isNotch) {
        b.setHitRect(null, false);
        return;
      }
      const el = (expanded || draggingFiles) ? sheetRef.current : compactRef.current;
      if (!el) return;
      // 使用 offsetLeft / offsetTop / offsetWidth / offsetHeight 获取未受 scale 影响的最终命中区
      b.setHitRect({
        x: Math.round(el.offsetLeft),
        y: Math.round(el.offsetTop),
        width: Math.round(el.offsetWidth),
        height: Math.round(el.offsetHeight),
      }, expanded || draggingFiles);
    });
    return () => cancelAnimationFrame(raf);
  }, [expanded, draggingFiles, activity, tuckedByMain, isNotch, showPrefs, staged.length, alerts.length, activeIm.length, pendingItems.length, runningConvs.length, createJobs.length, createDone?.ts, recentFiles.length, nextUp?.id, reply?.status, reply?.text?.length]);

  // 统一收起方法：干净退出输入态、关闭子菜单并交还系统焦点
  const collapseAll = () => {
    cancelHoverTimers();
    focusedRef.current = false;
    composingRef.current = false;
    setTargetMenuOpen(false);
    setShowPrefs(false);
    setExpanded(false);
    (document.activeElement as HTMLElement | null)?.blur?.();
    BRIDGE()?.setInputFocus(false);
  };

  // Esc 逐层收起（先关子菜单/设置，再收起灵动岛并交还焦点给原软件）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (targetMenuOpen) { setTargetMenuOpen(false); return; }
        if (showPrefs) { setShowPrefs(false); return; }
        collapseAll();
        setDraggingFiles(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [targetMenuOpen, showPrefs]);

  // macOS 非激活面板（type: 'panel'）在输入态失去 key window（点岛外全屏应用/桌面）时，渲染层 blur 立即同步收起；
  // 非输入态（focusedRef.current === false）弹出提醒/钉钉/拍板卡片时绝不因窗口失焦误收起
  useEffect(() => {
    const onWinBlur = () => {
      if (focusedRef.current) {
        collapseAll();
        setDraggingFiles(false);
      }
    };
    window.addEventListener('blur', onWinBlur);
    return () => window.removeEventListener('blur', onWinBlur);
  }, []);

  // 悬停意图防抖：
  // 1) 划过菜单栏不误触，停顿 170ms 展开
  // 2) 光标移开时，如果进了输入框但其实没写字（不想输入了）且没在选拼音，优雅等 520ms 后自动失焦收起！
  // 3) 如果正在打字写了一半、正在选中文拼音、拖着文件或开着设置，不会无故打断（此时点岛外任意处或按 Esc 立即收起）
  const cancelHoverTimers = () => {
    if (hoverOpenTimer.current) { clearTimeout(hoverOpenTimer.current); hoverOpenTimer.current = null; }
    if (hoverCloseTimer.current) { clearTimeout(hoverCloseTimer.current); hoverCloseTimer.current = null; }
  };
  const scheduleOpen = () => {
    if (envRef.current?.mainFocused) return;
    cancelHoverTimers();
    hoverOpenTimer.current = window.setTimeout(() => setExpanded(true), activity === 'idle' ? 170 : 80);
  };
  const scheduleClose = () => {
    cancelHoverTimers();
    if (composingRef.current || draggingFiles || staged.length > 0) return;
    // 如果正在编辑草稿（已有输入内容）或选角色菜单打开，不因鼠标轻微滑出丢掉内容；用户点岛外或按 Esc 即可秒关
    const hasTypedText = !!draft.trim() || (curIm ? (imReplies[curIm.id] !== undefined && imReplies[curIm.id] !== (curIm.draft || '')) : false);
    if (focusedRef.current && hasTypedText) return;
    if (showPrefs || targetMenuOpen) return;
    // 如果只是点进了空输入框但不想输入了，光标移开 520ms 自动取消输入态并收起
    const delay = focusedRef.current ? 520 : (reply && reply.status === 'done') ? 650 : 340;
    hoverCloseTimer.current = window.setTimeout(() => {
      collapseAll();
    }, delay);
  };
  onPointerEnterRef.current = () => {
    cancelHoverTimers();
    if (!expandedRef.current && !tuckedByMain) scheduleOpen();
  };
  onPointerLeaveRef.current = () => {
    scheduleClose();
  };

  function showToast(msg: string) {
    setFlash(msg);
    window.setTimeout(() => setFlash((cur) => (cur === msg ? '' : cur)), 2000);
  }

  async function resolveTargetConv(): Promise<string> {
    if (target === 'hub') {
      if (hubId) return hubId;
      const j = await post('hub');
      if (j && j.hub) { setHubId(j.hub); return j.hub; }
      return '';
    }
    const existing = convs.find((c) => c.kind === 'dm' && c.peer === target);
    if (existing) return existing.id;
    const j = await post('dm/open', { member: target });
    return (j && j.id) || hubId;
  }

  async function handleDroppedFiles(fileList: FileList | File[]) {
    const files = [...fileList];
    if (!files.length) return;
    setExpanded(true);
    setShowPrefs(false);
    const cid = await resolveTargetConv();
    if (!cid) return;
    for (const f of files) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const name = f.name || `文件-${Date.now()}.bin`;
      setStaged((prev) => [...prev, { id, name, path: '', done: false }]);
      try {
        const r = await fetch(`/api/upload?conv=${cid}&name=${encodeURIComponent(name)}`, {
          method: 'POST',
          headers: { 'X-Hola': '1', 'Content-Type': 'application/octet-stream' },
          body: f,
        });
        const info = await r.json();
        if (!r.ok || info.error) throw new Error(info.error || 'upload failed');
        setStaged((prev) => prev.map((x) => (x.id === id ? { ...x, done: true, path: info.path, name: info.name || name } : x)));
      } catch (_) {
        setStaged((prev) => prev.map((x) => (x.id === id ? { ...x, error: true } : x)));
      }
    }
    BRIDGE()?.setInputFocus(true);
    focusedRef.current = true;
    setTimeout(() => inputRef.current?.focus(), 50);
  }

  async function handleSend(overrideText?: string) {
    const text = (overrideText !== undefined ? overrideText : draft).trim();
    const readyFiles = staged.filter((f) => f.done && f.path);
    if ((!text && !readyFiles.length) || sending) return;
    setSending(true);
    try {
      const cid = await resolveTargetConv();
      if (!cid) return;
      const finalPrompt = text || (readyFiles.length ? t('请帮我处理这些文件', 'Please handle these files') : '');
      const whoLabel = target === 'hub' ? mainName : nameOf(target);
      // 立刻在灵动岛里展示即时回复卡片，绝不静默收起让用户感觉“对牛弹琴”
      setReply({
        convId: cid,
        sentAt: Date.now(),
        prompt: finalPrompt,
        whoId: target,
        whoName: whoLabel,
        msgId: '',
        status: 'waiting',
        text: '',
        files: [],
        unseen: false,
      });
      setExpanded(true);
      setShowPrefs(false);
      await post('send', {
        conv: cid,
        text: finalPrompt,
        attachments: readyFiles.map((f) => ({ path: f.path })),
      });
      setDraft('');
      setStaged([]);
    } catch (_) {
      setReply((prev) => (prev ? { ...prev, status: 'error', text: t('发送失败，请检查 Hola 后台状态', 'Failed to send') } : null));
    } finally {
      setSending(false);
    }
  }

  // 提醒 / 定时任务确认 & 稍后提醒
  async function ackAlert(a: AlertItem) {
    setBusyAction(a.id);
    try {
      const j = await post('alerts/ack', { id: a.id });
      if (j.error || j.status >= 400) { showToast(String(j.error || t('操作失败', 'Action failed'))); return; }
      feed.current.changed('alerts');
      setAlerts(prev => prev.filter(x => x.id !== a.id));
      showToast(t('已确认收到 ✓', 'Acknowledged ✓'));
      if (alerts.length <= 1 && activeIm.length === 0 && pendingItems.length === 0) {
        window.setTimeout(() => { if (!focusedRef.current && activityRef.current === 'idle') setExpanded(false); }, 600);
      }
    } finally { setBusyAction(''); }
  }

  async function snoozeAlert(a: AlertItem, minutes = 10) {
    setBusyAction(a.id);
    try {
      const j = await post('remind/snooze', { id: a.id, text: a.body, conv: a.conv, minutes, links: a.links });
      if (j.error || j.status >= 400) { showToast(String(j.error || t('操作失败', 'Action failed'))); return; }
      feed.current.changed('alerts');
      setAlerts(prev => prev.filter(x => x.id !== a.id));
      showToast(j.skipped ? t('这条提醒已处理', 'Already handled') : t(`${minutes} 分钟后再提醒你`, `Snoozed for ${minutes} min`));
      if (alerts.length <= 1) window.setTimeout(() => { if (!focusedRef.current && activityRef.current === 'idle') setExpanded(false); }, 650);
    } finally { setBusyAction(''); }
  }

  // 钉钉 / 飞书原地快速回复
  async function sendImReply(it: InboxItem) {
    const val = (imReplies[it.id] !== undefined ? imReplies[it.id] : (it.draft || '')).trim();
    if (!val || busyAction || !feed.current.open(it.id)) return;
    setBusyAction(it.id);
    try {
      const j = await post('inbox/act', { id: it.id, act: 'send', text: val });
      if (j && j.error) { showToast(String(j.error)); return; }
      removeHandled([it.id]);
      // 如果有对应的 DING 提醒也顺手确认掉
      const dingAlert = alerts.find((a) => a.inboxId === it.id);
      if (dingAlert) post('alerts/ack', { id: dingAlert.id }).catch(() => {});
      showToast(t(`已回复 ${it.fromName} ✓`, `Replied to ${it.fromName} ✓`));
      focusedRef.current = false;
      BRIDGE()?.setInputFocus(false);
    } finally { setBusyAction(''); }
  }

  async function skipImItem(it: InboxItem) {
    setBusyAction(it.id);
    try {
      if (it.status === 'draft' || it.status === 'failed') {
        await post('inbox/act', { id: it.id, act: 'skip' });
      }
      setDismissedIm((prev) => ({ ...prev, [it.id]: true }));
      const dingAlert = alerts.find((a) => a.inboxId === it.id);
      if (dingAlert) post('alerts/ack', { id: dingAlert.id }).catch(() => {});
      showToast(t('已处理', 'Dismissed'));
    } finally { setBusyAction(''); }
  }

  // 浏览器授权 / 方案开工 / 老板拍板
  async function answerAsk(askId: string, answer: 'once' | 'conv' | 'no') {
    setBusyAction(askId);
    try {
      await post('browser/answer', { id: askId, answer });
      showToast(answer === 'no' ? t('已拒绝', 'Denied') : t('已放行', 'Allowed'));
    } finally { setBusyAction(''); }
  }

  async function answerPlan(conv: string, msgId: string, go: boolean) {
    setBusyAction(msgId);
    const pid = `plan:${conv}:${msgId}`;
    try {
      const j = await post('plan', { conv, msg: msgId, action: go ? 'go' : 'no' });
      // 无论成功还是后台提示“已经处理过了”，都立即从灵动岛移除该卡片，绝不卡死
      setConvPending((prev) => prev.filter((x) => x.id !== pid));
      setSyncSeq((n) => n + 1);
      showToast(j && j.error ? String(j.error) : (go ? t('已开工', 'Started') : t('已暂缓', 'Skipped')));
    } finally { setBusyAction(''); }
  }

  async function pickDecision(conv: string, msgId: string, option: string) {
    setBusyAction(msgId);
    const did = `dec:${conv}:${msgId}`;
    try {
      const j = await post('decide', { conv, msg: msgId, option });
      setConvPending((prev) => prev.filter((x) => x.id !== did));
      setSyncSeq((n) => n + 1);
      showToast(j && j.error ? String(j.error) : t(`已拍板方案 ${option}`, `Chose ${option}`));
    } finally { setBusyAction(''); }
  }

  async function openDeliveredFile(f: RecentFile) {
    await post('open', { conv: f.fileConv, file: f.path });
    showToast(t('正在打开文件…', 'Opening file…'));
  }

  // 胶囊横向拖动（非刘海态：Mac mini / 外接屏 / Windows）
  const onHeaderDragDown = (e: React.PointerEvent) => {
    if (isNotch) return;
    if ((e.target as Element).closest('button, input, select')) return;
    draggingWin.current = true;
    const b = BRIDGE();
    b?.drag('start', e.screenX);
    const onMove = (ev: PointerEvent) => { if (draggingWin.current) b?.drag('move', ev.screenX); };
    const onUp = () => {
      draggingWin.current = false;
      b?.drag('end', 0);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const onDragEnter = (e: React.DragEvent) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    dragCounter.current++;
    setDraggingFiles(true);
    setExpanded(true);
    cancelHoverTimers();
  };
  const onDragOver = (e: React.DragEvent) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = () => {
    if (--dragCounter.current <= 0) {
      dragCounter.current = 0;
      setDraggingFiles(false);
    }
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = 0;
    setDraggingFiles(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length) handleDroppedFiles(e.dataTransfer.files);
  };

  const notchW = env?.display.notchWidth || 182;
  const notchDeadW = env?.display.notchDeadWidth || Math.max(notchW + 36, 224);
  const notchH = env?.display.notchHeight || 36;
  const notchIdleScale = Math.min(0.95, Math.max(0.45, notchW / (notchDeadW + 132)));

  const topAlert = alerts[0] || null;
  const topPending = pendingItems[0] || null;
  const primaryWorking = runningConvs[0];
  const workingPhase = primaryWorking ? ((lang === 'en' ? PHASE_EN : PHASE_ZH)[primaryWorking.phase] || t('工作中', 'Working')) : '';
  const targetName = target === 'hub' ? mainName : nameOf(target);
  const curImReplyVal = curIm ? (imReplies[curIm.id] !== undefined ? imReplies[curIm.id] : (curIm.draft || '')) : '';

  const stageClass = [
    'ni-stage',
    `ni-form-${form}`,
    `ni-act-${activity}`,
    expanded ? 'ni-is-open' : 'ni-is-closed',
    tuckedByMain ? 'ni-is-tucked' : '',
    showActiveCompact ? 'ni-has-ears' : '',
    showIdleWhisper ? 'ni-is-whisper' : '',
    draggingFiles ? 'ni-is-dropping' : '',
    hasUrgent ? 'ni-urgent' : '',
  ].filter(Boolean).join(' ');

  const statusDotClass =
    activity === 'alert' ? 'red pulse'
      : activity === 'im' ? (curIm?.src === 'feishu' ? 'teal pulse' : 'blue pulse')
      : activity === 'pending' ? 'amber pulse'
      : activity === 'working' ? 'amber'
      : 'ok';

  return (
    <div
      id="nativeIsland"
      className={stageClass}
      style={{
        ['--notch-w' as any]: `${notchW}px`,
        ['--notch-dead' as any]: `${notchDeadW}px`,
        ['--notch-h' as any]: `${notchH}px`,
        ['--notch-idle-scale' as any]: notchIdleScale.toFixed(4),
      }}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* ========== Layer 1：收起态（纯 GPU transform + opacity，绝不动画 width/height！） ========== */}
      <div
        ref={compactRef}
        className="ni-layer ni-compact"
        onMouseEnter={() => {
          cancelHoverTimers();
          if (!expanded && !tuckedByMain) scheduleOpen();
        }}
        onMouseLeave={scheduleClose}
        onPointerDown={!isNotch && !showIdleWhisper ? onHeaderDragDown : undefined}
        onDoubleClick={() => { if (!isNotch) BRIDGE()?.setPref({ resetOffset: true }); }}
        onClick={() => { cancelHoverTimers(); setExpanded(true); }}
      >
        {isNotch ? (
          <>
            <svg className="ni-shoulder ni-shoulder-l" viewBox="0 0 12 12" aria-hidden="true"><path d="M12 0H0C6.627 0 12 5.373 12 12V0Z" fill="#000" /></svg>
            <svg className="ni-shoulder ni-shoulder-r" viewBox="0 0 12 12" aria-hidden="true"><path d="M0 0H12C5.373 0 0 5.373 0 12V0Z" fill="#000" /></svg>
            <div className="ni-notch-bar">
              <div className="ni-ear ni-ear-l">
                {activity === 'alert' ? (
                  <span className="ni-bell" aria-hidden="true">⏰</span>
                ) : activity === 'im' && curIm ? (
                  <img className="ni-ch-ico" src={'/apps/' + curIm.src + '.png'} alt="" />
                ) : activity === 'pending' ? (
                  <span className="ni-dot amber pulse" />
                ) : activity === 'working' ? (
                  <span className="ni-wave" aria-hidden="true"><i /><i /><i /></span>
                ) : activity === 'done' ? (
                  <span className="ni-check">✓</span>
                ) : null}
              </div>
              <div className="ni-notch-dead" aria-hidden="true" />
              <div className="ni-ear ni-ear-r">
                {activity === 'alert' ? (
                  <span className="ni-badge red">{alerts.length}</span>
                ) : activity === 'im' && curIm ? (
                  <span className="ni-ear-txt">{curIm.fromName.slice(0, 5)}</span>
                ) : activity === 'pending' ? (
                  <span className="ni-badge amber">{pendingItems.length}</span>
                ) : activity === 'working' ? (
                  <span className="ni-ear-txt">
                    {createJobs[0]
                      ? (createJobs[0].kind === 'video' ? t('视频中', 'Video') : t('出图中', 'Image'))
                      : (reply && (reply.status === 'waiting' || reply.status === 'streaming') ? reply.whoName : workingMates[0]?.name)?.slice(0, 6) || `${runningConvs.length}`}
                  </span>
                ) : activity === 'done' ? (
                  <span className="ni-ear-txt ok">
                    {createDone
                      ? (createDone.status === 'error' ? t('失败', 'Fail') : (createDone.kind === 'video' ? t('视频好', 'Video') : t('出图好', 'Ready')))
                      : reply && reply.unseen ? t('已回复', 'Reply') : t('完成', 'Done')}
                  </span>
                ) : null}
              </div>
            </div>
          </>
        ) : showIdleWhisper ? (
          <div className="ni-whisper-bar" role="button" tabIndex={0}>
            <span className="ni-whisper-line" />
          </div>
        ) : (
          <div className="ni-cap-bar" role="button" tabIndex={0}>
            {activity === 'alert' && topAlert ? (
              <>
                <span className="ni-dot red pulse" />
                <span className="ni-cap-txt">{topAlert.title} · {topAlert.body}</span>
                <span className="ni-badge red">{alerts.length}</span>
              </>
            ) : activity === 'im' && curIm ? (
              <>
                <img className="ni-ch-ico" src={'/apps/' + curIm.src + '.png'} alt="" />
                <span className="ni-cap-txt">{curIm.fromName}：{curIm.text}</span>
                <span className={'ni-badge ' + (curIm.src === 'feishu' ? 'teal' : 'blue')}>{activeIm.length}</span>
              </>
            ) : activity === 'pending' ? (
              <>
                <span className="ni-dot amber pulse" />
                <span className="ni-cap-txt">{topPending?.kind === 'ask' ? `${topPending.who} · ${t('等你放行', 'Needs approval')}` : `${t('待你拍板', 'Needs decision')} · ${topPending?.title || mainName}`}</span>
                <span className="ni-badge amber">{pendingItems.length}</span>
              </>
            ) : activity === 'working' ? (
              <>
                <span className="ni-wave" aria-hidden="true"><i /><i /><i /></span>
                <span className="ni-cap-txt">
                  {createJobs[0]
                    ? `${createJobs[0].kind === 'video' ? t('生成视频', 'Video') : t('正在出图', 'Generating')} · ${createJobs[0].nodeName || createJobs[0].canvasTitle || createJobs[0].modelName}`
                    : workingMates[0] ? `${workingMates[0].name} · ${workingPhase}` : `${runningConvs.length} ${t('项进行中', 'running')}`}
                </span>
              </>
            ) : activity === 'done' && (createDone || doneBanner || (reply && reply.unseen)) ? (
              <>
                <span className="ni-check">{createDone?.status === 'error' ? '!' : '✓'}</span>
                <span className="ni-cap-txt">
                  {createDone
                    ? `${createDone.status === 'error' ? t('生成失败', 'Failed') : (createDone.kind === 'video' ? t('视频已就绪', 'Video ready') : t('图片已出好', 'Image ready'))} · ${createDone.nodeName || createDone.canvasTitle}`
                    : reply && reply.unseen
                      ? `${reply.whoName} ${t('已回复', 'replied')}：${reply.text.slice(0, 28)}`
                      : doneBanner?.files ? `${t('产出文件', 'Delivered')} · ${shortFile(doneBanner.title)}` : `${t('已完成', 'Done')} · ${doneBanner?.title || ''}`}
                </span>
              </>
            ) : (
              <>
                <span className="ni-dot ok" />
                <span className="ni-cap-txt">{mainName} · {t('就绪', 'Ready')}</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* ========== Layer 2：固定宽度展开面板（预挂载，纯 GPU scale3d + opacity 120fps 展开！） ========== */}
      <div
        ref={sheetRef}
        className="ni-layer ni-sheet"
        aria-hidden={!expanded}
        onMouseEnter={cancelHoverTimers}
        onMouseLeave={scheduleClose}
      >
        {isNotch ? (
          <>
            <svg className="ni-shoulder ni-shoulder-l" viewBox="0 0 12 12" aria-hidden="true"><path d="M12 0H0C6.627 0 12 5.373 12 12V0Z" fill="#000" /></svg>
            <svg className="ni-shoulder ni-shoulder-r" viewBox="0 0 12 12" aria-hidden="true"><path d="M0 0H12C5.373 0 0 5.373 0 12V0Z" fill="#000" /></svg>
          </>
        ) : null}

        <div className="ni-panel">
          <div
            className={'ni-head' + (isNotch ? ' ni-head-notch' : ' ni-head-drag')}
            onPointerDown={onHeaderDragDown}
            onDoubleClick={() => { if (!isNotch) BRIDGE()?.setPref({ resetOffset: true }); }}
          >
            <div className="ni-head-l">
              <span className={'ni-dot ' + statusDotClass} />
              <span className="ni-brand">{mainName}</span>
              {!isNotch && env?.shortcut ? <span className="ni-kbd">{env.shortcut}</span> : null}
            </div>
            {isNotch ? <div className="ni-notch-dead" aria-hidden="true" /> : null}
            <div className="ni-head-r">
              <button type="button" className="ni-ibtn" title={t('打开 Hola 主窗口', 'Open Hola')} onClick={() => BRIDGE()?.openMain()}>
                <svg viewBox="0 0 24 24"><path d="M14 4h6v6M10 14L20 4M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6" /></svg>
              </button>
              <button type="button" className={'ni-ibtn' + (showPrefs ? ' on' : '')} title={t('灵动岛设置', 'Island settings')} onClick={() => setShowPrefs((v) => !v)}>
                <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
              </button>
              <button type="button" className="ni-ibtn" title={t('收起', 'Collapse')} onClick={collapseAll}>
                <svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" /></svg>
              </button>
            </div>
          </div>

          {showPrefs && env ? (
            <div className="ni-prefs">
              <div className="ni-pref-row">
                <span>{t('外观形态', 'Form')}</span>
                <div className="ni-seg">
                  {(['auto', ...(env.platform === 'darwin' ? ['notch'] : []), 'capsule'] as const).map((st) => (
                    <button key={st} type="button" className={env.style === st ? 'on' : ''} onClick={() => BRIDGE()?.setPref({ style: st })}>
                      {st === 'auto' ? t('自动', 'Auto') : st === 'notch' ? t('刘海', 'Notch') : t('胶囊', 'Capsule')}
                    </button>
                  ))}
                </div>
              </div>
              <label className="ni-pref-chk">
                <span>{t('多屏时跟随鼠标所在屏幕', 'Follow active display')}</span>
                <input type="checkbox" checked={env.followCursor} onChange={(e) => BRIDGE()?.setPref({ followCursor: e.target.checked })} />
              </label>
              {!isNotch ? (
                <label className="ni-pref-chk">
                  <span>{t('空闲时缩为顶边微条', 'Minimal strip when idle')}</span>
                  <input type="checkbox" checked={env.idleHide} onChange={(e) => BRIDGE()?.setPref({ idleHide: e.target.checked })} />
                </label>
              ) : null}
              <div className="ni-pref-note">{t('切回 Hola 主界面时自动隐藏，仅在后台护航', 'Auto-hides while Hola main window is focused')}</div>
              <div className="ni-pref-foot">
                {!isNotch && env.display.offsetX !== 0 ? (
                  <button type="button" className="ni-btn" onClick={() => BRIDGE()?.setPref({ resetOffset: true })}>{t('位置居中', 'Center')}</button>
                ) : <span className="ni-hint">{env.shortcut ? `${t('快捷呼出', 'Shortcut')} ${env.shortcut}` : ''}</span>}
                <button type="button" className="ni-btn danger" onClick={() => BRIDGE()?.setPref({ enabled: false })}>{t('关闭灵动岛', 'Turn off')}</button>
              </div>
            </div>
          ) : (
            <div className="ni-body">
              {draggingFiles ? (
                <div className="ni-dropzone">
                  <svg viewBox="0 0 24 24"><path d="M12 16V4m0 0l-4 4m4-4l4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
                  <b>{t(`松手投喂给 ${targetName}`, `Drop to send to ${targetName}`)}</b>
                  <span>{t('图片、PDF、表格、文档均可直接处理', 'Images, PDFs, spreadsheets, or docs')}</span>
                </div>
              ) : null}

              {flash ? <div className="ni-flash">{flash}</div> : null}

              {/* 优先级 1：拖入待发送文件 */}
              {!draggingFiles && staged.length > 0 ? (
                <div className="ni-section">
                  <div className="ni-sec-head">
                    <span>{t(`待投喂文件 (${staged.length})`, `Staged files (${staged.length})`)}</span>
                    <button type="button" className="ni-link" onClick={() => setStaged([])}>{t('清空', 'Clear')}</button>
                  </div>
                  <div className="ni-chips">
                    {staged.map((f) => (
                      <span key={f.id} className={'ni-chip' + (f.error ? ' err' : f.done ? '' : ' up')}>
                        <span>{shortFile(f.name)}</span>
                        <button type="button" onClick={() => setStaged((p) => p.filter((x) => x.id !== f.id))}>×</button>
                      </span>
                    ))}
                  </div>
                  <div className="ni-quick-acts">
                    <button type="button" className="ni-btn pri" disabled={staged.some((f) => !f.done && !f.error) || sending} onClick={() => handleSend(t('帮我总结重点', 'Summarize key points'))}>{t('直接总结要点', 'Summarize')}</button>
                    <button type="button" className="ni-btn" disabled={staged.some((f) => !f.done && !f.error) || sending} onClick={() => handleSend()}>{t('原样发送', 'Send now')}</button>
                  </div>
                </div>
              ) : null}

              {/* 优先级 2：定时提醒 / 会议提醒 / 定时任务到点 / 紧急 DING（等待用户点确认！） */}
              {!draggingFiles && staged.length === 0 && topAlert ? (
                <div className="ni-card alert">
                  <div className="ni-card-top">
                    <span className="ni-tag red">
                      {topAlert.kind === 'meeting' ? t('会议提醒', 'Meeting') : topAlert.kind === 'routine' ? t('定时任务', 'Routine') : topAlert.kind === 'ding' ? 'DING' : t('定时提醒', 'Reminder')}
                    </span>
                    <b>{topAlert.title}</b>
                    <span className="ni-time">{fmtHM(topAlert.at)}</span>
                  </div>
                  <p className="ni-card-desc">{topAlert.body}</p>
                  <div className="ni-acts wrap">
                    <button type="button" className="ni-btn pri" disabled={busyAction === topAlert.id} onClick={() => ackAlert(topAlert)}>
                      {t('知道了 ✓', 'Got it ✓')}
                    </button>
                    {topAlert.kind !== 'ding' ? (
                      <button type="button" className="ni-btn" disabled={busyAction === topAlert.id} onClick={() => snoozeAlert(topAlert, 10)}>
                        {t('10 分钟后再提醒', 'Snooze 10m')}
                      </button>
                    ) : null}
                    {(topAlert.links || []).slice(0, 1).map((lk, i) => (
                      <button key={i} type="button" className="ni-btn" onClick={() => BRIDGE()?.openExternal(lk.url)}>{lk.label}</button>
                    ))}
                    <button type="button" className="ni-link" onClick={() => BRIDGE()?.openMain(topAlert.conv)}>{t('去对话', 'Open')}</button>
                  </div>
                  {alerts.length > 1 ? <div className="ni-more">{t(`还有 ${alerts.length - 1} 条提醒待确认`, `+${alerts.length - 1} more alerts`)}</div> : null}
                </div>
              ) : null}

              {/* 优先级 3：钉钉 / 飞书消息到达 + 原地编辑快速回复（主窗口关着也能秒回！） */}
              {!draggingFiles && staged.length === 0 && !topAlert && curIm ? (
                <div className={'ni-card im ' + curIm.src}>
                  <div className="ni-card-top">
                    <img className="ni-ch-ico" src={'/apps/' + curIm.src + '.png'} alt="" />
                    <span className={'ni-tag ' + (curIm.src === 'feishu' ? 'teal' : 'blue')}>
                      {curIm.src === 'feishu' ? t('飞书', 'Feishu') : t('钉钉', 'DingTalk')}
                    </span>
                    <b>{curIm.fromName}{curIm.chat ? ` · ${curIm.chat}` : ''}</b>
                    {activeIm.length > 1 ? (
                      <span className="ni-pager">
                        <button type="button" onClick={() => setImIdx((safeImIdx - 1 + activeIm.length) % activeIm.length)}>‹</button>
                        <span>{safeImIdx + 1}/{activeIm.length}</span>
                        <button type="button" onClick={() => setImIdx((safeImIdx + 1) % activeIm.length)}>›</button>
                      </span>
                    ) : null}
                    <button type="button" className="ni-link" onClick={() => BRIDGE()?.openMain(curIm.conv)}>{t('助手', 'Chat')}</button>
                  </div>
                  <p className="ni-card-desc">{curIm.text}</p>
                  <form key={curIm.id} className="ni-im-reply" onSubmit={(e) => { e.preventDefault(); if (!composingRef.current) sendImReply(curIm); }}>
                    <input
                      className="ni-im-in"
                      type="text"
                      value={curImReplyVal}
                      placeholder={curIm.status === 'sorting' || curIm.status === 'new' ? t('主脑正在起草，也可直接输入回复…', 'Drafting… or type a quick reply…') : t(`快速回复 ${curIm.fromName}…`, `Quick reply to ${curIm.fromName}…`)}
                      onCompositionStart={() => { composingRef.current = true; }}
                      onCompositionEnd={() => { composingRef.current = false; }}
                      onMouseDown={() => { focusedRef.current = true; BRIDGE()?.setInputFocus(true); }}
                      onFocus={() => { focusedRef.current = true; BRIDGE()?.setInputFocus(true); }}
                      onBlur={() => { focusedRef.current = false; composingRef.current = false; }}
                      onChange={(e) => setImReplies((prev) => ({ ...prev, [curIm.id]: e.target.value }))}
                    />
                    <button type="submit" className="ni-btn pri" disabled={!curImReplyVal.trim() || busyAction === curIm.id}>
                      {t('回复', 'Reply')}
                    </button>
                  </form>
                  <div className="ni-acts wrap">
                    <button type="button" className="ni-btn ghost" disabled={busyAction === curIm.id} onClick={() => skipImItem(curIm)}>
                      {curIm.status === 'draft' || curIm.status === 'failed' ? t('不用回', 'Skip') : t('知道了', 'Dismiss')}
                    </button>
                    {(curIm.links || []).slice(0, 2).map((lk, i) => (
                      <button key={i} type="button" className="ni-btn" onClick={() => post('inbox/open', { id: curIm.id, i })}>{lk.label}</button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* 优先级 4：零切换审批 / 拍板卡片 */}
              {!draggingFiles && staged.length === 0 && !topAlert && !curIm && topPending ? (
                <div className="ni-card pending">
                  {topPending.kind === 'ask' ? (
                    <>
                      <div className="ni-card-top">
                        <span className="ni-tag amber">{topPending.askKind === 'mcp' ? 'MCP' : topPending.askKind === 'cli' ? 'CLI' : t('浏览器操作', 'Browser')}</span>
                        <b>{topPending.who}</b>
                        <button type="button" className="ni-link" onClick={() => BRIDGE()?.openMain(topPending.conv)}>{t('看详情', 'Open')}</button>
                      </div>
                      <p className="ni-card-desc">{topPending.detail}</p>
                      <div className="ni-acts">
                        <button type="button" className="ni-btn pri" disabled={busyAction === topPending.id.slice(4)} onClick={() => answerAsk(topPending.id.slice(4), 'once')}>{t('允许这次', 'Allow once')}</button>
                        <button type="button" className="ni-btn" disabled={busyAction === topPending.id.slice(4)} onClick={() => answerAsk(topPending.id.slice(4), 'conv')}>{t('本对话都允许', 'Always in chat')}</button>
                        <button type="button" className="ni-btn ghost" disabled={busyAction === topPending.id.slice(4)} onClick={() => answerAsk(topPending.id.slice(4), 'no')}>{t('拒绝', 'Deny')}</button>
                      </div>
                    </>
                  ) : topPending.kind === 'plan' ? (
                    <>
                      <div className="ni-card-top">
                        <span className="ni-tag amber">{t('待确认开工', 'Plan ready')}</span>
                        <b>{topPending.title}</b>
                        <button type="button" className="ni-link" onClick={() => BRIDGE()?.openMain(topPending.conv)}>{t('看详情', 'Open')}</button>
                      </div>
                      <div className="ni-steps">
                        {topPending.steps.slice(0, 3).map((s, i) => (
                          <div key={i} className="ni-step"><b>{nameOf(s.member)}</b><span>{s.task}</span></div>
                        ))}
                      </div>
                      <div className="ni-acts">
                        <button type="button" className="ni-btn pri" disabled={busyAction === topPending.msgId} onClick={() => answerPlan(topPending.conv, topPending.msgId, true)}>{t('立即开工', 'Start')}</button>
                        <button type="button" className="ni-btn ghost" disabled={busyAction === topPending.msgId} onClick={() => answerPlan(topPending.conv, topPending.msgId, false)}>{t('先不做', 'Skip')}</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="ni-card-top">
                        <span className="ni-tag amber">{t('等你拍板', 'Decision')}</span>
                        <b>{topPending.title}</b>
                        <button type="button" className="ni-link" onClick={() => BRIDGE()?.openMain(topPending.conv)}>{t('看全文', 'Open')}</button>
                      </div>
                      <p className="ni-card-desc">{topPending.summary}</p>
                      <div className="ni-acts wrap">
                        {topPending.options.slice(0, 3).map((o) => (
                          <button key={o.key} type="button" className="ni-btn pri" disabled={busyAction === topPending.msgId} onClick={() => pickDecision(topPending.conv, topPending.msgId, o.key)}>
                            {t(`选 ${o.key}`, `Pick ${o.key}`)}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {pendingItems.length > 1 ? <div className="ni-more">{t(`还有 ${pendingItems.length - 1} 项待处理`, `+${pendingItems.length - 1} more pending`)}</div> : null}
                </div>
              ) : null}

              {/* 灵动岛内联实时对话回复卡（主动发消息后原地流式回复，无需切回主窗口！） */}
              {!draggingFiles && reply && !topAlert && !curIm ? (
                <div className={'ni-reply-card' + (reply.status === 'error' ? ' err' : '')}>
                  <div className="ni-reply-head">
                    <span className="ni-reply-prompt" title={reply.prompt}>{t('你', 'You')}：{reply.prompt}</span>
                    <button type="button" className="ni-link" onClick={() => BRIDGE()?.openMain(reply.convId)}>{t('去对话', 'Open')}</button>
                    <button type="button" className="ni-reply-x" aria-label={t('关闭回复', 'Dismiss reply')} onClick={() => setReply(null)}>×</button>
                  </div>
                  <div ref={replyBodyRef} className="ni-reply-body">
                    {reply.status === 'waiting' ? (
                      <div className="ni-reply-wait">
                        <span className="ni-wave sm" aria-hidden="true"><i /><i /><i /></span>
                        <span>{reply.whoName} {t('正在思考回复…', 'is thinking…')}</span>
                      </div>
                    ) : (
                      <>
                        <div className="ni-reply-who">
                          <b>{reply.whoName}</b>
                          {reply.status === 'streaming' ? <span className="ni-wave sm" aria-hidden="true"><i /><i /><i /></span> : null}
                        </div>
                        <div className="ni-reply-txt">{reply.text}</div>
                      </>
                    )}
                  </div>
                  {reply.files.length > 0 ? (
                    <div className="ni-files">
                      {reply.files.map((f, i) => (
                        <button key={i} type="button" className="ni-file" onClick={() => post('open', { conv: f.conv, file: f.path }).then(() => showToast(t('正在打开文件…', 'Opening…')))}>
                          <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
                          <span>{shortFile(f.name)}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {reply.status === 'done' && reply.text ? (
                    <div className="ni-reply-foot">
                      <button type="button" className="ni-btn ghost" onClick={() => { try { navigator.clipboard.writeText(reply.text); showToast(t('已复制回复 ✓', 'Copied ✓')); } catch (_) {} }}>
                        {t('复制', 'Copy')}
                      </button>
                      <button type="button" className="ni-btn ghost" onClick={() => { setReply(null); collapseAll(); }}>
                        {t('知道了', 'Done')}
                      </button>
                    </div>
                  ) : reply.status === 'waiting' || reply.status === 'streaming' ? (
                    <div className="ni-reply-foot">
                      <button type="button" className="ni-stop" onClick={() => { post('stop', { conv: reply.convId }); setReply((p) => (p ? { ...p, status: 'done', text: p.text || t('已叫停', 'Stopped') } : null)); }}>
                        {t('叫停', 'Stop')}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* 创作画布成品卡：后台生图/视频完成后直接在灵动岛弹出预览、一键进画布或直开文件 */}
              {!draggingFiles && createDone ? (
                <div className={'ni-card ni-create-done' + (createDone.status === 'error' ? ' err' : '')}>
                  <div className="ni-cd-row">
                    {createDone.status === 'done' && createDone.files[0] && /\.(png|jpe?g|webp|gif|bmp)$/i.test(createDone.files[0]) ? (
                      <img
                        className="ni-cd-thumb"
                        src={`/api/create/file?canvas=${encodeURIComponent(createDone.canvas)}&path=${encodeURIComponent(createDone.files[0])}&t=${encodeURIComponent(TOKEN)}`}
                        alt=""
                      />
                    ) : null}
                    <div className="ni-cd-meta">
                      <b>
                        {createDone.status === 'error'
                          ? t(`「${createDone.nodeName || createDone.canvasTitle || '创作节点'}」生成失败`, `"${createDone.nodeName || 'Node'}" failed`)
                          : t(`「${createDone.nodeName || createDone.canvasTitle || '创作节点'}」已生成`, `"${createDone.nodeName || 'Node'}" ready`)}
                      </b>
                      <span>
                        {createDone.status === 'error'
                          ? (createDone.error || t('请回到画布检查模型配置', 'Open canvas to check details'))
                          : `${createDone.kind === 'video' ? t('视频', 'Video') : t(`${createDone.files.length || 1} 张图片`, `${createDone.files.length || 1} image(s)`)}${createDone.ms ? ` · ${Math.round(createDone.ms / 1000)}s` : ''}`}
                      </span>
                    </div>
                  </div>
                  <div className="ni-actions">
                    <button type="button" className="ni-btn pri" onClick={() => { const cd = createDone; setCreateDone(null); BRIDGE()?.openMain(`create:${cd.canvas}:${cd.node}`); }}>
                      {t('去画布看', 'Open canvas')}
                    </button>
                    {createDone.status === 'done' && createDone.files[0] ? (
                      <button type="button" className="ni-btn ghost" onClick={() => post('create/reveal', { canvas: createDone.canvas, path: createDone.files[0] })}>
                        {t('打开文件', 'Open file')}
                      </button>
                    ) : null}
                    <button type="button" className="ni-btn ghost" onClick={() => setCreateDone(null)}>
                      {t('收起', 'Dismiss')}
                    </button>
                  </div>
                </div>
              ) : null}

              {/* 后台创作雷达（画布正在生图/生视频时实时进度与一键叫停/直达画布） */}
              {!draggingFiles && createJobs.length > 0 ? (
                <div className="ni-section">
                  {createJobs.slice(0, 2).map((j) => (
                    <div key={j.key} className="ni-run-row" onClick={() => BRIDGE()?.openMain(`create:${j.canvas}:${j.node}`)}>
                      <span className="ni-wave sm" aria-hidden="true"><i /><i /><i /></span>
                      <div className="ni-run-meta">
                        <b>{j.nodeName || j.canvasTitle || (j.kind === 'video' ? t('视频生成', 'Video') : t('图片生成', 'Image'))}</b>
                        <span>{j.kind === 'video' ? t('正在生成视频', 'Generating video') : t('正在生成图片', 'Generating image')}{j.modelName ? ` · ${j.modelName}` : ''}</span>
                      </div>
                      <button type="button" className="ni-stop" onClick={(e) => { e.stopPropagation(); post('create/stop', { canvas: j.canvas, node: j.node }); showToast(t('已叫停生成', 'Stopped')); }}>
                        {t('叫停', 'Stop')}
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* 后台干活雷达（点击秒进该任务；若当前回复卡已经在播报这个对话就不重复列） */}
              {!draggingFiles && runningConvs.filter((c) => !reply || c.id !== reply.convId).length > 0 ? (
                <div className="ni-section">
                  {runningConvs.filter((c) => !reply || c.id !== reply.convId).slice(0, 2).map((c) => {
                    const label = c.kind === 'hub' && !c.channel ? mainName : String(c.title || mainName);
                    const who = (c.working || []).map((id: string) => nameOf(id)).join(' · ');
                    const ph = (lang === 'en' ? PHASE_EN : PHASE_ZH)[c.phase] || t('工作中', 'Working');
                    return (
                      <div key={c.id} className="ni-run-row" onClick={() => BRIDGE()?.openMain(c.id)}>
                        <span className="ni-wave sm" aria-hidden="true"><i /><i /><i /></span>
                        <div className="ni-run-meta">
                          <b>{label}</b>
                          <span>{who ? `${who} · ${ph}` : ph}</span>
                        </div>
                        <button type="button" className="ni-stop" onClick={(e) => { e.stopPropagation(); post('stop', { conv: c.id }); showToast(t('已叫停', 'Stopped')); }}>
                          {t('叫停', 'Stop')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* 最近交付文件 */}
              {!draggingFiles && recentFiles.length > 0 && staged.length === 0 && !topAlert && !curIm ? (
                <div className="ni-section">
                  <div className="ni-sec-head">
                    <span>{t('最近交付', 'Recent deliverables')}</span>
                    <button type="button" className="ni-link" onClick={() => setRecentFiles([])}>{t('清除', 'Clear')}</button>
                  </div>
                  <div className="ni-files">
                    {recentFiles.slice(0, 3).map((f) => (
                      <button key={f.key} type="button" className="ni-file" onClick={() => openDeliveredFile(f)}>
                        <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>
                        <span>{shortFile(f.name)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* 2 小时内即将到来的日程/提醒轻提示 */}
              {!draggingFiles && !topAlert && nextUp ? (
                <div className="ni-upcoming" onClick={() => BRIDGE()?.openMain(hubId)}>
                  <span>⏰ {fmtHM(nextUp.at)}</span>
                  <b>{nextUp.text}</b>
                </div>
              ) : null}

              {/* 自绘角色切换条（展开在面板内部，绝不溢出屏幕顶边或触发误失焦） */}
              {targetMenuOpen ? (
                <div className="ni-target-menu" role="menu">
                  <button type="button" role="menuitem" className={target === 'hub' ? 'on' : ''} onClick={() => { setTarget('hub'); setTargetMenuOpen(false); }}>
                    <span>{mainName}</span><em>{t('主脑', 'Main')}</em>
                  </button>
                  {onlineMates.filter((m) => m.name !== mainName).map((m) => (
                    <button key={m.id} type="button" role="menuitem" className={target === m.id ? 'on' : ''} onClick={() => { setTarget(m.id); setTargetMenuOpen(false); }}>
                      <span>{m.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              {/* 底部常驻：随时一句派活栏 */}
              <form className="ni-cmd" onSubmit={(e) => { e.preventDefault(); if (!composingRef.current) handleSend(); }}>
                <div className="ni-target-wrap">
                  <button
                    type="button"
                    className={'ni-target-btn' + (targetMenuOpen ? ' on' : '')}
                    aria-haspopup="menu"
                    aria-expanded={targetMenuOpen}
                    onClick={() => setTargetMenuOpen((v) => !v)}
                  >
                    <span>{targetName}</span>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5 8 10l3.5-3.5" /></svg>
                  </button>
                </div>
                <input
                  ref={inputRef}
                  className="ni-input"
                  type="text"
                  value={draft}
                  placeholder={staged.length ? t('附带一句指令，回车发送…', 'Add an instruction, Enter to send…') : t(`给 ${targetName} 派一句活，或拖入文件…`, `Ask ${targetName}, or drop files…`)}
                  onCompositionStart={() => { composingRef.current = true; }}
                  onCompositionEnd={() => { composingRef.current = false; }}
                  onMouseDown={() => { setTargetMenuOpen(false); focusedRef.current = true; BRIDGE()?.setInputFocus(true); }}
                  onFocus={() => { focusedRef.current = true; BRIDGE()?.setInputFocus(true); }}
                  onBlur={() => { focusedRef.current = false; composingRef.current = false; }}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <button type="submit" className="ni-send" disabled={sending || (!draft.trim() && !staged.some((f) => f.done))} aria-label={t('发送', 'Send')}>
                  <svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
