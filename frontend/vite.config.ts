import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the frontend runs on :5173 and forwards API calls to the
// backend on :8000, so the browser sees one origin and the httpOnly auth
// cookie just works (no CORS setup needed).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_TARGET || 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
});
