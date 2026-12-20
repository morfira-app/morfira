import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { entfallendeVorlagen, type ConnectorOperation } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import ErrorNotice from '../ErrorNotice.js';
import { schrittFehlerSatz, type SchrittFehlerTeile } from '../../shared/schritt-fehler-satz.js';
import OperationParamInput from './OperationParamInput.js';

/** What the server returns from the test run (`OperationProbeResult`, ADR 0440). */
interface ProbeResult {
  ok: boolean;
  sent: boolean;
  request?: { method: string; url: string; body?: unknown };
  status?: number;
  rows?: number;
  morePages?: boolean;
  preview?: string;
  reason?: 'inactive' | 'needsConfirm' | 'notRead';
  failure?: 'timeout';
  error?: string;
  errorInfo?: SchrittFehlerTeile;
}

/**
 * Test run of an operation through the saved connector (its URL and login) — with the operation as
 * it currently stands in the editor. Sent without further ado is only `GET` with `effect: read`;
 * a reading `POST` only if explicitly confirmed here (the server requires the field and logs the
 * send); everything else shows the built request without sending it.
 */
export default function OperationProbe({
  connectorId,
  operation,
}: {
  connectorId: number;
  operation: ConnectorOperation;
}) {
  const { t } = useTranslation();
  const [werte, setWerte] = useState<Record<string, string>>({});
  const [bestaetigt, setBestaetigt] = useState(false);
  const lesendesPost = operation.effect === 'read' && operation.method === 'POST';
  const probe = useMutation({
    mutationFn: () =>
      api.post<{ data: ProbeResult }>(`/api/admin/http-connectors/${connectorId}/operation-test`, {
        operation,
        params: Object.fromEntries(Object.entries(werte).filter(([, v]) => v.trim() !== '')),
        ...(lesendesPost && bestaetigt ? { confirmSend: true } : {}),
      }),
  });
  const r = probe.data?.data;
  // Left empty, a template drops out along with its fixed text (N-M2) — this shows which one, before and
  // after the request is built.
  const entfallend = entfallendeVorlagen(operation).filter(
    (e) => (werte[e.param] ?? '').trim() === ''
  );

  return (
    <div className="rounded border border-dashed border-edge-strong p-2 space-y-1.5">
      <p className="text-xs text-content-faint">
        {operation.effect !== 'read'
          ? t('connectorOps.probe.hintWrite')
          : lesendesPost
            ? t('connectorOps.probe.hintPost')
            : t('connectorOps.probe.hintRead')}
      </p>
      {operation.params
        .filter((p) => !p.fixed)
        .map((p) => (
          <OperationParamInput
            key={p.key}
            param={p}
            value={werte[p.key] ?? ''}
            onChange={(v) => setWerte({ ...werte, [p.key]: v })}
            idPrefix="probe"
            ohneVariablen
          />
        ))}
      {entfallend.length > 0 ? (
        <ul
          className="text-xs text-amber-700 dark:text-amber-400 list-disc pl-4"
          data-testid="probe-entfaellt"
        >
          {entfallend.map((e) => (
            <li key={`${e.ort}:${e.name}`}>
              {t(`connectorOps.probe.entfaellt.${e.ort}`, { name: e.name, param: e.param })}
            </li>
          ))}
        </ul>
      ) : null}
      {lesendesPost ? (
        <label className="flex items-center gap-2 text-xs text-content">
          <input
            type="checkbox"
            checked={bestaetigt}
            onChange={(e) => setBestaetigt(e.target.checked)}
          />
          {t('connectorOps.probe.confirmPost')}
        </label>
      ) : null}
      <button
        type="button"
        onClick={() => probe.mutate()}
        disabled={probe.isPending}
        className="px-3 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
      >
        {probe.isPending ? t('connectorOps.probe.running') : t('connectorOps.probe.run')}
      </button>
      {probe.error ? <ErrorNotice error={probe.error} /> : null}
      {r ? (
        <div className="space-y-1 text-xs">
          {r.reason ? (
            <p className="text-amber-700 dark:text-amber-400">
              {t(`connectorOps.probe.reason.${r.reason}`)}
            </p>
          ) : null}
          {r.request ? (
            <p className="font-mono break-all text-content">
              {r.request.method} {r.request.url}
            </p>
          ) : null}
          {r.request?.body !== undefined ? (
            <pre className="max-h-40 overflow-auto rounded bg-surface-muted p-1.5 font-mono text-content">
              {JSON.stringify(r.request.body, null, 2)}
            </pre>
          ) : null}
          {r.ok && r.sent ? (
            <p className="text-green-700 dark:text-green-400">
              {r.rows !== undefined
                ? t('connectorOps.probe.okRows', { status: r.status ?? '', rows: r.rows })
                : t('connectorOps.probe.ok', { status: r.status ?? '' })}
              {r.morePages ? ` ${t('connectorOps.probe.morePages')}` : ''}
            </p>
          ) : null}
          {r.preview ? (
            <pre className="max-h-48 overflow-auto rounded bg-surface-muted p-1.5 font-mono text-content">
              {r.preview}
            </pre>
          ) : null}
          {!r.ok && (r.error || r.failure) ? (
            <p className="text-red-600 dark:text-red-400 break-all">
              {r.failure === 'timeout'
                ? t('connectorOps.probe.timeout')
                : `${t('connectorOps.probe.failed')} ${schrittFehlerSatz(r.error ?? '', r.errorInfo, t)}`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
