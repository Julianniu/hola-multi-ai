// Hola 5.0 · 编程模式：每一轮 AI 干活前后各拍一张快照，算出这一轮改了哪些文件，能看对比、能撤销。
// 不管是哪家 AI（Claude Code、Codex……）改的都能管：Hola 不拦它们写文件，只比较前后两张快照。没装 git 也能用。
// 快照存在 Hola 的数据文件夹里（按内容指纹存一份，同样的内容只存一次），不往用户的项目里放东西。
import fs from 'node:fs';
import path from 'node:path';
import { CODE_DIR, allFiles, isBinary, sha, deleteEntry, type Project } from './projects.ts';
import { diffLines, splitLines, stat, sideBySide, unified } from './diff.ts';

export type Entry = { h: string; s: number; m: number };
export type Manifest = { at: number; files: Record<string, Entry>; skipped: number; partial: boolean };
export type Change = { path: string; status: 'added' | 'modified' | 'deleted'; before: string; after: string; add: number; del: number; binary?: boolean; untracked?: boolean };

const BLOBS = path.join(CODE_DIR, 'blobs');
const FILE_MAX = 2 << 20;        // 单个文件超过 2 MB：只记大小和时间，不存内容（能看出改了，撤销不了）
const TOTAL_MAX = 400 << 20;     // 一个项目的快照最多存 400 MB 新内容
const COUNT_MAX = 30000;

const blobPath = (h: string) => path.join(BLOBS, h.slice(0, 2), h);
export function readBlob(h: string): Buffer | null { try { return h ? fs.readFileSync(blobPath(h)) : null; } catch (_) { return null; } }
function putBlob(h: string, buf: Buffer) {
  const f = blobPath(h);
  if (fs.existsSync(f)) return;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, buf);
}

// 上一张快照留在内存里：大小和修改时间都没变的文件不用重新读，快照就很快
const last = new Map<string, Manifest>();
const lastFile = (p: Project) => path.join(CODE_DIR, 'manifests', p.id + '.json');
function prevOf(p: Project): Manifest | null {
  if (last.has(p.id)) return last.get(p.id)!;
  try { const m = JSON.parse(fs.readFileSync(lastFile(p), 'utf8')); last.set(p.id, m); return m; } catch (_) { return null; }
}

export function snapshot(p: Project): Manifest {
  const prev = prevOf(p);
  const files: Record<string, Entry> = {};
  let stored = 0, skipped = 0, partial = false;
  const list = allFiles(p, COUNT_MAX);
  if (list.length >= COUNT_MAX) partial = true;
  for (const rel of list) {
    const abs = path.join(p.path, rel);
    let st: fs.Stats;
    try { st = fs.statSync(abs); } catch (_) { continue; }
    if (!st.isFile()) continue;
    const old = prev && prev.files[rel];
    if (old && old.h && old.s === st.size && old.m === st.mtimeMs && fs.existsSync(blobPath(old.h))) { files[rel] = old; continue; }
    if (st.size > FILE_MAX || stored > TOTAL_MAX) { files[rel] = { h: '', s: st.size, m: st.mtimeMs }; skipped++; if (stored > TOTAL_MAX) partial = true; continue; }
    let buf: Buffer;
    try { buf = fs.readFileSync(abs); } catch (_) { continue; }
    const h = sha(buf);
    putBlob(h, buf);
    stored += buf.length;
    files[rel] = { h, s: st.size, m: st.mtimeMs };
  }
  const man = { at: Date.now(), files, skipped, partial };
  last.set(p.id, man);
  try { fs.mkdirSync(path.dirname(lastFile(p)), { recursive: true }); fs.writeFileSync(lastFile(p), JSON.stringify(man)); } catch (_) {}
  return man;
}

function lineStat(before: Buffer | null, after: Buffer | null): { add: number; del: number; binary: boolean } {
  if ((before && isBinary(before)) || (after && isBinary(after))) return { add: 0, del: 0, binary: true };
  const s = stat(diffLines(splitLines(before ? before.toString('utf8') : ''), splitLines(after ? after.toString('utf8') : '')));
  return { ...s, binary: false };
}

// 两张快照之间改了什么
export function changesBetween(a: Manifest, b: Manifest): Change[] {
  const out: Change[] = [];
  const keys = new Set([...Object.keys(a.files), ...Object.keys(b.files)]);
  for (const k of [...keys].sort()) {
    const x = a.files[k], y = b.files[k];
    const same = x && y && (x.h && y.h ? x.h === y.h : x.s === y.s && x.m === y.m);
    if (same) continue;
    const status: Change['status'] = !x ? 'added' : !y ? 'deleted' : 'modified';
    const ls = lineStat(x ? readBlob(x.h) : null, y ? readBlob(y.h) : null);
    out.push({ path: k, status, before: x ? x.h : '', after: y ? y.h : '', add: ls.add, del: ls.del, ...(ls.binary ? { binary: true } : {}), ...((x && !x.h) || (y && !y.h) ? { untracked: true } : {}) });
  }
  return out;
}

const textOf = (b: Buffer | null) => (b ? b.toString('utf8').replace(/^﻿/, '') : '');

// 看对比：左边改之前、右边改之后（文件后来又被改过，右边仍是这一轮刚做完时的样子）
export function changeDiff(ch: Change) {
  const a = readBlob(ch.before), b = readBlob(ch.after);
  if ((a && isBinary(a)) || (b && isBinary(b))) return { binary: true };
  if (ch.untracked) return { untracked: true };
  const ops = diffLines(splitLines(textOf(a)), splitLines(textOf(b)));
  return { rows: sideBySide(ops, 3), ...stat(ops) };
}
export function changeUnified(ch: Change): string {
  const a = readBlob(ch.before), b = readBlob(ch.after);
  if ((a && isBinary(a)) || (b && isBinary(b))) return `（${ch.path}：二进制文件，${ch.status}）`;
  return unified(ch.path, diffLines(splitLines(textOf(a)), splitLines(textOf(b))));
}

function currentHash(p: Project, rel: string): string | null {
  try { return sha(fs.readFileSync(path.join(p.path, rel))); } catch (_) { return null; }
}

// 撤销一个文件：放回这一轮之前的样子。用户在这一轮之后自己又改过这个文件，就不动（返回 changed），除非 force
// redo = 反过来：放回这一轮做完时的样子
export function revert(p: Project, ch: Change, redo = false, force = false): { ok?: boolean; changed?: boolean; error?: string } {
  if (ch.untracked) return { error: 'too-big' };
  const want = redo ? ch.after : ch.before;
  const expect = redo ? ch.before : ch.after;
  const cur = currentHash(p, ch.path);
  if (!force && (cur || '') !== (expect || '')) {
    if ((cur || '') === (want || '')) return { ok: true };
    return { changed: true };
  }
  const abs = path.join(p.path, ch.path);
  if (!want) { deleteEntry(p, ch.path); return { ok: true }; }
  const buf = readBlob(want);
  if (!buf) return { error: 'missing' };
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, buf);
  return { ok: true };
}
