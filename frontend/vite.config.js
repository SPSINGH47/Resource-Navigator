import http from 'node:http';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In development, /api and /health are proxied to the Express backend, so the
// browser talks to one origin and no CORS setup is needed locally.
// 127.0.0.1, not "localhost": on Windows, localhost can resolve to IPv6 (::1) or IPv4,
// and another program listening on one of them would receive some requests.
const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:3000';

// A fresh connection per proxied request, so the proxy never reuses one the backend closed.
const backend = {
  target: BACKEND_URL,
  agent: new http.Agent({ keepAlive: false }),
  configure(proxy) {
    // Vite prints the raw error; add what it means and where to look.
    proxy.on('error', (err, req) => {
      const reason =
        err.code === 'ECONNREFUSED'
          ? `nothing is listening at ${BACKEND_URL}. Is the backend running?`
          : 'the backend closed the connection before replying. If the backend terminal shows ' +
            '"Backend stopped" or a new process number, it crashed or restarted; the reason is printed there.';
      console.warn(`[proxy] ${req.method} ${req.url} failed (${err.code ?? err.message}): ${reason}`);
    });
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': backend,
      '/health': backend,
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
    css: false,
  },
});
