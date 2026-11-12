// 搜索所有对话（侧栏顶上）：后台用本机数据库里的索引搜（/api/search）。
// 有字时结果盖住对话列表，点一条就打开那个对话、跳到那句话；Esc 或点 × 清空回到列表。
// 这份 HolaBot 用不了数据库（available:false）时搜索框不出现
import { useEffect, useRef, useState } from 'react';
import type { Json } from '../api.ts';
import { C } from './cstore.ts';
import { tz } from './i18n.ts';
import { esc, timeOf, mainName, member, nameOf, assistName } from './util.ts';
import * as A from './actions.ts';
import { revealMsg } from './feed.ts';

const KIND: Record<string, string> = { dm: '私聊', group: '群聊里', meeting: '群里的讨论', task: '派出去的活' };
function where(r: Json) {
  if (r.kind === 'hub') return r.channel ? assistName(r.channel) : mainName();
  if (r.kind === 'dm') return tz('私聊') + ' · ' + member(r.peer).name;
  if (!r.kind) return tz('经典');
  return tz(KIND[r.kind] || '');
}
// 摘录里把搜的词标亮（先转义再加 <mark>，AI 写的内容不会变成网页代码）
function marked(text: string, terms: string[]) {
  let h = esc(text);
  for (const t of terms) { if (!t) continue; const e = esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); h = h.replace(new RegExp(e, 'gi'), (m) => '<mark>' + m + '</mark>'); }
  return h;
}
// 打开结果所在的对话（会议在群里看，派出去的活在主脑私聊里看），再滚到那句话、闪一下
async function go(r: Json) {
  const target = r.kind === 'meeting' || r.kind === 'task' ? r.parent : r.conv;
  if (!target) return;
  if (C().cur !== target || !C().conv) await A.openConv(target);
  for (let i = 0; i < 20; i++) {
    const row = revealMsg(Number(r.ts));
    if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('hit'); setTimeout(() => row.classList.remove('hit'), 2400); return; }
    await new Promise((res) => setTimeout(res, 100));
  }
}

// 这份 HolaBot 能不能搜（用不了数据库时放大镜不出现）
export function useSearchOk() {
  const [ok, setOk] = useState(false);
  useEffect(() => { fetch('/api/search?q=').then((r) => r.json()).then((j) => setOk(j.available !== false)).catch(() => setOk(false)); }, []);
  return ok;
}

// 5.1.12 搜索框平时收成顶上的放大镜，点开后那一行变成输入框；× 或 Esc 收回
export function SideSearch({ q, setQ, close }: { q: string; setQ: (v: string) => void; close: () => void }) {
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { inp.current?.focus(); }, []);
  const shut = () => { setQ(''); close(); };
  return (
    <div className="csearch top">
      <svg className="i" aria-hidden="true"><use href="#p-search" /></svg>
      <input ref={inp} id="chatSearch" type="search" value={q} placeholder={tz('搜索')} aria-label={tz('搜索所有对话')} spellCheck={false}
        onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') shut(); }} />
      <button type="button" className="cx" id="searchClose" aria-label={tz('关闭搜索')} title={tz('关闭搜索')} onClick={shut}><svg className="i" aria-hidden="true"><use href="#i-x" /></svg></button>
    </div>
  );
}

export function SearchResults({ q, done }: { q: string; done: () => void }) {
  const [res, setRes] = useState<Json[] | null>(null);
  useEffect(() => {
    let live = true;
    setRes(null);
    const t = setTimeout(() => {
      fetch('/api/search?limit=50&q=' + encodeURIComponent(q.trim())).then((r) => r.json()).then((j) => { if (live) setRes((j.results || []).filter((r: Json) => r.kind !== 'code')); }).catch(() => { if (live) setRes([]); });
    }, 220);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const terms = q.trim().split(/\s+/).filter(Boolean);
  return (
    <div className="convs sresults" id="searchResults">
      {res && !res.length ? <div className="phint">{tz('没找到')}</div> : null}
      {(res || []).map((r) => (
        <button key={r.conv + ':' + r.msg} type="button" className="shit" onClick={() => { go(r); done(); }}>
          <span className="sl"><b data-raw className={r.kind === 'hub' && !r.channel ? 'mname' : undefined}>{r.kind === 'hub' ? (r.channel ? assistName(r.channel) : mainName()) : r.title}</b><span className="tm">{timeOf(r.ts)}</span></span>
          <span className="sw"><em>{where(r)}</em><span data-raw>{r.from === 'boss' ? tz('你') : nameOf(r.from)}</span></span>
          <span className="sn" data-raw dangerouslySetInnerHTML={{ __html: marked(r.snippet, terms) }} />
        </button>
      ))}
    </div>
  );
}
