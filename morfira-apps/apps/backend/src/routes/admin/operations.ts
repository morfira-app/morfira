import { Router } from 'express';
import {
  AppError,
  audit,
  getOpsStatus,
  readAlertThresholds,
  checkForUpdate,
  getInstanceSetting,
  setInstanceSetting,
  deleteInstanceSetting,
  parseId,
  pool,
} from './shared.js';
import { BETREIBER_KEY, betreiber } from '../../services/instance-settings.js';
import {
  createAiBudgetSchema,
  updateAiBudgetSchema,
  aiUsageTimezoneSchema,
  aiPriceSchema,
  aiExchangeRateSchema,
  aiCostCurrencySchema,
  currencyCodeSchema,
  type CreateAiBudgetInput,
  type UpdateAiBudgetInput,
  type AiUsageTimezoneInput,
  type AiPriceInput,
  type AiExchangeRateInput,
  type AiCostCurrencyInput,
} from '@morfira/zod-schemas';
import { validateBody } from '../../middleware/validate.js';
import { getSetupStatus } from '../../services/setup-status.js';
import {
  bestaetigeWurzel,
  erhebeWurzelStand,
  type WurzelStand,
} from '../../services/ops/wurzelzertifikat.js';
import { fetchCorePrivacy } from '../../services/ai/core-status.js';
import { holeCoreKosten } from '../../services/ai/core-kosten.js';
import {
  AI_USAGE_TIMEZONE_KEY,
  getAiUsageOverview,
  isTimezoneName,
} from '../../services/ai/ai-usage.js';
import {
  createAiBudget,
  deleteAiBudget,
  getAiBudget,
  listAiBudgets,
  updateAiBudget,
} from '../../services/ai/ai-budget.js';
import {
  AI_COST_CURRENCY_KEY,
  createAiPrice,
  deleteAiPrice,
  deleteExchangeRate,
  getAiPrice,
  instanceCurrency,
  listAiPrices,
  listExchangeRates,
  previewCostBackfill,
  runCostBackfill,
  setExchangeRate,
  updateAiPrice,
} from '../../services/ai/ai-cost.js';
import { readSlowSourceMs, resetSlowSourceCache } from '../../services/diagnostics/thresholds.js';
import { getAiPiiOverview } from '../../services/ai/ai-pii-sicht.js';
import {
  ALARM_TEST_SETTING,
  alarmTestFuer,
  betriebsCheckStand,
  parseAlarmTests,
  verwirfBetriebsCheckStand,
} from '../../services/betriebs-check/index.js';
import { isEmailConfigured, mailFehlerTeile, sendEmail } from '../../services/email.js';
import { logger } from '../../logger.js';
import { betriebsSprache, text } from '../../services/texte/index.js';
import { erzeugeStatusbericht } from '../../services/betreuung/statusbericht.js';
import {
  ALARM_EMAIL_ALT_KEY,
  ALARM_EMPFAENGER_KEY,
  leseAlarmEmpfaenger,
  pruefeAlarmEmpfaenger,
} from '../../services/ops/alarm-empfaenger.js';
import { holeCoreEreignisse } from '../../services/ops/core-ereignisse.js';
import { benachrichtigungsUebersicht } from '../../services/ops/benachrichtigungen.js';

/**
 * Admin API of the operations panel (ADR 0047): the operations status
 * (disk/backup age/migrations/error rate/intake) as one read aggregate plus the
 * alert settings (recipient email + thresholds) that the 15-minute ticker
 * (`services/ops/alerts.ts`) evaluates. Read-only except for the alert settings.
 */
export const operationsRouter = Router();

async function alertSettings() {
  const [thresholds, alertEmails, slowSourceMs, alertTest, betreiberName] = await Promise.all([
    readAlertThresholds(),
    leseAlarmEmpfaenger(getInstanceSetting),
    // The diagnostics threshold sits with the operations thresholds (ADR 0144/0047): it belongs to the
    // operator, not the deployment — an env knob would be the wrong place.
    readSlowSourceMs(),
    getInstanceSetting(ALARM_TEST_SETTING),
    betreiber(),
  ]);
  const tests = parseAlarmTests(alertTest);
  const erste = alertEmails[0] ?? null;
  return {
    // The recipient list (ADR 0465); `alertEmail` is its first entry — for older callers.
    alertEmails,
    alertEmail: erste,
    // Who answers for schedule jobs, house keys and webhooks without a responsible person of their own
    // (ADR 0420).
    betreiber: betreiberName,
    ...thresholds,
    slowSourceMs,
    // Whether any mail can leave the house at all, and when one last arrived (ADR 0377).
    smtpConfigured: isEmailConfigured(),
    // Per address the most recent successful test mail; `alertTest` that of the first entry (as before).
    alertTests: tests,
    alertTest: erste ? alarmTestFuer(tests, erste) : null,
  };
}

