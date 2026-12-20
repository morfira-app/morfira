import { AppError } from '../../middleware/error-handler.js';
import { endUserHeaders } from '../ai/end-user-context.js';
import { createMessage } from '../ai/llm-client.js';
import type { LlmToolDef } from '../ai/providers/types.js';
import { requestHttpConnectorJson } from '../http-connectors/service.js';
import { coreFehler, zugang } from './context.js';
import {
  folderInScope,
  inScope,
  normalizeFolder,
  relativeFolder,
  type NotebookCall,
} from './notebook.js';
import { sprachName, spracheAusKontext } from '../ai/antwort-sprache.js';

/**
 * Structure proposal in the notebook (ADR 0507, Core ADR-081).
 *
 * A model sees a section — per page title, folder, tags, headings and the
 * beginning — and proposes: groups into subsections, missing tags, overview pages.
 * **It changes nothing.** The proposal lands in Core as items that a human accepts or rejects
 * one by one; Core checks every item on storing and on accepting.
 *
 * The model call runs through the one choke point (`llm-client.ts`: approval, quota,
 * PII protection, usage record); the route records the run as `ai_run`. The answer comes as a
 * forced tool call (`struktur`, like the verdict of the contradiction check, ADR 0347). Pages
 * are called `n1`, `n2` … in the prompt: a model that copies identifiers makes mistakes.
 */

/** The model gets at most this many pages — a proposal is a bite-sized piece per section. */
export const STRUCTURE_NOTES_MAX = 80;

const SYSTEM = `You help to order a business's knowledge base that has grown over time. You see one section with its pages: title, subfolder, tags, headings and the beginning of the text.

Propose at most:
- Moving: pages that recognizably belong together into a subfolder of this section (path relative to the section, e.g. "Kunden/Meier"). Only if there are at least two pages or a subfolder already fits.
- Tags: a tag that connects several pages and is missing on them. Use existing tags before you invent new ones. A tag is a word of letters, digits, "-", "_" or "/".
- Overviews: an overview page for a topic with at least three pages — a title and two or three sentences of introduction. The list of pages is appended, do not write it yourself.

Change only what brings a clear gain. Rather a few good proposals than many. Give the reason for each in one sentence. Name pages only by their number (n1, n2 …).

Answer only through the tool "struktur".`;

/**
 * The language of what the person reads and keeps (AP9): new folder names, tags, overview titles,
 * introductions and reasons — in the language of the person asking.
 */
function systemPrompt(sprache: string): string {
  return (
    `${SYSTEM}\nWrite new folder names, tags, titles, introductions and reasons in ` +
    `${sprachName(sprache)}; keep existing folders and tags as they are.`
  );
}

const NUMMERN = { type: 'array', items: { type: 'string' }, description: 'Pages as n1, n2 …' };

export const STRUKTUR: LlmToolDef = {
  name: 'struktur',
  description: 'Give the structure proposal for the section.',
  input_schema: {
    type: 'object',
    properties: {
      verschieben: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            seiten: NUMMERN,
            ordner: { type: 'string', description: 'Subfolder relative to the section' },
            begruendung: { type: 'string' },
          },
          required: ['seiten', 'ordner', 'begruendung'],
        },
      },
      schlagworte: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            seiten: NUMMERN,
            schlagwort: { type: 'string' },
            begruendung: { type: 'string' },
          },
          required: ['seiten', 'schlagwort', 'begruendung'],
        },
      },
      uebersichten: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            titel: { type: 'string' },
            einleitung: { type: 'string' },
            seiten: NUMMERN,
            begruendung: { type: 'string' },
          },
          required: ['titel', 'einleitung', 'seiten', 'begruendung'],
        },
      },
    },
    required: ['verschieben', 'schlagworte', 'uebersichten'],
    additionalProperties: false,
  },
};

export interface StructureNote {
  id: string;
  title: string;
}

export interface StructureItem {
  index: number;
  kind: 'move' | 'tag' | 'overview';
  status: 'open' | 'running' | 'accepted' | 'rejected';
  reason: string;
  /** Target when moving or location of the overview — relative to the scope of the notebook. */
  folder: string | null;
  tag: string | null;
  title: string | null;
  intro: string | null;
  notes: StructureNote[];
  hidden: number;
  result: { done?: string[]; failed?: { id: string; message: string }[]; noteId?: string } | null;
}

export interface StructureProposal {
  id: string;
  /** Section, relative to the scope; `null` = top level. */
  folder: string | null;
  status: 'open' | 'closed';
  model: string | null;
  items: StructureItem[];
  dropped: string[];
}

interface Material {
  folder: string;
  notes: {
    id: string;
    title: string;
    folder: string | null;
    tags: string[];
    headings: string[];
    excerpt: string;
  }[];
  tags: { tag: string; count: number }[];
  truncated: boolean;
}

