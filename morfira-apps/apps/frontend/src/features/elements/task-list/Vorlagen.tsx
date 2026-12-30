import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { api, ApiClientError } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import VorschauBlock, { type VorschauDaten, type VorschauZustand } from './VorschauBlock.js';
import { useErrorLine } from '../../../lib/use-error-line.js';
import { useAkzent } from '../akzent.js';

/** A proposal from a foreign agent, as `GET /apps/:appId/proposals` returns it (ADR 0422). */
export interface VorlageItem {
  id: number;
  aktion: string;
  params: Record<string, string>;
  begruendung: string | null;
  vorgelegtVon: string;
  zugangVerantwortlich: string | null;
  erstelltAm: string;
  laeuftAbAm: string;
  /** ADR 0562: proposed by this person's personal assistant — missing on older servers. */
  fuerPerson?: string | null;
  /** The wording with which the person commissioned their assistant (Ü12). */
  auftrag?: string | null;
  /** Had the run read foreign text beforehand (Core ADR-102)? Empty: no. */
  befleckt?: string[];
  /** `wartet` or `ungewiss` (ADR 0564) — missing on older servers, then `wartet`. */
  stand?: string;
  /** Identical waiting proposals of the same run (ADR 0569, E19) — can be approved together. */
  gruppe?: { schluessel: string; anzahl: number };
  /** ADR 0597: as proposed — set only after a correction; `params` holds the corrected values. */
  paramsVorgelegt?: Record<string, string> | null;
  /** ADR 0597: who corrected the values. */
  korrigiertVon?: string | null;
  /** ADR 0606: the display value of the record a reference parameter names, by parameter key. */
  verweise?: Record<string, string>;
}

/** Outcome per proposal of a joint approval (ADR 0569). */
interface GemeinsamErgebnis {
  id: number;
  stand: string;
  fehler?: string;
}

/**
 * Proposals from foreign agents in "Meine Aufgaben" (My tasks) (ADR 0422, E10): an agent has
 * proposed an action that needs the consent of a human; here it states exactly what is to run —
 * action and frozen parameters —, who proposes it and who vouches for the access. Approving runs it
 * at once; rejecting carries a reason that the agent can read. The agent's reason is **text from
 * outside** and is shown as such, never as an instruction.
 */
