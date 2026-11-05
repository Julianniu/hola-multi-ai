// Hola 后台几样核心数据的"形状"，给类型检查用（npx tsc -p tsconfig.json；运行时不读这个文件）。
// 字段很多、也会随功能增加，所以都允许额外的字段；写错这里列出的字段名时检查会报出来
export interface Msg {
  id: string; from: string; text: string; ts: number; status: 'running' | 'done' | 'error' | 'stopped' | string; process: { k: string; t: string; ts: number }[];
  reason?: string; startedAt?: number; endedAt?: number; model?: string; effort?: string; usage?: { input: number; cached: number; output: number };
  attachments?: any[]; files?: any[]; changes?: any[]; plan?: any; review?: string; options?: any[]; awaitDecision?: boolean; decided?: boolean;
  [k: string]: any;
}
export interface Conv {
  id: string; title: string; created: number; updated: number; messages: Msg[]; seq: number; rt: any; project: string | null; status: string;
  kind?: 'hub' | 'dm' | 'group' | 'meeting' | 'task' | 'code'; folder?: string; members?: string[]; parent?: string; active?: string[];
  [k: string]: any;
}
export interface Settings {
  uiLang: string; maxDiscussRounds: number; conclusionBy: string; maxAutoTurns: number; autoMemory: boolean; showProcess: boolean;
  memberPrefs: Record<string, any>; wick?: Record<string, boolean>; budget?: { perConv?: number; perDay?: number }; mainName?: string;
  [k: string]: any;
}
