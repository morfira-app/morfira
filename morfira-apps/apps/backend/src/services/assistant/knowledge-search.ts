import { FREITEXT_HINWEIS, guardRows, markiereFreitext } from '@morfira/builder-shared';
import type { ContextTree } from '@morfira/types';
import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { connectorIdByName, fetchHttpConnectorJson } from '../http-connectors/service.js';
import { ANCHOR_PROPERTY, appAnchor } from '../knowledge/anchors.js';

/**
 * Knowledge questions of the user assistant.
 *
 * So far the assistant answered questions about **data** (released views) and about
 * **usage** (page help). What the company knows lay elsewhere: in Morfira Core, reachable only
 * through the Knowledge app. This tool is the third kind of knowledge — and as a **facade**, like
 * the other two: it calls Core's user search (`GET /api/v1/notes/search`) through the
 * app's HTTP connector and passes on the identity of the asking person (`endUserHeaders`,
 * ADR 0156). That way Core decides fail-closed what this person may see — the assistant
 * gets no view of its own on the knowledge and cannot invent one either.
 *
 * It is configured per app through two variables; if one is missing, the tool does not exist. No
 * silent default: an assistant that searches a knowledge base unasked would be a
 * surprise, and the name of the collection is a decision of the operator.
 */

/** App variables that arm the tool. */
export const WISSEN_CONNECTOR_VAR = 'WISSEN_CONNECTOR';
export const WISSEN_COLLECTION_VAR = 'WISSEN_COLLECTION';

/**
 * Cap as with the other tools (ADR 0102): every row travels through the context again in every further turn.
 * Five hits answer a question; twenty only cost money.
 */
const MAX_TREFFER = 5;
/** An excerpt, not a document: the assistant is meant to cite, not to retell the note. */
const MAX_AUSZUG = 700;

export interface WissensTreffer {
  /** Title of the note — the evidence the answer names. */
  title: string;
  /** Area it comes from (K13: the search may span several). */
  collection?: string;
  /** Textausschnitt, gekappt. */
  excerpt?: string;
  /** The note belongs to this app (knowledge at the place of work, ADR 0349) — it comes first. */
  anchored?: true;
}

export interface WissensErgebnis {
  hits: WissensTreffer[];
  /** This many fields looked like an instruction and are flagged (ADR 0103, 0559). */
  flaggedCells?: number;
  /** If a hit carries free text (`_freitext`), this sentence tells the model what it is (ADR 0560). */
  hinweis?: string;
  /** True if Core found more than is listed here — the assistant must be allowed to say so. */
  truncated: boolean;
}

/** The configuration of this app, or `null` if the tool is not set up. */
export function knowledgeConfig(
  context: ContextTree
): { connector: string; collection: string } | null {
  const app = (context.app ?? {}) as Record<string, unknown>;
  const connector = String(app[WISSEN_CONNECTOR_VAR] ?? '').trim();
  const collection = String(app[WISSEN_COLLECTION_VAR] ?? '').trim();
  return connector && collection ? { connector, collection } : null;
}

function auszug(row: Record<string, unknown>): string | undefined {
  const roh = String(row['snippet'] ?? row['excerpt'] ?? row['body_md'] ?? '').trim();
  if (!roh) return undefined;
  return roh.length > MAX_AUSZUG ? `${roh.slice(0, MAX_AUSZUG)}…` : roh;
}

/**
 * Answer a knowledge question — more precisely: fetch the places where it can be found. Wording is done in the model,
 * evidence is provided here.
 */
export async function searchKnowledge(
  appId: number,
  context: ContextTree,
  query: string,
  limit?: number
): Promise<WissensErgebnis> {
  const cfg = knowledgeConfig(context);
  // Defense, not an expected path: the tool is not even offered if the app has not
  // set it up (`toolsFor`). An error code of its own would be for an unreachable
  // case — the catalog prefers reuse (error-codes.ts).
  if (!cfg) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Knowledge search is not set up for this app (${WISSEN_CONNECTOR_VAR}, ${WISSEN_COLLECTION_VAR}).`
    ).withMessageKey('serverErrors.knowledgeSearch.notSetUp', {
      connectorVar: WISSEN_CONNECTOR_VAR,
      collectionVar: WISSEN_COLLECTION_VAR,
    });
  }
  const gesucht = query.trim();
  if (!gesucht) return { hits: [], truncated: false };

  const gewuenscht = Math.min(Math.max(limit ?? MAX_TREFFER, 1), MAX_TREFFER);
  const connectorId = await connectorIdByName(appId, cfg.connector);
  // Fetch one row more than the cap allows: only that way can `truncated` be reported honestly,
  // instead of guessing it.
  const suche = async (filter: string): Promise<Record<string, unknown>[]> => {
    const pfad =
      `/api/v1/notes/search?q=${encodeURIComponent(gesucht)}` +
      `&collection=${encodeURIComponent(cfg.collection)}&limit=${gewuenscht + 1}${filter}`;
    const roh = await fetchHttpConnectorJson(appId, connectorId, pfad, endUserHeaders());
    return Array.isArray(roh) ? (roh as Record<string, unknown>[]) : [];
  };
  // Knowledge at the place of work (ADR 0349): what hangs on **this** app comes first — “how do we
  // bill hourly-rate work?” in the roofing app means the roofing app's rule, not the identically named
  // note from the warehouse. After that the rest of the search, without duplicates.
  const slug = String((context.app as Record<string, unknown> | undefined)?.['APP_SLUG'] ?? '');
  const verankert = slug
    ? await suche(`&property=${encodeURIComponent(`${ANCHOR_PROPERTY}=${appAnchor(slug)}`)}`)
    : [];
  const ankerIds = new Set(verankert.map((row) => String(row['id'] ?? '')));
  const zeilen = [
    ...verankert,
    ...(await suche('')).filter((row) => !ankerIds.has(String(row['id'] ?? ''))),
  ];

  const treffer = zeilen.slice(0, gewuenscht).map((row) => {
    const t: WissensTreffer = { title: String(row['title'] ?? '(untitled)') };
    const bereich = String(row['collection'] ?? '').trim();
    if (bereich) t.collection = bereich;
    const text = auszug(row);
    if (text) t.excerpt = text;
    if (ankerIds.has(String(row['id'] ?? ''))) t.anchored = true;
    return t;
  });
  // Notes are third-party text (ADR 0559): title and excerpt go through the same hardening as
  // data rows (ADR 0103) — for the user assistant as for a person's agent.
  const { rows: geprueft, flagged } = guardRows(
    treffer as unknown as Array<Record<string, unknown>>
  );
  // A note excerpt is free text: a statement, not a verified fact (ADR 0560).
  const { rows: hits, marked } = markiereFreitext(geprueft);
  return {
    // The hint first (ADR 0560, addendum) — before the excerpts it explains.
    ...(marked ? { hinweis: FREITEXT_HINWEIS } : {}),
    hits: hits as unknown as WissensTreffer[],
    ...(flagged > 0 ? { flaggedCells: flagged } : {}),
    truncated: zeilen.length > gewuenscht,
  };
}
