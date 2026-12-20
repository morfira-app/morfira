import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { resolveJsonTokens } = await import('../services/actions/steps-io.js');

// bodyJson (F11): token values in a JSON body are resolved AND safely serialized, so that
// quotation marks/line breaks in the value do not break the body (basis for prompt templates and the like).
const ctx = {
  params: { body: 'Zeile1\n"zitiert" & <tag>', scope: 'api', empty: '' },
  page: { elements: {} },
} as unknown as Parameters<typeof resolveJsonTokens>[1];

describe('resolveJsonTokens (bodyJson)', () => {
  it('resolves string leaves and leaves numbers/booleans/null untouched', () => {
    const out = resolveJsonTokens(
      { body: '${params.body}', active: true, warn: 80, note: null },
      ctx,
      false
    ) as Record<string, unknown>;
    expect(out['body']).toBe('Zeile1\n"zitiert" & <tag>');
    expect(out['active']).toBe(true);
    expect(out['warn']).toBe(80);
    expect(out['note']).toBeNull();
  });

  it('resolves dynamic keys (inline-edit patch pattern `{"${params.field}": …}`)', () => {
    const c = {
      params: { field: 'body', value: 'neu\n"x"' },
      page: { elements: {} },
    } as unknown as Parameters<typeof resolveJsonTokens>[1];
    const out = resolveJsonTokens({ '${params.field}': '${params.value}' }, c, false) as Record<
      string,
      unknown
    >;
    expect(out['body']).toBe('neu\n"x"');
    expect(JSON.parse(JSON.stringify(out)).body).toBe('neu\n"x"');
  });

  it('{$fromJson} parses a resolved token string into a nested object/array', () => {
    const c = {
      params: { config: '{"path":"/data","depth":3}', tags: '["a","b"]', empty: '' },
      page: { elements: {} },
    } as unknown as Parameters<typeof resolveJsonTokens>[1];
    const out = resolveJsonTokens(
      {
        name: 'x',
        config: { $fromJson: '${params.config}' },
        tags: { $fromJson: '${params.tags}' },
      },
      c,
      false
    ) as Record<string, unknown>;
    expect(out['config']).toEqual({ path: '/data', depth: 3 });
    expect(out['tags']).toEqual(['a', 'b']);
    // empty $fromJson ⇒ undefined ⇒ key is dropped by JSON.stringify
    const empty = resolveJsonTokens({ secret: { $fromJson: '${params.empty}' } }, c, false);
    expect(JSON.stringify(empty)).toBe('{}');
  });

  it('recurses into arrays and nested objects', () => {
    const out = resolveJsonTokens(
      { scopes: ['${params.scope}'], meta: { k: '${params.scope}' } },
      ctx,
      false
    ) as Record<string, unknown>;
    expect(out['scopes']).toEqual(['api']);
    expect((out['meta'] as Record<string, unknown>)['k']).toBe('api');
  });

  it('JSON.stringify of the result is valid + round-trips the special chars', () => {
    const out = resolveJsonTokens({ body: '${params.body}' }, ctx, false);
    const json = JSON.stringify(out);
    // the dangerous raw string would break a hand-built body — here it is escaped cleanly
    expect(JSON.parse(json).body).toBe('Zeile1\n"zitiert" & <tag>');
  });
});

// A form does not send an empty `json` field along at all (`RecordFormElement`:
// `if (txt === '') continue`). The token resolution then finds no value and leaves the
// placeholder **standing** — that is intended (rule 15i: a half-filled address fetches nothing).
// For `$fromJson`, however, a placeholder left standing is not JSON but the same as
// “not specified”. Without this distinction `"${params.collections}"` traveled as **text**, and
// Core answered `422 … should be a valid list` — for every optional JSON field that stayed empty.
// Found when creating a setup through the Core console (2026-09-21).
describe('resolveJsonTokens: $fromJson mit fehlendem Wert', () => {
  const leer = {
    params: { gefuellt: '[{"collection":"wissen"}]' },
    page: { elements: {} },
  } as unknown as Parameters<typeof resolveJsonTokens>[1];

  it('lässt den Schlüssel entfallen, wenn der Token unaufgelöst bleibt', () => {
    const out = resolveJsonTokens(
      { collections: { $fromJson: '${params.fehlt}' } },
      leer,
      false
    ) as Record<string, unknown>;
    expect(out['collections']).toBeUndefined();
    expect(JSON.stringify(out)).toBe('{}');
  });

  it('setzt einen vorhandenen Wert weiterhin als Struktur ein', () => {
    const out = resolveJsonTokens(
      { collections: { $fromJson: '${params.gefuellt}' } },
      leer,
      false
    ) as Record<string, unknown>;
    expect(out['collections']).toEqual([{ collection: 'wissen' }]);
  });

  it('lässt auch einen Token mitten im Text nicht als JSON durchgehen', () => {
    const out = resolveJsonTokens(
      { config: { $fromJson: 'Rest ${params.fehlt} Rest' } },
      leer,
      false
    ) as Record<string, unknown>;
    expect(out['config']).toBeUndefined();
  });
});

