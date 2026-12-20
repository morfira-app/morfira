import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Bot, History, Settings, X } from 'lucide-react';

import DiktatKnopf from '../shared/DiktatKnopf.js';
import VorlesenKnopf from './VorlesenKnopf.js';
import MeineDaten from './MeineDaten.js';
import AuswahlKnoepfe from './AuswahlKnoepfe.js';
import AssistentPruefung from './AssistentPruefung.js';
import EmailDomains from '../heute/EmailDomains.js';
import HeuteModell from '../heute/HeuteModell.js';
import RoutinenMax from '../heute/RoutinenMax.js';
import GedaechtnisUmfang from './GedaechtnisUmfang.js';
import GedaechtnisVorschlaege from './GedaechtnisVorschlaege.js';
import { GEDAECHTNIS_KEY, useGedaechtnis } from './gedaechtnis-api.js';
import Verlauf, { FAEDEN_KEY } from './Verlauf.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import AiMarkdown from '../shared/AiMarkdown.js';
import Belege from '../shared/Belege.js';
import { seitenfensterKlasse } from '../shell/seitenfenster.js';
import { offenerDatensatz } from '../../stores/offener-datensatz.js';
import { behauptetGemerkt } from './gedaechtnis-behauptung.js';
import {
  assistentApi,
  fragen,
  werkzeugName,
  type AssistentStand,
  type Beitrag,
  type Bezug,
  type Beleg,
  type Ort,
} from './api.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import VorlageImGespraech from './VorlageImGespraech.js';
import { Link } from '@tanstack/react-router';
import KiHinweis from '../shared/KiHinweis.js';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Where the person currently is — the bar is the same across all apps, the place changes. */
  ort: Ort;
  isAdmin: boolean;
  /**
   * The open app, if its user assistant can answer (views, knowledge or actions) and the bar is
   * the one entry (switch on) — then the bar offers the scope “this app”
   * (ADR 0605).
   */
  appBezug?: { slug: string; name: string } | null;
}

const knopf =
  'rounded bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:opacity-50';
const knopfLeise = 'rounded border border-edge px-3 py-1.5 text-sm text-content';
const feld = 'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content';

/**
 * **My assistant** — the bar across all apps (ADR 0547). Unlike the assistant of an app, it
 * belongs to the person: the
 * same on every page, with their permissions, and it knows where they currently are.
 *
 * Three states: not enabled (only the admin sees the switch), not set up (the person decides for
 * themselves), set up (conversation, behind it the settings and the earlier conversations, ADR
 * 0554).
 *
 * The running conversation belongs to the bar, not to the conversation view: whoever switches to
 * the settings or to the earlier conversations finds it again afterward.
 */
