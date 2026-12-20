import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { useNotificationsStore } = await import('../features/notifications/notifications-store.js');
const { RunProgressToasts } = await import('../features/notifications/RunProgressToasts.js');
const { stehtFest, nachruecken } = await import('../features/notifications/toast-ton.js');

/**
 * Page “Bücher” (books) (2026-10-30): The red message “Buch nicht gefunden” (book not found) stayed — correctly —,
 * but sat at the bottom right across the full width above the “Buch speichern” (save book) button and swallowed the click.
 * Standing messages report their height; the shell keeps that much room free below the page.
 */
describe('Eine stehende Meldung hält Abstand', () => {
  afterEach(() => {
    useNotificationsStore.setState({ runs: {} });
    vi.restoreAllMocks();
  });

  it('stehen bleiben Fehler und Warnungen — nicht laufende und gelungene Läufe', () => {
    const lauf = { runId: 1, stepIndex: 0 };
    expect(stehtFest({ ...lauf, status: 'error' })).toBe(true);
    expect(
      stehtFest({
        ...lauf,
        status: 'success',
        notice: { level: 'error', title: 'Buch nicht gefunden' },
      })
    ).toBe(true);
    expect(
      stehtFest({ ...lauf, status: 'success', notice: { level: 'warning', title: 'x' } })
    ).toBe(true);
    expect(stehtFest({ ...lauf, status: 'success' })).toBe(false);
    expect(stehtFest({ ...lauf, status: 'running' })).toBe(false);
  });

  it('meldet die Höhe des Stapels samt Abstand, solange eine Meldung steht', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      height: 80,
    } as DOMRect);
    const belegt = vi.fn();
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<RunProgressToasts onBelegt={belegt} />));
    expect(belegt).toHaveBeenLastCalledWith(0);

    act(() =>
      useNotificationsStore.setState({
        runs: {
          7: {
            runId: 7,
            stepIndex: 0,
            status: 'success',
            notice: { level: 'error', title: 'Buch nicht gefunden' },
          },
        },
      })
    );
    expect(belegt).toHaveBeenLastCalledWith(96);

    // Succeeded and without an error message: disappears by itself, so no room.
    act(() =>
      useNotificationsStore.setState({
        runs: { 8: { runId: 8, stepIndex: 0, status: 'success' } },
      })
    );
    expect(belegt).toHaveBeenLastCalledWith(0);
    act(() => root.unmount());
  });

  it('rückt nach, wenn man das Ende der Seite sah — sonst bleibt die Stelle', () => {
    // Page “Bücher”: fit exactly (952 px), the new room makes it 96 px longer.
    expect(nachruecken({ scrollTop: 0, clientHeight: 952, scrollHeight: 1048 }, 96)).toBe(96);
    // Long page, reading at the top: no jump.
    expect(nachruecken({ scrollTop: 0, clientHeight: 952, scrollHeight: 3000 }, 96)).toBe(0);
    // Message gone (room shrinks): nothing to do, the browser shortens it itself.
    expect(nachruecken({ scrollTop: 96, clientHeight: 952, scrollHeight: 952 }, -96)).toBe(0);
  });
});
