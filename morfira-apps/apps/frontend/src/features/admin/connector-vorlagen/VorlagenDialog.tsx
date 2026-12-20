import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ohneSteuerzeichen, type HttpConnectorConfig } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import HelpDialog from '../../help/HelpDialog.js';
import { useConfirmOptional } from '../../shared/ConfirmProvider.js';
import { useDialogFokus } from '../../shared/use-dialog-fokus.js';
import ErrorNotice from '../ErrorNotice.js';
import { connectorTutText, type HttpConnectorListItem } from '../AdminHttpConnectors.js';
import { useConnectionScope } from '../connections/scope.js';
import type { ImportDeactivationReason } from '../import-preview.js';
import { DIALOG, FUSS, HUELLE, INHALT, KOPF, umbruch } from './dialog-bauform.js';

/**
 * “Aus Vorlage” (from template) under Connections › REST API (ADR 0447): choose a factory template or one from an
 * active skill (search, test bench and origin visible, ADR 0449) or load a template file, fill in placeholders, preview with everything an
 * import names (target, token/authorization URL, each operation with method, path and effect), then
 * create it **inactive**. The server computes the preview — the same path as creating.
 */

/** Where a template comes from (ADR 0449) — display, never trust: skill and file are both foreign. */
export type VorlagenUrsprung =
  | { art: 'werk' }
  | { art: 'datei' }
  | { art: 'skill'; skill: { key: string; name: string; version: string; source?: string } };

export interface VorlagenKopf {
  key: string;
  /** Only in the selection: trust and origin (missing on older servers ⇒ factory). */
  herkunft?: 'werk' | 'fremd';
  ursprung?: VorlagenUrsprung;
  title: string;
  summary: string;
  description?: string;
  provider?: string;
  tags: string[];
  stand: string;
  verification:
    | { status: 'unverified'; note?: string }
    | { status: 'verified'; on: string; against: string; note?: string };
  sources: Array<{ title: string; url: string; note?: string }>;
  setup: string[];
  limits: string[];
  docs?: string;
  placeholders: Array<{
    key: string;
    label: string;
    description?: string;
    kind: 'text' | 'secret';
    format?: string;
    example: string;
  }>;
  authVariants: Array<{ key: string; label: string; description?: string; kind: string }>;
  operationCount: number;
  language?: 'de' | 'en';
  operationNotes?: Record<string, { source: string; note?: string }>;
}

interface Vorschau {
  herkunft: 'werk' | 'fremd';
  ursprung?: VorlagenUrsprung;
  template: VorlagenKopf;
  fill: {
    ok: boolean;
    name: string;
    needed: string[];
    missing: string[];
    befunde: Array<{ path: Array<string | number>; code: string; placeholder?: string }>;
  };
  connector: {
    target: string;
    tokenUrl?: string;
    authorizeUrl?: string;
    privateHosts: string[];
    usesInstanceSecret: boolean;
    operations?: Array<Record<string, unknown>>;
    defaultHeaders?: Record<string, string>;
  };
  reasons: ImportDeactivationReason[];
  nameTaken: boolean;
  hosts?: Array<{ feld: string; host: string }>;
  fehlendeGeheimnisse?: string[];
  vergleich?: {
    mit: string;
    neu: string[];
    geaendert: string[];
    entfallen: string[];
    gleich: string[];
    /** Changes to the connection — URLs, login type, header lines … (M2); important ones first. */
    verbindung?: Array<{ feld: string; vorher: string; nachher: string; wichtig: boolean }>;
  };
}

export type Quelle =
  | { werk: string }
  | { template: unknown }
  | { skill: { key: string; vorlage: string } };

/** A skill template that the server does not offer — with the reason (ADR 0449 § 4). */
interface UngueltigeSkillVorlage {
  skill: { key: string; name: string; version: string };
  key: string | null;
  title: string | null;
  befunde: Array<{ path: Array<string | number>; code: string }>;
}

const inputCls =
  'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const labelCls = 'block text-sm font-medium text-content-strong mb-1';

// Shape of the dialogs (final round N1): its own file, so that the “REST-API” form uses it too.
export { DIALOG, FUSS, HUELLE, INHALT, KOPF } from './dialog-bauform.js';

/**
 * Test bench: only a **factory template** speaks for the vendor (green badge at “geprüft” (verified)). What
 * a file says about itself is its own claim — “laut Datei: …” (according to the file: …), without a badge (K2).
 */
