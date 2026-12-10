// 聊天模式的数据：对话列表、队友、设置、当前打开的对话（和它下面的会议 / 事项）、谁在干活、待发送的附件。
// 消息列表是就地改的（和老页面一样，流式更新很频繁），改完 bump() 一下让界面重画
import { create } from 'zustand';
import type { Json } from '../api.ts';

export type Pend = { name: string; done: boolean; preview: string; path?: string };

type CState = {
  convs: Json[];
  profile: Json;
  skills: Json[];
  projects: Json[];
  cur: string | null;
  conv: Json | null;
  kids: Map<string, Json>;
  busy: Map<string, string[]>;
  busyPhase: Map<string, string>;
  pending: Pend[];
  dingArrivals: Json[];
  tasks: Json[]; // 主脑派出去的事项（侧栏"任务"里显示）
  quote: Json | null; // 正要引用的那一条（5.7.4）：{ forConv, msg, conv?, row?, card?, label, text }，发出去或点 × 就清掉
  cards: Json;
  hub: string;
  group: string;
  mcp: Json | null;
  browser: Json | null;
  build: Json | null;
  connected: boolean;
  lib: string | null; // 图片库 / 文件库打开时：images / files
  ver: number;
  set: (p: Partial<CState>) => void;
};

export const useChat = create<CState>((set) => ({
  convs: [], profile: {}, skills: [], projects: [], cur: null, conv: null,
  kids: new Map(), busy: new Map(), busyPhase: new Map(), pending: [], dingArrivals: [], tasks: [], quote: null, cards: {},
  hub: '', group: '', mcp: null, browser: null, build: null, connected: true, lib: null, ver: 0,
  set: (p) => set(p),
}));

export const C = () => useChat.getState();
export const bump = () => useChat.setState((s) => ({ ver: s.ver + 1 }));

export const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch (_) {} },
};