export function MeinAssistentPanel({ open, onClose, ort, isAdmin, appBezug = null }: Props) {
  const { t } = useTranslation();
  const [einstellungen, setEinstellungen] = useState(false);
  const [verlauf, setVerlauf] = useState(false);
  // The scope (E46 a): the person chooses; preset “this app” where its assistant can answer.
  const [bezug, setBezug] = useState<Bezug>(appBezug ? 'app' : 'alle');
  const appSlug = appBezug?.slug ?? null;
  useEffect(() => {
    setBezug(appSlug ? 'app' : 'alle');
  }, [appSlug, open]);
  // Without a set-up assistant the scope “this app” still works (it needs no Core) — setting up
  // is one click away, for questions across all apps.
  const [einrichtenZeigen, setEinrichtenZeigen] = useState(false);
  const [beitraege, setBeitraege] = useState<Beitrag[]>([]);
  const [fadenId, setFadenId] = useState<number | null>(null);
  // As before: a closed bar starts a new conversation on the next opening — the old one stands
  // among the earlier ones.
  useEffect(() => {
    if (open) return;
    setBeitraege([]);
    setFadenId(null);
    setVerlauf(false);
    setEinrichtenZeigen(false);
  }, [open]);
  const { data: stand, error } = useQuery({
    queryKey: ['mein-assistent', 'stand'],
    queryFn: () => assistentApi.stand(),
    enabled: open,
  });

  return (
    <>
      <div
        className={[
          'fixed inset-0 z-40 bg-black/20 transition-opacity duration-300',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        ].join(' ')}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        data-testid="mein-assistent-panel"
        aria-label={t('meinAssistent.titel')}
        aria-hidden={!open}
        {...(!open ? { inert: true } : {})}
        className={seitenfensterKlasse(open)}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-gray-200 px-4 dark:border-gray-700">
          <span className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
            <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            {t('meinAssistent.titel')}
          </span>
          <span className="flex items-center gap-1">
            {stand?.eingerichtet && (
              <button
                type="button"
                onClick={() => {
                  setVerlauf((x) => !x);
                  setEinstellungen(false);
                }}
                aria-pressed={verlauf}
                aria-label={t('meinAssistent.verlauf.knopf')}
                title={t('meinAssistent.verlauf.knopf')}
                className="inline-flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
                data-testid="mein-assistent-verlauf-knopf"
              >
                <History className="h-4 w-4" />
              </button>
            )}
            {stand?.eingerichtet && (
              <button
                type="button"
                onClick={() => {
                  setEinstellungen((x) => !x);
                  setVerlauf(false);
                }}
                aria-pressed={einstellungen}
                aria-label={t('meinAssistent.einstellungen')}
                title={t('meinAssistent.einstellungen')}
                className="inline-flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('meinAssistent.schliessen')}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-700"
            >
              <X className="h-4 w-4" />
            </button>
          </span>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          {error && (
            <p role="alert" className="p-4 text-sm text-red-600 dark:text-red-400">
              {apiErrorLine(error, t)}
            </p>
          )}
          {open && stand && !stand.eingerichtet && (!appBezug || einrichtenZeigen) && (
            <Einrichten stand={stand} isAdmin={isAdmin} />
          )}
          {open && stand?.eingerichtet && einstellungen && (
            <Einstellungen
              stand={stand}
              isAdmin={isAdmin}
              onFertig={() => setEinstellungen(false)}
            />
          )}
          {open && stand?.eingerichtet && verlauf && (
            <Verlauf
              offenId={fadenId}
              onOeffnen={(f) => {
                setBeitraege(f.beitraege);
                setFadenId(f.fadenId);
                setVerlauf(false);
              }}
              onGeloescht={(id) => {
                if (id !== fadenId) return;
                setBeitraege([]);
                setFadenId(null);
              }}
            />
          )}
          {open &&
            stand &&
            (stand.eingerichtet || (appBezug && !einrichtenZeigen)) &&
            !einstellungen &&
            !verlauf && (
              <Gespraech
                stand={stand}
                ort={ort}
                beitraege={beitraege}
                setBeitraege={setBeitraege}
                fadenId={fadenId}
                setFadenId={setFadenId}
                appBezug={appBezug}
                bezug={stand.eingerichtet ? bezug : 'app'}
                setBezug={setBezug}
                onEinrichten={() => setEinrichtenZeigen(true)}
              />
            )}
        </div>
      </aside>
    </>
  );
}

/** The operator's switch — only for admins, in both states at the same place. */
function AdminSchalter({ erlaubt }: { erlaubt: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const schalten = async (an: boolean) => {
    setLaeuft(true);
    setFehler(null);
    try {
      await assistentApi.einstellungenSetzen(an);
      await qc.invalidateQueries({ queryKey: ['mein-assistent'] });
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };
  return (
    <section
      className="space-y-1 border-t border-edge pt-3 text-xs"
      data-testid="mein-assistent-admin"
    >
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={erlaubt}
          disabled={laeuft}
          onChange={(e) => void schalten(e.target.checked)}
        />
        <span>
          {t('meinAssistent.admin.erlauben')}
          <span className="block text-content-muted">{t('meinAssistent.admin.hinweis')}</span>
        </span>
      </label>
      {fehler && (
        <p role="alert" className="text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
      {erlaubt && <EmailDomains />}
      {erlaubt && <HeuteModell />}
      {erlaubt && <RoutinenMax />}
      <GedaechtnisUmfang />
    </section>
  );
}

function Einrichten({ stand, isAdmin }: { stand: AssistentStand; isAdmin: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const los = async () => {
    setLaeuft(true);
    setFehler(null);
    try {
      await assistentApi.einrichten();
      await qc.invalidateQueries({ queryKey: ['mein-assistent'] });
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    } finally {
      setLaeuft(false);
    }
  };
  return (
    <div className="space-y-3 p-4 text-sm text-content" data-testid="mein-assistent-einrichten">
      {stand.erlaubt ? (
        <>
          <p>{t('meinAssistent.einrichten.text')}</p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-content-muted">
            <li>{t('meinAssistent.einrichten.liest')}</li>
            <li>{t('meinAssistent.einrichten.rechte')}</li>
            <li>{t('meinAssistent.einrichten.ruht')}</li>
          </ul>
          <button type="button" onClick={() => void los()} disabled={laeuft} className={knopf}>
            {t('meinAssistent.einrichten.knopf')}
          </button>
        </>
      ) : (
        <p className="text-content-muted">{t('meinAssistent.nichtErlaubt')}</p>
      )}
      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
      <MeineDaten />
      {isAdmin && <AdminSchalter erlaubt={stand.erlaubt} />}
    </div>
  );
}

function Einstellungen({
  stand,
  isAdmin,
  onFertig,
}: {
  stand: AssistentStand;
  isAdmin: boolean;
  onFertig: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [anweisung, setAnweisung] = useState(stand.anweisung);
  const [fehler, setFehler] = useState<string | null>(null);
  // The memory belongs to the person, not to the assistant (ADR 0551, E15): it stays when the
  // assistant goes — unless they tick here that it should go along.
  const [gedaechtnisLoeschen, setGedaechtnisLoeschen] = useState(false);
  const tun = async (was: () => Promise<unknown>, danach?: () => void) => {
    setFehler(null);
    try {
      await was();
      await qc.invalidateQueries({ queryKey: ['mein-assistent'] });
      danach?.();
    } catch (e) {
      setFehler(apiErrorLine(e, t));
    }
  };
  const entfernen = async () => {
    const ok = await confirm({
      title: t('meinAssistent.entfernenTitel'),
      text: t(
        gedaechtnisLoeschen
          ? 'meinAssistent.entfernenTextMitGedaechtnis'
          : 'meinAssistent.entfernenText'
      ),
      tone: 'danger',
    });
    if (ok) await tun(() => assistentApi.entfernen(gedaechtnisLoeschen), onFertig);
  };
  return (
    <div
      className="space-y-4 overflow-auto p-4 text-sm text-content"
      data-testid="mein-assistent-einstellungen"
    >
      <label className="block">
        <span className="mb-0.5 block text-xs text-content-muted">
          {t('meinAssistent.anweisung')}
        </span>
        <textarea
          value={anweisung}
          onChange={(e) => setAnweisung(e.target.value)}
          rows={4}
          maxLength={4000}
          className={feld}
        />
        <span className="text-xs text-content-muted">{t('meinAssistent.anweisungHilfe')}</span>
      </label>
      <button
        type="button"
        onClick={() => void tun(() => assistentApi.aendern({ anweisung }), onFertig)}
        className={knopf}
      >
        {t('meinAssistent.speichern')}
      </button>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={stand.pausiert}
          onChange={(e) => void tun(() => assistentApi.aendern({ pausiert: e.target.checked }))}
        />
        {t('meinAssistent.pausiert')}
      </label>

      <section>
        <h3 className="text-xs font-medium text-content">{t('meinAssistent.apps.titel')}</h3>
        {stand.apps.length > 0 ? (
          <ul className="mt-1 list-disc pl-5 text-xs text-content-muted">
            {stand.apps.map((a) => (
              <li key={a.slug}>{a.name}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-content-muted">{t('meinAssistent.apps.keine')}</p>
        )}
        <p className="mt-1 text-xs text-content-muted">{t('meinAssistent.apps.hinweis')}</p>
      </section>

      {fehler && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {fehler}
        </p>
      )}
      <label className="flex items-start gap-2 text-xs text-content-muted">
        <input
          type="checkbox"
          checked={gedaechtnisLoeschen}
          onChange={(e) => setGedaechtnisLoeschen(e.target.checked)}
          data-testid="mein-assistent-gedaechtnis-loeschen"
        />
        {t('meinAssistent.entfernenGedaechtnis')}
      </label>
      <button type="button" onClick={() => void entfernen()} className={knopfLeise}>
        {t('meinAssistent.entfernen')}
      </button>
      <MeineDaten onGeloescht={onFertig} />
      {isAdmin && <AdminSchalter erlaubt={stand.erlaubt} />}
      {isAdmin && <AssistentPruefung />}
    </div>
  );
}

interface GespraechProps {
  stand: AssistentStand;
  ort: Ort;
  beitraege: Beitrag[];
  setBeitraege: Dispatch<SetStateAction<Beitrag[]>>;
  fadenId: number | null;
  setFadenId: (id: number | null) => void;
  appBezug: { slug: string; name: string } | null;
  bezug: Bezug;
  setBezug: (b: Bezug) => void;
  /** Without a set-up assistant: open the set-up for questions across all apps. */
  onEinrichten: () => void;
}

/**
 * The place with the record that is currently open on this page (ADR 0557) — read at the moment
 * of sending, not when the bar is opened: the person selects a row and then asks.
 */
function mitDatensatz(ort: Ort): Ort {
  const d = offenerDatensatz(ort.seite);
  if (!d) return ort;
  return { ...ort, datensatz: d.datensatz, ...(d.tabelle ? { tabelle: d.tabelle } : {}) };
}

function Gespraech({
  stand,
  ort,
  beitraege,
  setBeitraege,
  fadenId,
  setFadenId,
  appBezug,
  bezug,
  setBezug,
  onEinrichten,
}: GespraechProps) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  // What the assistant would like to remember from the conversation stands right here for decision
  // (ADR 0552) — otherwise it would wait unseen in the account dialog.
  const { data: gedaechtnis } = useGedaechtnis();
  const vorschlaege = (gedaechtnis?.eigene ?? []).filter((e) => e.status === 'proposed');
  const [frage, setFrage] = useState('');
  const [entstehend, setEntstehend] = useState('');
  const [schritte, setSchritte] = useState<string[]>([]);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const abbruch = useRef<AbortController | null>(null);
  const ende = useRef<HTMLDivElement | null>(null);

  useEffect(() => () => abbruch.current?.abort(), []);
  useEffect(() => {
    ende.current?.scrollIntoView?.({ block: 'end' });
  }, [beitraege, entstehend, schritte]);

  /** `auftrag`: a fixed frame around the text in the field — "Als Vorgang" (as a case) (ADR 0577). */
  /** `direkt`: a text instead of the field — the answer from a follow-up question (ADR 0580). */
  const senden = async (auftrag?: (text: string) => string, direkt?: string) => {
    const roh = (direkt ?? frage).trim();
    const text = roh && auftrag ? auftrag(roh) : roh;
    if (!text || laeuft) return;
    setFrage('');
    setFehler(null);
    setEntstehend('');
    setSchritte([]);
    setLaeuft(true);
    setBeitraege((b) => [...b, { role: 'user', content: text }]);
    const controller = new AbortController();
    abbruch.current = controller;
    try {
      await fragen(
        { frage: text, fadenId, kontext: mitDatensatz(ort), bezug },
        (ev) => {
          if (ev.type === 'token') setEntstehend((x) => x + String(ev['token'] ?? ''));
          else if (ev.type === 'tokens_discarded') setEntstehend('');
          else if (ev.type === 'tool_call') {
            setSchritte((s) => [...s, werkzeugName(String(ev['tool'] ?? ''))]);
          } else if (ev.type === 'done') {
            const calls =
              (ev['tool_calls'] as Array<{ tool: string; error: boolean; proposalId?: number }>) ??
              [];
            const appId = Number(ev['appId']);
            // If the run created a reminder or proposed a routine, it appears at once on "Heute"
            // (Today), not only after a reload (acceptance 2026-12-02).
            if (
              calls.some((c) => !c.error && /apps_(create_reminder|propose_routine)$/.test(c.tool))
            ) {
              void qc.invalidateQueries({ queryKey: ['heute'] });
            }
            setEntstehend('');
            setBeitraege((b) => [
              ...b,
              {
                role: 'assistant',
                content: String(ev['answer'] ?? ''),
                calls: calls.map((c) => ({
                  tool: c.tool,
                  error: c.error,
                  ...(typeof c.proposalId === 'number' ? { proposalId: c.proposalId } : {}),
                })),
                lauf: {
                  runId: String(ev['run_id'] ?? '') || null,
                  ausgang: String(ev['finish_reason'] ?? '') || null,
                },
                // Scope “this app” (ADR 0605): who answered and about which app.
                ...(ev['maschine'] === 'app' && Number.isSafeInteger(appId)
                  ? {
                      maschine: 'app' as const,
                      app: { id: appId, slug: String(ev['app'] ?? '') },
                    }
                  : {}),
              },
            ]);
          } else if (ev.type === 'faden') {
            const id = Number(ev['fadenId']);
            if (Number.isSafeInteger(id)) setFadenId(id);
            // What the run read (ADR 0600) — at the fresh answer, without reloading the thread.
            const belege = ev['belege'];
            if (Array.isArray(belege) && belege.length > 0) {
              setBeitraege((b) => {
                const letzte = b.at(-1);
                return letzte?.role === 'assistant'
                  ? [...b.slice(0, -1), { ...letzte, belege: belege as Beleg[] }]
                  : b;
              });
            }
          } else if (ev.type === 'error') {
            setFehler(String(ev['message'] ?? t('meinAssistent.fehlgeschlagen')));
          }
        },
        controller.signal
      );
    } catch (e) {
      if (!controller.signal.aborted) {
        setFehler(apiErrorLine(e, t));
      }
    } finally {
      setLaeuft(false);
      setEntstehend('');
      // The run may have remembered or proposed something — and the conversation now stands (or
      // further up) among the earlier ones.
      void qc.invalidateQueries({ queryKey: GEDAECHTNIS_KEY });
      void qc.invalidateQueries({ queryKey: FAEDEN_KEY });
    }
  };

  const neu = () => {
    abbruch.current?.abort();
    setBeitraege([]);
    setFadenId(null);
    setFehler(null);
    setSchritte([]);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="mein-assistent-gespraech">
      {/* The scope (E46 a): visible, per question, switchable in the middle of a conversation. */}
      {appBezug && (
        <div
          className="flex shrink-0 items-center gap-2 border-b border-edge px-4 py-2 text-xs"
          role="group"
          aria-label={t('meinAssistent.bezug.label')}
          data-testid="mein-assistent-bezug"
        >
          <span className="text-content-muted">{t('meinAssistent.bezug.label')}</span>
          {(['app', 'alle'] as const).map((b) => (
            <button
              key={b}
              type="button"
              aria-pressed={bezug === b}
              disabled={b === 'alle' && !stand.eingerichtet}
              onClick={() => setBezug(b)}
              data-testid={`mein-assistent-bezug-${b}`}
              className={[
                'rounded px-2 py-0.5',
                bezug === b
                  ? 'bg-accent text-accent-contrast'
                  : 'border border-edge text-content disabled:opacity-50',
              ].join(' ')}
            >
              {b === 'app' ? appBezug.name : t('meinAssistent.bezug.alle')}
            </button>
          ))}
          {!stand.eingerichtet && (
            <button
              type="button"
              onClick={onEinrichten}
              className="ml-auto text-content-muted underline"
              data-testid="mein-assistent-bezug-einrichten"
            >
              {t('meinAssistent.bezug.einrichten')}
            </button>
          )}
        </div>
      )}
      {stand.ruht && bezug === 'alle' && (
        <p
          role="status"
          className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
        >
          {t(`meinAssistent.ruht.${stand.ruht}`, t('meinAssistent.ruht.sonst'))}
        </p>
      )}
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-sm">
        {beitraege.length === 0 && (
          <p className="text-xs text-content-muted">
            {bezug === 'app' && appBezug
              ? t('meinAssistent.leerApp', { app: appBezug.name })
              : stand.apps.length > 0
                ? t('meinAssistent.leer', { apps: stand.apps.map((a) => a.name).join(', ') })
                : t('meinAssistent.leerOhneApps')}
          </p>
        )}
        {beitraege.map((b, i) => (
          <div key={i}>
            {/* Flex instead of inline-block: only a flex item can shrink below the width of a
                table, so the table scrolls inside the bubble instead of widening the panel. */}
            <div className={b.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={[
                  'min-w-0 max-w-full rounded px-3 py-2 text-left',
                  b.role === 'user'
                    ? 'whitespace-pre-wrap bg-accent text-accent-contrast'
                    : 'bg-surface-muted text-content',
                ].join(' ')}
              >
                {b.role === 'user' ? (
                  b.content
                ) : b.content ? (
                  <AiMarkdown text={b.content} />
                ) : (
                  t('meinAssistent.ohneAntwort')
                )}
              </div>
            </div>
            {/* Who answered, if it was the assistant of an app (ADR 0605). */}
            {b.role === 'assistant' && b.maschine === 'app' && b.app && (
              <p className="mt-1 text-xs text-content-muted" data-testid="mein-assistent-zur-app">
                {t('meinAssistent.zurApp', {
                  app: appBezug && appBezug.slug === b.app.slug ? appBezug.name : b.app.slug,
                })}
              </p>
            )}
            {/* The proposal of this answer, decided right here (A16, ADR 0604). */}
            {b.role === 'assistant' &&
              b.maschine === 'app' &&
              b.app &&
              b.calls?.some((c) => typeof c.proposalId === 'number') && (
                <VorlageImGespraech
                  appId={b.app.id}
                  ids={b.calls.flatMap((c) =>
                    typeof c.proposalId === 'number' ? [c.proposalId] : []
                  )}
                />
              )}
            {/* A proposal of the personal assistant (over MCP) carries no id here: point to Oversight. */}
            {b.role === 'assistant' &&
              b.maschine !== 'app' &&
              b.calls?.some((c) => !c.error && /apps_propose_action$/.test(c.tool)) && (
                <p
                  className="mt-1 text-xs text-content-muted"
                  data-testid="mein-assistent-vorlage-aufsicht"
                >
                  {t('meinAssistent.vorlageInAufsicht')}{' '}
                  <Link to="/aufsicht" className="underline">
                    {t('meinAssistent.vorlage.aufsicht')}
                  </Link>
                </p>
              )}
            {b.role === 'assistant' && b.lauf?.ausgang === 'access_denied' && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                {t('meinAssistent.zugangVerweigert')}
              </p>
            )}
            {b.role === 'assistant' && behauptetGemerkt(b) && (
              <p
                className="mt-1 text-xs text-amber-700 dark:text-amber-300"
                data-testid="mein-assistent-nicht-gemerkt"
              >
                {t('meinAssistent.nichtGemerkt')}
              </p>
            )}
            {b.role === 'assistant' && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2">
                <p className="text-xs text-content-muted" data-testid="mein-assistent-beleg">
                  {b.calls && b.calls.length > 0
                    ? t('meinAssistent.beleg', {
                        werkzeuge: [...new Set(b.calls.map((c) => werkzeugName(c.tool)))].join(
                          ', '
                        ),
                      })
                    : t('meinAssistent.ohneBeleg')}
                </p>
                {/* Read aloud (ADR 0575): in-house, only if the voice is installed. */}
                <VorlesenKnopf text={b.content} testId={`mein-assistent-vorlesen-${i}`} />
              </div>
            )}
            {/* The evidence (ADR 0600): what the run read, as the table of the page. */}
            {b.role === 'assistant' &&
              fadenId !== null &&
              b.lauf?.runId &&
              b.belege &&
              b.belege.length > 0 && (
                <Belege
                  belege={b.belege}
                  juengste={i === beitraege.length - 1 && !laeuft}
                  lade={(n) => assistentApi.beleg(fadenId, b.lauf!.runId!, n)}
                  schluessel={['mein-assistent', fadenId, b.lauf.runId]}
                />
              )}
            {/* Follow-up question with fixed answers (ADR 0580) — only on the last answer. */}
            {b.role === 'assistant' &&
              i === beitraege.length - 1 &&
              !laeuft &&
              b.lauf?.runId &&
              b.calls?.some((c) => !c.error && /apps_ask_choice$/.test(c.tool)) && (
                <AuswahlKnoepfe
                  runId={b.lauf.runId}
                  onWahl={(antwort) => void senden(undefined, antwort)}
                />
              )}
          </div>
        ))}
        {laeuft && (
          <div className="text-xs text-content-muted" role="status">
            {schritte.length > 0
              ? t('meinAssistent.liest', { werkzeug: schritte[schritte.length - 1] })
              : t('meinAssistent.denkt')}
            {entstehend && (
              <div className="mt-1 rounded bg-surface-muted px-3 py-2 text-sm text-content">
                <AiMarkdown text={entstehend} />
              </div>
            )}
          </div>
        )}
        {fehler && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {fehler}
          </p>
        )}
        <div ref={ende} />
      </div>
      {vorschlaege.length > 0 && (
        <div className="shrink-0 border-t border-edge p-3">
          <GedaechtnisVorschlaege vorschlaege={vorschlaege} eintraege={gedaechtnis?.eigene ?? []} />
        </div>
      )}
      <form
        className="flex shrink-0 items-end gap-2 border-t border-edge p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void senden();
        }}
      >
        <textarea
          value={frage}
          onChange={(e) => setFrage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void senden();
            }
          }}
          rows={2}
          maxLength={8000}
          placeholder={t('meinAssistent.platzhalter')}
          aria-label={t('meinAssistent.platzhalter')}
          className={`${feld} resize-none`}
        />
        <div className="flex flex-col gap-1">
          <button type="submit" disabled={laeuft || !frage.trim()} className={knopf}>
            {t('meinAssistent.senden')}
          </button>
          {/* Als Vorgang (as a case) (ADR 0577): the note in the field — typed or
              dictated — goes with the instruction to turn it into a case; the assistant proposes
              and reminds, the person approves. */}
          <button
            type="button"
            disabled={laeuft || !frage.trim()}
            onClick={() => void senden((text) => t('meinAssistent.vorgangAuftrag', { text }))}
            title={t('meinAssistent.vorgangHinweis')}
            className="rounded border border-edge px-2 py-0.5 text-xs text-content-muted disabled:opacity-50"
            data-testid="mein-assistent-als-vorgang"
          >
            {t('meinAssistent.vorgang')}
          </button>
          {/* Dictation (ADR 0574): the text goes into the field, not as a question — sending stays with the human. */}
          <DiktatKnopf
            statusPfad="/api/assistent/diktat/status"
            statusKey={['assistent', 'diktat-status']}
            sendePfad={(sprache) => `/api/assistent/diktat${sprache ? `?language=${sprache}` : ''}`}
            onText={(text) => setFrage((alt) => (alt.trim() ? `${alt.trimEnd()} ${text}` : text))}
            testId="assistent-diktat"
          />
          {beitraege.length > 0 && (
            <button type="button" onClick={neu} className="text-xs text-content-muted underline">
              {t('meinAssistent.neu')}
            </button>
          )}
        </div>
      </form>
      <KiHinweis className="shrink-0 px-3 pb-2" />
    </div>
  );
}
