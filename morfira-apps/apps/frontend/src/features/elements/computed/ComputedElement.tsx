import { useTranslation } from 'react-i18next';
import { currentFormatLocale } from '../../../lib/format-locale.js';
import type { ElementProps } from '../registry.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import { evaluateComputed, buildVars } from './evaluate.js';

interface ComputedConfig {
  expression: string;
  format?: 'number' | 'currency' | 'percent' | 'text';
  decimals?: number;
  prefix?: string;
  suffix?: string;
  label?: string;
  currencySymbol?: string;
}

function formatResult(value: unknown, config: ComputedConfig): string {
  if (value === null || value === undefined) return '—';
  const num = Number(value);

  switch (config.format) {
    case 'currency': {
      const sym = config.currencySymbol ?? '€';
      return `${sym}${num.toLocaleString(currentFormatLocale(), { minimumFractionDigits: config.decimals ?? 2, maximumFractionDigits: config.decimals ?? 2 })}`;
    }
    case 'percent':
      return `${(num * 100).toFixed(config.decimals ?? 1)} %`;
    case 'number':
      return isNaN(num)
        ? String(value)
        : num.toLocaleString(currentFormatLocale(), {
            maximumFractionDigits: config.decimals ?? 2,
          });
    case 'text':
    default:
      return String(value);
  }
}

export default function ComputedElement({ element }: ElementProps) {
  const { t } = useTranslation();
  const cfg = element.config as unknown as ComputedConfig;
  const ctx = usePageContext();
  // Recompute on every element-value change (the context store is ref-based, so we
  // must subscribe explicitly to re-render — a plain useMemo over `ctx` never updates).
  usePageValuesVersion();

  const outcome = cfg.expression
    ? evaluateComputed(cfg.expression, buildVars(ctx.getTree().page.elements))
    : null;

  // An error value (`#NAME?` …) is shown as in Excel; an unreadable expression shows “—”
  // and below it that it is not readable — before, both showed only “—”.
  const display =
    outcome?.kind === 'error'
      ? outcome.code
      : formatResult(outcome?.kind === 'value' ? outcome.value : null, cfg);

  return (
    <div className="p-4 h-full flex flex-col justify-center">
      {cfg.label && (
        <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{cfg.label}</p>
      )}
      <div className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums">
        {cfg.prefix && (
          <span className="text-sm font-normal text-gray-500 dark:text-gray-400 mr-1">
            {cfg.prefix}
          </span>
        )}
        {display}
        {cfg.suffix && (
          <span className="text-sm font-normal text-gray-500 dark:text-gray-400 ml-1">
            {cfg.suffix}
          </span>
        )}
      </div>
      {!cfg.expression && (
        <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
          {t('computed.noExpression')}
        </p>
      )}
      {outcome?.kind === 'invalid' && (
        <p className="text-xs text-red-600 dark:text-red-400 mt-1" title={outcome.message}>
          {t('computed.invalidExpression')}
        </p>
      )}
    </div>
  );
}
