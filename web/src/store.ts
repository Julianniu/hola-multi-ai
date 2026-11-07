// 新页面的共用数据：后台推来的设置 / 队友 / 账号，界面语言，现在在哪个模式；编程模式的项目、任务、打开的文件
import { create } from 'zustand';
import type { Json } from './api.ts';

export type Mode = 'chat' | 'code' | 'create';
export type Tab = { key: string; kind: 'file' | 'diff' | 'web'; path: string; msg?: string; task?: string; title: string; url?: string };
export type FileState = { text: string; saved: string; hash: string; eol?: string; bom?: boolean; binary?: boolean; tooBig?: boolean; gone?: boolean; diskChanged?: boolean; error?: string };

type State = {
  ready: boolean;
  settings: Json;
  members: Json[];
  account: Json | null;
  avatar: string; // 老板的头像（init 里的 profile.avatar），编程 / 创作左下角用
  lang: 'zh' | 'en';
  mode: Mode;
  // 编程
  projects: Json[];
  mates: Json[];
  termMode: 'pty' | 'line';
  projectId: string;
  tasks: Json[];
  taskId: string;
  task: Json | null;
  tabs: Tab[];
  lastLocalUrl: string;
  active: string;
  files: Record<string, FileState>;
  treeVer: number;
  showAi: boolean;
  set: (p: Partial<State>) => void;
};

export const useStore = create<State>((set) => ({
  ready: false, settings: {}, members: [], account: null, avatar: '', lang: 'zh', mode: 'chat',
  projects: [], mates: [], termMode: 'line', projectId: '', tasks: [], taskId: '', task: null,
  tabs: [], active: '', files: {}, treeVer: 0, showAi: true, lastLocalUrl: '',
  set: (p) => set(p),
}));

export const S = () => useStore.getState();
// 中英双语：写界面时就给两种说法（不再像旧页面那样事后替换文字）
export function t(zh: string, en: string) { return useStore.getState().lang === 'en' ? en : zh; }
export function useT() { const lang = useStore((s) => s.lang); return (zh: string, en: string) => (lang === 'en' ? en : zh); }
