import { useTranslation } from 'react-i18next';
import type { ConnectorOperationParam } from '@morfira/zod-schemas';

import { opMonoCls } from './styles.js';

/** Must the step (or test run) supply a value? Path parameters always, unless pre-filled. */
export function brauchtWert(p: ConnectorOperationParam): boolean {
  return p.default === undefined && (p.required === true || p.in === 'path');
}

/**
 * A field for one parameter of an operation — **one** building block for the step form, test run and
 * data source (review K6, ADR 0443): label with a required marker, pre-fill as placeholder,
 * suggestions for `select` and yes/no. It stays free-form so that a step can also name `${vars.…}` —
 * not in the test run, where the placeholder does not say so either.
 */
export default function OperationParamInput({
  param,
  value,
  onChange,
  idPrefix,
  ohneVariablen = false,
  quelle = false,
}: {
  param: ConnectorOperationParam;
  value: string;
  onChange: (value: string) => void;
  idPrefix: string;
  /** Test run: there are no variables there — the hint does not mention `${vars.…}` (N8). */
  ohneVariablen?: boolean;
  /**
   * Data source (ADR 0443): values come from the page (`${params.…}`, other elements) — the
   * hint names those instead of run variables.
   */
  quelle?: boolean;
}) {
  const { t } = useTranslation();
  const id = `${idPrefix}-${param.key}`;
  const vorschlaege =
    param.type === 'select'
      ? (param.options ?? [])
      : param.type === 'boolean'
        ? ['true', 'false']
        : [];
  const platzhalter =
    param.default !== undefined
      ? Array.isArray(param.default)
        ? param.default.join(', ')
        : String(param.default)
      : param.type === 'select'
        ? (param.options ?? []).join(' | ')
        : t(
            quelle
              ? `editor.dataSource.operationTypeHint.${param.type}`
              : ohneVariablen
                ? `connectorOps.probe.typeHint.${param.type}`
                : `actions.step.connectorCall.typeHint.${param.type}`,
            // Without its own probe version, the step's hint applies (it then names no variable).
            { defaultValue: t(`actions.step.connectorCall.typeHint.${param.type}`) }
          );
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-content-subtle mb-0.5">
        {param.label ?? param.key}
        {brauchtWert(param) ? ' *' : ''}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={platzhalter}
        list={vorschlaege.length > 0 ? `${id}-vorschlaege` : undefined}
        className={opMonoCls}
      />
      {vorschlaege.length > 0 ? (
        <datalist id={`${id}-vorschlaege`}>
          {vorschlaege.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      ) : null}
      {param.description ? (
        <p className="text-xs text-content-faint mt-0.5">{param.description}</p>
      ) : null}
    </div>
  );
}
