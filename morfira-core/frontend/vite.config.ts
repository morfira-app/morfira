import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { thirdPartyLicenses } from './third-party-licenses'

// Served under `/core/` — the same address in every operating mode.
//
// Before, the asset paths were absolute at the root (`/assets/…`). Behind the TLS proxy
// Morfira answers there, the script came back as a 404, and the page stayed **white** —
// unnoticed for months, because the smoke test only checked that the HTML shell arrives. The same
// applied to every API call: `/api/v1/admin/…` ended up at Apps instead of Core.
//
// A fixed prefix serves both setups with **one** image: behind the proxy
// (`https://host/core/`) as on the open port (`http://host:8091/core/`). The three places that
// need it read it from `import.meta.env.BASE_URL` — here, in the router (`basepath`) and in
// `lib/api.ts`. Only the **build** carries it; the dev server stays on `/`, so that port 5174
// keeps working unchanged. That is exactly why `src/__tests__/basispfad.test.ts` checks the **built**
// `dist/index.html`: a wrong prefix would never show up in dev.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/core/' : '/',
  plugins: [react(), tailwindcss(), thirdPartyLicenses()],
  server: {
    // LAN test access: bind to all interfaces, fixed port 5174 (Apps occupies 5173).
    // /api, /v1, /health are proxied server-side to the Core backend (:8000).

    host: true,
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': 'http://localhost:8000',
      '/v1': 'http://localhost:8000',
      '/health': 'http://localhost:8000',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test-setup.ts',
    globals: true,
  },
}))
