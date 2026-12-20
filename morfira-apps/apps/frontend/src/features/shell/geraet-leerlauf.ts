import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api-client.js';
import { leaveWithoutWarning } from '../../lib/use-warn-before-unload.js';
import { useAuthStore } from '../../stores/auth-store.js';

/**
 * After ten minutes without operation back to the person selection (ADR 0328, decision 2026-10-25):
 * whoever leaves the tablet lying on the construction site does not leave their session open. The
 * server additionally limits the PIN session to twelve hours — only the browser measures the silence.
 */
export const GERAET_LEERLAUF_MS = 10 * 60 * 1000;

/**
 * Has the silence since `letzteBedienung` (last operation) expired? Pure, so the limit can be
 * checked without a clock. The limit defaults to the one of the shared device.
 */
export function leerlaufAbgelaufen(
  letzteBedienung: number,
  jetzt: number,
  fristMs: number = GERAET_LEERLAUF_MS
): boolean {
  return jetzt - letzteBedienung >= fristMs;
}

const BEDIENUNG = ['pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

/**
 * Where the tabs of one browser tell each other when someone last operated Morfira (ADR 0616). They
 * share one token: without this, a forgotten tab in the background would sign out the tab the person
 * is working in. Only a point in time — nothing about what was done.
 */
export const AKTIVITAET_SCHLUESSEL = 'morfira-last-activity';
/** How often a tab writes its activity at most — every keystroke would be a storage write. */
const SCHREIB_ABSTAND_MS = 5_000;

function gemeinsameAktivitaet(): number {
  try {
    const n = Number(window.localStorage.getItem(AKTIVITAET_SCHLUESSEL));
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0; // storage blocked: this tab then measures alone
  }
}

function meldeAktivitaet(jetzt: number): void {
  try {
    window.localStorage.setItem(AKTIVITAET_SCHLUESSEL, String(jetzt));
  } catch {
    // storage blocked or full — the tab keeps measuring for itself
  }
}

/**
 * Calls `onAblauf` (on expiry) once the silence has lasted `fristMs` — checked every 15 seconds and
 * immediately when the device comes back from sleep (then no timers ran). `null` switches it off.
 * Operation in ANY tab of this browser counts.
 */
export function useLeerlauf(fristMs: number | null, onAblauf: () => void): void {
  const letzte = useRef(Date.now());
  const ablauf = useRef(onAblauf);
  ablauf.current = onAblauf;

  useEffect(() => {
    if (fristMs === null) return;
    let geschrieben = 0;
    let abgelaufen = false;
    const bedient = () => {
      const jetzt = Date.now();
      letzte.current = jetzt;
      if (jetzt - geschrieben >= SCHREIB_ABSTAND_MS) {
        geschrieben = jetzt;
        meldeAktivitaet(jetzt);
      }
    };
    // Mounting counts as operation: someone has just signed in or opened this page.
    bedient();
    const pruefe = () => {
      if (abgelaufen) return;
      const zuletzt = Math.max(letzte.current, gemeinsameAktivitaet());
      if (leerlaufAbgelaufen(zuletzt, Date.now(), fristMs)) {
        abgelaufen = true;
        ablauf.current();
      }
    };
    const sichtbar = () => {
      if (document.visibilityState === 'visible') pruefe();
    };
    for (const e of BEDIENUNG) window.addEventListener(e, bedient, { passive: true });
    document.addEventListener('visibilitychange', sichtbar);
    const takt = window.setInterval(pruefe, 15_000);
    return () => {
      for (const e of BEDIENUNG) window.removeEventListener(e, bedient);
      document.removeEventListener('visibilitychange', sichtbar);
      window.clearInterval(takt);
    };
  }, [fristMs]);
}

/** The limit of the shared device — as before (ADR 0328). */
export function useGeraetLeerlauf(aktiv: boolean, onAblauf: () => void): void {
  useLeerlauf(aktiv ? GERAET_LEERLAUF_MS : null, onAblauf);
}

/**
 * Which limit applies to this session (ADR 0616): on a shared device its ten minutes, otherwise the
 * limit of the instance (`idleMinutes` from `/api/branding`; `0` = never). `null` = none — also while
 * the setting has not arrived yet.
 */
export function leerlaufFristMs(amGeraet: boolean, idleMinutes: number | undefined): number | null {
  if (amGeraet) return GERAET_LEERLAUF_MS;
  if (!idleMinutes || idleMinutes <= 0) return null;
  return idleMinutes * 60_000;
}

/**
 * Signs the session out after silence — for everyone, not only on the shared device (ADR 0616,
 * README limitation “no sign-out on inactivity”). Mounted in both shells (app and editor): the
 * editor's routes lie outside the app shell.
 *
 * Before signing out, the browser's "leave this page?" question is switched off: on an unattended
 * screen it would keep the page — and what it shows — standing, with the token already revoked.
 * Drafts are still written (editor: ADR 0611; notebook: its own handler).
 */
export function useSitzungsLeerlauf(): void {
  const amGeraet = useAuthStore((s) => !!s.user?.dev);
  const logout = useAuthStore((s) => s.logout);
  const { data: idleMinutes } = useQuery({
    queryKey: ['branding'],
    queryFn: () => api.get<{ data: { idleMinutes?: number } }>('/api/branding'),
    select: (r) => r.data.idleMinutes,
    staleTime: 60_000,
  });
  useLeerlauf(leerlaufFristMs(amGeraet, idleMinutes), () => {
    leaveWithoutWarning();
    void logout({ grund: 'leerlauf' });
  });
}
