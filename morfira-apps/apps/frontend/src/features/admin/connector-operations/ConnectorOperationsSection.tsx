import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CONNECTOR_EFFECTS,
  CONNECTOR_METHODS,
  CONNECTOR_RESULT_HEADER_PARTS,
  CONNECTOR_RESULT_HEADERS,
  entfallendeVorlagen,
  type ConnectorOperation,
} from '@morfira/zod-schemas';

import OperationParamsEditor from './OperationParamsEditor.js';
import OperationProbe from './OperationProbe.js';
import OperationImport from './OperationImport.js';
import type { Beschreibung } from './use-beschreibung.js';
import {
  draftToOperation,
  emptyOperationDraft,
  operationToDraft,
  type DraftIssue,
  type OperationDraft,
} from './operation-draft.js';
import { opInputCls, opLabelCls, opMonoCls } from './styles.js';
import { issueField, issueText } from './issue-text.js';

/**
 * Edit the operations of an HTTP connector (ADR 0439): a list, one operation at a time in the form,
 * and a test run through the saved connector. An operation is only accepted once it passes the
 * schema — the same one the server checks on save. It is saved together with the connector (the
 * form's “Speichern” (save) button).
 */
export default function ConnectorOperationsSection({
  operations,
  onChange,
  connectorId,
  baseUrl,
  beschreibung,
  onEntwurfGeaendert,
}: {
  operations: ConnectorOperation[];
  onChange: (operations: ConnectorOperation[]) => void;
  /** Set when the connector is saved — only then is there a test run. */
  connectorId?: number | undefined;
  /** Base URL of the connector — suggestions from a description are attached to it. */
  baseUrl?: string | undefined;
  /** An index that the connector form has already loaded (ADR 0444, A-M4). */
  beschreibung?: Beschreibung | undefined;
  /**
   * An open operation draft with changes that have not been accepted yet — the form then asks
   * before Escape closes it (ADR 0449, M1).
   */
  onEntwurfGeaendert?: (geaendert: boolean) => void;
}) {
  const { t } = useTranslation();
  /** Index of the operation being edited; `-1` = new. */
  const [index, setIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<OperationDraft>(emptyOperationDraft());
  const [issues, setIssues] = useState<DraftIssue[]>([]);

  const anfang = useRef('');
  const oeffnen = (i: number) => {
    const d = i >= 0 && operations[i] ? operationToDraft(operations[i]) : emptyOperationDraft();
    anfang.current = JSON.stringify(d);
    setIndex(i);
    setIssues([]);
    setDraft(d);
  };
  const entwurfGeaendert = index !== null && JSON.stringify(draft) !== anfang.current;
  useEffect(() => {
    onEntwurfGeaendert?.(entwurfGeaendert);
  }, [entwurfGeaendert, onEntwurfGeaendert]);
  const set = (patch: Partial<OperationDraft>) => setDraft({ ...draft, ...patch });
  const geprueft = draftToOperation(draft);
  // Templates that drop out entirely along with their only, optional parameter — including the fixed text (N-M2).
  const entfallend = geprueft.ok ? entfallendeVorlagen(geprueft.operation) : [];

  const uebernehmen = () => {
    if (!geprueft.ok) {
      setIssues(geprueft.issues);
      return;
    }
    const doppelt = operations.some((o, i) => o.key === geprueft.operation.key && i !== index);
    if (doppelt) {
      setIssues([
        {
          field: 'key',
          code: 'duplicateOperation',
          params: { key: geprueft.operation.key },
          detail: geprueft.operation.key,
        },
      ]);
      return;
    }
    onChange(
      index === -1 || index === null
        ? [...operations, geprueft.operation]
        : operations.map((o, i) => (i === index ? geprueft.operation : o))
    );
    setIndex(null);
  };

  /**
   * Removing only takes effect in the form — only “Speichern” (save) on the connector applies it,
   * “Abbrechen” (cancel) brings it back; hence no confirmation. If a step still names the operation,
   * the server rejects the save and lists where it is used (ADR 0440).
   */
  const entfernen = (i: number) => {
    onChange(operations.filter((_, j) => j !== i));
    if (index === i) setIndex(null);
  };

  const textFeld = (label: string, key: keyof OperationDraft, placeholder = '', rows = 2) => (
    <div>
      <label className={opLabelCls}>{label}</label>
      <textarea
        value={draft[key] as string}
        onChange={(e) => set({ [key]: e.target.value } as Partial<OperationDraft>)}
        rows={rows}
        placeholder={placeholder}
        className={`${opMonoCls} resize-y`}
      />
    </div>
  );

  // Several suggestions at once (A-M6): onto the list, without assigning keys twice.
  const mehrere = (neu: ConnectorOperation[]) => {
    const vorhanden = new Set(operations.map((o) => o.key));
    onChange([...operations, ...neu.filter((o) => !vorhanden.has(o.key))]);
  };

  return (
    <div className="space-y-2">
      <p className="text-xs text-content-faint">{t('connectorOps.hint')}</p>
      {/* From an API description (ADR 0444): stays open as long as the admin keeps accepting more. */}
      <OperationImport
        connectorId={connectorId}
        baseUrl={baseUrl}
        beschreibung={beschreibung}
        onUebernehmen={(op) => {
          setIndex(-1);
          setIssues([]);
          setDraft(operationToDraft(op));
        }}
        onMehrere={mehrere}
      />
      {operations.length === 0 ? (
        <p className="text-xs text-content-muted">{t('connectorOps.empty')}</p>
      ) : (
        <ul className="space-y-1">
          {operations.map((op, i) => (
            <li key={op.key} className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-content">
                <span className="font-medium">{op.label}</span>{' '}
                <span className="font-mono text-content-muted">
                  {op.method} {op.path}
                </span>{' '}
                <span className="text-content-faint">
                  ·{' '}
                  {op.effect === 'read' && op.method === 'POST'
                    ? // Confirmed or not — this decides whether a data source sends it (acceptance).
                      t(
                        op.readConfirmed
                          ? 'httpConnectors.postReadConfirmed'
                          : 'httpConnectors.postReadUnconfirmed'
                      )
                    : t(`actions.step.connectorCall.effect.${op.effect}`)}
                </span>
              </span>
              <span className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => oeffnen(i)}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {t('connectorOps.edit')}
                </button>
                <button
                  type="button"
                  onClick={() => entfernen(i)}
                  className="text-red-600 dark:text-red-400 hover:underline"
                >
                  {t('connectorOps.remove')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {index === null ? (
        <div className="flex flex-col items-start gap-1">
          <button
            type="button"
            onClick={() => oeffnen(-1)}
            className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
          >
            {t('connectorOps.add')}
          </button>
        </div>
      ) : (
        <div className="rounded-lg border border-edge-strong p-2 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <div>
              <label className={opLabelCls}>{t('connectorOps.key')}</label>
              <input
                value={draft.key}
                onChange={(e) => set({ key: e.target.value })}
                placeholder="vorgang_anlegen"
                className={opMonoCls}
              />
            </div>
            <div>
              <label className={opLabelCls}>{t('connectorOps.label')}</label>
              <input
                value={draft.label}
                onChange={(e) => set({ label: e.target.value })}
                className={opInputCls}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <div>
              <label className={opLabelCls}>{t('connectorOps.effect')}</label>
              <select
                value={draft.effect}
                onChange={(e) => set({ effect: e.target.value as OperationDraft['effect'] })}
                className={opInputCls}
              >
                {CONNECTOR_EFFECTS.map((x) => (
                  <option key={x} value={x}>
                    {t(`actions.step.connectorCall.effect.${x}`)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={opLabelCls}>{t('connectorOps.method')}</label>
              <select
                value={draft.method}
                onChange={(e) => set({ method: e.target.value as OperationDraft['method'] })}
                className={opInputCls}
              >
                {CONNECTOR_METHODS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-span-2">
              <label className={opLabelCls}>{t('connectorOps.path')}</label>
              <input
                value={draft.path}
                onChange={(e) => set({ path: e.target.value })}
                placeholder="/rest/api/3/issue/{schluessel}"
                className={opMonoCls}
              />
            </div>
          </div>
          {draft.effect === 'read' && draft.method === 'POST' ? (
            <label
              className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400"
              data-testid="op-read-confirmed"
            >
              <input
                type="checkbox"
                checked={draft.readConfirmed}
                onChange={(e) => set({ readConfirmed: e.target.checked })}
                className="mt-0.5"
              />
              <span>{t('connectorOps.readConfirmed')}</span>
            </label>
          ) : null}
          {draft.method === 'GET' && draft.effect !== 'read' ? (
            // A GET that by its own explanation writes counts as writing everywhere (ADR 0446) — say
            // why, instead of silently skipping over the method (follow-up acceptance).
            <p
              className="text-xs text-amber-700 dark:text-amber-400"
              data-testid="op-get-nicht-lesend"
            >
              {t('connectorOps.getNichtLesend', {
                wirkung: t(`actions.step.connectorCall.effect.${draft.effect}`),
              })}
            </p>
          ) : null}
          <div>
            <label className={opLabelCls}>{t('connectorOps.description')}</label>
            <input
              value={draft.description}
              onChange={(e) => set({ description: e.target.value })}
              className={opInputCls}
            />
          </div>
          <div>
            <label className={opLabelCls}>{t('connectorOps.params')}</label>
            <OperationParamsEditor params={draft.params} onChange={(params) => set({ params })} />
          </div>
          {textFeld(
            t('connectorOps.body'),
            'body',
            '{ "fields": { "summary": "${param.titel}" } }',
            3
          )}
          {textFeld(t('connectorOps.query'), 'query', '{ "jql": "project = ${param.projekt}" }')}
          {entfallend.length > 0 ? (
            <ul
              className="text-xs text-amber-700 dark:text-amber-400 list-disc pl-4"
              data-testid="entfallende-vorlagen"
            >
              {entfallend.map((e) => (
                <li key={`${e.ort}:${e.name}`}>
                  {t(`connectorOps.entfaellt.${e.ort}`, { name: e.name, param: e.param })}
                </li>
              ))}
              <li className="list-none -ml-4 text-content-faint">
                {t('connectorOps.entfaellt.rat')}
              </li>
            </ul>
          ) : null}
          {textFeld(t('connectorOps.headers'), 'headers', '{ "X-Atlassian-Token": "no-check" }')}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <div>
              <label className={opLabelCls}>{t('connectorOps.resultPath')}</label>
              <input
                value={draft.resultPath}
                onChange={(e) => set({ resultPath: e.target.value })}
                placeholder="value"
                className={opMonoCls}
              />
            </div>
            <div>
              <label className={opLabelCls}>{t('connectorOps.errorPaths')}</label>
              <input
                value={draft.errorPaths}
                onChange={(e) => set({ errorPaths: e.target.value })}
                placeholder="errorMessages, errors"
                className={opMonoCls}
              />
            </div>
          </div>
          <div>
            <label className={opLabelCls}>{t('connectorOps.resultHeader')}</label>
            <select
              value={draft.resultHeader}
              onChange={(e) =>
                set({
                  resultHeader: e.target.value,
                  ...(e.target.value === 'etag' ? { resultHeaderPart: '' } : {}),
                })
              }
              className={opInputCls}
            >
              <option value="">{t('connectorOps.resultHeaderNone')}</option>
              {CONNECTOR_RESULT_HEADERS.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
            {/* Only a URL has a last section — an ETag does not (ADR 0443). */}
            {draft.resultHeader && draft.resultHeader !== 'etag' ? (
              <select
                value={draft.resultHeaderPart || 'whole'}
                onChange={(e) =>
                  set({ resultHeaderPart: e.target.value === 'whole' ? '' : e.target.value })
                }
                aria-label={t('connectorOps.resultHeaderPart.label')}
                className={`${opInputCls} mt-1`}
              >
                {CONNECTOR_RESULT_HEADER_PARTS.map((x) => (
                  <option key={x} value={x}>
                    {t(`connectorOps.resultHeaderPart.${x}`)}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          {textFeld(
            t('connectorOps.paginate'),
            'paginate',
            '{ "mode": "nextUrl", "nextPath": "@odata.nextLink", "maxPages": 20 }'
          )}
          {draft.method !== 'GET' ? (
            <label
              className="flex items-start gap-2 text-xs text-content-muted"
              data-testid="op-require-body"
            >
              <input
                type="checkbox"
                checked={draft.requireBody}
                onChange={(e) => set({ requireBody: e.target.checked })}
                className="mt-0.5"
              />
              <span>{t('connectorOps.requireBody')}</span>
            </label>
          ) : null}
          {draft.effect === 'read'
            ? textFeld(
                t('connectorOps.pollHint'),
                'pollHint',
                '{ "kind": "delta", "deltaPath": "@odata.deltaLink" }'
              )
            : null}
          <div>
            <label className={opLabelCls}>{t('connectorOps.fields')}</label>
            <input
              value={draft.fields}
              onChange={(e) => set({ fields: e.target.value })}
              placeholder="key, fields.summary"
              className={opMonoCls}
            />
            {/* Dotted paths (M7, second round): the source flattens them — a column
                “fields.summary” shows the value without code. A place for the Jira template (phase 5). */}
            <p className="mt-0.5 text-[11px] text-content-faint" data-testid="op-fields-hint">
              {t('connectorOps.fieldsHint')}
            </p>
          </div>
          {issues.length > 0 ? (
            <div className="text-xs text-red-600 dark:text-red-400" role="alert">
              <p>{t('connectorOps.invalid')}</p>
              <ul className="list-disc pl-4">
                {issues.map((x, i) => (
                  <li key={i}>
                    <span className="font-medium">{issueField(x.field, t)}:</span> {issueText(x, t)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {connectorId !== undefined && geprueft.ok ? (
            <OperationProbe connectorId={connectorId} operation={geprueft.operation} />
          ) : null}
          {connectorId === undefined ? (
            <p className="text-xs text-content-faint">{t('connectorOps.probe.saveFirst')}</p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIndex(null)}
              className="px-3 py-1 text-xs text-content-muted hover:bg-surface-muted rounded"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={uebernehmen}
              className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700"
            >
              {t('connectorOps.apply')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