// GET /api/admin/operations — operations status + alert settings for the “Betrieb” (operations) panel.
operationsRouter.get('/operations', async (_req, res) => {
  const [status, alerts] = await Promise.all([getOpsStatus(), alertSettings()]);
  res.json({ data: { status, alerts } });
});

/**
 * GET /api/admin/operations/setup — commissioning status (`services/setup-status.ts`).
 *
 * Separate from `/operations`: that holds the **continuous monitoring** of a running instance, this
 * the **setup** — questions that are answered exactly once. Separate endpoints because the
 * start screen needs only this one and should not trigger the full operations aggregation (disk `statfs`,
 * migration state, 24-hour error rates).
 */
operationsRouter.get('/operations/setup', async (req, res) => {
  // The asker does not count as a person to whom Knowledge is released if they are admin (ADR 0455) —
  // even when they are one only via a group from OIDC/LDAP that the server does not store.
  const auth = req.auth;
  res.json({
    data: await getSetupStatus(
      auth ? { username: auth.username, isAdmin: auth.isAdmin === true } : undefined
    ),
  });
});

/**
 * GET /api/admin/operations/check — the operations check (ADR 0376): every registered check with
 * status, severity and a target for fixing it, plus the overall traffic light. Read-only; a check that throws
 * or hangs comes back as `unbekannt` (unknown), never as an error of the whole page.
 */
operationsRouter.get('/operations/check', async (_req, res) => {
  // Always fresh — and with it also the state the menu reads (`nav-status`).
  res.json({ data: await betriebsCheckStand(0) });
});

/** What the notice and the confirmation show (ADR 0584). Only public things: address and root. */
function wurzelAntwort(s: WurzelStand) {
  const info = s.abruf?.ausgeliefert ? s.abruf.info : null;
  return {
    adresse: s.origin,
    interneCa: !!s.origin && !s.serverVertraut,
    ausgeliefert: !!info,
    passtZurKette: s.passtZurKette,
    fingerabdruck: info?.fingerabdruck ?? null,
    fingerabdruckSha1: info?.fingerabdruckSha1 ?? null,
    name: info?.name ?? null,
    gueltigBis: info?.gueltigBis.toISOString() ?? null,
    gemerkt: s.gemerkt,
    // Only a remembered and unchanged root belongs on a notice.
    bestaetigt: !!info && s.passtZurKette && s.gemerkt?.fingerabdruck === info.fingerabdruck,
  };
}

/**
 * GET /api/admin/operations/wurzelzertifikat — the root of the own CA for the notice and the
 * confirmation of a change (ADR 0584). Remembers nothing: only the operations check does that.
 */
operationsRouter.get('/operations/wurzelzertifikat', async (_req, res) => {
  res.json({ data: wurzelAntwort(await erhebeWurzelStand(false)) });
});

/**
 * POST /api/admin/operations/wurzelzertifikat/bestaetigen { fingerabdruck } — the admin confirms
 * a new root. Only exactly the one that is being delivered now and fits the chain is accepted.
 * The fingerprint in the call proves that the admin saw this one and not one that changed
 * between display and click.
 */