describe('resolveJsonTokens: $ifSet — ein Textwert nur, wenn er gesetzt ist (ADR 0553)', () => {
  const ctx = {
    params: { schluessel: 'sk-abc', ziffern: '12345', wort: 'null', leer: '', raum: '  ' },
    page: { elements: {} },
  } as unknown as Parameters<typeof resolveJsonTokens>[1];
  const lauf = (vorlage: string): Record<string, unknown> =>
    resolveJsonTokens({ name: 'm', api_key: { $ifSet: vorlage } }, ctx, false) as Record<
      string,
      unknown
    >;

  it('ein gesetzter Wert geht als Zeichenkette mit', () => {
    expect(lauf('${params.schluessel}')).toEqual({ name: 'm', api_key: 'sk-abc' });
  });

  it('ein fehlender Wert lässt den Schlüssel entfallen — nicht den Platzhaltertext reisen', () => {
    // The case from the acceptance check 2026-11-29: the form does not send an empty `password` field along,
    // and as an ordinary leaf `${params.api_key}` then stood as the key in Core.
    const out = lauf('${params.fehlt}');
    expect('api_key' in out && out['api_key'] !== undefined).toBe(false);
    expect(JSON.stringify(out)).toBe('{"name":"m"}');
    // For comparison: as an ordinary leaf the placeholder stays standing (rule 15i).
    expect(resolveJsonTokens({ api_key: '${params.fehlt}' }, ctx, false)).toEqual({
      api_key: '${params.fehlt}',
    });
  });

  it('leer und nur Leerraum gelten als nicht gesetzt', () => {
    expect(JSON.stringify(lauf('${params.leer}'))).toBe('{"name":"m"}');
    expect(JSON.stringify(lauf('${params.raum}'))).toBe('{"name":"m"}');
  });

  it('der Wert bleibt Text — anders als bei $fromJson wird er nie als JSON gelesen', () => {
    expect(lauf('${params.ziffern}')['api_key']).toBe('12345');
    expect(lauf('${params.wort}')['api_key']).toBe('null');
    // $fromJson turned that into a number or null — a key would be falsified or deleted.
    expect(resolveJsonTokens({ $fromJson: '${params.ziffern}' }, ctx, false)).toBe(12345);
    expect(resolveJsonTokens({ $fromJson: '${params.wort}' }, ctx, false)).toBeNull();
  });

  it('ein halb aufgelöster Text geht nicht mit', () => {
    expect(JSON.stringify(lauf('Bearer ${params.fehlt}'))).toBe('{"name":"m"}');
    expect(lauf('Bearer ${params.schluessel}')['api_key']).toBe('Bearer sk-abc');
  });

  it('nur als einziger Schlüssel ist es die Sonderform', () => {
    const out = resolveJsonTokens({ $ifSet: '${params.fehlt}', x: 1 }, ctx, false);
    expect(out).toEqual({ $ifSet: '${params.fehlt}', x: 1 });
  });
});

describe('resolveJsonTokens: ein Datensatz oder eine Liste im Platzhalter (ADR 0620)', () => {
  const mitVars = {
    params: {},
    page: { elements: {} },
    vars: {
      zeile: { name: 'Anna', notiz: '${app.APP_ID}' },
      ids: [3, 5],
      text: '{"a":1}',
    },
  } as unknown as Parameters<typeof resolveJsonTokens>[1];

  it('ein Blatt, das nur der Platzhalter ist, trägt die Struktur — vorher „[object Object]“', () => {
    const out = resolveJsonTokens(
      { kunde: '${vars.zeile}', ids: '${vars.ids}', titel: 'Für ${vars.zeile.name}' },
      mitVars,
      false
    ) as Record<string, unknown>;
    expect(out['kunde']).toEqual({ name: 'Anna', notiz: '${app.APP_ID}' });
    expect(out['ids']).toEqual([3, 5]);
    expect(out['titel']).toBe('Für Anna');
  });

  it('löst den eingesetzten Wert nicht ein zweites Mal auf', () => {
    const out = resolveJsonTokens({ kunde: '${vars.zeile}' }, mitVars, false) as {
      kunde: { notiz: string };
    };
    expect(out.kunde.notiz).toBe('${app.APP_ID}');
  });

  it('`$fromJson` nimmt die Struktur, wie sie ist — und liest Text weiter als JSON', () => {
    expect(resolveJsonTokens({ $fromJson: '${vars.zeile}' }, mitVars, false)).toEqual({
      name: 'Anna',
      notiz: '${app.APP_ID}',
    });
    expect(resolveJsonTokens({ $fromJson: '${vars.text}' }, mitVars, false)).toEqual({ a: 1 });
  });
});
