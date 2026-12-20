import { useEffect } from 'react';
import { useNotificationsStore } from './notifications-store.js';

/**
 * Mounts the single, browser-wide SSE connection (via the notifications store's leader election)
 * for the lifetime of the component that calls it. Intended to be used once, in the AppShell.
 */
export function useNotificationsConnection(): void {
  const start = useNotificationsStore((s) => s.start);
  const stop = useNotificationsStore((s) => s.stop);
  useEffect(() => {
    start();
    return () => stop();
  }, [start, stop]);
}