operationsRouter.post('/operations/wurzelzertifikat/bestaetigen', async (req, res) => {
  const fp = (req.body as { fingerabdruck?: unknown } | undefined)?.fingerabdruck;
  if (typeof fp !== 'string' || !/^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/.test(fp)) {
    throw new AppError(400, 'BAD_REQUEST', 'fingerabdruck: SHA-256 as AA:BB:…').withMessageKey(
      'serverErrors.operations.fingerprintFormat'
    );
  }
  const stand = await erhebeWurzelStand(false);
  const info = stand.abruf?.ausgeliefert ? stand.abruf.info : null;
  if (!info || !stand.passtZurKette || info.fingerabdruck !== fp) {
    throw new AppError(
      409,
      'CONFLICT',
      "The served root is a different one or does not match the server's chain"
    ).withMessageKey('serverErrors.operations.rootMismatch');
  }
  const vorher = stand.gemerkt;
  const gemerkt = await bestaetigeWurzel(fp, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    objectId: 'tls.wurzel',
    before: vorher,
    after: gemerkt,
  });
  res.json({ data: wurzelAntwort({ ...stand, gemerkt }) });
});

/**
 * GET /api/admin/operations/statusbericht — the status report of the instance (ADR 0513), exactly as
 * a caretaker would receive it: only numbers, timestamps and keys, checked against the contract. Phase 1
 * sends nothing; the page “Was sieht mein Betreuer?” (What does my caretaker see?) shows it verbatim.
 */
operationsRouter.get('/operations/statusbericht', async (_req, res) => {
  res.json({ data: await erzeugeStatusbericht() });
});

/**
 * POST /api/admin/operations/test-mail `{ email? }` — a test mail to the alarm recipients (ADR 0377,
 * since ADR 0465 to a list): without `email` to **every** address of the list, with `email` only to this one
 * (it must be in the list — no sending to arbitrary addresses via this path).
 *
 * “Address entered” meant “alarms arrive” until ADR 0377 — but in the bundle no mail could leave the
 * house, and the error ended up only in the log. Only a successful test mail turns an
 * address green; it is remembered **per address**, so that a new one counts as untested again. A
 * failure is a response (`ok: false` with a reason per address in `results`), not a server error; the
 * fields of the first failure are additionally at the top (as until ADR 0465 for the one address).
 */
