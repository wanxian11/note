import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const remote = mode === 'cloudflare' || mode === 'pages';
  const apiBase = mode === 'pages' ? 'https://shiguang-note.shiguang163.workers.dev/api' : '/api';
  return {
    base: '/note/',
    plugins: [react()],
    define: {
      'import.meta.env.VITE_REMOTE': JSON.stringify(remote ? '1' : '0'),
      'import.meta.env.VITE_API_BASE': JSON.stringify(apiBase),
    },
    server: {
      proxy: {
        '/api': 'http://127.0.0.1:8787',
        '/images': 'http://127.0.0.1:8787',
      },
    },
  };
});
