import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { router } from './router.js';
import { ConfirmProvider } from './features/shared/ConfirmProvider.js';
import { installChunkReloadGuard } from './lib/chunk-reload-guard.js';
import { installGlobalErrorTrace } from './lib/error-trace.js';
import { registriereServiceWorker } from './lib/service-worker.js';
import { installCodeMirrorCsp } from './lib/codemirror-csp.js';
import { installResourceLinkGuard } from './lib/resource-links.js';
import AppErrorBoundary from './features/shared/AppErrorBoundary.js';
import { onSessionEnd } from './stores/auth-store.js';
import './lib/i18n.js';
import './index.css';

// Before the first render: after an upgrade the chunks are named differently, and a tab that is still open
// asks for files that no longer exist. The guard then reloads once instead of leaving the user
// facing a page that no longer opens for no reason.
installChunkReloadGuard();

// **After it**, not before: the chunk guard handles its own case itself (it reloads); everything
// else is an application error and belongs in the trace (ADR 0141).
installGlobalErrorTrace();

// Before the first editor: otherwise CodeMirror attaches its styles as `<style>`, and the CSP of the
// shipped build blocks that — the editor would stand there unstyled (see `lib/codemirror-csp.ts`).
installCodeMirrorCsp();

// Load links to stored files with login — retained ones are not available without it (ADR 0320).
installResourceLinkGuard();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

// On session end discard the query cache (ADR 0171): it kept the predecessor's data fresh for
// `staleTime` — whoever logged in on the same device afterwards saw it without a new request.
onSessionEnd(() => queryClient.clear());

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root element not found');

// Installable on the phone (ADR 0160). The service worker is the condition for this in
// Chromium — it only passes through and stores nothing (see `public/sw.js`). It is registered
// **after** loading: a failed attempt must not hold up the application, and over
// `http://` (development without TLS) it does not exist anyway.
// The result is remembered (`lib/service-worker.ts`, ADR 0585): an error is often a certificate
// warning that was clicked away, and the page “Dieses Gerät einrichten” says so instead of swallowing it.
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    void registriereServiceWorker();
  });
}

createRoot(rootEl).render(
  <StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ConfirmProvider>
          <RouterProvider router={router} />
        </ConfirmProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  </StrictMode>
);