operationsRouter.post('/operations/test-mail', async (req, res) => {
  const liste = await leseAlarmEmpfaenger(getInstanceSetting);
  if (liste.length === 0)
    throw new AppError(400, 'BAD_REQUEST', 'No alert address configured').withMessageKey(
      'serverErrors.operations.noAlertAddress'
    );
  const gewuenscht = (req.body as { email?: unknown } | undefined)?.email;
  let ziele = liste;
  if (gewuenscht !== undefined && gewuenscht !== null) {
    const treffer =
      typeof gewuenscht === 'string'
        ? liste.find((a) => a.toLowerCase() === gewuenscht.trim().toLowerCase())
        : undefined;
    if (!treffer) {
      throw new AppError(400, 'BAD_REQUEST', 'email must be one of the alert recipients');
    }
    ziele = [treffer];
  }
  if (!isEmailConfigured()) {
    res.json({ data: { ok: false, error: 'No email delivery configured (SMTP_HOST missing)' } });
    return;
  }
  const results: Array<Record<string, unknown> & { email: string; ok: boolean }> = [];
  for (const email of ziele) {
    try {
      await sendEmail({
        to: email,
        // In the instance language, like the alerts it stands in for (ADR 0592).
        subject: text(betriebsSprache(), 'betrieb.testAlarmBetreff'),
        body: text(betriebsSprache(), 'betrieb.testAlarmText'),
        // With OAuth2 fetch the token fresh: the test mail should show the current state (ADR 0438).
        freshToken: true,
      });
      results.push({ email, ok: true, at: new Date().toISOString() });
    } catch (err) {
      // The stage (ADR 0438): token fetch, login at the mail server or sending — so that nobody looks at the
      // wrong service. Structured: kind and parts; the UI forms the sentence.
      const teile = mailFehlerTeile(err);
      logger.warn({ err, stage: teile.stage }, 'test mail failed');
      results.push({
        email,
        ok: false,
        ...teile,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  const gelungen = results.flatMap((r) =>
    r.ok && typeof r['at'] === 'string' ? [{ email: r.email, at: r['at'] }] : []
  );
  if (gelungen.length > 0) {
    const bisher = parseAlarmTests(await getInstanceSetting(ALARM_TEST_SETTING));
    const neu = new Map(bisher.map((t) => [t.email.toLowerCase(), t]));
    for (const g of gelungen) neu.set(g.email.toLowerCase(), { email: g.email, at: g.at });
    await setInstanceSetting(
      ALARM_TEST_SETTING,
      JSON.stringify([...neu.values()]),
      req.auth!.username
    );
    verwirfBetriebsCheckStand();
  }
  const fehlschlag = results.find((r) => !r.ok);
  res.json({
    data: { ...(fehlschlag ?? gelungen[0] ?? {}), ok: fehlschlag === undefined, results },
  });
});

/**
 * GET /api/admin/operations/notifications — “Who gets what?” (ADR 0465): recipient list, alarms of the
 * apps, events of Core with their handling, channels and rules in Core, alarm workflows. Read-only;
 * a Core that cannot be reached is a part of the response, not an error.
 */
operationsRouter.get('/operations/notifications', async (_req, res) => {
  res.json({ data: await benachrichtigungsUebersicht() });
});

/**
 * POST /api/admin/operations/core-events/import — fetch the events of Core now and deliver them
 * (ADR 0465), instead of waiting for the minute cycle. Reads from Core, writes `core_ereignis`.
 */
operationsRouter.post('/operations/core-events/import', async (_req, res) => {
  res.json({ data: await holeCoreEreignisse() });
});

/**
 * GET /api/admin/operations/ai-usage — the AI usage (ADR 0180):
 * today and the last 30 days, total and per app, cost bearer, kind and model, plus the
 * daily course. One source (`ai_usage`), no sum over `ai_run` and the audit log.
 *
 * Admins only — the whole router hangs behind `requireAdmin`, and that is not incidental here:
 * the cost bearers are user names, and who asks how much is information about people.
 */
operationsRouter.get('/operations/ai-usage', async (_req, res) => {
  res.json({ data: await getAiUsageOverview() });
});

/**
 * GET /api/admin/operations/ai-usage/pii — the measurement mode of the PII protection (ADR 0186): how many
 * personal-data patterns and files went to external connections, today and in 30 days, per type,
 * app, kind and connection. Only counts, never values. Admin-only like the whole router — where in operations
 * personal data appears is itself information worth protecting.
 */
operationsRouter.get('/operations/ai-usage/pii', async (_req, res) => {
  res.json({ data: await getAiPiiOverview() });
});

/**
 * GET /api/admin/operations/ai-usage/core-privacy — which setups of Morfira Core leave the house
 * and how Core protects them (Core ADR-052). Core classifies Apps as
 * local; what Core passes on is decided by Core and reported here. Only settings, never contents.
 */
operationsRouter.get('/operations/ai-usage/core-privacy', async (_req, res) => {
  res.json({ data: await fetchCorePrivacy() });
});

/**
 * POST /api/admin/operations/ai-usage/core-import — fetch the own runs of Core **now** instead of
 * on the next pass of the ticker (ADR 0463). The same function as the ticker, idempotent; without
 * Core or with an unreachable Core no error, but the state. Admin-only like the router; the
 * general admin trail records who fetched.
 */
operationsRouter.post('/operations/ai-usage/core-import', async (_req, res) => {
  res.json({ data: await holeCoreKosten() });
});

// ── AI quota (ADR 0181) ────────────────────────────────────────────────────────────────────────
// Only for global admins like everything here (the router hangs behind `requireAdmin`): the rules name
// user names, and whoever sets a limit decides over everybody's AI. Every change writes a
// targeted audit entry with before/after — so the general admin trail (ADR 0174) stays silent,
// instead of recording the same change a second time without content.

// GET /api/admin/operations/ai-budgets — all rules with their state today (ok/warning/exhausted).
operationsRouter.get('/operations/ai-budgets', async (_req, res) => {
  res.json({ data: await listAiBudgets() });
});

// POST /api/admin/operations/ai-budgets — create a rule (one per scope).
operationsRouter.post(
  '/operations/ai-budgets',
  validateBody(createAiBudgetSchema),
  async (req, res) => {
    const input = req.body as CreateAiBudgetInput;
    const username = req.auth!.username;
    const regel = await createAiBudget(input, username);
    await audit({
      username,
      action: 'create',
      objectType: 'ai_budget',
      objectId: regel['id'] as number,
      after: regel,
    });
    res.status(201).json({ data: regel });
  }
);

// PUT /api/admin/operations/ai-budgets/:id — limits, threshold, enforcement, activity (scope stays).
operationsRouter.put(
  '/operations/ai-budgets/:id',
  validateBody(updateAiBudgetSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const username = req.auth!.username;
    const vorher = await getAiBudget(id);
    if (!vorher) throw new AppError(404, 'NOT_FOUND', 'AI budget rule not found');
    const nachher = await updateAiBudget(id, req.body as UpdateAiBudgetInput, username);
    if (!nachher) throw new AppError(404, 'NOT_FOUND', 'AI budget rule not found');
    await audit({
      username,
      action: 'update',
      objectType: 'ai_budget',
      objectId: id,
      before: vorher,
      after: nachher,
    });
    res.json({ data: nachher });
  }
);

// DELETE /api/admin/operations/ai-budgets/:id
operationsRouter.delete('/operations/ai-budgets/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const vorher = await deleteAiBudget(id);
  if (!vorher) throw new AppError(404, 'NOT_FOUND', 'AI budget rule not found');
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'ai_budget',
    objectId: id,
    before: vorher,
  });
  res.json({ data: { id } });
});

/**
 * PUT /api/admin/operations/ai-usage/timezone { timezone } — when a “day” of the quota and of the
 * view begins (`ai.usage.timezone`). Only named IANA zones, and only those PostgreSQL also
 * knows: the day is calculated there (`AT TIME ZONE`), and a zone that only Node understands would make
 * every check fail. The canonical name is stored (`europe/berlin` → `Europe/Berlin`).
 */
operationsRouter.put(
  '/operations/ai-usage/timezone',
  validateBody(aiUsageTimezoneSchema),
  async (req, res) => {
    const { timezone } = req.body as AiUsageTimezoneInput;
    if (!isTimezoneName(timezone)) {
      throw new AppError(400, 'VALIDATION_ERROR', `Unknown time zone: ${timezone}`);
    }
    const kanonisch = new Intl.DateTimeFormat('en', { timeZone: timezone }).resolvedOptions()
      .timeZone;
    try {
      await pool.query('SELECT now() AT TIME ZONE $1', [kanonisch]);
    } catch {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Time zone not known to the database: ${timezone}`
      );
    }
    const username = req.auth!.username;
    const vorher = await getInstanceSetting(AI_USAGE_TIMEZONE_KEY);
    await setInstanceSetting(AI_USAGE_TIMEZONE_KEY, kanonisch, username);
    await audit({
      username,
      action: 'update',
      objectType: 'instance_setting',
      before: { [AI_USAGE_TIMEZONE_KEY]: vorher },
      after: { [AI_USAGE_TIMEZONE_KEY]: kanonisch },
    });
    res.json({ data: { timezone: kanonisch } });
  }
);

// ── AI costs in the instance currency (ADR 0182) ─────────────────────────────────────────────────
// Price list, exchange rates and instance currency — everything that turns tokens into money, in one
// place, next to the view that shows which models have no price yet. Only for global admins
// like everything here; every change writes a targeted audit entry (the admin trail then stays silent).

/** A currency from the path, checked as in the body (`USD`, not `usd` or `US$`). */
function waehrungAusPfad(param: string | string[] | undefined): string {
  const roh = Array.isArray(param) ? (param[0] ?? '') : (param ?? '');
  const r = currencyCodeSchema.safeParse(roh);
  if (!r.success) throw new AppError(400, 'VALIDATION_ERROR', `Invalid currency: ${roh}`);
  return r.data;
}

// GET /api/admin/operations/ai-costs — instance currency, rates (with last maintenance) and price list.
operationsRouter.get('/operations/ai-costs', async (_req, res) => {
  const [currency, rates, prices] = await Promise.all([
    instanceCurrency(),
    listExchangeRates(),
    listAiPrices(),
  ]);
  res.json({ data: { currency, rates, prices } });
});

/**
 * PUT /api/admin/operations/ai-costs/currency { currency } — the instance currency (`ai.cost.currency`).
 * Stored amounts stay as they are (per call in their currency); only the conversion and the
 * comparison with cost limits follow the new currency. Rates into the old target currency stay,
 * but no longer apply — the administration shows them separately.
 */
operationsRouter.put(
  '/operations/ai-costs/currency',
  validateBody(aiCostCurrencySchema),
  async (req, res) => {
    const { currency } = req.body as AiCostCurrencyInput;
    const username = req.auth!.username;
    const vorher = await getInstanceSetting(AI_COST_CURRENCY_KEY);
    await setInstanceSetting(AI_COST_CURRENCY_KEY, currency, username);
    await audit({
      username,
      action: 'update',
      objectType: 'instance_setting',
      before: { [AI_COST_CURRENCY_KEY]: vorher },
      after: { [AI_COST_CURRENCY_KEY]: currency },
    });
    res.json({ data: { currency } });
  }
);

// PUT /api/admin/operations/ai-costs/rates/:currency { rate } — 1 <currency> = rate <instance currency>.
operationsRouter.put(
  '/operations/ai-costs/rates/:currency',
  validateBody(aiExchangeRateSchema),
  async (req, res) => {
    const von = waehrungAusPfad(req.params['currency']);
    const nach = await instanceCurrency();
    if (von === nach) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${von} is the instance currency — it needs no rate`
      );
    }
    const username = req.auth!.username;
    const { rate } = req.body as AiExchangeRateInput;
    const { before, after } = await setExchangeRate(von, nach, rate, username);
    await audit({
      username,
      action: before ? 'update' : 'create',
      objectType: 'ai_exchange_rate',
      objectId: `${von}/${nach}`,
      ...(before ? { before } : {}),
      after,
    });
    res.json({ data: after });
  }
);

