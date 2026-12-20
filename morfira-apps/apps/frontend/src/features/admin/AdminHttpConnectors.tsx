import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import type { TFunction } from 'i18next';
import { ohneSteuerzeichen, type HttpConnectorConfig } from '@morfira/zod-schemas';

import { api, type ApiClientError } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { HttpConnectorFormModal } from './HttpConnectorFormModal.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { useConnectionScope } from './connections/scope.js';
import { tokenFehlerSatz, type TokenFehler } from './token-fehler.js';
import OAuth2UserConnection from './OAuth2UserConnection.js';
import ConnectorAufrufUebersicht from './ConnectorAufrufUebersicht.js';
import {
  ExportDialog,
  VorlagenDialog,
  type Quelle as VorlagenQuelle,
} from './connector-vorlagen/VorlagenDialog.js';
import {
  EditGloballyLink,
  GrantedApps,
  InheritedBadge,
  SectionHeader,
} from './connections/section-parts.js';

export interface HttpConnectorListItem {
  id: number;
  name: string;
  config: HttpConnectorConfig;
  secret_ref: string | null;
  is_active: boolean;
  /** Maintained cross-app (`app_id IS NULL`) — in an app only visible, not changeable. */
  is_global?: boolean;
  /** Only at the instance level: apps with a grant for this global connector (ADR 0222). */
  granted_apps?: string[];
  /** What it was created from (ADR 0449) — `null`: by hand, imported or older. */
  herkunft?: ConnectorHerkunft | null;
  /** For a skill: how the skill is doing today — `null` if no skill with this identifier is installed. */
  herkunft_skill?: {
    id: number;
    status: string;
    version: string;
    name: string;
    source?: string;
    /** Does today's version still carry the template? (K4) */
    vorlageDa?: boolean;
  } | null;
}

export interface ConnectorHerkunft {
  art: 'werk' | 'datei' | 'skill';
  vorlage: string;
  titel: string;
  stand: string;
  /** `id` of the installation (K2), `source` of the version — `agent`: drafted by the assistant (M3). */
  skill?: { id?: number; key: string; name: string; version: string; source?: string };
}

/** How the skill is doing today, from the point of view of a connector that arose from it (ADR 0449). */
export function skillZustand(
  h: ConnectorHerkunft,
  jetzt: HttpConnectorListItem['herkunft_skill']
): 'fehlt' | 'ersetzt' | 'aus' | 'entfallen' | 'neuer' | null {
  if (h.art !== 'skill') return null;
  if (!jetzt) return 'fehlt';
  // A skill of the same identifier installed anew later is a different one (K2) — no comparison.
  if (h.skill?.id !== undefined && jetzt.id !== h.skill.id) return 'ersetzt';
  if (jetzt.status !== 'active') return 'aus';
  if (jetzt.version === h.skill?.version) return null;
  return jetzt.vorlageDa === false ? 'entfallen' : 'neuer';
}

/**
 * What a connector arose from (ADR 0449): factory template, file or skill — for a skill also whether it
 * is missing, was newly installed, is switched off, no longer carries the template or has a newer
 * version (then with the comparison of the template preview), and whether the assistant drafted the version. The
 * connector belongs to the operator; nothing here changes it.
 */
export function HerkunftZeile({
  c,
  onVergleich,
}: {
  c: HttpConnectorListItem;
  onVergleich: (quelle: VorlagenQuelle) => void;
}) {
  const { t } = useTranslation();
  const h = c.herkunft;
  if (!h) return null;
  const jetzt = c.herkunft_skill;
  const zustand = skillZustand(h, jetzt);
  const lesbar = (v: string | undefined) => ohneSteuerzeichen(v ?? '');
  return (
    <p
      className="text-xs text-content-faint [overflow-wrap:anywhere]"
      data-testid={`http-connector-herkunft-${c.id}`}
    >
      {h.art === 'skill'
        ? t('httpConnectors.origin.skill', {
            name: lesbar(h.skill?.name),
            version: lesbar(h.skill?.version),
            titel: lesbar(h.titel),
            stand: h.stand,
          })
        : t(`httpConnectors.origin.${h.art}`, { titel: lesbar(h.titel), stand: h.stand })}
      {h.skill?.source === 'agent' && (
        <span
          className="ml-1 font-medium text-red-700 dark:text-red-300"
          data-testid={`http-connector-herkunft-agent-${c.id}`}
        >
          · {t('skills.byAgent')}
        </span>
      )}
      {zustand && (
        <span
          className="ml-1 font-medium text-amber-700 dark:text-amber-300"
          data-testid={`http-connector-herkunft-zustand-${c.id}`}
        >
          {t(`httpConnectors.origin.state.${zustand}`, { version: lesbar(jetzt?.version) })}
        </span>
      )}
      {zustand === 'neuer' && h.skill && (
        <button
          type="button"
          onClick={() => onVergleich({ skill: { key: h.skill!.key, vorlage: h.vorlage } })}
          className="ml-2 text-blue-600 dark:text-blue-400 hover:underline"
          data-testid={`http-connector-herkunft-vergleich-${c.id}`}
        >
          {t('httpConnectors.origin.compare')}
        </button>
      )}
    </p>
  );
}