export default function Vorlagen({
  appId,
  refreshKey,
  onAnzahl,
  nurIds,
}: {
  appId: number;
  refreshKey: number;
  onAnzahl: (n: number) => void;
  /**
   * Only these proposals — the card below an answer in the bar:
   * the proposal the assistant just made, decided right there.
   */
  nurIds?: readonly number[];
}) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const fehlerZeile = useErrorLine();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const [items, setItems] = useState<VorlageItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ablehnen, setAblehnen] = useState<number | null>(null);
  const [kommentar, setKommentar] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  /** Preview per proposal (ADR 0566, E22): fresh when the card loads. */
  const [vorschauen, setVorschauen] = useState<Record<number, VorschauZustand>>({});
  const [lageGeaendert, setLageGeaendert] = useState<Record<number, boolean>>({});
  /** What the last joint approval yielded per proposal — every execution is shown (E19). */
  const [gemeinsam, setGemeinsam] = useState<GemeinsamErgebnis[] | null>(null);
  /** ADR 0597: the proposal being corrected and its values. */
  const [korrektur, setKorrektur] = useState<{ id: number; werte: Record<string, string> } | null>(
    null
  );

  const vorschauLaden = useCallback(
    async (id: number) => {
      setVorschauen((v) => ({ ...v, [id]: 'laedt' }));
      try {
        const res = await api.get<{ data: VorschauDaten }>(
          `/api/apps/${appId}/proposals/${id}/preview`
        );
        setVorschauen((v) => ({ ...v, [id]: res.data }));
      } catch (err) {
        const fehler = fehlerZeile(err);
        setVorschauen((v) => ({ ...v, [id]: { fehler } }));
      }
    },
    [appId, fehlerZeile]
  );

  // The callback changes with every render of the caller; the list (including the dry run per
  // proposal) should therefore not reload (ADR 0566).
  const anzahlMelden = useRef(onAnzahl);
  // A stable key instead of the array: a new array per render must not reload the cards.
  const nurIdsKey = nurIds ? nurIds.join(',') : null;
  anzahlMelden.current = onAnzahl;

  const laden = useCallback(async () => {
    try {
      const res = await api.get<{ data: VorlageItem[] }>(`/api/apps/${appId}/proposals`);
      const liste = nurIdsKey
        ? res.data.filter((v) => nurIdsKey.split(',').includes(String(v.id)))
        : res.data;
      setItems(liste);
      for (const item of liste) {
        if ((item.stand ?? 'wartet') === 'wartet') void vorschauLaden(item.id);
      }
      anzahlMelden.current(liste.length);
      setError(null);
    } catch (err) {
      setError(fehlerZeile(err));
    }
  }, [appId, vorschauLaden, fehlerZeile, nurIdsKey]);

  useEffect(() => {
    void laden();
  }, [laden, refreshKey]);

  /**
   * Approve all identical proposals of the same run (ADR 0569, E19): each with the fingerprint of
   * its preview as seen; without a loaded preview a proposal does not go along.
   */
  const gemeinsamFreigeben = async (anker: VorlageItem, gruppe: VorlageItem[]) => {
    const gesehen = gruppe.flatMap((g) => {
      const v = vorschauen[g.id];
      return v && typeof v === 'object' && 'abdruck' in v ? [{ id: g.id, abdruck: v.abdruck }] : [];
    });
    const ok = await confirm({
      title: t('element.taskList.proposal.gemeinsamTitel'),
      text: t('element.taskList.proposal.gemeinsamText', {
        anzahl: gesehen.length,
        action: anker.aktion,
      }),
      confirmLabel: t('element.taskList.proposal.gemeinsam', { anzahl: gesehen.length }),
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(anker.id);
    try {
      const res = await api.post<{ data: GemeinsamErgebnis[] }>(
        `/api/apps/${appId}/proposals/${anker.id}/decide-lauf`,
        { gesehen }
      );
      setGemeinsam(res.data);
      await laden();
    } catch (err) {
      setError(fehlerZeile(err));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Correct the values (ADR 0597): the proposal keeps waiting, the list reloads with a fresh
   * preview of the corrected values — the person approves what she then sees (E22).
   */
  const korrigieren = async (item: VorlageItem) => {
    if (!korrektur) return;
    setBusy(item.id);
    try {
      await api.post(`/api/apps/${appId}/proposals/${item.id}/korrigieren`, {
        params: korrektur.werte,
      });
      setKorrektur(null);
      setLageGeaendert((l) => ({ ...l, [item.id]: false }));
      await laden();
    } catch (err) {
      setError(fehlerZeile(err));
    } finally {
      setBusy(null);
    }
  };

  /** Record the outcome of an uncertain proposal (ADR 0564) — never starts a run. */
  const klaeren = async (item: VorlageItem, geschehen: boolean) => {
    setBusy(item.id);
    try {
      await api.post(`/api/apps/${appId}/proposals/${item.id}/clarify`, { geschehen });
      await laden();
    } catch (err) {
      setError(fehlerZeile(err));
    } finally {
      setBusy(null);
    }
  };

  const entscheiden = async (
    item: VorlageItem,
    entscheidung: 'freigeben' | 'ablehnen',
    begruendung?: string
  ) => {
    if (entscheidung === 'freigeben') {
      const ok = await confirm({
        title: t('element.taskList.proposal.confirmTitle'),
        text: t('element.taskList.proposal.confirmMessage', { action: item.aktion }),
        confirmLabel: t('element.taskList.proposal.approve'),
        tone: 'danger',
      });
      if (!ok) return;
    }
    setBusy(item.id);
    try {
      const gesehen = vorschauen[item.id];
      const abdruck =
        entscheidung === 'freigeben' &&
        gesehen &&
        typeof gesehen === 'object' &&
        'abdruck' in gesehen
          ? gesehen.abdruck
          : undefined;
      await api.post(`/api/apps/${appId}/proposals/${item.id}/decide`, {
        entscheidung,
        ...(begruendung?.trim() ? { kommentar: begruendung.trim() } : {}),
        ...(abdruck ? { vorschauAbdruck: abdruck } : {}),
      });
      setAblehnen(null);
      setKommentar('');
      await laden();
    } catch (err) {
      // E22: the situation has changed since the preview — show the new one, nothing has happened.
      const neu = err as { status?: number; details?: { vorschau?: VorschauDaten } } | null;
      if (err instanceof ApiClientError && neu?.status === 409 && neu.details?.vorschau) {
        setVorschauen((v) => ({ ...v, [item.id]: neu.details!.vorschau! }));
        setLageGeaendert((l) => ({ ...l, [item.id]: true }));
        return;
      }
      setError(fehlerZeile(err));
    } finally {
      setBusy(null);
    }
  };

  if (items.length === 0 && !error && !gemeinsam) return null;
  // The first proposal of a group carries the button for all (ADR 0569).
  const gruppen = new Map<string, VorlageItem[]>();
  for (const i of items) {
    if (i.gruppe)
      gruppen.set(i.gruppe.schluessel, [...(gruppen.get(i.gruppe.schluessel) ?? []), i]);
  }
  return (
    <div className="space-y-2" data-testid="proposal-list">
      {error && (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 dark:border-red-900/40 rounded-lg p-3">
          {error}
        </div>
      )}
      {gemeinsam && (
        <div
          className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 text-xs text-gray-700 dark:text-gray-200"
          data-testid="proposal-gemeinsam-ergebnis"
        >
          <p className="font-medium">{t('element.taskList.proposal.gemeinsamErgebnis')}</p>
          <ul className="mt-1 space-y-0.5">
            {gemeinsam.map((g) => (
              <li key={g.id}>
                #{g.id}: {t(`element.taskList.proposal.gemeinsamStand.${g.stand}`, g.stand)}
                {g.fehler ? ` — ${g.fehler}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      {items.map((item) => (
        <div
          key={item.id}
          className="rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 p-3"
        >
          <p className="text-[11px] font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">
            {item.stand === 'ungewiss'
              ? t('element.taskList.proposal.ungewissKind')
              : item.fuerPerson
                ? t('element.taskList.proposal.vomAssistenten')
                : t('element.taskList.proposal.kind')}
          </p>
          <p className="text-sm font-medium text-gray-800 dark:text-gray-100">{item.aktion}</p>
          {Object.keys(item.params).length > 0 && (
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs text-gray-600 dark:text-gray-300">
              {Object.entries(item.params).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-gray-500 dark:text-gray-400">{k}</dt>
                  <dd className="break-all">
                    <span className="font-mono">{v}</span>
                    {item.verweise?.[k] && (
                      <span data-testid={`proposal-verweis-${k}`}> · {item.verweise[k]}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {item.paramsVorgelegt && (
            <p
              className="mt-1 text-xs text-gray-600 dark:text-gray-300"
              data-testid="proposal-korrigiert"
            >
              {t('element.taskList.proposal.korrektur.korrigiert', {
                wer: item.korrigiertVon ?? '—',
                vorher: Object.entries(item.paramsVorgelegt)
                  .filter(([k, v]) => item.params[k] !== v)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(' · '),
              })}
            </p>
          )}
          {item.auftrag && (
            <p
              className="mt-1 text-xs text-gray-600 dark:text-gray-300"
              data-testid="proposal-auftrag"
            >
              {t('element.taskList.proposal.auftrag')}{' '}
              <q className="whitespace-pre-wrap">{item.auftrag}</q>
            </p>
          )}
          {(item.befleckt?.length ?? 0) > 0 && (
            <p
              className="mt-1 text-xs text-amber-700 dark:text-amber-300"
              data-testid="proposal-befleckt"
            >
              {t('element.taskList.proposal.befleckt')}
            </p>
          )}
          {item.begruendung && (
            <blockquote className="mt-1 border-l-2 border-gray-300 dark:border-gray-600 pl-2 text-xs italic text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
              {item.begruendung}
            </blockquote>
          )}
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {t('element.taskList.proposal.meta', {
              agent: item.vorgelegtVon,
              responsible: item.zugangVerantwortlich ?? '—',
              expires: new Date(item.laeuftAbAm).toLocaleString(locale),
            })}
          </p>
          {item.gruppe && gruppen.get(item.gruppe.schluessel)?.[0]?.id === item.id && (
            <div
              className="mt-2 flex flex-wrap items-center gap-2 rounded border border-amber-300 dark:border-amber-700 p-2 text-xs"
              data-testid="proposal-gruppe"
            >
              <span>{t('element.taskList.proposal.gruppe', { anzahl: item.gruppe.anzahl })}</span>
              <button
                onClick={() =>
                  void gemeinsamFreigeben(item, gruppen.get(item.gruppe!.schluessel) ?? [])
                }
                disabled={busy === item.id}
                className={`px-2 py-1 font-medium rounded disabled:opacity-50 ${akzent('knopf')}`}
              >
                {t('element.taskList.proposal.gemeinsam', { anzahl: item.gruppe.anzahl })}
              </button>
            </div>
          )}
          {item.stand !== 'ungewiss' && (
            <VorschauBlock
              zustand={vorschauen[item.id]}
              lageGeaendert={lageGeaendert[item.id] === true}
            />
          )}
          {item.stand === 'ungewiss' ? (
            <div className="mt-2" data-testid="proposal-ungewiss">
              <p className="text-xs text-amber-800 dark:text-amber-200">
                {t('element.taskList.proposal.ungewiss')}
              </p>
              <div className="mt-2 flex gap-1.5">
                <button
                  onClick={() => void klaeren(item, true)}
                  disabled={busy === item.id}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-gray-700 text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {t('element.taskList.proposal.geschehen')}
                </button>
                <button
                  onClick={() => void klaeren(item, false)}
                  disabled={busy === item.id}
                  className="px-3 py-1.5 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 disabled:opacity-50"
                >
                  {t('element.taskList.proposal.nichtGeschehen')}
                </button>
              </div>
            </div>
          ) : korrektur?.id === item.id ? (
            <div className="mt-2 space-y-1.5" data-testid="proposal-korrektur">
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {t('element.taskList.proposal.korrektur.intro')}
              </p>
              {Object.keys(item.params).map((k) => (
                <label key={k} className="block text-xs">
                  <span className="text-gray-500 dark:text-gray-400">{k}</span>
                  <input
                    value={korrektur.werte[k] ?? ''}
                    onChange={(e) =>
                      setKorrektur({
                        ...korrektur,
                        werte: { ...korrektur.werte, [k]: e.target.value },
                      })
                    }
                    className="w-full rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-2 py-1 font-mono text-xs"
                  />
                </label>
              ))}
              <div className="flex gap-1.5">
                <button
                  onClick={() => void korrigieren(item)}
                  disabled={busy === item.id}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-gray-700 text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {t('element.taskList.proposal.korrektur.uebernehmen')}
                </button>
                <button
                  onClick={() => setKorrektur(null)}
                  className="px-3 py-1.5 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : ablehnen === item.id ? (
            <div className="mt-2 flex flex-col gap-1">
              <textarea
                value={kommentar}
                onChange={(e) => setKommentar(e.target.value)}
                placeholder={t('element.taskList.proposal.reasonPlaceholder')}
                rows={2}
                className="w-full rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-2 py-1 text-xs"
                data-testid="proposal-reason"
              />
              <div className="flex gap-1.5">
                <button
                  onClick={() => void entscheiden(item, 'ablehnen', kommentar)}
                  disabled={busy === item.id}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-gray-700 text-white hover:bg-gray-800 disabled:opacity-50"
                >
                  {t('element.taskList.proposal.rejectConfirm')}
                </button>
                <button
                  onClick={() => setAblehnen(null)}
                  className="px-3 py-1.5 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex gap-1.5">
              <button
                onClick={() => void entscheiden(item, 'freigeben')}
                disabled={busy === item.id}
                className={`px-3 py-1.5 text-xs font-medium rounded disabled:opacity-50 ${akzent('knopf')}`}
              >
                {t('element.taskList.proposal.approve')}
              </button>
              <button
                onClick={() => {
                  setAblehnen(item.id);
                  setKommentar('');
                }}
                disabled={busy === item.id}
                className="px-3 py-1.5 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 disabled:opacity-50"
              >
                {t('element.taskList.proposal.reject')}
              </button>
              {Object.keys(item.params).length > 0 && (
                <button
                  onClick={() => setKorrektur({ id: item.id, werte: { ...item.params } })}
                  disabled={busy === item.id}
                  data-testid="proposal-korrigieren"
                  className="px-3 py-1.5 text-xs rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 disabled:opacity-50"
                >
                  {t('element.taskList.proposal.korrektur.knopf')}
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
