import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { actionStepSchema } from '@morfira/zod-schemas';

import { MODELL_FELD } from '../services/ai/element-model.js';

/**
 * GUARD for migration 177 (ADR 0223): existing grants of global AI connections.
 *
 * The migration runs against a real database (trial against a copy of the live backup: exactly the
 * two non-default models in use were granted, a second run creates nothing, ADR 0223). Here we record
 * what can be checked without a database and would otherwise drift apart silently:
 *
 * - **Repeatable:** the file may run a second time without failing or duplicating.
 * - **Complete:** it searches exactly the fields that select a model at runtime: the element fields
 *   from `MODELL_FELD` and the `model` of every AI step of the actions. If a new AI element or a new
 *   AI step is added without the function knowing it, its existing data would not be granted at the
 *   next import, and this test turns red.
 * - **Cleanup:** deleting the app or the connection takes the grants with it.
 */

const sql = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/177_globale_llm_freigabe.sql'),
  'utf8'
).replace(/--.*$/gm, '');

const liste = (muster: RegExp): string[] => {
  const treffer = sql.match(muster);
  expect(treffer, `Muster ${muster} nicht gefunden`).not.toBeNull();
  return [...treffer![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
};

describe('Migration 177: wiederholbar', () => {
  it('legt Tabelle, Index und Funktionen nur an, wenn sie fehlen, bzw. ersetzt sie', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS app\.application_llm_grant/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS application_llm_grant_key/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app\.llm_ref_zerlegen/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION app\.globale_llm_freigeben/);
    expect(sql).not.toMatch(/CREATE TABLE app\./);
    expect(sql).not.toMatch(/CREATE FUNCTION/);
  });

  it('legt eine Freigabe höchstens einmal an — der eindeutige Schlüssel fängt den zweiten Lauf', () => {
    expect(sql).toMatch(
      /ON CONFLICT \(app_id, connection_slug, \(coalesce\(model, ''\)\)\) DO NOTHING/
    );
    expect(sql).toMatch(
      /application_llm_grant \(app_id, connection_slug, \(coalesce\(model, ''\)\)\)/
    );
  });

  it('protokolliert jede neue Freigabe (Audit + NOTICE), nur wenn sie neu ist', () => {
    expect(sql).toMatch(/IF FOUND THEN[\s\S]*INSERT INTO app\.audit_log[\s\S]*RAISE NOTICE/);
  });
});

describe('Migration 177: dieselben Felder wie die Laufzeit', () => {
  it('Element-Typen und ihr Modellfeld entsprechen MODELL_FELD', () => {
    expect(liste(/o->>'element_type' IN \(([^)]*)\)/)).toEqual(Object.keys(MODELL_FELD).sort());
    for (const [typ, feld] of Object.entries(MODELL_FELD)) {
      if (feld === 'model') continue;
      expect(sql).toContain(`WHEN '${typ}' THEN '${feld}'`);
    }
    expect(sql).toMatch(/ELSE 'model' END/);
  });

  it('die KI-Schritte sind genau die Aktionsschritte mit einem Sprachmodell (`ai_*` mit `model`)', () => {
    const kiSchritte = actionStepSchema.options
      .filter((o) => {
        const typ = o.shape.type.value as string;
        return typ.startsWith('ai_') && 'model' in o.shape;
      })
      .map((o) => o.shape.type.value as string)
      .sort();
    expect(kiSchritte.length).toBeGreaterThan(0);
    expect(liste(/o->>'type' IN \(([^)]*)\)/)).toEqual(kiSchritte);
  });

  it('setzt App-Variablen ein, bevor es den Bezeichner zerlegt (`${app.WISSENS_SETUP}`)', () => {
    expect(sql).toMatch(/FROM app\.application_variable WHERE app_id = p_app_id/);
    expect(sql).toContain("replace(ref, '${app.' || v.key || '}', v.value)");
  });

  it('nimmt die app-eigene Standardverbindung mit, wenn sie auf eine globale zeigt', () => {
    expect(sql).toContain("'ai.default_connection.app.' || p_app_id");
  });

  it('lässt die Standard-KI der Instanz frei (Standardverbindung + gesetzte Standardmodelle)', () => {
    expect(sql).toContain("key = 'ai.default_connection'");
    expect(sql).toMatch(/s\.key = 'ai\.default_model' OR s\.key LIKE 'ai\.default_model\.%'/);
  });

  it('ruft die Funktion für jede App auf', () => {
    expect(sql).toMatch(
      /FOR a IN SELECT id FROM app\.application[\s\S]*app\.globale_llm_freigeben\(a\.id, 'migration-177'\)/
    );
  });
});

describe('Migration 177: Aufräumen', () => {
  it('App und Verbindung löschen kaskadiert', () => {
    expect(sql).toMatch(
      /app_id\s+INT NOT NULL REFERENCES app\.application\(id\) ON DELETE CASCADE/
    );
    expect(sql).toMatch(
      /llm_connection_id INT REFERENCES app\.llm_connection\(id\) ON DELETE CASCADE/
    );
  });
});
