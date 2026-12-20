import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import { useOptionalFormContext } from '../form/form-context.js';
import { api } from '../../../lib/api-client.js';
import type { ElementProps } from '../registry.js';

interface TransferOption {
  value: string;
  label: string;
}

interface TransferListConfig {
  label?: string;
  helpText?: string;
  staticData?: TransferOption[];
  defaultSelected?: string[];
  availableTitle?: string;
  selectedTitle?: string;
}

/**
 * Two-list shuttle: move items between "available" and "selected". Registers the
 * selected values as an array under the element ref (`${page.elements.<ref>.value}`).
 * Options come from `staticData` or an SQL data source (value/label columns).
 */
export default function TransferListElement({ element, appId, pageId }: ElementProps) {
  const { t } = useTranslation();
  const config = element.config as unknown as TransferListConfig;
  const ctx = usePageContext();
  const { triggerReload } = useReloadContext();
  const inForm = useOptionalFormContext() !== null;
  const refName = element.ref_name;

  const [selected, setSelected] = useState<string[]>(config.defaultSelected ?? []);

  const hasSqlSource = element.data_source?.type === 'sql' && !config.staticData;
  const { data: dynamicRows } = useQuery({
    queryKey: ['transfer-opts', element.id, appId, pageId],
    queryFn: () =>
      api.post<{ data: Record<number, unknown[]> }>(`/api/apps/${appId}/pages/${pageId}/resolve`, {
        elementIds: [element.id],
        elements: ctx.getTree().page.elements,
        params: ctx.getTree().params,
        flow: ctx.getTree().flow,
      }),
    enabled: hasSqlSource,
    staleTime: 30_000,
    select: (res) => res.data[element.id] as Record<string, unknown>[] | undefined,
  });

  const options: TransferOption[] =
    config.staticData ??
    dynamicRows?.map((r) => ({
      value: String(r['value'] ?? r['id'] ?? ''),
      label: String(r['label'] ?? r['name'] ?? r['value'] ?? ''),
    })) ??
    [];

  const publish = (next: string[]) => {
    setSelected(next);
    if (!refName) return;
    ctx.register(refName, { value: next, _type: 'transfer-list' });
    if (!inForm) triggerReload(refName, ctx.getTree().page.elements);
  };

  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, { value: selected, _type: 'transfer-list' });
    return () => {
      ctx.unregister(refName);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedSet = new Set(selected);
  const available = options.filter((o) => !selectedSet.has(o.value));
  const chosen = options.filter((o) => selectedSet.has(o.value));

  const renderList = (items: TransferOption[], onPick: (v: string) => void, empty: string) => (
    <ul className="flex-1 overflow-auto border border-gray-200 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 min-h-[8rem]">
      {items.length === 0 && (
        <li className="px-3 py-2 text-xs text-gray-400 dark:text-gray-500">{empty}</li>
      )}
      {items.map((opt) => (
        <li key={opt.value}>
          <button
            type="button"
            onClick={() => onPick(opt.value)}
            className="w-full text-left px-3 py-1.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-blue-50 dark:hover:bg-blue-950/40"
          >
            {opt.label}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-1">
      {config.label && (
        <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
          {config.label}
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
            {config.availableTitle ?? t('transferList.available')}
          </span>
          {renderList(available, (v) => publish([...selected, v]), t('transferList.empty'))}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
            {config.selectedTitle ?? t('transferList.selected')}
          </span>
          {renderList(chosen, (v) => publish(selected.filter((s) => s !== v)), t('transferList.noneSelected'))}
        </div>
      </div>
      {config.helpText && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{config.helpText}</p>
      )}
    </div>
  );
}
