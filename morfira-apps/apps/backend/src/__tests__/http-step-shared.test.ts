import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/secrets/service.js', () => ({
  resolveSecretRefs: vi.fn(async (value: string) =>
    value.replace('${secret:env:TOKEN}', 'geheim-123')
  ),
}));

const { pool } = await import('../db/pool.js');
const { runHttpStep } = await import('../services/http-step.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { response } = await import('./helpers/http-response.js');

/**
 * The **shared** dispatch of both engines.
 *
 * Before, it existed twice, and the copies were not the same capability: the workflow step could
 * handle neither `${secret:…}` in headers nor structured bodies, and it counted a `500` response
 * as success. These checks therefore run against **one** call path — that both engines use it
 * ensures parity, not a second set of tests.
 */
function ctx(vars: Record<string, unknown> = {}) {
  const context = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true });
  context.vars = vars;
  return { context, isAdmin: true, appId: 7 };
}

describe('runHttpStep', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('löst Geheimnisse in Kopfzeilen auf, bevor die Tokens laufen', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await runHttpStep(
      {
        method: 'POST',
        url: 'https://93.184.216.34/x',
        headers: { Authorization: 'Bearer ${secret:env:TOKEN}' },
        body: 'x',
      },
      { ...ctx(), signal: undefined }
    );
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: 'Bearer geheim-123',
    });
  });

  it('serialisiert einen strukturierten Body sicher und setzt den Content-Type', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: '{}' }));
    vi.stubGlobal('fetch', fetchMock);

    await runHttpStep(
      { method: 'POST', url: 'https://93.184.216.34/x', bodyJson: { text: '${vars.wert}' } },
      ctx({ wert: 'Anführung " und Umbruch\n' })
    );
    const sent = fetchMock.mock.calls[0]?.[1];
    expect(sent?.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(sent?.body))).toEqual({ text: 'Anführung " und Umbruch\n' });
  });

  it('lässt eine Fehlerantwort nur mit `expectOk` scheitern — und reicht die Meldung durch', async () => {
    const failing = () =>
      vi.fn().mockResolvedValue(
        response({
          status: 422,
          body: '{"message":"Feld fehlt"}',
          contentType: 'application/json',
        })
      );

    vi.stubGlobal('fetch', failing());
    const quiet = await runHttpStep({ method: 'GET', url: 'https://93.184.216.34/x' }, ctx());
    expect(quiet).toMatchObject({ status: 422, ok: false });

    vi.stubGlobal('fetch', failing());
    await expect(
      runHttpStep({ method: 'GET', url: 'https://93.184.216.34/x', expectOk: true }, ctx())
    ).rejects.toThrow(/HTTP 422: Feld fehlt/);
  });

  it('nimmt Basis-Adresse, Kopfzeilen und Host-Freigabe aus einem Connector', async () => {
    vi.mocked(pool.query).mockResolvedValue({
      rows: [
        {
          id: 3,
          app_id: 7,
          name: 'ERP',
          is_active: true,
          config: {
            baseUrl: 'https://10.0.0.5/api',
            defaultHeaders: { 'X-Mandant': 'A' },
            auth: { kind: 'bearer', tokenRef: '${secret:env:TOKEN}' },
            allowPrivateHosts: ['10.0.0.5'],
          },
        },
      ],
      rowCount: 1,
    } as never);

    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await runHttpStep(
      { method: 'PUT', url: '/belege/7', httpConnectorId: 3, body: '{}' },
      { ...ctx(), isAdmin: true }
    );

    // The address is composed of the connector base and the step path …
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://10.0.0.5/api/belege/7');
    // … default headers and authentication come from the descriptor …
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      'X-Mandant': 'A',
      Authorization: 'Bearer geheim-123',
    });
    // … and the method stays that of the step (the connector build only knows GET/POST).
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PUT');
  });

  it('sendet im Probelauf nichts, prüft aber die Adresse', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const out = await runHttpStep(
      { method: 'POST', url: 'https://93.184.216.34/x' },
      { ...ctx(), dryRun: true }
    );
    expect(out).toMatchObject({ would: 'http_request', method: 'POST' });
    expect(fetchMock).not.toHaveBeenCalled();

    await expect(
      runHttpStep({ method: 'GET', url: 'ftp://example.org' }, { ...ctx(), dryRun: true })
    ).rejects.toThrow(/only http\(s\)/);
  });
});

