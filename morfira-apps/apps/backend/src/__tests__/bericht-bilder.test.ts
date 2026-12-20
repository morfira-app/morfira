import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...args: unknown[]) => queryMock(...args), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const readResourceMock = vi.fn();
vi.mock('../services/resource-storage.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/resource-storage.js')>()),
  readResource: (...args: unknown[]) => readResourceMock(...args),
}));

const { renderReport } = await import('../services/report-service.js');
const { response } = await import('./helpers/http-response.js');

// GUARD for the image block in the report (ADR 0170).
//
// The token-resolved address went directly to `@react-pdf`: a path the library reads via
// `fs.readFile`, an address it fetches via `fetch` without a guard. The render route takes
// `body.params` into the context — with `${params.logo}` in `src` every viewer of the app chose the
// target: a file on the server or an address in the internal network. Now the server loads the images
// itself (publicly checked, own resource, `data:`), and only PNG/JPEG reaches the renderer.

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG = Buffer.from(PNG_BASE64, 'base64');

/** An embedded raster image appears in the PDF as an image XObject. */
function enthaeltBild(pdfBase64: string): boolean {
  return Buffer.from(pdfBase64, 'base64').toString('latin1').includes('/Subtype /Image');
}

function bericht(src: string) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM app.application_report')) {
      return {
        rows: [
          {
            name: 'Beleg',
            config: { blocks: [{ id: 'logo', type: 'image', src, width: 40, height: 40 }] },
          },
        ],
      };
    }
    if (sql.includes('FROM app.application_resource')) {
      return { rows: sql.includes('app_id = $2') ? [{ stored_name: 'abc.png' }] : [] };
    }
    return { rows: [] };
  });
}

function ctx(params: Record<string, string> = {}): ContextTree {
  return {
    sys: { LOCALE: 'de' },
    user: { IS_ADMIN: false, USERNAME: 'betrachter' },
    app: { APP_ID: 1, APP_NAME: 'x' },
    page: { PAGE_ID: 0, elements: {} },
    params,
    flow: {},
    vars: {},
  } as unknown as ContextTree;
}

beforeEach(() => {
  queryMock.mockReset();
  readResourceMock.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('Bild-Block: der Server entscheidet, was geladen wird', () => {
  it('druckt keine Datei des Servers — auch nicht über einen Seiten-Parameter', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bericht-'));
    const datei = join(dir, 'bild.png');
    writeFileSync(datei, PNG);
    bericht('${params.logo}');

    const pdf = await renderReport({ appId: 1, reportId: 1, context: ctx({ logo: datei }) });
    expect(enthaeltBild(pdf.base64)).toBe(false);
  });

  it('holt keine Adresse im internen Netz', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: PNG }));
    vi.stubGlobal('fetch', fetchMock);
    bericht('http://127.0.0.1:8080/logo.png');

    const pdf = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(enthaeltBild(pdf.base64)).toBe(false);
  });

  it('lädt ein öffentliches PNG über den einen Abruf-Weg', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: PNG }));
    vi.stubGlobal('fetch', fetchMock);
    bericht('https://93.184.216.34/logo.png');

    const pdf = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
    expect(enthaeltBild(pdf.base64)).toBe(true);
  });

  it('folgt keiner Weiterleitung eines öffentlichen Bildes ins interne Netz', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, location: 'http://169.254.169.254/x.png' }))
      .mockResolvedValue(response({ status: 200, body: PNG }));
    vi.stubGlobal('fetch', fetchMock);
    bericht('https://93.184.216.34/logo.png');

    const pdf = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(enthaeltBild(pdf.base64)).toBe(false);
  });

  it('nimmt nur PNG und JPEG — ein SVG entfällt, denn es lädt eingebettete Bilder selbst', async () => {
    // `@react-pdf` fetches the embedded `<image src>` itself at layout time — past the guard.
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image src="http://127.0.0.1:8080/x.png" width="10" height="10"/></svg>'
    ).toString('base64');
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: PNG }));
    vi.stubGlobal('fetch', fetchMock);
    bericht(`data:image/svg+xml;base64,${svg}`);

    const pdf = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(enthaeltBild(pdf.base64)).toBe(false); // placeholder instead of a crash
  });

  it('ein eingebettetes PNG (data:) bleibt erlaubt', async () => {
    bericht(`data:image/png;base64,${PNG_BASE64}`);
    const pdf = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(enthaeltBild(pdf.base64)).toBe(true);
  });

  it('eine eigene Ressource kommt aus dem Speicher, eine fremde App bleibt gesperrt', async () => {
    readResourceMock.mockResolvedValue(PNG);
    bericht('/api/resources/1/by-name/abc.png');
    const eigen = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(readResourceMock).toHaveBeenCalledWith(1, 'abc.png');
    expect(enthaeltBild(eigen.base64)).toBe(true);

    readResourceMock.mockClear();
    bericht('/api/resources/2/by-name/abc.png');
    const fremd = await renderReport({ appId: 1, reportId: 1, context: ctx() });
    expect(readResourceMock).not.toHaveBeenCalled();
    expect(enthaeltBild(fremd.base64)).toBe(false);
  });
});
