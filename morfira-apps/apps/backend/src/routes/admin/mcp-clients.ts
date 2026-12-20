import { Router } from 'express';
import {
  createMcpClientSchema,
  persoenlicheZugaengeSchalterSchema,
  updateMcpClientSchema,
} from '@morfira/zod-schemas';
import type { CreateMcpClientInput, UpdateMcpClientInput } from '@morfira/zod-schemas';

import {
  createMcpClient,
  listMcpClients,
  revokeMcpClient,
  updateMcpClient,
} from '../../services/mcp-clients.js';
import { listMcpLaeufe } from '../../services/ai/ai-runs.js';
import {
  BAUEN_KEY,
  bauenErlaubt,
  PERSOENLICHE_ZUGAENGE_KEY,
  persoenlicheZugaengeErlaubt,
  setInstanceSetting,
} from '../../services/instance-settings.js';
import { DCR_KEY, dcrAn } from '../../services/oauth.js';
import { laufAenderungen } from '../../services/records/lauf-ruecknahme.js';
import { validateBody, AppError, audit, parseId, isUniqueViolation } from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';

/**
 * Administration of the MCP accesses (migration 106). Admin-only like the whole `/api/admin` space.
 *
 * Every change to an access is audited — who gave or withdrew access to in-house data from whom and
 * when is exactly the question that is asked first in an emergency.
 */
export const mcpClientsRouter = Router();

mcpClientsRouter.get('/mcp-clients', async (_req, res) => {
  res.json({ data: await listMcpClients() });
});

/**
 * GET /api/admin/mcp-clients/runs — the latest action calls of the accesses (ADR 0254) with their
 * data changes. Rolling back goes via `/api/admin/ai-runs/:id/data-rollback`.
 */
mcpClientsRouter.get('/mcp-clients/runs', async (_req, res) => {
  const laeufe = await listMcpLaeufe(30);
  res.json({
    data: await Promise.all(
      laeufe.map(async (l) => ({ ...l, dataChanges: await laufAenderungen(l.runId) }))
    ),
  });
});

/**
 * GET/PUT /api/admin/mcp-settings — the instance switch for personal accesses (ADR 0423, E17).
 * Off by default. When switched off, existing personal accesses also no longer apply (`mcp/client.ts`).
 */
/** The three switches of the agent accesses, as the administration shows them. */
async function mcpSchalter() {
  return {
    persoenlicheZugaenge: await persoenlicheZugaengeErlaubt(),
    dcr: await dcrAn(),
    bauen: await bauenErlaubt(),
  };
}

mcpClientsRouter.get('/mcp-settings', async (_req, res) => {
  res.json({ data: await mcpSchalter() });
});

mcpClientsRouter.put(
  '/mcp-settings',
  validateBody(persoenlicheZugaengeSchalterSchema),
  async (req, res) => {
    const { erlaubt, dcr, bauen } = req.body as {
      erlaubt?: boolean;
      dcr?: boolean;
      bauen?: boolean;
    };
    for (const [key, wert] of [
      [PERSOENLICHE_ZUGAENGE_KEY, erlaubt],
      [DCR_KEY, dcr],
      [BAUEN_KEY, bauen],
    ] as const) {
      if (wert === undefined) continue;
      await setInstanceSetting(key, String(wert), req.auth!.username);
      await audit({
        username: req.auth!.username,
        action: 'update',
        objectType: 'instance_setting',
        objectId: key,
        after: { wert },
      });
    }
    res.json({ data: await mcpSchalter() });
  }
);

mcpClientsRouter.post('/mcp-clients', validateBody(createMcpClientSchema), async (req, res) => {
  const input = req.body as CreateMcpClientInput;
  try {
    // Whoever creates it answers for it as long as nobody else is named (ADR 0420, E7).
    const { client, token } = await createMcpClient({
      ...input,
      verantwortlich: input.verantwortlich ?? req.auth!.username,
    });
    await audit({
      username: req.auth!.username,
      action: 'create',
      objectType: 'mcp_client',
      objectId: client.id,
      after: {
        name: client.name,
        scopes: client.scopes,
        appIds: client.appIds,
        fachrolle: client.fachrolle,
        verantwortlich: client.verantwortlich,
        alleZeilen: client.alleZeilen,
      },
    });
    // The plain-text token leaves the server exactly here — afterwards only the hash exists.
    res.status(201).json({ data: { ...client, token } });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw nameVergeben('Ein Zugang mit diesem Namen existiert bereits.', input.name);
    }
    throw err;
  }
});

mcpClientsRouter.put('/mcp-clients/:id', validateBody(updateMcpClientSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const updated = await updateMcpClient(id, req.body as UpdateMcpClientInput);
  if (!updated)
    throw new AppError(404, 'NOT_FOUND', 'Access not found.').withMessageKey(
      'serverErrors.adminMcpClients.accessNotFound'
    );
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'mcp_client',
    objectId: id,
    after: {
      scopes: updated.scopes,
      appIds: updated.appIds,
      fachrolle: updated.fachrolle,
      verantwortlich: updated.verantwortlich,
      alleZeilen: updated.alleZeilen,
      isActive: updated.isActive,
    },
  });
  res.json({ data: updated });
});

mcpClientsRouter.delete('/mcp-clients/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const ok = await revokeMcpClient(id);
  if (!ok)
    throw new AppError(404, 'NOT_FOUND', 'Access not found or already revoked.').withMessageKey(
      'serverErrors.adminMcpClients.accessNotFoundOrRevoked'
    );
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'mcp_client',
    objectId: id,
  });
  res.json({ data: { revoked: true } });
});