function Pruefstand({
  v,
  herkunft = 'werk',
  ursprung,
}: {
  v: VorlagenKopf['verification'];
  herkunft?: 'werk' | 'fremd';
  ursprung?: VorlagenUrsprung | undefined;
}) {
  const { t } = useTranslation();
  if (herkunft === 'fremd')
    return (
      <span
        className={`text-xs text-content-muted ${umbruch}`}
        data-testid="vorlage-pruefstand-datei"
      >
        {t(`connectorTemplates.${ursprung?.art === 'skill' ? 'claimedBySkill' : 'claimedByFile'}`, {
          text:
            v.status === 'verified'
              ? t('connectorTemplates.verified', { on: v.on, against: v.against })
              : t('connectorTemplates.unverified'),
        })}
      </span>
    );
  return v.status === 'verified' ? (
    <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300">
      {t('connectorTemplates.verified', { on: v.on, against: v.against })}
    </span>
  ) : (
    <span
      data-testid="vorlage-ungeprueft"
      className="text-xs px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300"
    >
      {t('connectorTemplates.unverified')}
    </span>
  );
}

/** Where a foreign template comes from, in words: “aus Datei — fremd” (from file — foreign) or “aus Skill ⟨name⟩ v… — fremd” (from skill ⟨name⟩ v… — foreign). */
function herkunftText(t: TFunction, ursprung: VorlagenUrsprung | undefined): string {
  return ursprung?.art === 'skill'
    ? `${t('connectorTemplates.origin.skill', {
        name: ohneSteuerzeichen(ursprung.skill.name),
        version: ohneSteuerzeichen(ursprung.skill.version),
      })}${ursprung.skill.source === 'agent' ? ` · ${t('skills.byAgent')}` : ''}`
    : t('connectorTemplates.origin.fremd');
}

