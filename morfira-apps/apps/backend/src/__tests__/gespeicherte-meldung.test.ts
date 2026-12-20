import { describe, it, expect } from 'vitest';
import { AppError } from '../middleware/error-handler.js';
import { SchrittFehler, ohneGegenstelle, schrittFehlerInfo } from '../services/schritt-fehler.js';

/**
 * ADR 0591 (AP4e): a run stores its error as English text plus `error_info`. An `AppError` with a key
 * leaves its key and values there (`art: 'meldung'`), so the run's page shows the message in the reader's
 * language later — not in whatever language was current when the run failed.
 */
describe('Stored error of a run', () => {
  it('an AppError with a key yields its key and its plain values', () => {
    const err = new AppError(403, 'FORBIDDEN', 'Account not found').withMessageKey(
      'serverErrors.adminKonten.accountNotFound',
      { name: 'anna', anzahl: 2 }
    );
    expect(schrittFehlerInfo(err)).toEqual({
      art: 'meldung',
      teile: { name: 'anna', anzahl: 2 },
      schluessel: 'serverErrors.adminKonten.accountNotFound',
    });
  });

  it('finds the key in the cause, too — a step that passes on a failed run', () => {
    const inner = new AppError(400, 'BAD_REQUEST', 'x').withMessageKey('serverErrors.a.b');
    const outer = Object.assign(new Error('step failed'), { cause: inner });
    expect(schrittFehlerInfo(outer)?.schluessel).toBe('serverErrors.a.b');
  });

  it('structured parts of a step error win over a key', () => {
    const info = { art: 'connector_status', teile: { status: 500 } };
    const err = Object.assign(new SchrittFehler(502, 'CONNECTOR_ERROR', 'x', info), {
      messageKey: 'serverErrors.a.b',
    });
    expect(schrittFehlerInfo(err)).toEqual(info);
  });

  it('without key and parts there is nothing to store, as before', () => {
    expect(schrittFehlerInfo(new AppError(500, 'INTERNAL_ERROR', 'boom'))).toBeUndefined();
    expect(schrittFehlerInfo(new Error('plain'))).toBeUndefined();
  });

  it('the key survives the view for non-admins', () => {
    expect(
      ohneGegenstelle({ art: 'meldung', teile: {}, schluessel: 'serverErrors.a.b' }).schluessel
    ).toBe('serverErrors.a.b');
  });
});
