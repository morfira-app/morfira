import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { assertUnique } = await import('../services/records/record-store.js');
const { RecordValidationError } = await import('../services/records/record-schema.js');

/**
 * The pre-check for uniqueness threw an error **without**
 * a field finding — the UI had nothing to translate and showed “nr: '7' must be unique”.
 * It now returns the same finding as the database (`toRecordError`, code `unique`).
 */
describe('assertUnique liefert einen übersetzbaren Befund', () => {
  it('Feld und Code `unique`, wie die Datenbank-Bedingung', async () => {
    const fields = [{ name: 'nr', type: 'number', unique: true }];
    const client = {
      query: vi
        .fn()
        .mockResolvedValueOnce({
          rows: [{ db_schema: 'kino', collection: 'filme', fields, key_field: null }],
        })
        .mockResolvedValueOnce({ rows: [{ record_key: 'a' }], rowCount: 1 }),
    };
    const err = await assertUnique(
      client as never,
      1,
      'filme',
      { fields } as never,
      { nr: 7 },
      undefined
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RecordValidationError);
    expect((err as InstanceType<typeof RecordValidationError>).issues).toEqual([
      { field: 'nr', code: 'unique', message: 'nr: must be unique' },
    ]);
  });
});
