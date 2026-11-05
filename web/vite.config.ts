// HolaBot 5.0 新页面（编程、创作）的打包配置：打包结果放进 public/web/，随程序一起签名、自动更新
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: import.meta.dirname,
  base: '/web/',
  plugins: [react()],
  publicDir: false,
  build: {
    outDir: path.join(import.meta.dirname, '..', 'public', 'web'),
    emptyOutDir: true,
    assetsDir: 'assets',
    chunkSizeWarningLimit: 8000,
    sourcemap: false,
    target: 'chrome120',
  },
  worker: { format: 'es' },
});
