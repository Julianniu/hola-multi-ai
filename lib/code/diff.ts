// Hola 5.0 · 编程模式：逐行对比两版文件（Myers 差异算法），给"看对比"和"改了几行"用。纯计算，不碰文件
'use strict';

export type Op = { t: 'same' | 'add' | 'del'; a: number; b: number; text: string };
export type Row = { l: number | null; lt: string; r: number | null; rt: string; k: 'same' | 'add' | 'del' | 'mod' };

export function splitLines(s: string): string[] {
  if (!s) return [];
  const lines = s.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// 最短编辑路径（Myers 1986）。行数太多时（两边相乘超过上限）退化成"整段换掉"，不卡住界面
export function diffLines(a: string[], b: string[], cap = 4e7): Op[] {
  const n = a.length, m = b.length;
  let pre = 0;
  while (pre < n && pre < m && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && a[n - 1 - suf] === b[m - 1 - suf]) suf++;
  const A = a.slice(pre, n - suf), B = b.slice(pre, m - suf);
  const mid: Op[] = A.length * B.length > cap ? [...A.map((text, i) => ({ t: 'del' as const, a: pre + i, b: -1, text })), ...B.map((text, j) => ({ t: 'add' as const, a: -1, b: pre + j, text }))] : myers(A, B, pre);
  const head: Op[] = a.slice(0, pre).map((text, i) => ({ t: 'same', a: i, b: i, text }));
  const tail: Op[] = a.slice(n - suf).map((text, i) => ({ t: 'same', a: n - suf + i, b: m - suf + i, text }));
  return [...head, ...mid, ...tail];
}

function myers(a: string[], b: string[], off: number): Op[] {
  const n = a.length, m = b.length, max = n + m;
  const v: number[] = new Array(2 * max + 2).fill(0);
  const trace: number[][] = [];
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[max + k] = x;
      if (x >= n && y >= m) { trace.push(v.slice()); break outer; }
    }
  }
  const out: Op[] = [];
  let x = n, y = m;
  for (let d = trace.length - 2; d >= 0 && (x > 0 || y > 0); d--) {
    const vv = trace[d], k = x - y;
    const prevK = k === -d || (k !== d && vv[max + k - 1] < vv[max + k + 1]) ? k + 1 : k - 1;
    const px = vv[max + prevK], py = px - prevK;
    while (x > px && y > py) { x--; y--; out.push({ t: 'same', a: off + x, b: off + y, text: a[x] }); }
    if (d === 0) break;
    if (x === px) { y--; out.push({ t: 'add', a: -1, b: off + y, text: b[y] }); }
    else { x--; out.push({ t: 'del', a: off + x, b: -1, text: a[x] }); }
  }
  while (x > 0 && y > 0) { x--; y--; out.push({ t: 'same', a: off + x, b: off + y, text: a[x] }); }
  while (x > 0) { x--; out.push({ t: 'del', a: off + x, b: -1, text: a[x] }); }
  while (y > 0) { y--; out.push({ t: 'add', a: -1, b: off + y, text: b[y] }); }
  return out.reverse();
}

export function stat(ops: Op[]): { add: number; del: number } {
  let add = 0, del = 0;
  for (const o of ops) { if (o.t === 'add') add++; else if (o.t === 'del') del++; }
  return { add, del };
}

// 左右对照的行：相邻的删 + 增配成一行"改"；没改的长段落只留上下 context 行，中间用一行 gap 表示折起来了
export function sideBySide(ops: Op[], context = 3): (Row | { gap: number })[] {
  const rows: Row[] = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i].t === 'same') { rows.push({ l: ops[i].a + 1, lt: ops[i].text, r: ops[i].b + 1, rt: ops[i].text, k: 'same' }); i++; continue; }
    const dels: Op[] = [], adds: Op[] = [];
    while (i < ops.length && ops[i].t === 'del') dels.push(ops[i++]);
    while (i < ops.length && ops[i].t === 'add') adds.push(ops[i++]);
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) {
      const d = dels[j], a = adds[j];
      rows.push({ l: d ? d.a + 1 : null, lt: d ? d.text : '', r: a ? a.b + 1 : null, rt: a ? a.text : '', k: d && a ? 'mod' : d ? 'del' : 'add' });
    }
  }
  const keep = rows.map(() => false);
  rows.forEach((r, i) => { if (r.k !== 'same') for (let j = Math.max(0, i - context); j <= Math.min(rows.length - 1, i + context); j++) keep[j] = true; });
  const out: (Row | { gap: number })[] = [];
  let skipped = 0;
  rows.forEach((r, i) => {
    if (keep[i]) { if (skipped) { out.push({ gap: skipped }); skipped = 0; } out.push(r); }
    else skipped++;
  });
  if (skipped && out.length) out.push({ gap: skipped });
  return out;
}

// 像 git 一样的统一格式，交给"审一下"的队友看
export function unified(name: string, ops: Op[], context = 3): string {
  const lines: string[] = [`--- a/${name}`, `+++ b/${name}`];
  const idx = ops.map((o, i) => (o.t !== 'same' ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return '';
  let i = 0;
  while (i < idx.length) {
    let s = Math.max(0, idx[i] - context), e = Math.min(ops.length - 1, idx[i] + context);
    while (i + 1 < idx.length && idx[i + 1] - context <= e + 1) { i++; e = Math.min(ops.length - 1, idx[i] + context); }
    const part = ops.slice(s, e + 1);
    const a0 = part.find((o) => o.a >= 0), b0 = part.find((o) => o.b >= 0);
    lines.push(`@@ -${a0 ? a0.a + 1 : 0},${part.filter((o) => o.t !== 'add').length} +${b0 ? b0.b + 1 : 0},${part.filter((o) => o.t !== 'del').length} @@`);
    for (const o of part) lines.push((o.t === 'same' ? ' ' : o.t === 'add' ? '+' : '-') + o.text);
    i++;
  }
  return lines.join('\n');
}