/** An operation as a row of the follow-up question on enabling — method, path, effect, header rows. */
export function operationZeile(
  o: NonNullable<HttpConnectorConfig['operations']>[number],
  t: TFunction
): string {
  // A “liest” (reads) via POST replaces the effect instead of repeating it (“liest — liest per POST”).
  const wirkung =
    o.effect === 'read' && o.method === 'POST'
      ? t(
          o.readConfirmed
            ? 'httpConnectors.postReadConfirmed'
            : 'httpConnectors.postReadUnconfirmed'
        )
      : t(`actions.step.connectorCall.effect.${o.effect}`);
  // Control and bidi characters never literally (second round, N4) — visible as ⟨U+202E⟩.
  const kurz = (v: string, max = 40) => {
    const s = ohneSteuerzeichen(v);
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
  };
  // What the call always sends (correction M1): header rows with value, fixed and prefilled values separate.
  const kopf = Object.entries(o.headers ?? {}).map(([k, v]) => `${k}=${kurz(String(v))}`);
  // Fixed query templates (K7): a search's JQL is shown here, not just “GET /search/jql”.
  const query = Object.entries(o.query ?? {}).map(([k, v]) => `${k}=${kurz(String(v), 120)}`);
  const wert = (p: NonNullable<typeof o.params>[number]) =>
    `${p.name ?? p.key}=${kurz(String(p.default))}`;
  const params = (o.params ?? []).filter((p) => p.default !== undefined);
  const fest = params.filter((p) => p.fixed).map(wert);
  const vorgabe = params.filter((p) => !p.fixed).map(wert);
  const extra = [
    ...(kopf.length > 0 ? [`${t('httpConnectors.opHeaders')}: ${kopf.join(', ')}`] : []),
    ...(query.length > 0 ? [`${t('httpConnectors.opQuery')}: ${query.join(', ')}`] : []),
    // Recommendation for the periodic fetch (N3) — from a foreign file explicitly “laut Datei” (according to the file).
    ...(o.pollHint
      ? [
          `${t(o.pollHintLautDatei ? 'httpConnectors.opPollHintFile' : 'httpConnectors.opPollHint')}: ${
            o.pollHint.kind === 'timestamp'
              ? `${o.pollHint.field} → ${o.pollHint.param}, ${o.pollHint.idField}, ${o.pollHint.overlapSeconds} s`
              : o.pollHint.kind === 'delta'
                ? o.pollHint.deltaPath
                : o.pollHint.idField
          }`,
        ]
      : []),
    ...(fest.length > 0 ? [`${t('httpConnectors.opFixed')}: ${fest.join(', ')}`] : []),
    ...(vorgabe.length > 0 ? [`${t('httpConnectors.opPreset')}: ${vorgabe.join(', ')}`] : []),
  ];
  return `• ${kurz(o.label, 80)} (${o.key}): ${o.method} ${kurz(o.path, 200)} — ${wirkung}${extra.length > 0 ? ` (${extra.join('; ')})` : ''}`;
}

/** Does the operation read via GET? Everything else comes first in the follow-up question (second round, N3). */
const istHarmlos = (o: { effect: string; method: string }) =>
  o.effect === 'read' && o.method === 'GET';

/**
 * The text of the follow-up question on enabling: default header rows with value (go out
 * with every call, N2), then every operation — what writes, deletes or “liest” (reads) via POST comes first.
 */
export function aktivierungsText(c: { name: string; config: HttpConnectorConfig }, t: TFunction) {
  const rumpf = connectorTutText(c.config, t);
  return [t('httpConnectors.activateConfirm', { name: c.name }), ...(rumpf ? [rumpf] : [])].join(
    '\n\n'
  );
}

/**
 * What a connector **does** — default header rows with value, then every operation, delicate ones first. One
 * place for the follow-up question on enabling and the preview of an import (second round N1).
 */
