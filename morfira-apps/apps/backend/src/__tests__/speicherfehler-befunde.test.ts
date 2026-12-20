import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

/**
 * ADR 0266 — a rejected record comes back with its findings, not just as a sentence.
 *
 * The live case: “siehe Keepass” in a select column whose list says “siehe KeePass”. The
 * route turned the `RecordValidationError` into a 400 with the English sentence alone — field, code
 * and the allowed values stayed in the server. The table cell therefore showed only “Speichern
 * fehlgeschlagen” (save failed) and could offer nothing.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));

const ERLAUBT = ['Standard', 'ohne', 'siehe KeePass'];
const { writeRecordMock } = vi.hoisted(() => ({ writeRecordMock: vi.fn() }));
vi.mock('../services/records/record-store.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/record-store.js')>()),
  writeRecord: writeRecordMock,
}));

const { RecordValidationError, validateAndCoerce } =
  await import('../services/records/record-schema.js');
await import('../services/records/field-types/index.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

/** The real finding from the real check — not a reconstructed object. */
function befund(): InstanceType<typeof RecordValidationError> {
  try {
    validateAndCoerce(
      { fields: [{ name: 'passwort', type: 'select', options: ERLAUBT }] },
      { passwort: 'siehe Keepass' },
      { isInsert: false }
    );
  } catch (err) {
    if (err instanceof RecordValidationError) return err;
    throw err;
  }
  throw new Error('Die Prüfung hätte ablehnen müssen');
}

describe('POST /api/apps/:appId/records/:collection — abgelehnter Wert', () => {
  it('die Prüfung nennt die erlaubten Werte der Auswahlliste', () => {
    expect(befund().issues).toEqual([
      {
        field: 'passwort',
        code: 'not_an_option',
        message: "passwort: 'siehe Keepass' is not an allowed option",
        allowed: ERLAUBT,
      },
    ]);
  });

  it('die Antwort trägt Feld, Code und erlaubte Werte', async () => {
    writeRecordMock.mockRejectedValueOnce(befund());
    const res = await request(app)
      .post('/api/apps/1/records/ip_adressen')
      .set('Authorization', `Bearer ${token}`)
      .send({ recordKey: 'r1', data: { passwort: 'siehe Keepass' } });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.message).toBe("passwort: 'siehe Keepass' is not an allowed option");
    expect(res.body.details).toEqual({
      record: {
        issues: [
          {
            field: 'passwort',
            code: 'not_an_option',
            message: "passwort: 'siehe Keepass' is not an allowed option",
            allowed: ERLAUBT,
          },
        ],
      },
    });
  });
});
