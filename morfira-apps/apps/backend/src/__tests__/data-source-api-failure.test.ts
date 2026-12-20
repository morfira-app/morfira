import { describe, it, expect } from 'vitest';
import { readApiFailure } from '../services/data-sources/sources/api-failure.js';
import { describeDataSourceError } from '../services/data-sources/error-report.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Guard for ADR 0112: a rejected response is not a data row.
 *
 * The bug this file pins down was not theoretical: the `api` source read the response
 * without `res.ok` and passed it on to `toRows`. A `401` thus appeared as a result row.
 */
describe('readApiFailure — wann ist eine Antwort ein Fehler?', () => {
  it('2xx mit JSON-Objekt ist kein Fehler', () => {
    expect(readApiFailure({ status: 200, ok: true, body: { results: [] } })).toBeNull();
  });

  it('HTTP-Fehler nimmt die Meldung der Gegenstelle mit', () => {
    expect(
      readApiFailure({ status: 401, ok: false, body: { status_message: 'Invalid API key' } })
    ).toBe('HTTP 401: Invalid API key');
  });

  it('HTTP-Fehler ohne erkennbare Meldung nennt wenigstens den Status', () => {
    expect(readApiFailure({ status: 429, ok: false, body: null })).toBe('HTTP 429');
  });

  it('erkennt die Meldung auch unter abweichenden Feldnamen', () => {
    expect(readApiFailure({ status: 404, ok: false, body: { detail: 'Not found' } })).toBe(
      'HTTP 404: Not found'
    );
  });

  it('eine Antwort, die kein JSON war, ist ein Fehler — nicht „keine Zeilen"', () => {
    const meldung = readApiFailure({ status: 200, ok: true, body: '<!doctype html><html>…' });
    expect(meldung).toContain('kein JSON');
  });

  it('errorPath erkennt die stille Absage mit Status 200 (OMDb)', () => {
    const body = { Response: 'False', Error: 'Movie not found!' };
    expect(readApiFailure({ status: 200, ok: true, body, errorPath: 'Error' })).toBe(
      'Movie not found!'
    );
  });

  it('errorPath schlägt bei einer erfolgreichen Antwort nicht an', () => {
    const body = { Response: 'True', Search: [{ Title: 'Matrix' }] };
    expect(readApiFailure({ status: 200, ok: true, body, errorPath: 'Error' })).toBeNull();
  });

  it('ohne errorPath bleibt die stille Absage unerkannt — das ist der Grund für das Feld', () => {
    const body = { Response: 'False', Error: 'Movie not found!' };
    expect(readApiFailure({ status: 200, ok: true, body })).toBeNull();
  });
});

describe('describeDataSourceError — wer erfährt was?', () => {
  it('der Klartext der Gegenstelle geht nur an Admins', () => {
    const err = new AppError(502, 'DATA_SOURCE_ERROR', 'HTTP 401: Invalid API key');
    expect(describeDataSourceError(err, true)).toEqual({
      kind: 'failed',
      detail: 'HTTP 401: Invalid API key',
    });
    expect(describeDataSourceError(err, false)).toEqual({ kind: 'failed' });
  });

  it('eine Zeitüberschreitung ist eine eigene Art — die Abhilfe ist eine andere', () => {
    const err = new Error('The operation was aborted due to timeout');
    err.name = 'TimeoutError';
    expect(describeDataSourceError(err, false)).toEqual({ kind: 'timeout' });
  });

  it('ein abgebrochener Abruf zählt wie eine Zeitüberschreitung', () => {
    const err = new Error('aborted');
    err.name = 'AbortError';
    expect(describeDataSourceError(err, false).kind).toBe('timeout');
  });

  it('was kein Error ist, wird trotzdem gemeldet', () => {
    expect(describeDataSourceError('kaputt', true)).toEqual({ kind: 'failed', detail: 'kaputt' });
  });
});
