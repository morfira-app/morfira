import type { Request, Response } from 'express';
import type { AiUsageKind } from '@morfira/zod-schemas';

import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { assertWithinAiBudget } from './ai-budget.js';
import {
  AGENT_USAGE_KIND,
  bucheAgentenLauf,
  coreAgentenStrom,
  keinProbelauf,
  laufPfad,
} from './core-agenten.js';

/** What the `done` of a run reports — for whoever wants to record the run (a conversation). */
export interface LaufAbschluss {
  answer?: string;
  finish_reason?: string;
  run_id?: string;
  tool_calls?: Array<{ tool: string; error: boolean }>;
}

/**
 * Passes a run's event stream on to the browser and books at the end what the `done`
 * reports. If the browser closes, the Core aborts the run (ADR-085: whoever watches has
 * started it).
 */
export async function streamWeiterreichen(
  req: Request,
  res: Response,
  name: string,
  lauf: {
    question: string;
    variables: Record<string, unknown>;
    /** The conversation up to here (Core ADR-095) — only the conversation with the assistant sends it. */
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    /** Names of the other accounts for the memory's content rule (ADR 0555; Core ADR-101). */
    people?: string[];
    /** The history carries no foreign text (ADR 0559; Core ADR-102). Without a value: tainted. */
    history_clean?: boolean;
    /**
     * A dry run (Core ADR-114): what the agent would change is recorded, not done. Chooses the
     * **path** of the run and never travels in the body (see `laufPfad`).
     */
    probe?: boolean;
    /** Core ADR-116: the run this one repeats — booked as its predecessor. */
    retry_of?: string;
  },
  appId: number | null,
  opts: {
    /** Under which kind the run counts and is booked — default: an agent run. */
    kind?: AiUsageKind;
    /**
     * After the Core's `done`, **before** the end of the stream: record the result. What the function
     * returns goes to the browser as the last event (e.g. the thread's identifier).
     */
    onDone?: (abschluss: LaufAbschluss) => Promise<Record<string, unknown> | void>;
  } = {}
): Promise<void> {
  const kind = opts.kind ?? AGENT_USAGE_KIND;
  await assertWithinAiBudget({ kind, appId });
  const controller = new AbortController();
  req.on('close', () => controller.abort());
  const beginn = Date.now();
  const { probe = false, ...koerper } = lauf;
  const { res: core } = await coreAgentenStrom(
    laufPfad(name, probe),
    { ...koerper, mode: 'stream' },
    req.auth!.username,
    controller.signal
  );
  if (!core.ok || !core.body) {
    const text = await core.text().catch(() => '');
    let fehler: { code?: string; message?: string } = {};
    try {
      fehler = JSON.parse(text) as typeof fehler;
    } catch {
      /* not JSON */
    }
    // A 404 without a code is a path the Core does not know: it is older than dry runs.
    if (probe && core.status === 404 && !fehler.code) throw keinProbelauf();
    throw new AppError(
      core.status >= 500 ? 502 : core.status,
      'CORE_AGENT_ERROR',
      fehler.message ?? `Core antwortete ${core.status}`,
      { coreCode: fehler.code ?? null }
    );
  }
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const decoder = new TextDecoder();
  let puffer = '';
  let usage: Parameters<typeof bucheAgentenLauf>[2];
  let fehlerCode: string | null = null;
  let abschluss: LaufAbschluss | null = null;
  try {
    for await (const stueck of core.body as unknown as AsyncIterable<Uint8Array>) {
      const text = decoder.decode(stueck, { stream: true });
      res.write(text);
      puffer += text;
      let i: number;
      while ((i = puffer.indexOf('\n\n')) >= 0) {
        const block = puffer.slice(0, i);
        puffer = puffer.slice(i + 2);
        const zeile = block.split('\n').find((l) => l.startsWith('data: '));
        if (!zeile) continue;
        try {
          const ev = JSON.parse(zeile.slice(6)) as {
            type?: string;
            usage?: typeof usage;
            code?: string;
          } & LaufAbschluss;
          if (ev.type === 'done') {
            usage = ev.usage;
            abschluss = ev;
          }
          if (ev.type === 'error') fehlerCode = ev.code ?? 'AGENT_ERROR';
        } catch {
          /* incomplete — next block */
        }
      }
    }
  } catch (err) {
    if (!controller.signal.aborted) fehlerCode = 'STREAM_ERROR';
    void err;
  } finally {
    if (abschluss && opts.onDone) {
      // Recording must not change the booking — and vice versa.
      try {
        const letztes = await opts.onDone(abschluss);
        if (letztes) res.write(`data: ${JSON.stringify(letztes)}\n\n`);
      } catch (err) {
        logger.warn({ err }, 'agenten-strom: Abschluss nicht festgehalten');
      }
    }
    res.end();
    await bucheAgentenLauf(
      name,
      { person: req.auth!.username, appId },
      usage,
      Date.now() - beginn,
      controller.signal.aborted ? 'CANCELLED' : fehlerCode,
      kind
    );
  }
}