describe('multipart: eine echte Datei, nicht ihr base64-Text', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  /** A tiny PNG — bytes that inevitably break as text. */
  const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489',
    'hex'
  );

  const senden = async (multipart: Record<string, unknown>, vars: Record<string, unknown>) => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);
    await runHttpStep(
      {
        type: 'http_request',
        method: 'POST',
        url: 'https://example.com/upload',
        onError: 'abort',
        multipart,
      } as never,
      ctx(vars)
    );
    const [, init] = fetchMock.mock.calls[0] as [string, { body: FormData }];
    return init.body;
  };

  it('schickt die Bytes einer Datei-Hülle, nicht deren base64-Zeichenkette', async () => {
    // The core of A1: `fileContent` is a resolved token, i.e. text. A wrapper from
    // `load_resource` ended up in it as `iVBORw0KGgo…` — the remote party received a text file
    // with base64 in it instead of a PNG. That is exactly where “Datei → Cores Wissensbasis”
    // (file → Core's knowledge base) failed.
    const fd = await senden(
      { fileField: 'file', fileSourceKey: 'datei' },
      { datei: { base64: PNG.toString('base64'), mimeType: 'image/png', filename: 'bild.png' } }
    );
    const datei = fd.get('file') as File;
    const bytes = Buffer.from(await datei.arrayBuffer());
    expect(bytes.equals(PNG), 'die Bytes kommen unverändert an').toBe(true);
    expect(bytes.toString('utf8')).not.toContain('iVBOR');
  });

  it('nimmt den Dateinamen aus der Hülle — ihn kennt erst der Anwender', async () => {
    const fd = await senden(
      { fileField: 'file', fileSourceKey: 'datei' },
      { datei: { base64: PNG.toString('base64'), filename: 'rechnung-2026.png' } }
    );
    expect((fd.get('file') as File).name).toBe('rechnung-2026.png');
  });

  it('ein ausdrücklich gesetzter Name gewinnt', async () => {
    const fd = await senden(
      { fileField: 'file', filename: 'fest.png', fileSourceKey: 'datei' },
      { datei: { base64: PNG.toString('base64'), filename: 'aus-der-huelle.png' } }
    );
    expect((fd.get('file') as File).name).toBe('fest.png');
  });

  it('folgt einem Unterfeld wie `sourceKey` (ADR 0106)', async () => {
    const fd = await senden(
      { fileField: 'file', fileSourceKey: 'antwort.body' },
      { antwort: { body: { base64: PNG.toString('base64'), filename: 'tief.png' } } }
    );
    expect((fd.get('file') as File).name).toBe('tief.png');
  });

  it('nimmt auch reinen Text aus einer Variablen', async () => {
    const fd = await senden(
      { fileField: 'file', filename: 'notiz.txt', fileSourceKey: 'inhalt' },
      { inhalt: 'Hallo Welt' }
    );
    expect(await (fd.get('file') as File).text()).toBe('Hallo Welt');
  });

  it('der bisherige Weg über `fileContent` bleibt', async () => {
    const fd = await senden(
      { fileField: 'file', filename: 'alt.txt', fileContent: 'unverändert' },
      {}
    );
    expect(await (fd.get('file') as File).text()).toBe('unverändert');
  });

  it('sagt es, wenn die Variable weder Text noch Datei enthält', async () => {
    await expect(
      senden({ fileField: 'file', fileSourceKey: 'leer' }, { leer: { irgendwas: 1 } })
    ).rejects.toThrow(/neither text nor a file/);
  });
});