export function connectorTutText(
  config: Pick<HttpConnectorConfig, 'operations' | 'defaultHeaders'>,
  t: TFunction
): string {
  const ops = config.operations ?? [];
  const sortiert = [...ops.filter((o) => !istHarmlos(o)), ...ops.filter(istHarmlos)];
  const kopf = Object.entries(config.defaultHeaders ?? {});
  const kurz = (v: string) => {
    const s = ohneSteuerzeichen(v);
    return s.length > 60 ? `${s.slice(0, 59)}…` : s;
  };
  const teile: string[] = [];
  if (kopf.length > 0)
    teile.push(
      `${t('httpConnectors.defaultHeadersSent')}: ${kopf.map(([k, v]) => `${kurz(k)}=${kurz(v)}`).join(', ')}`
    );
  if (sortiert.length > 0) teile.push(sortiert.map((o) => operationZeile(o, t)).join('\n'));
  return teile.join('\n\n');
}

type TestState = { status: 'ok' | 'error'; message: string; lines?: string[] } | undefined;

/** A place of use that the server reports on deleting (ADR 0354). */
interface ConnectorUsage {
  art: 'element' | 'fragment' | 'action' | 'workflow' | 'report';
  name: string;
  seite?: string;
  app?: string;
}

function usagesOf(err: unknown): ConnectorUsage[] {
  const details = (err as Partial<Pick<ApiClientError, 'details'>> | null)?.details;
  const usages = (details as { usages?: unknown } | undefined)?.usages;
  return Array.isArray(usages) ? (usages as ConnectorUsage[]) : [];
}

/**
 * “REST-API” section of the data sources tab: reusable HTTP descriptors (ADR 0039).
 * Scope behavior as with the database section — inherited entries are visible, but not changeable.
 */