/** The pages as a numbered list for the model (pure). */
export function promptFor(material: Material, abschnitt: string): string {
  const zeilen = material.notes.map((n, i) => {
    const ort = relativeFolder(normalizeFolder(n.folder), abschnitt || null) ?? '(top)';
    const tags = n.tags.length ? ` · #${n.tags.join(' #')}` : '';
    const kapitel = n.headings.length ? ` · chapters: ${n.headings.join(' / ')}` : '';
    return `n${i + 1} · ${n.title} · folder: ${ort}${tags}${kapitel}\n   ${n.excerpt}`;
  });
  const vorhanden = material.tags.length
    ? `Existing tags: ${material.tags.map((t) => `#${t.tag} (${t.count})`).join(', ')}`
    : 'No tags yet.';
  const mehr = material.truncated ? '\n(The section has more pages; you see the first ones.)' : '';
  return `Section: ${abschnitt || '(top level)'}\n${vorhanden}${mehr}\n\n${zeilen.join('\n')}`;
}

function texte(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
}

function liste(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw)
    ? raw.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : [];
}

/** A subfolder of the section as a full path — `null` if it points outward (pure). */
export function unterordner(abschnitt: string, relativ: unknown): string | null {
  const rel = normalizeFolder(relativ);
  if (rel === null) return abschnitt;
  if (rel.split('/').some((p) => p === '.' || p === '..')) return null;
  return abschnitt ? `${abschnitt}/${rel}` : rel;
}

/**
 * The tool call as items for Core (pure, tested). Numbers become identifiers; a
 * number that does not exist is dropped. What is empty afterwards or points outward does not even reach
 * Core — Core checks every item once more anyway.
 */
