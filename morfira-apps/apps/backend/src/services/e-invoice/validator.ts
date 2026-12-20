import { config } from '../../config.js';
import { assertPluginUrl } from '../actions/url-guard.js';
import { guardedFetch, readBodyText } from '../http-fetch.js';
import type { EInvoiceIssue } from './precheck.js';

/**
 * The wire to the validation service (ADR 0316): the KoSIT validator in daemon mode, switched on via
 * the overlay `docker-compose.morfira.einvoice.yml`.
 *
 * **The interface (measured in the spike):** `POST /` with the XML as the body. Response **200** =
 * accepted, **406** = rejected (also if no scenario fits), **422** = not XML. The body is
 * always the validation report (VARL XML with embedded HTML, ≈ 35 KB).
 *
 * **Why a small reader of our own and no XML parser:** from the report only the
 * messages (`<rep:message id level code>Text</rep:message>`), the verdict and the scenario name are needed. The
 * report comes from a service of the own deployment, its structure is fixed by the VARL format.
 * The complete report is additionally kept unchanged (E5) — what is not read here
 * is not lost.
 */

/** A check takes 0.2–0.7 s; the first call after startup loads the rule sets. */
const PRUEF_TIMEOUT_MS = 30_000;
const MAX_REPORT_BYTES = 5 * 1024 * 1024;

export interface ValidatorResult {
  accepted: boolean;
  /** Name of the scenario that applied — `null` if none fit. */
  scenario: string | null;
  engine: string | null;
  issues: EInvoiceIssue[];
  /** The unchanged report, for keeping. */
  reportXml: string;
}

export function validatorUrl(): string | null {
  return config.einvoiceValidatorUrl ?? null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return String.fromCodePoint(code);
    }
    return ENTITIES[e.toLowerCase()] ?? _;
  });
}

const attr = (attrs: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1];

/** Reads verdict and messages from a KoSIT report. Exported for the tests. */
export function parseValidatorReport(xml: string): Omit<ValidatorResult, 'reportXml'> {
  // The embedded HTML repeats the messages — it is removed before reading.
  const lean = xml.replace(/<html[\s>][\s\S]*?<\/html>/g, '');
  const issues: EInvoiceIssue[] = [];
  for (const m of lean.matchAll(/<rep:message\b([^>]*)>([\s\S]*?)<\/rep:message>/g)) {
    const attrs = m[1] ?? '';
    const text = decodeXml((m[2] ?? '').replace(/\s+/g, ' ').trim());
    const id = attr(attrs, 'id') ?? '';
    const level = attr(attrs, 'level');
    const code = attr(attrs, 'code') ?? id;
    issues.push({
      level: level === 'error' ? 'error' : level === 'warning' ? 'warning' : 'info',
      // Schema errors carry the Xerces code (cvc-…) — here they are uniformly called "XSD", so that a
      // release per rule can never hit them: syntax errors always block (E5).
      rule: id.startsWith('val-xsd') ? 'XSD' : code,
      bt: [...new Set(text.match(/\b(?:BT|BG)-\d+(?:-\d+)?\b/g) ?? [])],
      message: text.replace(/^\[[A-Z0-9-]+\]\s*-?\s*/, ''),
      source: 'validator',
    });
  }
  const accepted = /<rep:assessment>\s*<rep:accept\b/.test(lean);
  const scenario = /<rep:scenarioMatched>[\s\S]*?<s:name>([^<]*)<\/s:name>/.exec(lean)?.[1] ?? null;
  const engine = /<rep:engine>\s*<rep:name>([^<]*)<\/rep:name>/.exec(lean)?.[1] ?? null;
  return { accepted, scenario, engine, issues };
}

/**
 * Checks an XML at the validation service. Throws if the service is set up but not reachable or
 * delivers no report — the caller decides whether that is "not checked" or an abort.
 */
export async function validateWithService(url: string, xml: string): Promise<ValidatorResult> {
  await assertPluginUrl(url, { resolveDns: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRUEF_TIMEOUT_MS);
  try {
    const target = `${url.replace(/\/+$/, '')}/`;
    const { response, url: finalUrl } = await guardedFetch(
      target,
      {
        method: 'POST',
        headers: { 'content-type': 'application/xml' },
        body: xml,
        signal: controller.signal,
      },
      { kind: 'internal', label: 'e-invoice validator' }
    );
    const report = await readBodyText(response, finalUrl, MAX_REPORT_BYTES);
    if (response.status === 422) {
      throw new Error('the validator could not read the document as XML (HTTP 422)');
    }
    if (response.status !== 200 && response.status !== 406) {
      throw new Error(`the validator answered HTTP ${response.status}`);
    }
    if (!report.includes('<rep:report')) {
      throw new Error('the validator answered without a report');
    }
    const parsed = parseValidatorReport(report);
    // The status code is the authoritative verdict; the report need not contradict it.
    return { ...parsed, accepted: response.status === 200 && parsed.accepted, reportXml: report };
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error('the validator did not answer in time', { cause: err });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