export function VorlagenDialog({
  connectors,
  onCreated,
  onClose,
  start,
}: {
  connectors: HttpConnectorListItem[];
  onCreated: (r: { id: number; name: string; fehlendeGeheimnisse?: string[] }) => void;
  onClose: () => void;
  /** Open with a template right away — “neuere Fassung” (newer version) on the connector (ADR 0449): source and comparison. */
  start?: { quelle: Quelle; vergleichMit?: number };
}) {
  const { t, i18n } = useTranslation();
  const scope = useConnectionScope();
  const [suche, setSuche] = useState('');
  const [quelle, setQuelle] = useState<Quelle | null>(start?.quelle ?? null);
  const [dateiFehler, setDateiFehler] = useState<string | null>(null);
  const [variant, setVariant] = useState<string | undefined>(undefined);
  const [werte, setWerte] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [vergleichMit, setVergleichMit] = useState<number | undefined>(start?.vergleichMit);
  const [hilfe, setHilfe] = useState<string | null>(null);
  const dateiRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Escape closes, Tab stays in the dialog (K1/K2) — as long as the help does not lie on top. Entered
  // values (placeholders, name) are not discarded by Escape without asking (M1).
  const confirm = useConfirmOptional();
  const eingetragen = Object.values(werte).some((w) => w.trim() !== '') || name.trim() !== '';
  useDialogFokus(dialogRef, onClose, {
    aktiv: !hilfe,
    vorDemSchliessen: () =>
      !eingetragen ||
      (confirm?.({
        title: t('connectorDialog.discardTitle'),
        text: t('connectorDialog.discardText'),
        confirmLabel: t('connectorDialog.discardConfirm'),
        // Escape and then Enter must not discard anything (N3): focus is on the text, not on
        // “Verwerfen und schließen” (discard and close) — like the other confirmations with loss.
        fokus: 'lesen',
      }) ??
        false),
  });

  const { data: auswahl } = useQuery({
    queryKey: ['connector-templates'],
    queryFn: () =>
      api.get<{ data: VorlagenKopf[]; ungueltig?: UngueltigeSkillVorlage[] }>(
        '/api/admin/connector-templates'
      ),
  });
  const vorlagen = auswahl?.data;
  const ungueltig = auswahl?.ungueltig ?? [];
  // Secrets of this area — a secret placeholder chooses from them instead of free text (K4).
  const { data: geheimnisse } = useQuery({
    queryKey: ['admin-secrets', scope.queryKey],
    queryFn: () => api.get<{ data: Array<{ key: string }> }>(`${scope.basePath}/secrets`),
    select: (r) => r.data,
    enabled: scope.ready,
  });

  const gefiltert = useMemo(() => {
    const q = suche.trim().toLowerCase();
    return (vorlagen ?? []).filter(
      (v) =>
        !q ||
        [v.title, v.summary, v.provider ?? '', ...v.tags].some((s) => s.toLowerCase().includes(q))
    );
  }, [vorlagen, suche]);

  const koerper = useMemo(
    () =>
      quelle && {
        ...('werk' in quelle
          ? { werk: quelle.werk }
          : 'skill' in quelle
            ? { skill: quelle.skill }
            : { template: quelle.template }),
        ...(variant ? { variant } : {}),
        values: werte,
        ...(name.trim() ? { name: name.trim() } : {}),
      },
    [quelle, variant, werte, name]
  );

  // Preview on the server — slightly debounced, so that not every keystroke is a request.
  const [vorschauKoerper, setVorschauKoerper] = useState<typeof koerper>(null);
  useEffect(() => {
    const h = setTimeout(() => setVorschauKoerper(koerper), 250);
    return () => clearTimeout(h);
  }, [koerper]);
  const vorschau = useQuery({
    queryKey: ['connector-template-preview', scope.queryKey, vorschauKoerper, vergleichMit],
    queryFn: () =>
      api.post<{ data: Vorschau }>(`${scope.basePath}/http-connectors/from-template/preview`, {
        ...vorschauKoerper,
        ...(vergleichMit !== undefined ? { vergleichMit } : {}),
      }),
    select: (r) => r.data,
    enabled: !!vorschauKoerper && scope.ready,
  });
  const v = vorschau.data;

  // If the dialog comes from the connector (“Mit der neuen Fassung vergleichen” (compare with the new version)), the comparison is right in
  // view — nobody should have to search for a changed URL first (M2).
  const vergleichRef = useRef<HTMLDivElement>(null);
  const hatVergleich = !!v?.vergleich;
  useEffect(() => {
    if (start?.vergleichMit !== undefined && hatVergleich)
      vergleichRef.current?.scrollIntoView?.({ block: 'start' });
  }, [hatVergleich, start?.vergleichMit]);

  // Preselect the first variant as soon as the template is known.
  useEffect(() => {
    if (v && variant === undefined && v.template.authVariants[0])
      setVariant(v.template.authVariants[0].key);
  }, [v, variant]);

  const anlegen = useMutation({
    mutationFn: () =>
      api.post<{ data: { id: number; name: string; fehlendeGeheimnisse?: string[] } }>(
        `${scope.basePath}/http-connectors/from-template`,
        koerper
      ),
    onSuccess: (r) => onCreated(r.data),
  });

  const dateiLaden = async (f: File | undefined) => {
    if (!f) return;
    setDateiFehler(null);
    try {
      const inhalt = JSON.parse(await f.text()) as unknown;
      setQuelle({ template: inhalt });
      setWerte({});
      setVariant(undefined);
    } catch {
      setDateiFehler(t('connectorTemplates.fileUnreadable'));
    }
  };

  const tut = v
    ? connectorTutText(
        {
          operations: (v.connector.operations ?? []) as HttpConnectorConfig['operations'],
          defaultHeaders: v.connector.defaultHeaders ?? {},
        },
        t
      )
    : '';
  const befundFuer = (key: string) => v?.fill.befunde.find((b) => b.placeholder === key);
  const gebraucht = new Set(v?.fill.needed ?? []);
  const fremd = v?.herkunft === 'fremd';
  const ausSkill = v?.ursprung?.art === 'skill';
  const sprache = v?.template.language ?? 'de';
  const hilfeSchluessel = (docs: string | undefined) =>
    docs && /^anleitung\/[a-z0-9-]+$/.test(docs.split('#')[0] ?? '') ? docs.split('#')[0]! : null;
  const notes = Object.entries(v?.template.operationNotes ?? {});
  const vorlagenBefunde = (vorschau.error as { details?: { vorlageFehler?: unknown[] } } | null)
    ?.details?.vorlageFehler;

  return (
    <div className={HUELLE}>
      <div
        ref={dialogRef}
        className={DIALOG}
        role="dialog"
        aria-modal="true"
        aria-label={t('connectorTemplates.title')}
        data-testid="vorlagen-dialog"
      >
        <div className={KOPF} data-testid="vorlagen-kopf">
          <h3 className="text-base font-semibold text-content mb-1">
            {t('connectorTemplates.title')}
          </h3>
          {!quelle ? (
            <p className="text-xs text-content-faint">{t('connectorTemplates.subtitle')}</p>
          ) : (
            <>
              <button
                type="button"
                className="text-xs text-blue-600 dark:text-blue-400"
                onClick={() => {
                  setQuelle(null);
                  setWerte({});
                  setVariant(undefined);
                  setVergleichMit(undefined);
                }}
              >
                ← {t('connectorTemplates.back')}
              </button>
              {v && (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="font-medium text-content">{v.template.title}</span>
                  <Pruefstand
                    v={v.template.verification}
                    herkunft={v.herkunft}
                    ursprung={v.ursprung}
                  />
                  <span
                    className={
                      fremd
                        ? 'text-xs font-semibold px-2 py-0.5 rounded border-2 border-red-400 dark:border-red-700 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                        : 'text-xs px-2 py-0.5 rounded-full bg-surface-muted text-content-muted'
                    }
                    data-testid="vorlage-herkunft"
                  >
                    {fremd ? herkunftText(t, v.ursprung) : t('connectorTemplates.origin.werk')}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div className={INHALT} data-testid="vorlagen-inhalt">
          {!quelle ? (
            <div className="space-y-3">
              <input
                type="search"
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
                placeholder={t('connectorTemplates.search')}
                className={inputCls}
                autoFocus
                data-testid="vorlagen-suche"
              />
              <ul className="space-y-2">
                {gefiltert.map((vl) => {
                  const sk = vl.ursprung?.art === 'skill' ? vl.ursprung.skill : null;
                  return (
                    <li key={sk ? `skill:${sk.key}:${vl.key}` : `werk:${vl.key}`}>
                      <button
                        type="button"
                        onClick={() =>
                          setQuelle(
                            sk ? { skill: { key: sk.key, vorlage: vl.key } } : { werk: vl.key }
                          )
                        }
                        className={`w-full text-left rounded-lg border border-edge p-3 hover:bg-surface-muted ${umbruch}`}
                        data-testid={sk ? `vorlage-skill-${sk.key}-${vl.key}` : `vorlage-${vl.key}`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-sm text-content">{vl.title}</span>
                          <Pruefstand
                            v={vl.verification}
                            herkunft={vl.herkunft ?? 'werk'}
                            ursprung={vl.ursprung}
                          />
                          <span
                            className={
                              sk
                                ? 'text-xs font-medium text-red-800 dark:text-red-200'
                                : 'text-xs text-content-faint'
                            }
                            data-testid={sk ? 'vorlage-auswahl-skill' : undefined}
                          >
                            {sk
                              ? `${t('connectorTemplates.fromSkill', {
                                  name: ohneSteuerzeichen(sk.name),
                                  version: ohneSteuerzeichen(sk.version),
                                })}${sk.source === 'agent' ? ` · ${t('skills.byAgent')}` : ''}`
                              : t('connectorTemplates.factory')}{' '}
                            · {t('connectorTemplates.stand', { stand: vl.stand })} ·{' '}
                            {t('connectorTemplates.operations', { count: vl.operationCount })}
                          </span>
                        </div>
                        <p className="text-xs text-content-muted mt-1">{vl.summary}</p>
                      </button>
                    </li>
                  );
                })}
                {gefiltert.length === 0 && (
                  <li className="text-sm text-content-faint">{t('connectorTemplates.none')}</li>
                )}
              </ul>
              {ungueltig.length > 0 && (
                <div
                  className={`rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-800 dark:text-amber-200 ${umbruch}`}
                  data-testid="vorlage-skill-ungueltig"
                >
                  <p className="font-medium">{t('connectorTemplates.skillInvalidTitle')}</p>
                  <ul className="list-disc pl-5 mt-1">
                    {ungueltig.map((u, i) => (
                      <li key={i}>
                        {t('connectorTemplates.skillInvalidItem', {
                          skill: u.skill.name,
                          version: u.skill.version,
                          vorlage: u.title ?? u.key ?? '?',
                        })}{' '}
                        {u.befunde
                          .slice(0, 3)
                          .map(
                            (b) =>
                              `${t(`connectorTemplates.reject.${b.code}`, {
                                defaultValue: t('connectorTemplates.reject.other'),
                              })} ${b.path.join('.')}`
                          )
                          .join('; ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="rounded-lg border border-dashed border-edge-strong p-3">
                <p className="text-sm text-content-strong">{t('connectorTemplates.fromFile')}</p>
                <p className="text-xs text-content-faint mb-2">
                  {t('connectorTemplates.fromFileHint')}
                </p>
                <input
                  ref={dateiRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => void dateiLaden(e.target.files?.[0])}
                  data-testid="vorlage-datei"
                  className="text-xs max-w-full"
                />
                {dateiFehler && <p className="text-xs text-red-600 mt-1">{dateiFehler}</p>}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {vorschau.error && !(Array.isArray(vorlagenBefunde) && vorlagenBefunde.length > 0) ? (
                <ErrorNotice error={vorschau.error} />
              ) : null}
              {Array.isArray(vorlagenBefunde) && vorlagenBefunde.length > 0 ? (
                <p className="text-sm font-medium text-red-700 dark:text-red-300">
                  {t('connectorTemplates.rejectedTitle')}
                </p>
              ) : null}
              {Array.isArray(vorlagenBefunde) && vorlagenBefunde.length > 0 ? (
                <ul className="list-disc pl-5 text-xs text-red-600" data-testid="vorlage-ablehnung">
                  {(vorlagenBefunde as Array<{ path: Array<string | number>; code: string }>).map(
                    (b, i) => (
                      <li key={i}>
                        {t(`connectorTemplates.reject.${b.code}`, {
                          defaultValue: t('connectorTemplates.reject.other'),
                        })}{' '}
                        <span className="font-mono">{b.path.join('.')}</span>
                      </li>
                    )
                  )}
                </ul>
              ) : null}
              {v && (
                <>
                  {fremd && (
                    <div
                      className="rounded-lg border-2 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-800 dark:text-red-200"
                      data-testid="vorlage-fremd-hinweis"
                    >
                      <p className="font-semibold">{herkunftText(t, v.ursprung)}</p>
                      <p className="text-xs mt-1">
                        {t(
                          ausSkill
                            ? 'connectorTemplates.foreignHintSkill'
                            : 'connectorTemplates.foreignHint'
                        )}
                      </p>
                    </div>
                  )}
                  <div>
                    {v.template.verification.note && (
                      <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
                        {fremd
                          ? t(
                              ausSkill
                                ? 'connectorTemplates.claimedBySkill'
                                : 'connectorTemplates.claimedByFile',
                              { text: v.template.verification.note }
                            )
                          : v.template.verification.note}
                      </p>
                    )}
                    {v.template.description && (
                      <p className="text-xs text-content-muted mt-1">{v.template.description}</p>
                    )}
                    {sprache !== (i18n.language?.slice(0, 2) ?? 'de') && (
                      <p className="text-xs text-content-faint mt-1" data-testid="vorlage-sprache">
                        {t('connectorTemplates.language', {
                          lang: t(`connectorTemplates.languageName.${sprache}`),
                        })}
                      </p>
                    )}
                  </div>

                  {v.template.setup.length > 0 && (
                    <details open>
                      <summary className="text-sm font-medium text-content-strong cursor-pointer">
                        {t('connectorTemplates.setup')}
                      </summary>
                      <ol className="list-decimal pl-5 mt-1 space-y-1 text-xs text-content-muted">
                        {v.template.setup.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                      {!fremd && hilfeSchluessel(v.template.docs) ? (
                        <button
                          type="button"
                          className="text-xs text-blue-600 dark:text-blue-400 mt-1"
                          onClick={() => setHilfe(hilfeSchluessel(v.template.docs))}
                          data-testid="vorlage-anleitung"
                        >
                          {t('connectorTemplates.openGuide')}
                        </button>
                      ) : null}
                    </details>
                  )}
                  {v.template.limits.length > 0 && (
                    <details>
                      <summary className="text-sm font-medium text-content-strong cursor-pointer">
                        {t('connectorTemplates.limits')}
                      </summary>
                      <ul className="list-disc pl-5 mt-1 space-y-1 text-xs text-content-muted">
                        {v.template.limits.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {(v.template.sources.length > 0 || notes.length > 0) && (
                    <details data-testid="vorlage-quellen">
                      <summary className="text-sm font-medium text-content-strong cursor-pointer">
                        {fremd
                          ? t(
                              ausSkill
                                ? 'connectorTemplates.sourcesClaimedSkill'
                                : 'connectorTemplates.sourcesClaimed'
                            )
                          : t('connectorTemplates.sources')}
                      </summary>
                      <ul className="list-disc pl-5 mt-1 space-y-1 text-xs text-content-muted">
                        {v.template.sources.map((q) => (
                          <li key={q.url}>
                            {q.title} — <span className="font-mono">{q.url}</span>
                            {q.note ? ` (${q.note})` : ''}
                          </li>
                        ))}
                      </ul>
                      {notes.length > 0 && (
                        <ul className="mt-2 space-y-1 text-xs text-content-muted">
                          {notes.map(([key, n]) => (
                            <li key={key}>
                              <span className="font-mono">{key}</span>: {n.note ?? ''}{' '}
                              <span className="font-mono text-content-faint">{n.source}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </details>
                  )}

                  {v.template.authVariants.length > 0 && (
                    <fieldset>
                      <legend className={labelCls}>{t('connectorTemplates.variant')}</legend>
                      {v.template.authVariants.map((av) => (
                        <label key={av.key} className="flex items-start gap-2 text-sm mb-1">
                          <input
                            type="radio"
                            name="vorlage-variante"
                            checked={variant === av.key}
                            onChange={() => setVariant(av.key)}
                            data-testid={`vorlage-variante-${av.key}`}
                          />
                          <span>
                            {av.label}
                            {av.description && (
                              <span className="block text-xs text-content-faint">
                                {av.description}
                              </span>
                            )}
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  )}

                  <div className="space-y-2">
                    {v.template.placeholders
                      .filter((p) => gebraucht.size === 0 || gebraucht.has(p.key))
                      .map((p) => {
                        const b = befundFuer(p.key);
                        return (
                          <div key={p.key}>
                            <label className={labelCls} htmlFor={`ph-${p.key}`}>
                              {p.label}
                            </label>
                            {p.kind === 'secret' ? (
                              <>
                                <select
                                  id={`ph-${p.key}`}
                                  className={inputCls}
                                  value={werte[p.key] ?? ''}
                                  onChange={(e) =>
                                    setWerte((w) => ({ ...w, [p.key]: e.target.value }))
                                  }
                                  data-testid={`vorlage-wert-${p.key}`}
                                >
                                  <option value="">{t('connectorTemplates.secretChoose')}</option>
                                  {(geheimnisse ?? []).map((g) => (
                                    <option key={g.key} value={g.key}>
                                      {g.key}
                                    </option>
                                  ))}
                                </select>
                                <p className="text-xs text-content-faint mt-0.5">
                                  {t('connectorTemplates.secretHint', { example: p.example })}
                                </p>
                              </>
                            ) : (
                              <input
                                id={`ph-${p.key}`}
                                className={inputCls}
                                value={werte[p.key] ?? ''}
                                placeholder={p.example}
                                onChange={(e) =>
                                  setWerte((w) => ({ ...w, [p.key]: e.target.value }))
                                }
                                data-testid={`vorlage-wert-${p.key}`}
                                autoComplete="off"
                              />
                            )}
                            {p.description && (
                              <p className="text-xs text-content-faint mt-0.5">{p.description}</p>
                            )}
                            {b && (
                              <p className="text-xs text-red-600 mt-0.5">
                                {t(`connectorTemplates.issue.${b.code}`, {
                                  defaultValue: t('connectorTemplates.issue.other'),
                                })}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    <div>
                      <label className={labelCls} htmlFor="vorlage-name">
                        {t('connectorTemplates.name')}
                      </label>
                      <input
                        id="vorlage-name"
                        className={inputCls}
                        value={name}
                        placeholder={v.fill.name}
                        onChange={(e) => setName(e.target.value)}
                        data-testid="vorlage-name"
                      />
                      {v.nameTaken && (
                        <p className="text-xs text-red-600 mt-0.5">
                          {t('connectorTemplates.nameTaken', { name: v.fill.name })}
                        </p>
                      )}
                    </div>
                    {connectors.length > 0 && (
                      <div ref={vergleichRef}>
                        <label className={labelCls} htmlFor="vorlage-vergleich">
                          {t('connectorTemplates.compare')}
                        </label>
                        <select
                          id="vorlage-vergleich"
                          className={inputCls}
                          value={vergleichMit ?? ''}
                          onChange={(e) =>
                            setVergleichMit(e.target.value ? Number(e.target.value) : undefined)
                          }
                        >
                          <option value="">{t('connectorTemplates.compareNone')}</option>
                          {connectors.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        {v.vergleich && (v.vergleich.verbindung ?? []).length > 0 && (
                          <div
                            className="mt-1 rounded border-2 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-2 text-xs text-red-800 dark:text-red-200"
                            data-testid="vorlage-vergleich-verbindung"
                          >
                            <p className="font-semibold">
                              {t('connectorTemplates.compareConnection', { mit: v.vergleich.mit })}
                            </p>
                            <ul className="mt-1 space-y-0.5">
                              {(v.vergleich.verbindung ?? []).map((x) => (
                                <li
                                  key={x.feld}
                                  className={x.wichtig ? 'font-semibold' : 'text-content-muted'}
                                  data-testid={x.wichtig ? 'vergleich-wichtig' : undefined}
                                >
                                  <span className="font-mono">{x.feld}</span>:{' '}
                                  <span className="font-mono">{ohneSteuerzeichen(x.vorher)}</span> →{' '}
                                  <span className="font-mono">{ohneSteuerzeichen(x.nachher)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {v.vergleich && (
                          <p
                            className="text-xs text-content-muted mt-1"
                            data-testid="vorlage-vergleich"
                          >
                            {t('connectorTemplates.compareResult', {
                              mit: v.vergleich.mit,
                              neu: v.vergleich.neu.join(', ') || '—',
                              geaendert: v.vergleich.geaendert.join(', ') || '—',
                              entfallen: v.vergleich.entfallen.join(', ') || '—',
                              gleich: v.vergleich.gleich.length,
                            })}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div
                    className={`rounded-lg bg-surface-muted p-3 text-xs space-y-1 ${umbruch}`}
                    data-testid="vorlage-vorschau"
                  >
                    <p className="font-medium text-content-strong">
                      {t('connectorTemplates.preview')}
                    </p>
                    {(v.hosts ?? []).length > 0 ? (
                      <p data-testid="vorlage-rechner">
                        {t('connectorTemplates.hosts')}{' '}
                        {(v.hosts ?? [])
                          .map((h) => `${h.host} (${t(`connectorTemplates.hostField.${h.feld}`)})`)
                          .join(' · ')}
                      </p>
                    ) : null}
                    <p>
                      {t('connectorTemplates.target')}:{' '}
                      <span className="font-mono">{v.connector.target}</span>
                    </p>
                    {v.connector.authorizeUrl && (
                      <p>{t('importPreview.authorizeUrl', { url: v.connector.authorizeUrl })}</p>
                    )}
                    {v.connector.tokenUrl && (
                      <p>{t('importPreview.tokenUrl', { url: v.connector.tokenUrl })}</p>
                    )}
                    {v.connector.privateHosts.length > 0 && (
                      <p>
                        {t('importPreview.reason.private_hosts')}:{' '}
                        {v.connector.privateHosts.join(', ')}
                      </p>
                    )}
                    {(v.fehlendeGeheimnisse ?? []).length > 0 && (
                      <p
                        className="text-amber-800 dark:text-amber-300"
                        data-testid="vorlage-geheimnis-fehlt"
                      >
                        {t('connectorTemplates.secretMissing', {
                          names: (v.fehlendeGeheimnisse ?? []).join(', '),
                        })}
                      </p>
                    )}
                    <p className="text-amber-800 dark:text-amber-300">
                      {t('connectorTemplates.inactive')}{' '}
                      {v.reasons.map((r) => t(`importPreview.reason.${r}`)).join('; ')}
                    </p>
                    <pre
                      className={`whitespace-pre-wrap font-sans text-content-muted max-h-64 overflow-y-auto ${umbruch}`}
                    >
                      {tut}
                    </pre>
                  </div>
                  {v.fill.missing.length > 0 && (
                    <p className="text-xs text-content-faint">
                      {t('connectorTemplates.missing', {
                        list: v.fill.missing
                          .map((k) => v.template.placeholders.find((p) => p.key === k)?.label ?? k)
                          .join(', '),
                      })}
                    </p>
                  )}
                  {anlegen.error ? <ErrorNotice error={anlegen.error} /> : null}
                </>
              )}
            </div>
          )}
        </div>

        <div className={FUSS} data-testid="vorlagen-fuss">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          {quelle && (
            <button
              type="button"
              onClick={() => anlegen.mutate()}
              disabled={!v?.fill.ok || v.nameTaken || anlegen.isPending || vorschau.isFetching}
              className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              data-testid="vorlage-anlegen"
            >
              {t('connectorTemplates.create')}
            </button>
          )}
        </div>
      </div>
      {hilfe && (
        <HelpDialog
          category="anleitung"
          typeKey={hilfe.split('/')[1] ?? ''}
          title={t('connectorTemplates.guideTitle')}
          onClose={() => setHilfe(null)}
        />
      )}
    </div>
  );
}

export interface ExportHinweis {
  art: 'ersetzt' | 'gestrichen' | 'pruefen';
  feld: string;
  grund: string;
  wert?: string;
  /** Only for summarized technical details (K3). */
  anzahl?: number;
}

/**
 * Export as a template file (ADR 0447 § 3, correction round B2): **a preview first** — what was replaced,
 * what was removed, what stays in the file and should be reviewed, and the file itself —, then
 * download. Only what holds is promised: credentials are removed, please review URLs and fixed
 * values.
 */
export function ExportDialog({
  id,
  name,
  onClose,
}: {
  id: number;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFokus(dialogRef, onClose);
  const { data, error, isLoading } = useQuery({
    queryKey: ['connector-template-export', id],
    queryFn: () =>
      api.get<{
        data: {
          template: { key?: string };
          hinweise: ExportHinweis[];
          befunde: Array<{ path: Array<string | number>; message: string }>;
        };
      }>(`/api/admin/http-connectors/${id}/template`),
    select: (r) => r.data,
  });
  const liste = (art: ExportHinweis['art']) => (data?.hinweise ?? []).filter((h) => h.art === art);
  const herunterladen = () => {
    if (!data) return;
    const blob = new Blob([`${JSON.stringify(data.template, null, 2)}\n`], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${data.template.key ?? 'connector'}.connector.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onClose();
  };
  const block = (art: ExportHinweis['art'], farbe: string) =>
    liste(art).length > 0 ? (
      <div data-testid={`export-${art}`}>
        <p className={`text-sm font-medium ${farbe}`}>
          {t(`connectorTemplates.exportList.${art}`)}
        </p>
        <ul className="list-disc pl-5 text-xs text-content-muted space-y-0.5">
          {liste(art).map((h, i) => (
            <li key={i}>
              {h.anzahl !== undefined ? (
                // Technical details of an operation: one entry, expandable with **every** value (K3).
                <details data-testid="export-technisch">
                  <summary className="cursor-pointer">
                    <span className="font-mono">{h.feld}</span> —{' '}
                    {t(`connectorTemplates.exportReason.${h.grund}`, { defaultValue: h.grund })} (
                    {h.anzahl})
                  </summary>
                  <pre className="mt-0.5 whitespace-pre-wrap font-mono text-[11px] [overflow-wrap:anywhere]">
                    {h.wert}
                  </pre>
                </details>
              ) : (
                <>
                  <span className="font-mono">{h.feld}</span> —{' '}
                  {t(`connectorTemplates.exportReason.${h.grund}`, { defaultValue: h.grund })}
                  {h.wert ? (
                    <>
                      : <span className="font-mono">{h.wert}</span>
                    </>
                  ) : null}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <div className={HUELLE}>
      <div
        ref={dialogRef}
        className={DIALOG}
        role="dialog"
        aria-modal="true"
        aria-label={t('connectorTemplates.exportTitle', { name })}
        data-testid="export-dialog"
      >
        <div className={KOPF} data-testid="export-kopf">
          <h3 className="text-base font-semibold text-content">
            {t('connectorTemplates.exportTitle', { name })}
          </h3>
          <p className="text-xs text-content-muted">{t('connectorTemplates.exportPromise')}</p>
        </div>
        <div className={`${INHALT} space-y-3`} data-testid="export-inhalt">
          {isLoading && <p className="text-sm text-content-faint">{t('common.loading')}</p>}
          {error ? <ErrorNotice error={error} /> : null}
          {data && data.befunde.length > 0 && (
            <p className="text-sm text-red-600">{t('connectorTemplates.exportInvalid')}</p>
          )}
          {block('pruefen', 'text-amber-800 dark:text-amber-300')}
          {block('ersetzt', 'text-content-strong')}
          {block('gestrichen', 'text-content-strong')}
          {data && (
            <details>
              <summary className="text-sm text-content-strong cursor-pointer">
                {t('connectorTemplates.exportContent')}
              </summary>
              <pre
                className={`mt-1 max-h-72 overflow-auto rounded bg-surface-muted p-2 text-[11px] font-mono whitespace-pre-wrap ${umbruch}`}
              >
                {JSON.stringify(data.template, null, 2)}
              </pre>
            </details>
          )}
        </div>
        <div className={FUSS} data-testid="export-fuss">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={herunterladen}
            disabled={!data || data.befunde.length > 0}
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            data-testid="export-herunterladen"
          >
            {t('connectorTemplates.exportDownload')}
          </button>
        </div>
      </div>
    </div>
  );
}
