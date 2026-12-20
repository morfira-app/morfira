import { describe, it, expect, afterEach, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import type { Response } from 'express';
import {
  IN_PROCESS_SOLVER_MAX_BUDGET_MS,
  solverModelStructureSchema,
  type SolverModelStructure,
} from '@morfira/zod-schemas';

import { inProcessBudget, runSolver } from '../services/solver/run.js';
import { compileModel, SolverValueError } from '../services/solver/compile.js';
import { LOCAL_SEARCH_SLICE_MS } from '../services/solver/engines/local-search.js';
import {
  sandboxSlotStats,
  setSandboxWorkerLimitForTests,
  withSandboxSlot,
  SANDBOX_MAX_WAITING,
} from '../services/skills/sandbox/worker-slots.js';
import { runJsTransform } from '../services/skills/sandbox/js-runner.js';
import {
  addConnection,
  connectionCount,
  removeConnection,
  setSseMaxConnectionsPerUserForTests,
} from '../services/sse-manager.js';
import { parseXlsx } from '../services/file-parsers/parsers/xlsx.js';
import { XLSX_MAX_UNCOMPRESSED_BYTES } from '../services/file-parsers/zip-limits.js';
import { config } from '../config.js';

/**
 * Load limits of the main process (ADR 0176).
 *
 * All users share **one** Node process. Each of these cases was a way to halt it for everyone or
 * exhaust its memory — with values from a form, a language model, a mail attachment or simply many
 * open tabs. Each time the test checks that the limit **takes effect**, not just that it exists.
 */

function struktur(raw: unknown): SolverModelStructure {
  return solverModelStructureSchema.parse(raw);
}

/** Selection under a barrier with many items — big enough that the search computes several sections. */
const AUSWAHL = struktur({
  parameters: [
    { key: 'posten', kind: 'rows', fields: { id: 'text', kosten: 'number', nutzen: 'number' } },
    { key: 'budget', kind: 'number' },
  ],
  variables: [{ key: 'nehmen', kind: 'binary', over: ['posten'] }],
  constraints: [
    {
      name: 'im_budget',
      form: 'sum_at_most',
      terms: [{ variable: 'nehmen', weight: 'kosten' }],
      groupBy: [],
      limit: 'budget',
    },
  ],
  objective: { direction: 'max', terms: [{ variable: 'nehmen', weight: 'nutzen' }] },
});

function vielePosten(n: number) {
  return {
    budget: n * 2,
    posten: Array.from({ length: n }, (_, i) => ({
      id: `p${i}`,
      kosten: (i % 7) + 1,
      nutzen: (i % 11) + 1,
    })),
  };
}

describe('Solver im Prozess (ADR 0176)', () => {
  it('kappt das Zeitbudget im Prozess auf die Obergrenze', () => {
    expect(IN_PROCESS_SOLVER_MAX_BUDGET_MS).toBeLessThanOrEqual(60_000);
    expect(inProcessBudget(3_600_000)).toBe(IN_PROCESS_SOLVER_MAX_BUDGET_MS);
    expect(inProcessBudget(5_000)).toBe(5_000);
  });

  it('gibt die Event-Loop während local_search frei — andere Anfragen kommen dazwischen', async () => {
    let zwischendurch = false;
    const lauf = runSolver({
      structure: AUSWAHL,
      // 5000 items: the patience (20 moves per variable) reaches far beyond the budget, so the run
      // ends at the budget — even on a slow, busy machine.
      values: vielePosten(5000),
      engine: 'local_search',
      seed: 3,
      timeBudgetMs: 1500,
      modelHash: 'x',
    });
    // A timer stands in for every other request waiting on the event loop.
    setTimeout(() => {
      zwischendurch = true;
    }, 0);
    const ergebnis = await lauf;

    expect(
      ergebnis.metrics.status,
      'die Suche lief bis zum Budget — also über viele Abschnitte, sonst prüft der Test nichts'
    ).toBe('timeout');
    expect(ergebnis.metrics.durationMs).toBeGreaterThan(10 * LOCAL_SEARCH_SLICE_MS);
    expect(zwischendurch, 'der Timer lief, während der Solver noch rechnete').toBe(true);
  });

  it('weist ein zu großes Kreuzprodukt ab, bevor es aufgebaut wird', () => {
    const drei = struktur({
      parameters: [
        { key: 'a', kind: 'rows' },
        { key: 'b', kind: 'rows' },
        { key: 'c', kind: 'rows' },
      ],
      variables: [{ key: 'x', kind: 'binary', over: ['a', 'b', 'c'] }],
      constraints: [],
      objective: { direction: 'max', terms: [{ variable: 'x' }] },
    });
    const zeilen = Array.from({ length: 150 }, (_, i) => ({ id: i }));

    // 150³ = 3.375 million combinations — built up hundreds of megabytes, counted one multiplication.
    const beginn = Date.now();
    let fehler: unknown;
    try {
      compileModel(drei, { a: zeilen, b: zeilen, c: zeilen });
    } catch (err) {
      fehler = err;
    }
    const dauer = Date.now() - beginn;

    expect(fehler).toBeInstanceOf(SolverValueError);
    expect((fehler as SolverValueError).issues[0]?.code).toBe('too_large');
    expect(dauer, 'die Absage kommt vor dem Aufbau, nicht danach').toBeLessThan(500);
  });

  it('zählt die Gruppen über alle Restriktionen, nicht je Restriktion', () => {
    const zwei = struktur({
      parameters: [{ key: 'a', kind: 'rows' }],
      variables: [{ key: 'x', kind: 'binary', over: ['a'] }],
      constraints: [
        { name: 'eins', form: 'at_most_one', variable: 'x', groupBy: ['a'] },
        { name: 'zwei', form: 'at_most_one', variable: 'x', groupBy: ['a'] },
      ],
      objective: { direction: 'max', terms: [{ variable: 'x' }] },
      limits: { maxVariables: 100, maxConstraints: 15 },
    });
    const zeilen = Array.from({ length: 10 }, (_, i) => ({ id: i }));

    // 10 groups each — individually under 15, together 20 above it.
    expect(() => compileModel(zwei, { a: zeilen })).toThrow(SolverValueError);
  });
});

describe('Sandbox-Worker: prozessweite Obergrenze (ADR 0176)', () => {
  afterEach(() => setSandboxWorkerLimitForTests(config.sandboxMaxWorkers));

  it('lässt nie mehr Läufe gleichzeitig zu als die Grenze', async () => {
    setSandboxWorkerLimitForTests(2);
    let gleichzeitig = 0;
    let hoechstens = 0;
    const lauf = () =>
      withSandboxSlot(async () => {
        gleichzeitig += 1;
        hoechstens = Math.max(hoechstens, gleichzeitig);
        await new Promise((r) => setTimeout(r, 20));
        gleichzeitig -= 1;
      });

    await Promise.all(Array.from({ length: 7 }, lauf));

    expect(hoechstens).toBe(2);
    expect(sandboxSlotStats()).toMatchObject({ active: 0, waiting: 0 });
  });

  it('auch ein JS-Funktionslauf wartet auf einen freien Platz', async () => {
    setSandboxWorkerLimitForTests(1);
    let freigeben: () => void = () => undefined;
    const belegt = withSandboxSlot(() => new Promise<void>((r) => (freigeben = r)));

    const funktion = runJsTransform('function transform(input) { return input * 2; }', 21);
    await new Promise((r) => setTimeout(r, 20));
    expect(sandboxSlotStats().waiting, 'der Worker startet erst, wenn ein Platz frei ist').toBe(1);

    freigeben();
    await belegt;
    const ergebnis = await funktion;
    expect(ergebnis).toMatchObject({ ok: true, value: 42 });
  });

  it('sagt bei voller Warteschlange ab, statt unbegrenzt zu stapeln', async () => {
    setSandboxWorkerLimitForTests(1);
    let freigeben: () => void = () => undefined;
    const belegt = withSandboxSlot(() => new Promise<void>((r) => (freigeben = r)));
    const wartende = Array.from({ length: SANDBOX_MAX_WAITING }, () =>
      withSandboxSlot(() => Promise.resolve())
    );

    const zuViel = await runJsTransform('function transform(input) { return input; }', 1);
    expect(zuViel.ok).toBe(false);
    expect(zuViel.error).toMatch(/sandbox busy/);

    freigeben();
    await belegt;
    await Promise.all(wartende);
  });
});

describe('SSE: Obergrenze je Nutzer (ADR 0176)', () => {
  afterEach(() => setSseMaxConnectionsPerUserForTests(config.sseMaxConnectionsPerUser));

  const verbindung = () =>
    ({ write: vi.fn(), end: vi.fn() }) as unknown as Response & { end: ReturnType<typeof vi.fn> };

  it('schließt über der Grenze die älteste Verbindung und behält die neue', () => {
    setSseMaxConnectionsPerUserForTests(2);
    const [erste, zweite, dritte] = [verbindung(), verbindung(), verbindung()];

    addConnection('nutzer-sse', erste);
    addConnection('nutzer-sse', zweite);
    addConnection('nutzer-sse', dritte);

    expect(connectionCount('nutzer-sse')).toBe(2);
    expect(erste.end).toHaveBeenCalledTimes(1);
    expect(zweite.end).not.toHaveBeenCalled();
    expect(dritte.end).not.toHaveBeenCalled();

    // The later `close` of the closed connection must not take the others with it.
    removeConnection('nutzer-sse', erste);
    expect(connectionCount('nutzer-sse')).toBe(2);
    removeConnection('nutzer-sse', zweite);
    removeConnection('nutzer-sse', dritte);
  });
});

/** A minimal ZIP with one deflate entry — built by hand so the test presupposes nothing. */
function zipMitEinemEintrag(name: string, inhalt: Buffer): Buffer {
  const namensBytes = Buffer.from(name, 'utf8');
  const gepackt = deflateRawSync(inhalt);

  const lokal = Buffer.alloc(30);
  lokal.writeUInt32LE(0x04034b50, 0);
  lokal.writeUInt16LE(20, 4);
  lokal.writeUInt16LE(8, 8);
  lokal.writeUInt32LE(gepackt.length, 18);
  lokal.writeUInt32LE(inhalt.length, 22);
  lokal.writeUInt16LE(namensBytes.length, 26);

  const zentral = Buffer.alloc(46);
  zentral.writeUInt32LE(0x02014b50, 0);
  zentral.writeUInt16LE(20, 4);
  zentral.writeUInt16LE(20, 6);
  zentral.writeUInt16LE(8, 10);
  zentral.writeUInt32LE(gepackt.length, 20);
  // A bomb lies about the size — the limit must still take effect.
  zentral.writeUInt32LE(1024, 24);
  zentral.writeUInt16LE(namensBytes.length, 28);
  zentral.writeUInt32LE(0, 42);

  const daten = Buffer.concat([lokal, namensBytes, gepackt]);
  const verzeichnis = Buffer.concat([zentral, namensBytes]);
  const ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0);
  ende.writeUInt16LE(1, 8);
  ende.writeUInt16LE(1, 10);
  ende.writeUInt32LE(verzeichnis.length, 12);
  ende.writeUInt32LE(daten.length, 16);
  return Buffer.concat([daten, verzeichnis, ende]);
}

describe('XLSX: Grenze der entpackten Größe (ADR 0176)', () => {
  it('weist eine Zip-Bombe ab, bevor exceljs sie entpackt', async () => {
    const bombe = zipMitEinemEintrag(
      'xl/worksheets/sheet1.xml',
      Buffer.alloc(XLSX_MAX_UNCOMPRESSED_BYTES + 1024 * 1024, 0x20)
    );
    // Packed a few hundred kilobytes — that small it passes every upload limit.
    expect(bombe.length).toBeLessThan(1024 * 1024);

    await expect(parseXlsx(bombe.toString('base64'))).rejects.toMatchObject({
      code: 'too_large',
    });
  });
});
