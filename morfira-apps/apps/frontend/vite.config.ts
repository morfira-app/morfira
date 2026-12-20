import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'path';
import { thirdPartyLicenses } from './third-party-licenses';

export default defineConfig({
  plugins: [react(), tailwindcss(), thirdPartyLicenses()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    // host: true → bind to all interfaces so that the dev server is reachable on the LAN
    // (test access from other devices). /api is still proxied server-side to the backend.
    host: true,
    // Proxy target overridable so that a second instance (demo environment of the explainer videos)
    // can run next to the dev server without occupying its ports.
    proxy: {
      '/api': process.env['MORFIRA_API_PROXY'] ?? 'http://localhost:3001',
    },
  },
});