// DELETE /api/admin/operations/ai-costs/rates/:from/:to
operationsRouter.delete('/operations/ai-costs/rates/:from/:to', async (req, res) => {
  const von = waehrungAusPfad(req.params['from']);
  const nach = waehrungAusPfad(req.params['to']);
  const vorher = await deleteExchangeRate(von, nach);
  if (!vorher) throw new AppError(404, 'NOT_FOUND', 'Exchange rate not found');
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'ai_exchange_rate',
    objectId: `${von}/${nach}`,
    before: vorher,
  });
  res.json({ data: { from: von, to: nach } });
});

// POST /api/admin/operations/ai-costs/prices — a price per connection + model (or fallback).
operationsRouter.post(
  '/operations/ai-costs/prices',
  validateBody(aiPriceSchema),
  async (req, res) => {
    const username = req.auth!.username;
    const preis = await createAiPrice(req.body as AiPriceInput, username);
    await audit({
      username,
      action: 'create',
      objectType: 'ai_price',
      objectId: preis.id,
      after: preis,
    });
    res.status(201).json({ data: preis });
  }
);

// PUT /api/admin/operations/ai-costs/prices/:id — affects only future calls (snapshot).
operationsRouter.put(
  '/operations/ai-costs/prices/:id',
  validateBody(aiPriceSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const username = req.auth!.username;
    const vorher = await getAiPrice(id);
    if (!vorher) throw new AppError(404, 'NOT_FOUND', 'Price not found');
    const nachher = await updateAiPrice(id, req.body as AiPriceInput, username);
    if (!nachher) throw new AppError(404, 'NOT_FOUND', 'Price not found');
    await audit({
      username,
      action: 'update',
      objectType: 'ai_price',
      objectId: id,
      before: vorher,
      after: nachher,
    });
    res.json({ data: nachher });
  }
);

