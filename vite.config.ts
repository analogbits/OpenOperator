import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

// Offline-first static build with COOP/COEP headers required by mGBA WASM threads
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE || './',
  optimizeDeps: {
    exclude: ['@thenick775/mgba-wasm'],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    headers: isolationHeaders,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    headers: isolationHeaders,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
