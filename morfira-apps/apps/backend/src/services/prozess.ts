import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

/**
 * Who this backend process is (ADR 0445, correction M4): host, process number and a random part
 * — unique even if a container gets the same number after a restart. A run from the
 * query trigger carries it (`workflow_run.prozess`), a state lock begins with it; the
 * ticker reports a sign of life each beat (`app.backend_prozess`). Without a sign of life for
 * `LEBENSZEICHEN_FRIST_MS` the process counts as ended — its runs are orphaned, its locks free.
 */
export const PROZESS_KENNUNG = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

/** From when a process without a sign of life counts as ended (six missed beats of 15 s). */
export const LEBENSZEICHEN_FRIST_MS = 90_000;