// DELETE /api/admin/operations/ai-costs/prices/:id
operationsRouter.delete('/operations/ai-costs/prices/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const vorher = await deleteAiPrice(id);
  if (!vorher) throw new AppError(404, 'NOT_FOUND', 'Price not found');
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'ai_price',
    objectId: id,
    before: vorher,
  });
  res.json({ data: { id } });
});

/**
 * GET /api/admin/operations/ai-costs/backfill — preview of the recalculation: rows without costs per
 * connection and model, the price that would apply, and the amount. Changes nothing (hence GET).
 */
operationsRouter.get('/operations/ai-costs/backfill', async (_req, res) => {
  res.json({ data: await previewCostBackfill() });
});

/**
 * POST /api/admin/operations/ai-costs/backfill — run the recalculation: only rows without costs,
 * with the price maintained today, marked as `price_list`. Explicitly triggered (preview
 * and follow-up question in the UI), never automatically; a second run no longer changes anything that already has
 * costs. One audit entry with row count and amounts per currency.
 */
operationsRouter.post('/operations/ai-costs/backfill', async (req, res) => {
  const ergebnis = await runCostBackfill();
  await audit({
    username: req.auth!.username,
    action: 'recalculate_cost',
    objectType: 'ai_usage',
    after: ergebnis,
  });
  res.json({ data: ergebnis });
});

