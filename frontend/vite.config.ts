import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => ({
  base: mode === 'github' ? '/analise-criminal-gtb-v2/' : '/',
  plugins: [react()],
  // Duas páginas: o GTB e a demonstração do eSAJ (site à parte, com dados fictícios).
  build: { rollupOptions: { input: { main: 'index.html', esajDemo: 'esaj-demo/index.html' } } },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
}))
