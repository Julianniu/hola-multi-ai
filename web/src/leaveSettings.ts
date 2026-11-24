// 5.9.0 设置页开着的时候，点侧栏里的对话 / 队友 / 群聊 / 任务，或者左下角的"聊天"：直接回到聊天。
// 以前只能点"回到对话"或"完成"。走的是"回到对话"那个按钮本来的路（会先把没存的设置存好）。
export function leaveSettings() {
  if (!document.body.classList.contains('view-set')) return;
  (document.getElementById('setBack') as HTMLElement | null)?.click();
}