// GET /api/admin/operations/update-check — version check against the release feed (ADR 0048).
// External I/O with a timeout; an unreachable feed (private repo, offline operation) degrades
// to `feedError` instead of an error status.
operationsRouter.get('/operations/update-check', async (_req, res) => {
  res.json({ data: await checkForUpdate() });
});

// PUT /api/admin/operations/alert-settings { alertEmails?, alertEmail?, diskAlertPercent?, backupAlertHours? }
operationsRouter.put('/operations/alert-settings', async (req, res) => {
  const body = req.body as {
    alertEmails?: unknown;
    alertEmail?: unknown;
    diskAlertPercent?: unknown;
    backupAlertHours?: unknown;
    slowSourceMs?: unknown;
    betreiber?: unknown;
  };
  const username = req.auth!.username;

  // The operator (ADR 0420): a login name; empty removes the designation.
  if (body.betreiber !== undefined) {
    if (body.betreiber !== null && typeof body.betreiber !== 'string') {
      throw new AppError(400, 'BAD_REQUEST', 'betreiber must be a string or null');
    }
    const name = typeof body.betreiber === 'string' ? body.betreiber.trim() : '';
    if (name.length > 200) throw new AppError(400, 'BAD_REQUEST', 'betreiber is too long');
    if (name) await setInstanceSetting(BETREIBER_KEY, name, username);
    else await deleteInstanceSetting(BETREIBER_KEY);
  }

  // The recipient list (ADR 0465): `alertEmails` as a list — or, as until then, `alertEmail` as one
  // address (then it is the whole list). `ops.alertEmail` mirrors the first entry for an
  // older backend (rollback).
  const eingabe = body.alertEmails !== undefined ? body.alertEmails : body.alertEmail;
  if (eingabe !== undefined) {
    let liste: string[];
    try {
      liste = pruefeAlarmEmpfaenger(
        typeof eingabe === 'string' && !eingabe.trim() ? null : eingabe
      );
    } catch (err) {
      throw new AppError(400, 'BAD_REQUEST', err instanceof Error ? err.message : String(err));
    }
    if (liste.length > 0) {
      await setInstanceSetting(ALARM_EMPFAENGER_KEY, JSON.stringify(liste), username);
      await setInstanceSetting(ALARM_EMAIL_ALT_KEY, liste[0]!, username);
    } else {
      await deleteInstanceSetting(ALARM_EMPFAENGER_KEY);
      await deleteInstanceSetting(ALARM_EMAIL_ALT_KEY);
    }
  }

  const numeric: Array<
    [
      key: 'diskAlertPercent' | 'backupAlertHours' | 'slowSourceMs',
      setting: string,
      min: number,
      max: number,
    ]
  > = [
    ['diskAlertPercent', 'ops.diskAlertPercent', 50, 99],
    ['backupAlertHours', 'ops.backupAlertHours', 1, 720],
    ['slowSourceMs', 'diagnostics.slowSourceMs', 100, 120_000],
  ];
  for (const [key, setting, min, max] of numeric) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      throw new AppError(400, 'BAD_REQUEST', `${key} must be an integer between ${min} and ${max}`);
    }
    await setInstanceSetting(setting, String(value), username);
    // The threshold is cached — a change must take effect immediately, otherwise the operator
    // wonders for a minute.
    if (setting === 'diagnostics.slowSourceMs') resetSlowSourceCache();
  }

  verwirfBetriebsCheckStand();
  const settings = await alertSettings();
  await audit({
    username,
    action: 'update',
    objectType: 'instance_setting',
    // The addresses not into the log — only how many there are.
    after: {
      opsAlerts: {
        ...settings,
        alertEmail: Boolean(settings.alertEmail),
        alertEmails: settings.alertEmails.length,
        alertTests: settings.alertTests.length,
        alertTest: Boolean(settings.alertTest),
      },
    },
  });
  res.json({ data: settings });
});
