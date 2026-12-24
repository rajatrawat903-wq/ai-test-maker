import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Allows LAN/tunnel hosts when sharing (e.g. --host 0.0.0.0 + localtunnel).
    // The API itself stays bound to 127.0.0.1 behind this proxy — never expose 8787 directly.
    allowedHosts: true,
    proxy: { '/api': 'http://127.0.0.1:8787', '/uploads': 'http://127.0.0.1:8787' },
  },
});
