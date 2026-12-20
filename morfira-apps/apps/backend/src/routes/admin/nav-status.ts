import { Router } from 'express';

import { pool, getOpsStatus, readAlertThresholds } from './shared.js';
import { evaluateOpsAlerts } from '../../services/ops/alerts.js';
import { betriebsCheckStand } from '../../services/betriebs-check/index.js';

/**
 * Feedback channel into the admin menu (ADR 0098): open access requests and active operations alarms as
 * **one** set of counters.
 *
 * Both were invisible in the menu — you had to open the page to find out that there is something
 * to do there. It should be exactly the other way around: the menu says where something lies, and you open only
 * what has something.
 *
 * **One endpoint, not two.** A menu that fires one query per entry gets more expensive with every
 * further counter; here it stays at one request per `staleTime` window. The alarm count
 * arises from the same pure evaluation that the 15-minute ticker also uses
 * (`evaluateOpsAlerts`) — a second definition of “active alarm” would be the sure way
 * to let menu and email drift apart.
 */
export const navStatusRouter = Router();

export interface NavStatus {
  /** Open (`pending`) access requests — for the selected app, otherwise across all. */
  openAccessRequests: number;
  /** Active operations alarms (disk, backup age, disrupted document intake). */
  activeAlerts: number;
  /**
   * Open important items of the operations check (ADR 0376) — includes the alarms (as one item
   * “Betriebsalarme” (operations alarms), the backup as its own) and in addition dev login, keys, HTTPS and the
   * alarm recipient. `null` if the check could not be computed. The menu shows this number:
   * the start screen that otherwise carries it never appears on an instance with a start app.
   */
  offeneBetriebspunkte: number | null;
}

/** `?appId=` is optional; anything other than a positive integer counts as “not set”. */
function parseAppId(raw: unknown): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = typeof value === 'string' ? parseInt(value, 10) : NaN;
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

// GET /api/admin/nav-status?appId= — counters for the badges in the admin menu.
navStatusRouter.get('/nav-status', async (req, res) => {
  const appId = parseAppId(req.query['appId']);

  const [requests, status, thresholds, check] = await Promise.all([
    appId === null
      ? pool.query<{ count: string }>(
          "SELECT COUNT(*) AS count FROM app.application_access_request WHERE status = 'pending'"
        )
      : pool.query<{ count: string }>(
          "SELECT COUNT(*) AS count FROM app.application_access_request WHERE status = 'pending' AND app_id = $1",
          [appId]
        ),
    getOpsStatus(),
    readAlertThresholds(),
    // From the intermediate state (5 min): a run also queries the release feed — not on every menu.
    betriebsCheckStand().catch(() => null),
  ]);

  const data: NavStatus = {
    openAccessRequests: Number(requests.rows[0]?.count ?? 0),
    activeAlerts: evaluateOpsAlerts(status, thresholds).length,
    offeneBetriebspunkte: check?.offenMuss ?? null,
  };
  res.json({ data });
});
