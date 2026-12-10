// The personal DING unread list has no corresponding receive stream.
// Schedule the next read after the previous one settles, including across disable/re-enable.
export const DING_POLL_MS = 10_000;
export function createDingPoll(read: (current: () => boolean) => Promise<boolean>, interval = DING_POLL_MS) {
  let enabled = false, running = false, generation = 0, failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule(ms: number) {
    timer = setTimeout(async () => {
      timer = undefined;
      running = true;
      const started = generation;
      const current = () => enabled && started === generation;
      try {
        const ok = await read(current);
        if (current()) failures = ok ? 0 : Math.min(10, failures + 1);
      } catch { if (current()) failures = Math.min(10, failures + 1); }
      finally {
        running = false;
        if (enabled) schedule(started !== generation ? 0 : Math.min(Math.max(300_000, interval), interval * 2 ** failures));
      }
    }, ms);
    timer.unref?.();
  }
  return {
    setEnabled(next: boolean) {
      if (next === enabled) return;
      enabled = next; generation++; failures = 0;
      clearTimeout(timer); timer = undefined;
      if (enabled && !running) schedule(0);
    },
  };
}
