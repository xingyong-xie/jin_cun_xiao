import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // 生产构建挂在 /jin/ 子路径下（Nginx 反代），本地开发仍使用根路径
  base: process.env.NODE_ENV === 'production' ? '/jin/' : '/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true
      }
    }
  }
})
