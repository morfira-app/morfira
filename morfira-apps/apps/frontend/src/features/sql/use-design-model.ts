import { useEffect, useRef, useState } from 'react';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import { buildSql } from './build-sql.js';
import { builderDialect, type SqlDialectId } from './dialect.js';
import { loadSqlParser } from './sql-parser-loader.js';
import { sqlToModel, type SqlObstacle } from './sql-parse-model.js';

/**
 * Keeps the graphical draft on the text (ADR 0206): **The text is the truth.**
 *
 * As long as the draft is active and the text does not come from the current model, it is read
 * (`sqlToModel`); the result replaces the model — the text itself stays untouched until something
 * is changed in the draft. If the text comes from the model (`buildSql(model) === text`), nothing
 * is read: otherwise a half-drawn join (`ON` still empty) would lose its form on switching.
 */

export type DesignState =
  /** The model shows the text — the draft may edit. */
  | { status: 'ready' }
  | { status: 'loading' }
  /** The text cannot be represented — the draft stays locked. */
  | { status: 'blocked'; obstacles: SqlObstacle[] }
  /** The parser could not be loaded — fallback to the follow-up question before overwriting. */
  | { status: 'unavailable' };

interface Parsed {
  text: string;
  dialect: SqlDialectId | undefined;
  state: DesignState;
}

/** Does the text come from this model? Then there is nothing to read. */
export function textMatchesModel(
  value: string,
  model: SqlQueryModel,
  dialect: SqlDialectId | undefined
): boolean {
  if (!value.trim()) return true;
  if (!model.from.table) return false;
  return buildSql(model, builderDialect(dialect)).trim() === value.trim();
}

export function useDesignModel(opts: {
  active: boolean;
  value: string;
  dialect: SqlDialectId | undefined;
  model: SqlQueryModel;
  onModel: (model: SqlQueryModel) => void;
  /** Read action queries (only in the `write` step, ADR 0220). */
  actions?: boolean;
}): DesignState {
  const { active, value, dialect, model, onModel, actions = false } = opts;
  const [parsed, setParsed] = useState<Parsed | null>(null);
  // The latest values for the asynchronous completion, without binding the read effect to them.
  const latest = useRef({ model, onModel });
  latest.current = { model, onModel };

  const fromModel = textMatchesModel(value, model, dialect);
  const known = parsed !== null && parsed.text === value && parsed.dialect === dialect;
  const needsParse = active && !fromModel && !known;

  useEffect(() => {
    if (!needsParse) return;
    let cancelled = false;
    loadSqlParser(dialect).then(
      (parser) => {
        if (cancelled) return;
        const outcome = sqlToModel(value, dialect, parser, latest.current.model, { actions });
        if (outcome.kind === 'model') {
          latest.current.onModel(outcome.model);
          setParsed({ text: value, dialect, state: { status: 'ready' } });
        } else {
          setParsed({
            text: value,
            dialect,
            state: { status: 'blocked', obstacles: outcome.obstacles },
          });
        }
      },
      (err: unknown) => {
        if (cancelled) return;
        console.warn('SQL parser could not be loaded', err);
        setParsed({ text: value, dialect, state: { status: 'unavailable' } });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [needsParse, value, dialect, actions]);

  if (!active || fromModel) return { status: 'ready' };
  if (known && parsed) return parsed.state;
  return { status: 'loading' };
}
