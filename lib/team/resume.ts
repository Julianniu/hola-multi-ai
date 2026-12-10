import checkpoint from '../harness/checkpoint.js';
import core from '../core.js';
const { T, wick } = core;
import convStore from '../convs.js';
const { convs, rt, sys } = convStore;
import taskBoard from '../wick-board.js';
const { board, boardSet } = taskBoard;
import { pump } from './flow.ts';

// Hola · 干活引擎：崩溃续做、有没有活在跑（5.0 起从 lib/engine.js 拆出来；代码原样搬过来，只把模块写法换成 ES 模块）

// ---------------------------------------------------------------- 崩溃续做（wick resume）
// Hola 或电脑重启后：任务板上排着队的活接着排；做到一半被打断的那一项重新做（提示词里说明被打断过，先看看已经做了什么）。
// 开会被打断不续（讨论要几位同时作答，接不上），在群里说一声。要等队友在线检查做完再调用（http 启动时）。
export function resumeWork(c) {
  if (!wick('resume') || !c.board) return false;
  const r = rt(c);
  if (r.running || r.jobs.length) return false;
  const todo = c.board.items.filter((x) => x.status === 'queued' || x.status === 'running');
  if (!todo.length) return false;
  let n = 0;
  for (const it of todo) {
    const { hold, job } = checkpoint.restoreStep(it);
    if (hold) {
      const note = hold === 'outcome-unknown' ? T('重启前已开始，执行结果待核对', 'Started before restart. Check the outcome first.') :
        hold === 'missing-input' ? T('缺少这一步的原指令，请重新安排', 'Original instruction unavailable. Please schedule this step again.') : T('重启打断', 'Interrupted by a restart');
      boardSet(c, it.id, { status: 'stopped', note });
      if (hold !== 'restart') sys(c, (it.title || it.reason) + ' · ' + note);
      if (it.reason === 'discuss') sys(c, T('Hola 重启打断了开会。需要的话，点"开会讨论"重新开。', 'A restart interrupted the meeting. Start it again with "Meeting" if you still need it.'));
      continue;
    }
    boardSet(c, it.id, { status: 'queued', note: it.status === 'running' ? T('重启后接着做', 'Resumed after a restart') : '' });
    r.jobs.push(job);
    n++;
  }
  if (!n) return false;
  sys(c, T(`Hola 重启前还有 ${n} 项活没做完，接着做。`, `${n} unfinished step(s) from before the restart: carrying on.`));
  pump(c);
  return true;
}

export function anyRunning() { return [...convs.values()].some((c) => c.rt && c.rt.running); }

