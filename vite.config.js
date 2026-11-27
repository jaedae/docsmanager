import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'src/client',
  plugins: [react()],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 9221,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:9220',
      '/mcp': {
        target: 'http://127.0.0.1:9220',
        timeout: 300000,
      },
    },
  },
});
