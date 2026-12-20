import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeElementAction } from '../features/elements/element-action.js';

const navigate = vi.fn();
const ctx = {
  resolve: (s: string) => s.replace('${row.record_key}', 'film-42'),
  bus: { emit: vi.fn() },
} as never;

/**
 * ADR 0132/0136 — the case from the operations instance. A row button “Details” was supposed to open a dialog
 * via `openIfParam: "film"` and was configured as `{ type: 'navigate', url: '?film=${row.record_key}' }`.
 * It could be pressed **without anything happening**: The router accepts query values only
 * via `search`; a `to` with `?` is not a path to it.
 *
 * The first attempt set them via `search` — and the router **JSON-encoded** them: `film=%2242%22`.
 * The data source then filtered on the string `"42"` with quotation marks and found nothing.
 * That is why it now goes via the path, with a raw query.
 */
describe('Eine Adresse aus lauter Parametern meint die aktuelle Seite', () => {
  beforeEach(() => {
    navigate.mockReset();
    window.history.replaceState({}, '', '/test/filme');
  });

  const laufen = (url: string) =>
    executeElementAction({ type: 'navigate', url }, { ctx, navigate });

  it('setzt den Parameter roh in die Adresse — der echte Fall', async () => {
    await laufen('?film=${row.record_key}');
    expect(navigate.mock.calls[0]?.[0].to).toBe('/test/filme?film=film-42');
  });

  it('kodiert keinen JSON-String hinein', async () => {
    // `%2242%22` was the bug: The data source filtered on "42" with quotation marks.
    await laufen('?film=42');
    expect(navigate.mock.calls[0]?.[0].to).not.toContain('%22');
    expect(navigate.mock.calls[0]?.[0].to).toBe('/test/filme?film=42');
  });

  it('behält vorhandene Parameter der Seite', async () => {
    window.history.replaceState({}, '', '/test/filme?suche=monster&seite=2');
    await laufen('?film=abc');
    const to = String(navigate.mock.calls[0]?.[0].to);
    expect(to).toContain('suche=monster');
    expect(to).toContain('seite=2');
    expect(to).toContain('film=abc');
  });

  it('überschreibt einen vorhandenen Wert desselben Parameters', async () => {
    window.history.replaceState({}, '', '/test/filme?film=alt');
    await laufen('?film=neu');
    expect(navigate.mock.calls[0]?.[0].to).toBe('/test/filme?film=neu');
  });

  it('springt dabei nicht nach oben', async () => {
    // Only one dialog opens; the page stays where it is.
    await laufen('?film=abc');
    expect(navigate.mock.calls[0]?.[0].resetScroll).toBe(false);
  });

  it('trägt mehrere Parameter auf einmal', async () => {
    await laufen('?film=abc&modus=lesen');
    const to = String(navigate.mock.calls[0]?.[0].to);
    expect(to).toContain('film=abc');
    expect(to).toContain('modus=lesen');
  });

  it('lässt einen echten Pfad unverändert', async () => {
    await laufen('/apps/test/filme');
    expect(navigate.mock.calls[0]?.[0]).toEqual({ to: '/apps/test/filme' });
  });

  it('lässt einen Pfad mit Query unverändert', async () => {
    // Whoever gives the whole path means a different page — then their specification applies.
    await laufen('/apps/test/andere?x=1');
    expect(navigate.mock.calls[0]?.[0]).toEqual({ to: '/apps/test/andere?x=1' });
  });

  it('kodiert Sonderzeichen im Wert korrekt', async () => {
    await laufen('?titel=Fast %26 Furious');
    const to = String(navigate.mock.calls[0]?.[0].to);
    expect(new URLSearchParams(to.split('?')[1]).get('titel')).toBe('Fast & Furious');
  });

  it('ein leerer Wert nimmt den Parameter heraus (ADR 0225)', async () => {
    // `successUrl: "?version="` after restoring closes the comparison dialog.
    window.history.replaceState({}, '', '/test/notizen?note_id=n1&version=3');
    await laufen('?version=');
    expect(navigate.mock.calls[0]?.[0].to).toBe('/test/notizen?note_id=n1');
  });
});
