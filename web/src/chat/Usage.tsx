// 5.1.12 设置 → 用量（老板 2026-11-07："在设置中加一个用量，里面是各个 ai token 使用的图表即可"；原来的"花费"并进来）
// 每天一根柱子，按队友分色叠起来；下面是这段时间每位队友的合计和花了多少钱（只有按用量收费的 API 队友有钱数）
import { useEffect, useState } from 'react';
import type { Json } from '../api.ts';
import { useStore } from '../store.ts';
import { tz } from './i18n.ts';
import { nameOf, badgeBg } from './util.ts';

const RANGES = [7, 14, 30];
const fk = (n: number) => (n < 1000 ? String(Math.round(n)) : n < 1e6 ? (n / 1000).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'k' : (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M');
const yuan = (n: number) => '¥' + (n >= 100 ? n.toFixed(0) : n.toFixed(2));
// 每位队友一个颜色：用模型小标的颜色；撞色了（比如两个都是 DeepSeek）就换一个
const SPARE = ['#0EA5E9', '#F59E0B', '#10B981', '#EC4899', '#8B5CF6', '#64748B', '#EF4444', '#14B8A6'];

export function UsagePanel() {
  const [days, setDays] = useState(14);
  const [data, setData] = useState<Json | null>(null);
  const [hover, setHover] = useState(-1);
  useStore((s) => s.members);
  useEffect(() => {
    let live = true;
    const load = () => fetch('/api/usage?days=' + days).then((r) => r.json()).then((j) => { if (live) setData(j); }).catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => { live = false; clearInterval(t); };
  }, [days]);
  const list: Json[] = (data && data.days) || [];
  const tot: Record<string, Json> = {};
  for (const d of list) for (const [id, x] of Object.entries<Json>(d.by)) { const t = tot[id] || (tot[id] = { tok: 0, cost: 0 }); t.tok += x.input + x.output; t.cost += x.cost; }
  const ids = Object.keys(tot).sort((a, b) => tot[b].tok - tot[a].tok);
  const used = new Set<string>();
  const color: Record<string, string> = {};
  for (const id of ids) { let c = badgeBg(id) || ''; if (!c || used.has(c)) c = SPARE.find((x) => !used.has(x)) || '#94A3B8'; used.add(c); color[id] = c; }
  const dayTok = list.map((d) => Object.values<Json>(d.by).reduce((n, x) => n + x.input + x.output, 0));
  const max = Math.max(1, ...dayTok);
  const step = max <= 1 ? 1 : Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const sumTok = dayTok.reduce((a, b) => a + b, 0);
  const sumCost = list.reduce((n, d) => n + (d.spend || 0), 0);
  const W = 720, H = 220, PL = 44, PB = 24, bw = (W - PL) / Math.max(1, list.length);
  const y = (v: number) => H - PB - (v / top) * (H - PB - 8);
  const lab = (d: string) => { const [, m, dd] = d.split('-'); return Number(m) + '/' + Number(dd); };
  const every = list.length > 16 ? 5 : list.length > 8 ? 2 : 1;
  const hd = hover >= 0 ? list[hover] : null;
  return (
    <div className="usage">
      <div className="ushead">
        <div className="seg2" role="tablist" aria-label={tz('时间范围')}>
          {RANGES.map((n) => <button key={n} type="button" role="tab" aria-selected={days === n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>{tz('最近 ' + n + ' 天')}</button>)}
        </div>
      </div>
      <div className="ustiles">
        <div className="ustile"><span>Token</span><b>{fk(sumTok)}</b></div>
        <div className="ustile"><span>{tz('花费')}</span><b>{yuan(sumCost)}</b></div>
        <div className="ustile"><span>{tz('今天')}</span><b>{yuan((data && data.today) || 0)}</b></div>
      </div>
      {ids.length ? (
        <>
          <div className="uslegend">{ids.map((id) => <span key={id}><i style={{ background: color[id] }} /><span data-raw>{nameOf(id)}</span></span>)}</div>
          <div className="uschart">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tz('每天各位队友的 token 用量')} onMouseLeave={() => setHover(-1)}>
              {[0, 0.5, 1].map((f) => <g key={f}><line x1={PL} x2={W} y1={y(top * f)} y2={y(top * f)} className="usgrid" /><text x={PL - 8} y={y(top * f) + 4} textAnchor="end" className="usax">{fk(top * f)}</text></g>)}
              {list.map((d, i) => {
                let acc = 0;
                const x = PL + i * bw + bw * 0.18, w = Math.max(2, bw * 0.64);
                return (
                  <g key={d.day} onMouseEnter={() => setHover(i)}>
                    <rect x={PL + i * bw} y={0} width={bw} height={H - PB} fill="transparent" />
                    {ids.map((id) => { const x0 = d.by[id]; if (!x0) return null; const v = x0.input + x0.output; const y1 = y(acc + v), y0 = y(acc); acc += v; return <rect key={id} x={x} y={y1 + 1} width={w} height={Math.max(0, y0 - y1 - 2)} rx={2} fill={color[id]} opacity={hover < 0 || hover === i ? 1 : 0.45} />; })}
                    {i % every === 0 || i === list.length - 1 ? <text x={x + w / 2} y={H - 6} textAnchor="middle" className="usax">{lab(d.day)}</text> : null}
                  </g>
                );
              })}
            </svg>
            {hd ? (
              <div className="ustip" style={{ left: `${((PL + hover * bw + bw / 2) / W) * 100}%` }}>
                <b>{lab(hd.day)}</b>
                {ids.filter((id) => hd.by[id]).map((id) => <div key={id}><i style={{ background: color[id] }} /><span data-raw>{nameOf(id)}</span><em>{fk(hd.by[id].input + hd.by[id].output)}</em></div>)}
                {!ids.some((id) => hd.by[id]) ? <div className="usnone">{tz('这天没用')}</div> : null}
              </div>
            ) : null}
          </div>
          <div className="usrows">
            {ids.map((id) => (
              <div key={id} className="usrow"><i style={{ background: color[id] }} /><b data-raw>{nameOf(id)}</b><span className="usbar"><i style={{ width: (tot[id].tok / tot[ids[0]].tok) * 100 + '%', background: color[id] }} /></span><span className="usn">{fk(tot[id].tok)}</span><span className="usc">{tot[id].cost ? yuan(tot[id].cost) : ''}</span></div>
            ))}
          </div>
        </>
      ) : <div className="usempty">{tz('这段时间还没有用量')}</div>}
    </div>
  );
}
