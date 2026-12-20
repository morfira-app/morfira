import { describe, it, expect, vi } from 'vitest';

/**
 * The pure parts of the findings from the MCP review (ADR 0254): the masking of the log (S-32),
 * resolving a workflow from the data run (S-25) and the schema rules for third-party accounts
 * (S-29, `actions:invoke` only with apps).
 */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn(),
}));

const { redactSqlLiterals } = await import('../mcp/audit.js');
const { runInDatenLauf, aktuellerDatenLauf, ausserhalbDesDatenlaufs } =
  await import('../services/records/daten-lauf.js');
const { createMcpClientSchema, updateMcpClientSchema } = await import('@morfira/zod-schemas');

describe('S-32: Maskierung des Protokolls', () => {
  it('maskiert Dollar-Quoting, E-Strings und Kommentare', () => {
    const m = redactSqlLiterals(
      "/* anna@kunde.de */ SELECT $$anna@kunde.de$$, $t$x@y.de$t$, E'o\\'brien' -- bert@kunde.de"
    );
    expect(m).not.toMatch(/anna|bert|x@y|brien/);
  });

  it('ein langer Kommentar verdrängt die Abfrage nicht mehr', () => {
    const m = redactSqlLiterals(`/* ${'x'.repeat(800)} */ SELECT name FROM kunden`);
    expect(m).toContain('SELECT name FROM kunden');
  });

  it('ein Kommentarzeichen im Literal schneidet die Abfrage nicht ab', () => {
    expect(redactSqlLiterals("SELECT '--' AS x, mail FROM kunden WHERE id = 'a'")).toBe(
      "SELECT '?' AS x, mail FROM kunden WHERE id = '?'"
    );
  });

  it('lässt Positionsparameter stehen', () => {
    expect(redactSqlLiterals('SELECT * FROM t WHERE a = $1 AND b = $2')).toBe(
      'SELECT * FROM t WHERE a = $? AND b = $?'
    );
  });
});

describe('S-25: Arbeit, die ein Lauf nur anstößt, gehört nicht zu ihm', () => {
  it('ausserhalbDesDatenlaufs sieht keinen Lauf — auch nicht in nachlaufender Arbeit', async () => {
    let drinnen: number | undefined = -1;
    let spaeter: number | undefined = -1;
    await runInDatenLauf(42, async () => {
      expect(aktuellerDatenLauf()).toBe(42);
      ausserhalbDesDatenlaufs(() => {
        drinnen = aktuellerDatenLauf();
        setTimeout(() => {
          spaeter = aktuellerDatenLauf();
        }, 5);
      });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(drinnen).toBeUndefined();
    expect(spaeter).toBeUndefined();
  });
});

describe('Schema-Regeln für fremde Zugänge', () => {
  it('S-29: records:write ist beim Anlegen und Ändern ausgeschlossen', () => {
    expect(
      createMcpClientSchema.safeParse({ name: 'x', scopes: ['records:write'], appIds: [1] }).success
    ).toBe(false);
    expect(updateMcpClientSchema.safeParse({ scopes: ['records:write'] }).success).toBe(false);
  });

  it('actions:invoke nur mit ausdrücklichen Apps', () => {
    expect(
      createMcpClientSchema.safeParse({ name: 'x', scopes: ['actions:invoke'], appIds: [] }).success
    ).toBe(false);
    expect(
      createMcpClientSchema.safeParse({ name: 'x', scopes: ['actions:invoke'], appIds: [3] })
        .success
    ).toBe(true);
  });
});
