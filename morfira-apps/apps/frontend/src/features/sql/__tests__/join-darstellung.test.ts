// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import {
  chooseJoinSides,
  joinEdgeViews,
  setJoinConditions,
  setJoinType,
} from '../sql-canvas-model.js';
import type { SchemaForeignKey } from '../use-schema.js';

/**
 * GUARD for the join presentation (ADR 0209): arrows by the
 * Access convention, cardinality from foreign keys, side choice of the line, join
 * properties. The geometry itself is checked by the browser acceptance — here the decisions behind
 * it.
 */

const model = (type: SqlQueryModel['joins'][number]['type'], left: string, right: string) =>
  ({
    from: { table: 'application', alias: 'a' },
    joins: [{ type, table: 'application_action', alias: 'x', on: [{ left, right }] }],
    columns: [],
    filters: [],
    groupBy: [],
    orderBy: [],
  }) as SqlQueryModel;

const FK: SchemaForeignKey[] = [
  {
    schema: 'app',
    table: 'application_action',
    column: 'app_id',
    refSchema: 'app',
    refTable: 'application',
    refColumn: 'id',
  },
];

describe('joinEdgeViews — Pfeil von der Tabelle mit allen Zeilen zur Tabelle mit den Treffern', () => {
  it('INNER: keine Spitze', () => {
    const [v] = joinEdgeViews(model('inner', 'a.id', 'x.app_id'));
    expect(v).toMatchObject({ arrowAtSource: false, arrowAtTarget: false, joinRef: 'x' });
  });

  it('LEFT: Spitze an der JOIN-Tabelle — egal, wie herum die Bedingung steht', () => {
    const [normal] = joinEdgeViews(model('left', 'a.id', 'x.app_id'));
    expect(normal).toMatchObject({ sourceRef: 'a', arrowAtSource: false, arrowAtTarget: true });
    const [vertauscht] = joinEdgeViews(model('left', 'x.app_id', 'a.id'));
    expect(vertauscht).toMatchObject({ sourceRef: 'x', arrowAtSource: true, arrowAtTarget: false });
    expect(vertauscht?.otherRef).toBe('a');
  });

  it('RIGHT: Spitze an der Gegenseite; FULL: an beiden', () => {
    const [r] = joinEdgeViews(model('right', 'a.id', 'x.app_id'));
    expect(r).toMatchObject({ arrowAtSource: true, arrowAtTarget: false });
    const [f] = joinEdgeViews(model('full', 'a.id', 'x.app_id'));
    expect(f).toMatchObject({ arrowAtSource: true, arrowAtTarget: true });
  });

  it('Kardinalität aus dem Fremdschlüssel: ∞ am verweisenden, 1 am verwiesenen Ende', () => {
    const [v] = joinEdgeViews(model('inner', 'a.id', 'x.app_id'), FK);
    expect(v?.cardinality).toEqual({ source: '1', target: '∞' });
    const [w] = joinEdgeViews(model('inner', 'x.app_id', 'a.id'), FK);
    expect(w?.cardinality).toEqual({ source: '∞', target: '1' });
    // Without a matching foreign key, no claim.
    const [ohne] = joinEdgeViews(model('inner', 'a.slug', 'x.name'), FK);
    expect(ohne?.cardinality).toBeUndefined();
  });
});

describe('chooseJoinSides — die einander zugewandten Seiten', () => {
  const p = (x: number) => ({ x, y: 0 });
  it('Ziel rechts → von rechts nach links', () => {
    expect(chooseJoinSides(p(0), p(170), p(300), p(470))).toEqual({
      source: 'right',
      target: 'left',
    });
  });
  it('Ziel links (vertauschte Bedingung) → von links nach rechts statt außen herum', () => {
    expect(chooseJoinSides(p(300), p(470), p(0), p(170))).toEqual({
      source: 'left',
      target: 'right',
    });
  });
  it('übereinander → beide rechts', () => {
    expect(chooseJoinSides(p(0), p(170), p(20), p(190))).toEqual({
      source: 'right',
      target: 'right',
    });
  });
});

describe('Verknüpfungseigenschaften', () => {
  it('setJoinType: zu CROSS ohne Bedingung, zurück mit Platzhalter', () => {
    const cross = setJoinType(model('left', 'a.id', 'x.app_id'), 0, 'cross');
    expect(cross.joins[0]).toMatchObject({ type: 'cross', on: [] });
    const back = setJoinType(cross, 0, 'inner');
    expect(back.joins[0]?.on).toEqual([{ left: '', right: '' }]);
  });

  it('setJoinConditions: unvollständige Paare fallen weg, leer bleibt der Platzhalter', () => {
    const m = setJoinConditions(model('inner', 'a.id', 'x.app_id'), 0, [
      { left: 'a.id', right: 'x.app_id' },
      { left: 'a.slug', right: '' },
    ]);
    expect(m.joins[0]?.on).toEqual([{ left: 'a.id', right: 'x.app_id' }]);
    const leer = setJoinConditions(m, 0, []);
    expect(leer.joins[0]?.on).toEqual([{ left: '', right: '' }]);
  });
});
