import { useEffect, useState } from 'react';

import { api } from '../../lib/api-client.js';
import { useAuthStore } from '../../stores/auth-store.js';

export interface PresenceViewer {
  username: string;
  since: number;
  lastSeen: number;
}

const HEARTBEAT_MS = 15_000;

/**
 * Live presence (collaboration option 1): reports the user on the open object every 15 s (heartbeat
 * → current viewer list), returns the **other** viewers and leaves the object on
 * unmount. Best effort — network errors are swallowed (presence is never critical); without a heartbeat
 * the entry expires server-side after the TTL.
 */
export function useCollabPresence(type: 'page' | 'action', id: number | null): PresenceViewer[] {
  const [viewers, setViewers] = useState<PresenceViewer[]>([]);
  const me = useAuthStore((s) => s.user?.username);

  useEffect(() => {
    if (id === null) return;
    let active = true;

    const beat = async (): Promise<void> => {
      try {
        const res = await api.post<{ data: PresenceViewer[] }>(
          `/api/admin/presence/${type}/${id}`,
          {}
        );
        if (active) setViewers(res.data.filter((v) => v.username !== me));
      } catch {
        /* presence is best-effort */
      }
    };

    void beat();
    const interval = setInterval(() => void beat(), HEARTBEAT_MS);
    return () => {
      active = false;
      clearInterval(interval);
      void api.delete(`/api/admin/presence/${type}/${id}`).catch(() => undefined);
    };
  }, [type, id, me]);

  return viewers;
}
