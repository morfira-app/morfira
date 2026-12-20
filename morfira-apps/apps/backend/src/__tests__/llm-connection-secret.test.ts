import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createLlmConnectionSchema, updateLlmConnectionSchema } =
  await import('@morfira/zod-schemas');
const { resolveSecret } = await import('../services/secrets/index.js');

/**
 * The key of an LLM connection must **never** end up in `secret_ref` as plain text (ADR 0065,
 * coding rule 15e).
 *
 * This is not a theoretical case: on 2026-08-10 a real OpenRouter key was entered into the
 * “Schlüssel-Referenz” (key reference) field in PROD. It was stored as a reference, which means
 * unencrypted in the database, and looked up at call time as the **name of an environment variable**.
 * Result: a plain-text secret in the DB **and** a 401 whose cause is not visible from the error text.
 * A field into which the wrong thing can plausibly be entered has to reject the wrong thing.
 */
beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('secretRef akzeptiert nur Referenzen', () => {
  const base = {
    name: 'OpenRouter',
    slug: 'openrouter',
    provider: 'openai-compatible',
    config: { baseUrl: 'https://openrouter.ai/api/v1' },
  };

  it('weist einen echten API-Schlüssel als secretRef ab', () => {
    const result = createLlmConnectionSchema.safeParse({
      ...base,
      secretRef: 'sk-or-v1-PLATZHALTER-KEIN-ECHTER-SCHLUESSEL',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('nicht das Geheimnis selbst');
  });

  it('akzeptiert env:- und db:-Referenzen', () => {
    expect(createLlmConnectionSchema.safeParse({ ...base, secretRef: 'db:or_key' }).success).toBe(
      true
    );
    expect(createLlmConnectionSchema.safeParse({ ...base, secretRef: 'env:OR_KEY' }).success).toBe(
      true
    );
  });

  it('nimmt den Schlüssel stattdessen über das eigene Feld entgegen', () => {
    // The path the UI offers: plain text in, the server stores it encrypted.
    const parsed = createLlmConnectionSchema.safeParse({ ...base, apiKey: 'sk-or-v1-geheim' });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.apiKey).toBe('sk-or-v1-geheim');
    expect(parsed.data?.secretRef).toBeUndefined();
  });

  it('gilt genauso beim Bearbeiten', () => {
    expect(updateLlmConnectionSchema.safeParse({ secretRef: 'sk-or-v1-xyz' }).success).toBe(false);
    expect(updateLlmConnectionSchema.safeParse({ apiKey: 'sk-or-v1-xyz' }).success).toBe(true);
  });
});

describe('warum der falsche Eintrag zum 401 führte', () => {
  it('sucht einen präfixlosen Wert als Umgebungsvariable — und sagt jetzt, dass er es nicht darf', async () => {
    // `parseSecretRef` treats everything without a known prefix as an env reference (backward compatible
    // with the old `secret_env_key`). A key given as the value thus becomes a variable name. Previously,
    // no Authorization header was sent, silently (the remote end answered 401). Since ADR 0164 only a
    // released variable is readable: the error arrives here, loudly, and **without** repeating the
    // pasted value, which is the key itself.
    const eingefuegt = 'sk-or-v1-nicht-als-variable-vorhanden';
    const fehler = await resolveSecret(eingefuegt).catch((e: unknown) => e as Error);
    expect(fehler).toBeInstanceOf(Error);
    expect((fehler as Error).message).toMatch(/not released/);
    expect((fehler as Error).message).not.toContain(eingefuegt);
    expect(queryMock).not.toHaveBeenCalled(); // env provider, no DB access
  });
});
