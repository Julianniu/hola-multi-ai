// HolaBot 的水银（public/mercury.js，和聊天页同一份）：会流动的头像、水银按钮、进度条
import { useEffect, useRef } from 'react';

declare global { interface Window { Merc?: any; holaDesktop?: any; HOLA_LANG?: string; setHolaLang?: (l: string) => void } }

// 队友用哪家的标：右下角的小圆标（颜色 + 各家自己的标志，和聊天页一样）
const BADGE: Record<string, [string, string]> = {
  claude: ['#D97757', 'v-claude'], openai: ['#111827', 'v-openai'], gemini: ['#4285F4', 'v-gemini'], deepseek: ['#4D6BFE', 'v-deepseek'],
  codebuddy: ['#6C4DFF', 'v-codebuddy'], qwen: ['#615CED', 'v-qwen'], kimi: ['#111111', 'v-kimi'], zhipu: ['#3859FF', 'v-zhipu'], doubao: ['#3370FF', 'v-doubao'],
  minimax: ['#E73562', 'v-minimax'], generic: ['#6B7280', 'v-generic'],
};
export function vendorOf(m: any): string {
  if (!m) return 'generic';
  const p = m.parser || '';
  if (p === 'claude-stream') return 'claude';
  if (p === 'codex-json') return 'openai';
  if (p === 'agy-json') return 'gemini';
  if (p === 'codebuddy-stream') return 'codebuddy';
  const s = `${m.id || ''} ${m.name || ''} ${m.model || ''}`.toLowerCase();
  for (const [k, re] of [['deepseek', /deepseek/], ['qwen', /qwen|通义|千问|dashscope|bailian/], ['kimi', /kimi|moonshot/], ['zhipu', /glm|zhipu|智谱/], ['doubao', /doubao|豆包|ark/], ['minimax', /minimax|abab/], ['claude', /claude/], ['openai', /gpt|openai|codex/], ['gemini', /gemini/]] as [string, RegExp][]) if (re.test(s)) return k;
  return 'generic';
}

export function Badge({ vendor }: { vendor: string }) {
  const b = BADGE[vendor] || BADGE.generic;
  return <span className="avb" style={{ background: b[0] }}><svg viewBox="0 0 24 24" aria-hidden="true"><use href={'#' + b[1]} /></svg></span>;
}

// 会流动的头像：一颗（队友）/ 三颗（主脑）/ 几颗分开（群）。busy = 正在干活，流得快一点
export function Avatar({ size = 40, trio = false, n = 0, vendor, busy = false }: { size?: number; trio?: boolean; n?: number; vendor?: string; busy?: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const api = useRef<any>(null);
  useEffect(() => {
    if (cv.current && window.Merc && window.Merc.avatar) api.current = window.Merc.avatar(cv.current, { trio, n });
  }, [trio, n]);
  useEffect(() => { if (api.current) api.current.set(busy); }, [busy]);
  return (
    <span className={'av2' + (trio ? ' trio' : '') + (n ? ' grp' : '')} style={{ ['--s' as any]: size + 'px' }}>
      <canvas ref={cv} className="avc" aria-hidden="true" />
      <span className="avfb" />
      {vendor && !n ? <Badge vendor={vendor} /> : null}
    </span>
  );
}

// 聊天记录里的头像：画一张静止的图反复用（和聊天页一样）
export function Still({ size = 36, trio = false, vendor }: { size?: number; trio?: boolean; vendor?: string }) {
  const url = window.Merc && window.Merc.avatarStill ? window.Merc.avatarStill(trio, size) : '';
  return (
    <span className="av mem" style={{ ['--s' as any]: size + 'px', width: size, height: size }}>
      {url ? <img className="avst" src={url} alt="" style={{ ['--s' as any]: size + 'px' }} /> : <span className="avst fb" style={{ ['--s' as any]: size + 'px' }} />}
      {vendor ? <Badge vendor={vendor} /> : null}
    </span>
  );
}

// 水银按钮（发送、生成…）：平时一颗静止的水珠，鼠标移上去鼓一点，忙的时候里面流动
export function MercButton({ busy = false, className = '', children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const api = useRef<any>(null);
  useEffect(() => { if (ref.current && window.Merc && window.Merc.button) api.current = window.Merc.button(ref.current); }, []);
  useEffect(() => { if (api.current) api.current.busy(busy); }, [busy]);
  return <button ref={ref} className={'mb ' + className} {...rest}><canvas className="mbc" aria-hidden="true" />{children}</button>;
}

// 水银进度条：干活 / 出图时在槽里流
export function MercBar({ mode = 'idle', p }: { mode?: string; p?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const api = useRef<any>(null);
  useEffect(() => { if (ref.current && window.Merc && window.Merc.bar) api.current = window.Merc.bar(ref.current); }, []);
  useEffect(() => { if (api.current) api.current.set(mode, p); }, [mode, p]);
  return <canvas ref={ref} className="mbar" aria-hidden="true" />;
}

// 审过了：播一次水银对勾，停在最后一帧（和聊天页的验收对勾一样）
export function MercCheck({ id, ts }: { id: string; ts: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current && window.Merc && window.Merc.scan) window.Merc.scan(ref.current.parentElement); }, []);
  return <canvas ref={ref} className="merc" data-merc="check" data-key={id} data-ts={String(ts)} aria-hidden="true" style={{ width: 34, height: 34 }} />;
}

export const Icon = ({ id, className = 'i', style }: { id: string; className?: string; style?: React.CSSProperties }) => <svg className={className} style={style} aria-hidden="true"><use href={'#' + id} /></svg>;
