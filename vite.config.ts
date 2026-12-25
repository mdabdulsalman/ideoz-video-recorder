import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const server = `http://localhost:${process.env.PORT ?? 4000}`
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 900 },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true, proxy: { '/api': server, '/media': server } },
})