export function AdminHttpConnectors() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const scope = useConnectionScope();

  const [showCreate, setShowCreate] = useState(false);
  const [showVorlage, setShowVorlage] = useState(false);
  // “Neuere Fassung” (newer version) on the connector: the template dialog with this template and the comparison (ADR 0449).
  const [vorlageStart, setVorlageStart] = useState<{
    quelle: VorlagenQuelle;
    vergleichMit: number;
  } | null>(null);
  const [exportItem, setExportItem] = useState<HttpConnectorListItem | null>(null);
  const [editItem, setEditItem] = useState<HttpConnectorListItem | null>(null);
  const [tests, setTests] = useState<Record<number, TestState>>({});

  const { data: connectors, isLoading } = useQuery({
    queryKey: ['admin-http-connectors', scope.queryKey],
    queryFn: () => api.get<{ data: HttpConnectorListItem[] }>(`${scope.basePath}/http-connectors`),
    select: (r) => r.data,
    enabled: scope.ready,
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['admin-http-connectors', scope.queryKey] });
    // The state of a connected account hangs on the declaration (ADR 0442, K4).
    void qc.invalidateQueries({ queryKey: ['connector-oauth'] });
  };

  // Deleting really deletes (ADR 0354) — and refuses as long as something uses the REST API. The
  // refusal appears under the row; before, a failure here stayed without any feedback.
  const deleteMutation = useMutation({
    mutationFn: (c: HttpConnectorListItem) => api.delete(`/api/admin/http-connectors/${c.id}`),
    onSuccess: invalidate,
    onError: (err, c) => {
      const usages = usagesOf(err);
      setTests((s) => ({
        ...s,
        [c.id]: usages.length
          ? {
              status: 'error',
              message: t('httpConnectors.inUse', { name: c.name, count: usages.length }),
              lines: usages.map((u) =>
                [
                  t('httpConnectors.usageItem', {
                    art: t(`httpConnectors.usage.${u.art}`),
                    name: u.name,
                  }),
                  u.seite ? t('httpConnectors.usageOnPage', { page: u.seite }) : '',
                  u.app ? `(${u.app})` : '',
                ]
                  .filter(Boolean)
                  .join(' ')
              ),
            }
          : { status: 'error', message: apiErrorLine(err, t) },
      }));
    },
  });

  const askDelete = async (c: HttpConnectorListItem) => {
    const ok = await confirm({
      text: t('httpConnectors.deleteConfirm', { name: c.name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(c);
  };

  // Switching on and off (ADR 0353): The assistant creates REST APIs as an inactive draft — without
  // this switch a draft would stay one forever, because “Löschen” (delete) also only sets inactive.
  const activeMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      api.put(`/api/admin/http-connectors/${id}`, { isActive }),
    onSuccess: invalidate,
    onError: (err, { id }) =>
      setTests((s) => ({
        ...s,
        [id]: { status: 'error', message: apiErrorLine(err, t) },
      })),
  });

  const toggleActive = async (c: HttpConnectorListItem) => {
    if (c.is_active) {
      const ok = await confirm({
        text: t('httpConnectors.deactivateConfirm', { name: c.name }),
        confirmLabel: t('httpConnectors.deactivate'),
      });
      if (!ok) return;
    } else if (
      (c.config.operations ?? []).length > 0 ||
      Object.keys(c.config.defaultHeaders ?? {}).length > 0
    ) {
      // Arming (ADR 0444, correction M1, second round N2/N3): Whoever switches on sees every
      // operation with method, path and effect — delicate ones first — and the default header rows. The
      // focus is on the text: Enter switches nothing on before one could read.
      const ok = await confirm({
        text: aktivierungsText(c, t),
        confirmLabel: t('httpConnectors.activate'),
        tone: 'neutral',
        fokus: 'lesen',
      });
      if (!ok) return;
    }
    activeMutation.mutate({ id: c.id, isActive: !c.is_active });
  };

  const testMutation = useMutation({
    mutationFn: (id: number) =>
      api.post<{
        data: {
          ok: boolean;
          status: number;
          stage?: 'token' | 'request';
          message?: string;
          token?: TokenFehler;
        };
      }>(`/api/admin/http-connectors/${id}/test`, {}),
    // Two stages (ADR 0435): If even the token retrieval fails, the interface was never asked.
    onSuccess: (res, id) =>
      setTests((s) => ({
        ...s,
        [id]: res.data.ok
          ? { status: 'ok', message: t('httpConnectors.testOk', { status: res.data.status }) }
          : res.data.stage === 'token'
            ? {
                status: 'error',
                message: t('httpConnectors.testTokenFailed', {
                  message: res.data.token
                    ? tokenFehlerSatz(res.data.token, t)
                    : (res.data.message ?? ''),
                }),
              }
            : {
                status: 'error',
                message: t('httpConnectors.testUnexpected', { status: res.data.status }),
              },
      })),
    onError: (err, id) =>
      setTests((s) => ({
        ...s,
        [id]: { status: 'error', message: apiErrorLine(err, t) },
      })),
  });

  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';
  const columns = useMemo<DataTableColumn<HttpConnectorListItem>[]>(
    () => [
      {
        id: 'connector',
        header: t('httpConnectors.colConnector'),
        accessor: (c) => c.name,
        sortable: true,
        filterable: true,
        cell: (c) => (
          <div className="min-w-0">
            <p className="font-medium text-content text-sm">
              {c.name}
              {c.is_global && !scope.isGlobal && <InheritedBadge />}
            </p>
            <p className="text-xs text-content-faint font-mono truncate">{c.config?.baseUrl}</p>
            <HerkunftZeile
              c={c}
              onVergleich={(quelle) => {
                setVorlageStart({ quelle, vergleichMit: c.id });
                setShowVorlage(true);
              }}
            />
            <GrantedApps apps={c.granted_apps} />
          </div>
        ),
      },
      {
        id: 'status',
        header: t('httpConnectors.colStatus'),
        accessor: (c) => (c.is_active ? 'active' : 'inactive'),
        sortable: true,
        cell: (c) =>
          c.is_active ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300">
              {t('common.active')}
            </span>
          ) : (
            <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
              {t('httpConnectors.inactive')}
            </span>
          ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (c) => (
          <div className="flex gap-1 justify-end">
            <button
              onClick={() => testMutation.mutate(c.id)}
              disabled={testMutation.isPending}
              className={`${btn} text-content-muted hover:bg-surface-muted disabled:opacity-50`}
            >
              {t('httpConnectors.test')}
            </button>
            {c.is_global && !scope.isGlobal ? (
              <EditGloballyLink tab="data-sources" />
            ) : (
              <>
                <button
                  onClick={() => void toggleActive(c)}
                  disabled={activeMutation.isPending}
                  data-testid={`http-connector-toggle-${c.id}`}
                  className={`${btn} disabled:opacity-50 ${
                    c.is_active
                      ? 'text-content-muted hover:bg-surface-muted'
                      : 'text-green-700 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-950/40'
                  }`}
                >
                  {c.is_active ? t('httpConnectors.deactivate') : t('httpConnectors.activate')}
                </button>
                <button
                  onClick={() => setExportItem(c)}
                  data-testid={`http-connector-export-${c.id}`}
                  title={t('connectorTemplates.exportHint')}
                  className={`${btn} whitespace-nowrap text-content-muted hover:bg-surface-muted`}
                >
                  {t('connectorTemplates.export')}
                </button>
                <button
                  onClick={() => setEditItem(c)}
                  data-testid={`http-connector-edit-${c.id}`}
                  className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
                >
                  {t('common.edit')}
                </button>
                <button
                  onClick={() => void askDelete(c)}
                  className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
                >
                  {t('common.delete')}
                </button>
              </>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, testMutation.isPending, activeMutation.isPending, scope.isGlobal]
  );

  if (!scope.ready) return <div className="text-sm text-content-faint">{t('common.loading')}</div>;

  return (
    <section>
      <SectionHeader
        title={t('httpConnectors.title')}
        subtitle={t('httpConnectors.subtitle')}
        actionLabel={t('httpConnectors.newConnector')}
        onAction={() => setShowCreate(true)}
        actionTestId="http-connector-neu"
        extraActions={
          <button
            onClick={() => setShowVorlage(true)}
            data-testid="http-connector-aus-vorlage"
            className="px-3 py-1.5 text-xs rounded-lg border border-blue-600 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
          >
            {t('connectorTemplates.open')}
          </button>
        }
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 bg-surface-muted rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <DataTable
          data={connectors ?? []}
          columns={columns}
          getRowId={(c) => String(c.id)}
          emptyText={t('httpConnectors.empty')}
          className="h-auto"
          renderExpanded={(c) => {
            const test = tests[c.id];
            // Connected account (ADR 0442): state and connect under the connector.
            const konto =
              c.config?.auth?.kind === 'oauth2_user' ? (
                <OAuth2UserConnection
                  connectorId={c.id}
                  name={c.name}
                  editable={!(c.is_global && !scope.isGlobal)}
                />
              ) : null;
            // Calls and — without operations — the hint about the free path for agents (ADR 0446).
            const aufrufe = (
              <ConnectorAufrufUebersicht
                connectorId={c.id}
                freierPfad={c.is_active && (c.config?.operations?.length ?? 0) === 0}
              />
            );
            return test ? (
              <>
                {konto}
                {aufrufe}
                <div
                  className={`px-4 pb-2 text-xs ${test.status === 'ok' ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}
                >
                  <p>{test.message}</p>
                  {test.lines && (
                    <ul className="mt-1 list-disc pl-5 text-content-muted">
                      {test.lines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              <>
                {konto}
                {aufrufe}
              </>
            );
          }}
        />
      )}

      {showVorlage && (
        <VorlagenDialog
          connectors={(connectors ?? []).filter((c) => !(c.is_global && !scope.isGlobal))}
          {...(vorlageStart ? { start: vorlageStart } : {})}
          onCreated={(r) => {
            setShowVorlage(false);
            setVorlageStart(null);
            invalidate();
            setTests((s) => ({
              ...s,
              [r.id]: {
                status: 'ok',
                message: t('connectorTemplates.created', { name: r.name }),
                ...((r.fehlendeGeheimnisse ?? []).length > 0
                  ? {
                      lines: [
                        t('connectorTemplates.secretMissing', {
                          names: (r.fehlendeGeheimnisse ?? []).join(', '),
                        }),
                      ],
                    }
                  : {}),
              },
            }));
          }}
          onClose={() => {
            setShowVorlage(false);
            setVorlageStart(null);
          }}
        />
      )}

      {exportItem && (
        <ExportDialog
          id={exportItem.id}
          name={exportItem.name}
          onClose={() => setExportItem(null)}
        />
      )}

      {showCreate && (
        <HttpConnectorFormModal
          onSaved={() => {
            setShowCreate(false);
            invalidate();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editItem && (
        <HttpConnectorFormModal
          connector={editItem}
          onSaved={(ergebnis) => {
            const id = editItem.id;
            setEditItem(null);
            invalidate();
            // If saving ended a connected account, that appears under the row (N3).
            const ende = ergebnis?.oauthDisconnected;
            if (ende) {
              setTests((s) => ({
                ...s,
                [id]: {
                  status: ende.revoked === 'yes' || ende.revoked === 'no' ? 'ok' : 'error',
                  message: t('connectorOAuth.endedBySave', {
                    detail: t(`connectorOAuth.disconnected.${ende.revoked}`),
                  }),
                },
              }));
            }
          }}
          onClose={() => setEditItem(null)}
        />
      )}
    </section>
  );
}
