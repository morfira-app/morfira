import { describe, it, expect, vi } from 'vitest';
import { TABELLEN_BUILTINS } from '@morfira/builder-shared';
import {
  listBuiltinTableActions,
  type BuiltinActionSlot,
} from '../features/elements/table/builtin-actions.js';

vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
await import('../features/elements/table/builtin-actions-record.js');

const SLOTS: BuiltinActionSlot[] = ['row', 'header', 'cell-save', 'add-row', 'row-reorder'];

/**
 * BA19: the server rejects table actions against `TABELLEN_BUILTINS` (builder-shared). The browser
 * registers the actions themselves — both must name the same keys at the same places, otherwise
 * the server rejects a working action or lets through one the table never shows.
 */
describe('Die Standard-Aktionen der Tabelle und die geteilte Liste stimmen überein', () => {
  it('jede registrierte Aktion steht mit denselben Stellen in TABELLEN_BUILTINS — und umgekehrt', () => {
    const registriert: Record<string, BuiltinActionSlot[]> = {};
    for (const slot of SLOTS) {
      for (const action of listBuiltinTableActions(slot)) {
        (registriert[action.key] ??= []).push(slot);
      }
    }
    const geteilt = Object.fromEntries(
      Object.entries(TABELLEN_BUILTINS).map(([key, slots]) => [
        key,
        SLOTS.filter((s) => slots.includes(s)),
      ])
    );
    expect(registriert).toEqual(geteilt);
  });
});
