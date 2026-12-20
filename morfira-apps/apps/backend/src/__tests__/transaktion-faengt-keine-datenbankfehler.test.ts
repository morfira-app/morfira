import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/**
 * Guard for ADR 0458: **No `catch` swallows the error of a database statement that runs on a
 * client.** A client is a caller's transaction — and in Postgres a transaction is aborted
 * after the first error: every further statement fails with “current transaction is
 * aborted”, and a `COMMIT` **silently becomes a ROLLBACK**. Whoever catches the error and carries on thus hides
 * not just the cause, they lose the operation.
 *
 * Found twice: replacing an app caught the unique error of a stylesheet and failed one
 * statement later (N8, every version return of an app with a stylesheet), and `logAudit` swallowed
 * a failed log entry in the caller's transaction, whose `COMMIT` afterwards wrote nothing
 * anymore.
 *
 * The search covers the whole backend (without tests) via the syntax tree: a `try` in which `<x>.query(…)` runs on
 * something other than the pool, whose `catch` neither throws nor rolls back. What leaves the
 * transaction intact stays allowed: a `SAVEPOINT` in the `try` (then `ROLLBACK TO SAVEPOINT` in the `catch`), a `catch`
 * with `throw` or `ROLLBACK`, and a `try` that itself only rolls back. The pool (`pool`, `ddlPool`)
 * works without a transaction — there an error aborts nothing.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));
const OHNE_TRANSAKTION = new Set(['pool', 'ddlPool']);

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : dateien(p);
    return /\.ts$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
  });
}

/** Does the node call `<x>.query(…)` anywhere on a client (not the pool)? */
function clientAbfrage(knoten: ts.Node): boolean {
  let gefunden = false;
  const besuche = (n: ts.Node): void => {
    if (gefunden) return;
    // A function in the `try` does not run in the `try` — its error occurs elsewhere.
    if (ts.isFunctionLike(n) && n !== knoten) return;
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === 'query' &&
      !OHNE_TRANSAKTION.has(n.expression.expression.getText())
    ) {
      gefunden = true;
      return;
    }
    ts.forEachChild(n, besuche);
  };
  besuche(knoten);
  return gefunden;
}

/** Does the `catch` block rethrow (also in a branch) or roll back? */
function laesstTransaktionHeil(catchBlock: ts.Block): boolean {
  let ok = /\bROLLBACK\b/.test(catchBlock.getText());
  const besuche = (n: ts.Node): void => {
    if (ok) return;
    if (ts.isFunctionLike(n)) return;
    if (ts.isThrowStatement(n)) {
      ok = true;
      return;
    }
    ts.forEachChild(n, besuche);
  };
  besuche(catchBlock);
  return ok;
}

/** The swallowing `try` places of a source text as `line: start of the catch`. */
function verschluckteDatenbankfehler(quelltext: string, name = 'x.ts'): string[] {
  const datei = ts.createSourceFile(name, quelltext, ts.ScriptTarget.Latest, true);
  const funde: string[] = [];
  const besuche = (n: ts.Node): void => {
    if (ts.isTryStatement(n) && n.catchClause) {
      const versuch = n.tryBlock.getText();
      const sicher =
        /\bSAVEPOINT\b/.test(versuch) || /^\{\s*await\s+\w+\.query\(\s*'ROLLBACK'/.test(versuch);
      if (!sicher && clientAbfrage(n.tryBlock) && !laesstTransaktionHeil(n.catchClause.block)) {
        const zeile = datei.getLineAndCharacterOfPosition(n.getStart()).line + 1;
        funde.push(`${zeile}: ${n.catchClause.getText().replace(/\s+/g, ' ').slice(0, 90)}`);
      }
    }
    ts.forEachChild(n, besuche);
  };
  besuche(datei);
  return funde;
}

describe('Transaktionen: kein catch verschluckt einen Datenbankfehler (ADR 0458)', () => {
  it('der Wächter erkennt das Muster — und lässt die sicheren Formen durch', () => {
    // The pattern from N8: error caught, logged, carry on.
    expect(
      verschluckteDatenbankfehler(`async function f(client) {
        for (const st of xs) {
          try { await client.query('INSERT INTO t VALUES ($1)', [st]); }
          catch (e) { console.warn(String(e)); }
        }
      }`)
    ).toHaveLength(1);
    // Without a binding in the catch likewise.
    expect(
      verschluckteDatenbankfehler(
        `async function f(db) { try { await db.query('x'); } catch { /* egal */ } }`
      )
    ).toHaveLength(1);
    // Safe: rethrow, roll back, SAVEPOINT, pool, only compiling caught.
    for (const sicher of [
      `async function f(c) { try { await c.query('x'); } catch (e) { if (a) throw e; } }`,
      `async function f(c) { try { await c.query('x'); } catch (e) { await c.query('ROLLBACK'); throw e; } }`,
      `async function f(c) { try { await c.query('SAVEPOINT s'); await c.query('x'); await c.query('RELEASE SAVEPOINT s'); } catch { await c.query('ROLLBACK TO SAVEPOINT s'); } }`,
      `async function f() { try { await pool.query('x'); } catch { /* ohne Transaktion */ } }`,
      `async function f(c) { try { await c.query('ROLLBACK'); } catch { /* zweitrangig */ } }`,
      `async function f(c) { let k; try { k = compile(s); } catch { return; } await c.query('x', [k]); }`,
      `async function f(c) { try { setTimeout(() => c.query('x'), 1); } catch { /* läuft woanders */ } }`,
    ]) {
      expect(verschluckteDatenbankfehler(sicher), sicher).toEqual([]);
    }
  });

  it('keine Stelle im Backend fängt den Fehler einer Client-Anweisung und macht weiter', () => {
    const funde = dateien(SRC).flatMap((p) =>
      verschluckteDatenbankfehler(readFileSync(p, 'utf8'), p).map((f) => `${relative(SRC, p)}:${f}`)
    );
    expect(funde).toEqual([]);
    // Reads and parses every source file of the backend — under load (parallel gate) that took more than
    // the 5 s that Vitest gives by default; the content of the check does not depend on time.
  }, 30_000);
});
