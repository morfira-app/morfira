import { Router } from 'express';
import type {
  DbTransferInput,
  DbTransferPreviewInput,
  DbTransferScheduleInput,
} from '@morfira/zod-schemas';
import {
  dbTransferPreviewSchema,
  dbTransferScheduleSchema,
  dbTransferSchema,
} from '@morfira/zod-schemas';

import {
  TRANSFER_SAMPLE_ROWS,
  fieldNameOf,
  isKeyCandidate,
  loadSource,
  mapRows,
  proposeSchema,
  runTransfer,
  suggestMapping,
  targetSchema,
  transferValue,
} from '../../services/db-transfer.js';
import {
  createTransferSchedule,
  listTransferSchedules,
} from '../../services/db-transfer-schedule.js';
import { parseId, validateBody } from './shared.js';

/**
 * Import from an external database (ADR 0233):
 * preview (columns, suggested data model or mapping to the existing table, first rows,
 * what the field check would reject) and import (create table via the DDL service, rows via
 * the record store — with a snapshot on “Replace”, ADR 0232). Admin-only via the `adminRouter`.
 */
export const dbTransferRouter = Router();

dbTransferRouter.post(
  '/apps/:appId/db/transfer/preview',
  validateBody(dbTransferPreviewSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const input = req.body as DbTransferPreviewInput;
    const { connectorId, source, collection } = input;
    const loaded = await loadSource(appId, connectorId, source);
    const existing = collection ? await targetSchema(appId, collection) : null;
    const proposal = proposeSchema(loaded.columns, loaded.rows);
    // The admin's settings take precedence; without them the suggestion.
    const schema = existing ?? input.create ?? proposal.schema;
    const mapping =
      input.mapping ??
      (existing ? suggestMapping(loaded.columns, existing.fields) : proposal.mapping);
    // For an existing table with a key field: the column that points to it.
    const keyColumn =
      input.keyColumn !== undefined
        ? input.keyColumn
        : existing
          ? (mapping.find((m) => m.field === existing.keyField)?.column ?? null)
          : proposal.keyColumn;
    const mapped = mapRows(loaded.rows, mapping, schema, keyColumn ?? undefined);
    const typeOf = new Map(loaded.columns.map((c) => [c.column, c.fieldType]));
    res.json({
      data: {
        connector: { id: loaded.connector.id, name: loaded.connector.name },
        total: loaded.rows.length,
        columns: loaded.columns,
        target: existing
          ? { collection, exists: true, schema: existing }
          : {
              collection:
                collection ||
                fieldNameOf(source.kind === 'table' ? source.name : 'uebernahme', new Set()),
              exists: false,
              schema,
            },
        mapping,
        keyColumn,
        sample: loaded.rows
          .slice(0, TRANSFER_SAMPLE_ROWS)
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([k, v]) => [k, transferValue(v, typeOf.get(k) ?? 'text')])
            )
          ),
        issues: mapped.issues,
        withoutKey: mapped.withoutKey,
        duplicateKeys: mapped.duplicateKeys,
        // Which columns qualify as a key (gapless, unique) — the selection offers only those.
        keyCandidates: loaded.columns
          .filter((c) => isKeyCandidate(loaded.rows, c.column))
          .map((c) => c.column),
      },
    });
  }
);

dbTransferRouter.post(
  '/apps/:appId/db/transfer',
  validateBody(dbTransferSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const input = req.body as DbTransferInput;
    res.json({ data: await runTransfer(appId, input, { username: req.auth!.username }) });
  }
);

// Reconcile regularly (ADR 0242): a workflow with a schedule and the step `db_transfer`.
dbTransferRouter.post(
  '/apps/:appId/db/transfer/schedule',
  validateBody(dbTransferScheduleSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const created = await createTransferSchedule(
      appId,
      req.body as DbTransferScheduleInput,
      req.auth!.username
    );
    res.status(201).json({ data: created });
  }
);

dbTransferRouter.get('/apps/:appId/db/transfer/schedules', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = typeof req.query['collection'] === 'string' ? req.query['collection'] : '';
  res.json({ data: await listTransferSchedules(appId, collection || undefined) });
});
