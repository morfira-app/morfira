import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { currentFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AiMarkdown from '../shared/AiMarkdown.js';

/** An approval of a core agent, as `/api/apps/aufsicht` delivers it (ADR 0510). */
export interface AgentenFreigabe {
  id: string;
  requester: string;
  action_type: string;
  payload: Record<string, unknown>;
  status: string;
  expires_at: string | null;
  created_at: string | null;
  darfEntscheiden: boolean;
}

export interface AgentenLauf {
  run_id: string;
  agent: string;
  current_agent: string;
  trigger: string;
  responsible: string | null;
  started_by: string | null;
  started_at: string;
  cancelling: boolean;
}

/** A question of a core agent to its responsible person (Core ADR-117, ADR 0596). */
export interface AgentenRueckfrage {
  id: string;
  agent: string | null;
  run_id: string;
  question: string;
  /** Answers to choose from; empty = free text. */
  choices: string[];
  responsible: string;
  started_by: string | null;
  expires_at: string | null;
  created_at: string | null;
  darfAntworten: boolean;
}

export interface AgentenAufsichtStand {
  verfuegbar: boolean;
  agentsEnabled: boolean;
  freigaben: AgentenFreigabe[];
  /** Questions of agents (Core ADR-117) — missing for a server before it. */
  rueckfragen?: AgentenRueckfrage[];
  /** Execution interrupted (Core ADR-106, ADR 0569) — whoever granted it records the outcome. */
  ungewiss?: Array<Omit<AgentenFreigabe, 'darfEntscheiden'>>;
  laufen: AgentenLauf[];
}

function argumenteKurz(payload: Record<string, unknown>): string {
  const args = payload['arguments'];
  if (!args || typeof args !== 'object') return '';
  try {
    const text = JSON.stringify(args);
    return text.length > 240 ? `${text.slice(0, 240)}…` : text;
  } catch {
    return '';
  }
}

/** The arguments of an approval as an editable object — `null` if there are none to edit. */
export function argumenteVon(payload: Record<string, unknown>): Record<string, unknown> | null {
  const args = payload['arguments'];
  return args && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : null;
}

type Skalar = string | number | boolean | null;
const istSkalar = (v: unknown): v is Skalar =>
  v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
/** A plain object of scalars — e.g. the `params` of `apps_propose_action`: one field per value. */
const istFlach = (v: unknown): v is Record<string, Skalar> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(istSkalar);

/**
 * The editable fields of the arguments: one per value, a plain object of scalars one level deep
 * as `key.sub` (the values a human corrects sit there, not in the envelope); anything else as JSON.
 */
export function korrekturFelder(original: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(original).flatMap(
    ([key, wert]): Array<[string, unknown]> =>
      istFlach(wert) && Object.keys(wert).length > 0
        ? Object.entries(wert).map(([sub, v]): [string, unknown] => [`${key}.${sub}`, v])
        : [[key, wert]]
  );
}

function lies(alt: unknown, roh: string): { wert: unknown } | { fehler: string } {
  if (typeof alt === 'string') return { wert: roh };
  if (typeof alt === 'number') {
    const n = Number(roh.replace(',', '.'));
    return roh.trim() === '' || !Number.isFinite(n) ? { fehler: 'keineZahl' } : { wert: n };
  }
  if (typeof alt === 'boolean') return { wert: roh === 'true' };
  if (alt === null && roh.trim() === '') return { wert: null };
  try {
    return { wert: JSON.parse(roh) };
  } catch {
    return { fehler: 'keinJson' };
  }
}

/**
 * The corrected arguments from the fields of the form: text stays text, a number field a number, a
 * yes/no field a boolean; anything else (lists, objects) is edited as JSON. Keys neither come nor
 * go — a correction changes values. Returns an error key instead when a field does not parse.
 */
export function korrigierteArgumente(
  original: Record<string, unknown>,
  felder: Record<string, string>
): { argumente: Record<string, unknown> } | { fehler: string; feld: string } {
  const argumente: Record<string, unknown> = {};
  for (const [key, alt] of Object.entries(original)) {
    if (istFlach(alt) && Object.keys(alt).length > 0) {
      const innen: Record<string, unknown> = {};
      for (const [sub, v] of Object.entries(alt)) {
        const pfad = `${key}.${sub}`;
        const r = lies(v, felder[pfad] ?? feldWert(v));
        if ('fehler' in r) return { fehler: r.fehler, feld: pfad };
        innen[sub] = r.wert;
      }
      argumente[key] = innen;
      continue;
    }
    const r = lies(alt, felder[key] ?? feldWert(alt));
    if ('fehler' in r) return { fehler: r.fehler, feld: key };
    argumente[key] = r.wert;
  }
  return { argumente };
}

function feldWert(v: unknown): string {
  if (v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v, null, 2);
}

function zeit(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(currentFormatLocale());
}

/**
 * **The core's agents in Oversight** (ADR 0510): approvals waiting for me — decide them
 * if I am responsible for the agent —, and runs that are currently working — cancel them if I am
 * responsible for them or started them. For this the admin has the emergency stop for all agents.
 */
export default function AgentenAufsicht({
  stand,
  isAdmin,
  onGeaendert,
}: {
  stand: AgentenAufsichtStand;
  isAdmin: boolean;
  onGeaendert: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // Core ADR-116: the approval being corrected and the values of its fields.
  const [korrektur, setKorrektur] = useState<{ id: string; felder: Record<string, string> } | null>(
    null
  );
  // Core ADR-117: the free-text answer per question.
  const [antworten, setAntworten] = useState<Record<string, string>>({});

  if (!stand.verfuegbar) return null;
  const ungewiss = stand.ungewiss ?? [];
  const rueckfragen = stand.rueckfragen ?? [];
  const nichts =
    stand.freigaben.length === 0 &&
    stand.laufen.length === 0 &&
    ungewiss.length === 0 &&
    rueckfragen.length === 0;

  const tun = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setFehler(null);
    try {
      await fn();
      onGeaendert();
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setBusy(null);
    }
  };

  const entscheiden = async (f: AgentenFreigabe, genehmigen: boolean) => {
    const ok = await confirm({
      title: genehmigen
        ? t('aufsicht.agenten.genehmigenTitel')
        : t('aufsicht.agenten.ablehnenTitel'),
      text: t(genehmigen ? 'aufsicht.agenten.genehmigenText' : 'aufsicht.agenten.ablehnenText', {
        aktion: f.action_type,
        agent: f.requester,
      }),
      tone: genehmigen ? 'neutral' : 'danger',
    });
    if (!ok) return;
    await tun(`f:${f.id}`, () =>
      api.post(`/api/apps/aufsicht/agenten-freigaben/${f.id}/entscheiden`, { genehmigen })
    );
  };

  const korrigieren = (f: AgentenFreigabe) => {
    const args = argumenteVon(f.payload) ?? {};
    setKorrektur({
      id: f.id,
      felder: Object.fromEntries(korrekturFelder(args).map(([k, v]) => [k, feldWert(v)])),
    });
  };

  /** Approve with the corrected arguments — Core runs exactly these (ADR-116). */
  const mitKorrekturFreigeben = async (f: AgentenFreigabe) => {
    if (!korrektur) return;
    const ergebnis = korrigierteArgumente(argumenteVon(f.payload) ?? {}, korrektur.felder);
    if ('fehler' in ergebnis) {
      setFehler(t(`aufsicht.agenten.korrektur.${ergebnis.fehler}`, { feld: ergebnis.feld }));
      return;
    }
    const ok = await confirm({
      title: t('aufsicht.agenten.korrektur.titel'),
      text: t('aufsicht.agenten.korrektur.text', { aktion: f.action_type, agent: f.requester }),
      tone: 'neutral',
    });
    if (!ok) return;
    await tun(`f:${f.id}`, async () => {
      await api.post(`/api/apps/aufsicht/agenten-freigaben/${f.id}/entscheiden`, {
        genehmigen: true,
        argumente: ergebnis.argumente,
      });
      setKorrektur(null);
    });
  };

  /** Answer a question — the answer continues the agent's work in a follow-up run (ADR-117). */
  const antworten_ = (q: AgentenRueckfrage, antwort: string) =>
    tun(`q:${q.id}`, async () => {
      await api.post(`/api/apps/aufsicht/agenten-rueckfragen/${q.id}/antworten`, { antwort });
      setAntworten((a) => Object.fromEntries(Object.entries(a).filter(([id]) => id !== q.id)));
    });

  /** Record the outcome of an uncertain approval — never starts an execution (ADR-106). */
  const klaeren = (id: string, geschehen: boolean) =>
    tun(`u:${id}`, () =>
      api.post(`/api/apps/aufsicht/agenten-freigaben/${id}/klaeren`, { geschehen })
    );

  const abbrechen = async (l: AgentenLauf) => {
    const ok = await confirm({
      title: t('aufsicht.agenten.abbrechenTitel'),
      text: t('aufsicht.agenten.abbrechenText', { agent: l.agent }),
      tone: 'danger',
    });
    if (!ok) return;
    await tun(`l:${l.run_id}`, () =>
      api.post(`/api/apps/aufsicht/agenten-laeufe/${l.run_id}/abbrechen`, {})
    );
  };

  const notAus = async (an: boolean) => {
    if (!an) {
      const ok = await confirm({
        title: t('aufsicht.agenten.notAusTitel'),
        text: t('aufsicht.agenten.notAusText'),
        tone: 'danger',
      });
      if (!ok) return;
    }
    await tun('notaus', () =>
      api.post(`/api/apps/aufsicht/agenten/${an ? 'wieder-zulassen' : 'not-aus'}`, {})
    );
  };

  return (
    <section className="space-y-4" data-testid="aufsicht-agenten">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-content">{t('aufsicht.agenten.titel')}</h2>
          <p className="text-sm text-content-muted">{t('aufsicht.agenten.intro')}</p>
        </div>
        {isAdmin &&
          (stand.agentsEnabled ? (
            <button
              type="button"
              onClick={() => void notAus(false)}
              disabled={busy !== null}
              className="rounded border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950"
              data-testid="aufsicht-not-aus"
            >
              {t('aufsicht.agenten.notAus')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void notAus(true)}
              disabled={busy !== null}
              className="rounded border border-edge px-3 py-1.5 text-sm font-medium text-content hover:bg-surface-muted disabled:opacity-50"
              data-testid="aufsicht-wieder-zulassen"
            >
              {t('aufsicht.agenten.wiederZulassen')}
            </button>
          ))}
      </div>
      {!stand.agentsEnabled && (
        <p
          role="status"
          className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          {t('aufsicht.agenten.abgeschaltet')}
        </p>
      )}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
      {nichts && <p className="text-sm text-content-muted">{t('aufsicht.agenten.nichts')}</p>}

      {ungewiss.length > 0 && (
        <ul className="space-y-2" data-testid="aufsicht-agenten-ungewiss">
          {ungewiss.map((f) => (
            <li
              key={f.id}
              className="rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30"
            >
              <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
                {t('aufsicht.agenten.ungewissArt')}
              </p>
              <p className="font-medium text-content">
                {t('aufsicht.agenten.freigabeZeile', { agent: f.requester, aktion: f.action_type })}
              </p>
              {argumenteKurz(f.payload) && (
                <p className="mt-1 break-all font-mono text-xs text-content-muted">
                  {argumenteKurz(f.payload)}
                </p>
              )}
              <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                {t('aufsicht.agenten.ungewissText')}
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => void klaeren(f.id, true)}
                  disabled={busy !== null}
                  className="rounded border border-edge px-3 py-1 text-sm text-content disabled:opacity-50"
                >
                  {t('aufsicht.agenten.geschehen')}
                </button>
                <button
                  type="button"
                  onClick={() => void klaeren(f.id, false)}
                  disabled={busy !== null}
                  className="rounded border border-edge px-3 py-1 text-sm text-content disabled:opacity-50"
                >
                  {t('aufsicht.agenten.nichtGeschehen')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {rueckfragen.length > 0 && (
        <ul className="space-y-2" data-testid="aufsicht-agenten-rueckfragen">
          {rueckfragen.map((q) => (
            <li
              key={q.id}
              className="rounded-lg border border-sky-300 bg-sky-50/60 p-3 text-sm dark:border-sky-800 dark:bg-sky-950/30"
            >
              <p className="text-[11px] font-medium uppercase tracking-wide text-sky-700 dark:text-sky-300">
                {t('aufsicht.agenten.rueckfrage.art', { agent: q.agent ?? '—' })}
              </p>
              <AiMarkdown text={q.question} className="mt-1 font-medium text-content" />
              <p className="mt-1 text-xs text-content-muted">
                {t('aufsicht.agenten.rueckfrage.herkunft', {
                  seit: zeit(q.created_at),
                  bis: zeit(q.expires_at),
                  verantwortlich: q.responsible,
                })}
              </p>
              {q.darfAntworten ? (
                q.choices.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {q.choices.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => void antworten_(q, c)}
                        disabled={busy !== null}
                        className="rounded border border-edge bg-surface px-3 py-1 text-sm text-content hover:bg-surface-muted disabled:opacity-50"
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <textarea
                      value={antworten[q.id] ?? ''}
                      onChange={(e) => setAntworten((a) => ({ ...a, [q.id]: e.target.value }))}
                      aria-label={t('aufsicht.agenten.rueckfrage.antwortFeld')}
                      rows={2}
                      maxLength={2000}
                      className="min-w-0 flex-1 rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
                    />
                    <button
                      type="button"
                      onClick={() => void antworten_(q, (antworten[q.id] ?? '').trim())}
                      disabled={busy !== null || !(antworten[q.id] ?? '').trim()}
                      className="self-start rounded bg-accent px-3 py-1 text-sm font-medium text-accent-contrast disabled:opacity-50"
                    >
                      {t('aufsicht.agenten.rueckfrage.senden')}
                    </button>
                  </div>
                )
              ) : (
                <p className="mt-2 text-xs text-content-muted">
                  {t('aufsicht.agenten.rueckfrage.antwortetVerantwortlicher')}
                </p>
              )}
              {q.darfAntworten && (
                <p className="mt-2 text-xs text-content-muted">
                  {t('aufsicht.agenten.rueckfrage.hinweis')}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {stand.freigaben.length > 0 && (
        <ul className="space-y-2" data-testid="aufsicht-agenten-freigaben">
          {stand.freigaben.map((f) => (
            <li key={f.id} className="rounded-lg border border-edge p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-content">
                    {t('aufsicht.agenten.freigabeZeile', {
                      agent: f.requester,
                      aktion: f.action_type,
                    })}
                  </p>
                  {argumenteKurz(f.payload) && (
                    <p className="mt-1 break-all font-mono text-xs text-content-muted">
                      {argumenteKurz(f.payload)}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-content-muted">
                    {t('aufsicht.agenten.freigabeHerkunft', {
                      seit: zeit(f.created_at),
                      bis: zeit(f.expires_at),
                      verantwortlich: (f.payload['responsible'] as string | undefined) ?? '—',
                      gestartet: (f.payload['started_by'] as string | undefined) ?? '—',
                    })}
                  </p>
                </div>
                {f.darfEntscheiden ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void entscheiden(f, true)}
                      disabled={busy !== null}
                      className="rounded bg-accent px-3 py-1 text-sm font-medium text-accent-contrast disabled:opacity-50"
                    >
                      {t('aufsicht.agenten.genehmigen')}
                    </button>
                    {argumenteVon(f.payload) && korrektur?.id !== f.id && (
                      <button
                        type="button"
                        onClick={() => korrigieren(f)}
                        disabled={busy !== null}
                        className="rounded border border-edge px-3 py-1 text-sm text-content disabled:opacity-50"
                      >
                        {t('aufsicht.agenten.korrektur.knopf')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void entscheiden(f, false)}
                      disabled={busy !== null}
                      className="rounded border border-edge px-3 py-1 text-sm text-content disabled:opacity-50"
                    >
                      {t('aufsicht.agenten.ablehnen')}
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-content-muted">
                    {t('aufsicht.agenten.entscheidetVerantwortlicher')}
                  </span>
                )}
              </div>
              {korrektur?.id === f.id && (
                <div
                  className="mt-3 space-y-2 border-t border-edge pt-3"
                  data-testid="aufsicht-korrektur"
                >
                  <p className="text-xs text-content-muted">
                    {t('aufsicht.agenten.korrektur.intro')}
                  </p>
                  {korrekturFelder(argumenteVon(f.payload) ?? {}).map(([key, alt]) => (
                    <label key={key} className="block">
                      <span className="mb-0.5 block font-mono text-xs text-content-muted">
                        {key}
                      </span>
                      {typeof alt === 'boolean' ? (
                        <select
                          value={korrektur.felder[key] ?? String(alt)}
                          onChange={(e) =>
                            setKorrektur({
                              ...korrektur,
                              felder: { ...korrektur.felder, [key]: e.target.value },
                            })
                          }
                          className="rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
                        >
                          <option value="true">{t('aufsicht.agenten.korrektur.ja')}</option>
                          <option value="false">{t('aufsicht.agenten.korrektur.nein')}</option>
                        </select>
                      ) : (
                        <textarea
                          value={korrektur.felder[key] ?? ''}
                          onChange={(e) =>
                            setKorrektur({
                              ...korrektur,
                              felder: { ...korrektur.felder, [key]: e.target.value },
                            })
                          }
                          rows={
                            typeof alt === 'number' ||
                            alt === null ||
                            (typeof alt === 'string' && alt.length < 80)
                              ? 1
                              : 4
                          }
                          className={`w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content ${typeof alt === 'string' || typeof alt === 'number' ? '' : 'font-mono'}`}
                        />
                      )}
                    </label>
                  ))}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void mitKorrekturFreigeben(f)}
                      disabled={busy !== null}
                      className="rounded bg-accent px-3 py-1 text-sm font-medium text-accent-contrast disabled:opacity-50"
                    >
                      {t('aufsicht.agenten.korrektur.freigeben')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setKorrektur(null)}
                      className="rounded border border-edge px-3 py-1 text-sm text-content"
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {stand.laufen.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold text-content">
            {t('aufsicht.agenten.laufenTitel')}
          </h3>
          <ul className="space-y-2" data-testid="aufsicht-agenten-laufen">
            {stand.laufen.map((l) => (
              <li
                key={l.run_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge p-3 text-sm"
              >
                <span className="text-content">
                  {t('aufsicht.agenten.laufZeile', {
                    agent: l.agent,
                    arbeitet: l.current_agent,
                    seit: zeit(l.started_at),
                    ausloeser: l.trigger,
                  })}
                </span>
                {l.cancelling ? (
                  <span className="text-xs text-content-muted">
                    {t('aufsicht.agenten.wirdAbgebrochen')}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void abbrechen(l)}
                    disabled={busy !== null}
                    className="rounded border border-red-300 px-3 py-1 text-sm text-red-700 disabled:opacity-50 dark:border-red-800 dark:text-red-300"
                  >
                    {t('aufsicht.agenten.abbrechen')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
