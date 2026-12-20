import { useMemo } from 'react';
import { ResponsiveContainer, Sankey, Tooltip } from 'recharts';
import type { ElementProps } from '../registry.js';
import { buildSankey } from './sankey-data.js';

interface SankeyConfig {
  sourceColumn?: string;
  targetColumn?: string;
  valueColumn?: string;
  color?: string;
}

/**
 * Flow (Sankey) diagram from flat (source, target, value) rows. Node/link index
 * mapping lives in the pure, tested `sankey-data.ts`; rendering uses Recharts'
 * built-in Sankey (same charting lib as the `chart` element).
 */
export default function SankeyElement({ element, initialData }: ElementProps) {
  const config = element.config as unknown as SankeyConfig;
  const rows = initialData as Record<string, unknown>[];

  const data = useMemo(() => {
    if (!config.sourceColumn || !config.targetColumn) return { nodes: [], links: [] };
    return buildSankey({
      rows,
      sourceField: config.sourceColumn,
      targetField: config.targetColumn,
      ...(config.valueColumn ? { valueField: config.valueColumn } : {}),
    });
  }, [rows, config.sourceColumn, config.targetColumn, config.valueColumn]);

  if (!config.sourceColumn || !config.targetColumn) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 p-4 text-center">
        Sankey — Quell- und Ziel-Spalte in der Konfiguration setzen
      </div>
    );
  }

  if (data.links.length === 0) {
    return (
      <div className="h-full flex items-center justify-center text-xs text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700">
        Keine Flüsse
      </div>
    );
  }

  return (
    <div className="h-full w-full bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 shadow-sm p-2">
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={data}
          nodePadding={24}
          link={{ stroke: config.color ?? '#93c5fd' }}
          node={{ fill: config.color ?? '#3b82f6' }}
          margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
        >
          <Tooltip />
        </Sankey>
      </ResponsiveContainer>
    </div>
  );
}