export function readStructure(
  input: unknown,
  ids: readonly string[],
  abschnitt: string
): Record<string, unknown>[] {
  const roh = (input ?? {}) as Record<string, unknown>;
  const seiten = (raw: unknown) => [
    ...new Set(
      texte(raw)
        .map((n) => /^n(\d+)$/i.exec(n.trim())?.[1])
        .map((n) => (n ? ids[Number(n) - 1] : undefined))
        .filter((id): id is string => typeof id === 'string')
    ),
  ];
  const begruendung = (raw: unknown) => String(raw ?? '').slice(0, 1000);
  const out: Record<string, unknown>[] = [];
  for (const v of liste(roh['verschieben'])) {
    const ziel = unterordner(abschnitt, v['ordner']);
    const note_ids = seiten(v['seiten']);
    if (ziel === null || note_ids.length === 0) continue;
    out.push({ kind: 'move', note_ids, folder: ziel, reason: begruendung(v['begruendung']) });
  }
  for (const s of liste(roh['schlagworte'])) {
    const tag = String(s['schlagwort'] ?? '')
      .trim()
      .replace(/^#/, '');
    const note_ids = seiten(s['seiten']);
    if (!tag || note_ids.length === 0) continue;
    out.push({ kind: 'tag', note_ids, tag, reason: begruendung(s['begruendung']) });
  }
  for (const u of liste(roh['uebersichten'])) {
    const title = String(u['titel'] ?? '').trim();
    const note_ids = seiten(u['seiten']);
    if (!title || note_ids.length < 2) continue;
    out.push({
      kind: 'overview',
      note_ids,
      title,
      intro: String(u['einleitung'] ?? '').slice(0, 4000),
      folder: abschnitt,
      reason: begruendung(u['begruendung']),
    });
  }
  return out;
}

function nurOhneAnker(call: NotebookCall): void {
  if (call.anker) {
    throw new AppError(409, 'CONFLICT', 'A notebook of a record has no section to structure');
  }
}

async function core(
  call: NotebookCall,
  init: { method?: 'GET' | 'POST'; path: string; body?: unknown },
  fallback: string,
  ok: readonly number[] = [200]
): Promise<unknown> {
  const z = await zugang(call.appId, call.context);
  if (!z) throw new AppError(409, 'CONFLICT', 'Knowledge is not set up for this app');
  const res = await requestHttpConnectorJson(call.appId, z.connectorId, {
    method: init.method ?? 'GET',
    path: init.path.replace('{collection}', encodeURIComponent(z.collection)),
    ...(init.body !== undefined
      ? { body: { collection: z.collection, ...(init.body as object) } }
      : {}),
    headers: endUserHeaders(),
  });
  if (!ok.includes(res.status)) throw coreFehler(res.status, res.data, fallback);
  return res.data;
}

function vorschlag(raw: unknown, call: NotebookCall): StructureProposal {
  const p = (raw ?? {}) as Record<string, unknown>;
  const rel = (f: unknown) => relativeFolder(normalizeFolder(f), call.scope);
  return {
    id: String(p['id'] ?? ''),
    folder: rel(p['folder']),
    status: p['status'] === 'closed' ? 'closed' : 'open',
    model: typeof p['model'] === 'string' ? p['model'] : null,
    dropped: texte(p['dropped']),
    items: liste(p['items']).map((i) => {
      const r =
        i['result'] && typeof i['result'] === 'object'
          ? (i['result'] as Record<string, unknown>)
          : null;
      const status = String(i['status'] ?? 'open');
      return {
        index: typeof i['index'] === 'number' ? i['index'] : 0,
        kind: (['move', 'tag', 'overview'].includes(String(i['kind']))
          ? i['kind']
          : 'tag') as StructureItem['kind'],
        status: (['open', 'running', 'accepted', 'rejected'].includes(status)
          ? status
          : 'open') as StructureItem['status'],
        reason: String(i['reason'] ?? ''),
        folder: i['folder'] === undefined ? null : rel(i['folder']),
        tag: typeof i['tag'] === 'string' ? i['tag'] : null,
        title: typeof i['title'] === 'string' ? i['title'] : null,
        intro: typeof i['intro'] === 'string' ? i['intro'] : null,
        notes: liste(i['notes']).map((n) => ({
          id: String(n['id'] ?? ''),
          title: String(n['title'] ?? ''),
        })),
        hidden: typeof i['hidden'] === 'number' ? i['hidden'] : 0,
        result: r
          ? {
              ...(Array.isArray(r['done']) ? { done: texte(r['done']) } : {}),
              ...(Array.isArray(r['failed'])
                ? {
                    failed: liste(r['failed']).map((f) => ({
                      id: String(f['id'] ?? ''),
                      message: String(f['message'] ?? ''),
                    })),
                  }
                : {}),
              ...(typeof r['note_id'] === 'string' ? { noteId: r['note_id'] } : {}),
            }
          : null,
      };
    }),
  };
}

/** Have a proposal worked out for a section and store it in Core. */
export async function proposeNotebookStructure(
  call: NotebookCall,
  input: { folder?: string },
  opts: { model?: string | undefined; sprache?: string | undefined }
): Promise<StructureProposal> {
  nurOhneAnker(call);
  const abschnitt = folderInScope(input.folder, call.scope) ?? '';
  const material = (await core(
    call,
    {
      path:
        `/api/v1/notes/structure/material?collection={collection}&limit=${STRUCTURE_NOTES_MAX}` +
        (abschnitt ? `&folder=${encodeURIComponent(abschnitt)}` : ''),
    },
    'Der Abschnitt konnte nicht gelesen werden'
  )) as Material;
  if (!material.notes?.length) {
    throw new AppError(409, 'CONFLICT', 'This section has no pages to structure');
  }
  const turn = await createMessage(
    {
      system: systemPrompt(opts.sprache ?? spracheAusKontext(call.context)),
      tools: [STRUKTUR],
      messages: [{ role: 'user', text: promptFor(material, abschnitt) }],
      ...(opts.model ? { model: opts.model } : {}),
    },
    'agent',
    { appId: call.appId, kind: 'write' }
  );
  const aufruf = turn.truncated ? undefined : turn.toolCalls.find((c) => c.name === STRUKTUR.name);
  if (!aufruf) {
    throw new AppError(502, 'AI_REPLY_UNREADABLE', 'The model gave no usable proposal');
  }
  const items = readStructure(
    aufruf.input,
    material.notes.map((n) => n.id),
    abschnitt
  );
  if (items.length === 0) {
    throw new AppError(409, 'CONFLICT', 'The model proposed nothing that fits this section');
  }
  const data = await core(
    call,
    {
      method: 'POST',
      path: '/api/v1/notes/structure-proposals',
      body: { folder: abschnitt, items, model: turn.model ?? opts.model ?? null },
    },
    'Der Vorschlag konnte nicht abgelegt werden',
    [201]
  );
  return vorschlag(data, call);
}

/** Open proposals in the scope of this notebook. */
export async function listNotebookStructure(call: NotebookCall): Promise<StructureProposal[]> {
  nurOhneAnker(call);
  const data = await core(
    call,
    {
      path:
        '/api/v1/notes/structure-proposals?collection={collection}' +
        (call.scope ? `&folder=${encodeURIComponent(call.scope)}` : ''),
    },
    'Vorschläge konnten nicht geladen werden'
  );
  return liste(data)
    .filter((p) => inScope(normalizeFolder(p['folder']), call.scope))
    .map((p) => vorschlag(p, call));
}

const ID = /^[0-9a-f-]{36}$/i;

async function imBereich(call: NotebookCall, proposalId: string): Promise<Record<string, unknown>> {
  nurOhneAnker(call);
  if (!ID.test(proposalId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid proposal id');
  const p = (await core(
    call,
    { path: `/api/v1/notes/structure-proposals/${proposalId}` },
    'Vorschlag konnte nicht geladen werden'
  )) as Record<string, unknown>;
  if (!inScope(normalizeFolder(p['folder']), call.scope)) {
    throw new AppError(404, 'NOT_FOUND', 'Structure proposal not found');
  }
  return p;
}

export async function readNotebookStructure(
  call: NotebookCall,
  proposalId: string
): Promise<StructureProposal> {
  return vorschlag(await imBereich(call, proposalId), call);
}

/** Accept or reject an item — only after the check of the scope. */
export async function decideNotebookStructure(
  call: NotebookCall,
  proposalId: string,
  index: number,
  accept: boolean
): Promise<StructureProposal> {
  await imBereich(call, proposalId);
  const data = await core(
    call,
    {
      method: 'POST',
      path: `/api/v1/notes/structure-proposals/${proposalId}/items/${index}/${accept ? 'accept' : 'reject'}`,
    },
    'Der Posten konnte nicht entschieden werden'
  );
  return vorschlag(data, call);
}
