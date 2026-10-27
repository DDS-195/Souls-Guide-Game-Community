import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

export default defineConfig({
  plugins: [vue()],
  build: {
    // TinyMCE 仅在写作页按需加载，桌面和手机复用该异步组件（gzip 约 430 KiB）；
    // 初始包不受影响，超过当前编辑器体量的异常增长仍会触发告警。
    chunkSizeWarningLimit: 1300,
  },
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
    },
  },
})
