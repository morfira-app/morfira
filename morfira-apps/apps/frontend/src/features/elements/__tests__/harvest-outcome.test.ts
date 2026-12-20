// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { feedbackBecameProposal, harvestedAsProposal } from '../harvest-outcome';

// “Merk dir das” (remember that) on an existing title creates a change proposal since Core ADR-057,
// not a draft — the message “Als Entwurf im Eingang” (as draft in the inbox) sent the person to the wrong place.
describe('harvestedAsProposal', () => {
  it('erkennt den Vorschlag unter jedem resultKey', () => {
    expect(
      harvestedAsProposal({ data: { status: 'success', vars: { ernte: { proposed_for: 'n-1' } } } })
    ).toBe(true);
    expect(harvestedAsProposal({ data: { vars: { egal: { proposed_for: 'n-1' } } } })).toBe(true);
  });

  it('ein Entwurf bleibt ein Entwurf', () => {
    expect(harvestedAsProposal({ data: { vars: { ernte: { id: 'n-2', status: 'draft' } } } })).toBe(
      false
    );
  });

  it('eine Antwort ohne Ergebnis gilt als Entwurf — die bisherige Meldung', () => {
    expect(harvestedAsProposal(null)).toBe(false);
    expect(harvestedAsProposal({ data: {} })).toBe(false);
    expect(harvestedAsProposal({ data: { vars: { x: null, y: 'text' } } })).toBe(false);
  });
});

describe('Antwort eines http_request (`{ status, ok, body }`)', () => {
  it('findet den Vorschlag auch im body — so legt der Schritt Cores Antwort ab', () => {
    // Until M2 only the top level was read: In the real run “Merk dir das” therefore reported
    // “Als Entwurf im Eingang” for a proposal as well.
    const ernte = { status: 201, ok: true, body: { proposed_for: 'n-1', proposal: {} } };
    expect(harvestedAsProposal({ data: { vars: { ernte } } })).toBe(true);
    expect(
      harvestedAsProposal({ data: { vars: { ernte: { status: 201, body: { id: 'd' } } } } })
    ).toBe(false);
  });
});

describe('feedbackBecameProposal — Rückmeldung zu einer Antwort (M2)', () => {
  it('erkennt den angelegten Vorschlag', () => {
    const rueckmeldung = { status: 201, ok: true, body: { id: 'f1', proposal: { id: 'p1' } } };
    expect(feedbackBecameProposal({ data: { vars: { rueckmeldung } } })).toBe(true);
  });

  it('ohne Korrektur bleibt es eine Rückmeldung', () => {
    const rueckmeldung = { status: 201, ok: true, body: { id: 'f1', proposal: null } };
    expect(feedbackBecameProposal({ data: { vars: { rueckmeldung } } })).toBe(false);
    expect(feedbackBecameProposal(null)).toBe(false);
  });
});
