import { defineConfig } from 'vite';

// 水幕光影编排工作室 —— 纯前端 TS + WebGPU, 无运行时框架依赖
export default defineConfig({
  base: './',
  server: {
    port: 5180,
    host: '127.0.0.1',
    strictPort: false,
  },
  preview: {
    port: 4180,
    host: '127.0.0.1',
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4096,
  },
});
