import { WORD_VB, WORD_D } from './wordmark.ts';

// 新页面自己多出来的几个图标（聊天页那组 #i-… #v-… 也能用，启动时从 index.html 拿过来了）
export function Sprite() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <symbol id="p-chat" viewBox="0 0 24 24"><path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4.5 3.5V17H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z" /></symbol>
      <symbol id="p-spark" viewBox="0 0 24 24"><path d="M12 3.5l1.9 5.2 5.3 1.9-5.3 1.9L12 17.7l-1.9-5.2-5.3-1.9 5.3-1.9z" /><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></symbol>
      <symbol id="p-code" viewBox="0 0 24 24"><path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15" /></symbol>
      <symbol id="p-term" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="3" /><path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5" /></symbol>
      <symbol id="p-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></symbol>
      <symbol id="p-vscode" viewBox="0 0 24 24"><path d="M16.5 3.5l4 2v13l-4 2-9-8-3.5 2.6-1-1V9.9l1-1L7.5 11.5zM16.5 7.6v8.8L11 12z" /></symbol>
      <symbol id="p-note" viewBox="0 0 24 24"><path d="M5 4h14v10l-6 6H5z" /><path d="M13 20v-6h6" /></symbol>
      <symbol id="p-text" viewBox="0 0 24 24"><path d="M5 7V5h14v2M12 5v14M9 19h6" /></symbol>
      <symbol id="p-frame" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" strokeDasharray="3 2.5" /></symbol>
      <symbol id="p-upload" viewBox="0 0 24 24"><path d="M12 15.5V4.5M7.5 9L12 4.5 16.5 9M4.5 19.5h15" /></symbol>
      <symbol id="p-cursor" viewBox="0 0 24 24"><path d="M5.5 3.5l13 7.5-5.6 1.7-2.4 5.8z" /></symbol>
      <symbol id="p-video" viewBox="0 0 24 24"><rect x="3" y="5.5" width="13" height="13" rx="2.5" /><path d="M16 10l5-2.5v9L16 14" /></symbol>
      <symbol id="p-undo" viewBox="0 0 24 24"><path d="M9 7.5L4.5 12 9 16.5" /><path d="M4.5 12H15a4.5 4.5 0 0 1 0 9h-2" /></symbol>
      <symbol id="p-redo" viewBox="0 0 24 24"><path d="M15 7.5l4.5 4.5-4.5 4.5" /><path d="M19.5 12H9a4.5 4.5 0 0 0 0 9h2" /></symbol>
      <symbol id="p-diff" viewBox="0 0 24 24"><rect x="3.5" y="4" width="7" height="16" rx="2" /><rect x="13.5" y="4" width="7" height="16" rx="2" /><path d="M6 9h2M17 9h1M16 12h3M6 12h2" /></symbol>
      <symbol id="p-save" viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></symbol>
      <symbol id="p-newfile" viewBox="0 0 24 24"><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4M12 11v6M9 14h6" /></symbol>
      <symbol id="p-newdir" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M12 10v6M9 13h6" /></symbol>
      <symbol id="p-list" viewBox="0 0 24 24"><path d="M9 7h11M9 12h11M9 17h11" /><path d="M4 7h.01M4 12h.01M4 17h.01" /></symbol>
      <symbol id="p-refresh" viewBox="0 0 24 24"><path d="M19.5 8A8 8 0 1 0 20 13" /><path d="M20 4v4.5h-4.5" /></symbol>
      <symbol id="p-panel" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M15 4v16" /></symbol>
      <symbol id="p-globe" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.7 3.6 5.5 3.6 8.5s-1 5.8-3.6 8.5c-2.6-2.7-3.6-5.5-3.6-8.5s1-5.8 3.6-8.5z" /></symbol>
      <symbol id="p-play" viewBox="0 0 24 24"><path d="M7 4.5l12 7.5-12 7.5z" /></symbol>
      <symbol id="hola-word" viewBox={WORD_VB}><path d={WORD_D} fill="currentColor" stroke="none" /></symbol>
      <symbol id="p-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></symbol>
      <symbol id="p-link" viewBox="0 0 24 24"><path d="M9 15l6-6M10 6l1.5-1.5a4.2 4.2 0 0 1 6 6L16 12M14 18l-1.5 1.5a4.2 4.2 0 0 1-6-6L8 12" /></symbol>
      <symbol id="p-book" viewBox="0 0 24 24"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" /><path d="M5 17a3 3 0 0 1 3-3h11" /></symbol>
      <symbol id="p-dots" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></symbol>
      <symbol id="p-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></symbol>
      <symbol id="p-key" viewBox="0 0 24 24"><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3M15 8l2 2" /></symbol>
      <symbol id="p-folder" viewBox="0 0 24 24"><path d="M3.5 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /></symbol>
      <symbol id="p-pen" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" /></symbol>
      <symbol id="p-moon" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></symbol>
      <symbol id="p-x" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></symbol>
      <symbol id="p-out" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-8 8M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" /></symbol>
      <symbol id="p-chart" viewBox="0 0 24 24"><path d="M5 20V11M12 20V5M19 20v-6" /></symbol>
    </svg>
  );
}
