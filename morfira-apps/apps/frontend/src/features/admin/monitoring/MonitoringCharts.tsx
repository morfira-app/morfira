import {
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import ChartLegendContent from '../../shared/ChartLegendContent.js';

import type { MonitoringOverview, MonitoringRange } from './types.js';
import { withBucketLabels } from './format.js';

const STATUS_COLORS: Record<string, string> = {
  success: '#10b981',
  error: '#ef4444',
  aborted: '#b91c1c',
  running: '#3b82f6',
  pending: '#f59e0b',
  skipped: '#9ca3af',
};
const CONTAINER = { width: '100%', height: '100%' } as const;
const GRID = { strokeDasharray: '3 3', stroke: '#e5e7eb', opacity: 0.4 } as const;
const TICK = { tick: { fontSize: 11 } } as const;

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-edge bg-surface p-4">
      <h3 className="mb-3 text-sm font-semibold text-content-muted">{title}</h3>
      <div className="h-64">{children}</div>
    </div>
  );
}

/**
 * Recharts panel of the monitoring dashboard. Lazy-loaded by AdminMonitoring so the chart
 * library stays out of the initial admin bundle (Coding-Regel 28).
 */
export default function MonitoringCharts({
  data,
  range,
}: {
  data: MonitoringOverview;
  range: MonitoringRange;
}) {
  const { t } = useTranslation();
  const series = withBucketLabels(data.timeSeries, range);

  const statusPie = data.actionRunsByStatus
    .filter((s) => s.count > 0)
    .map((s) => ({ name: s.status, value: s.count }));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="lg:col-span-2">
        <ChartCard title={t('monitoring.chartRunsOverTime')}>
          <ResponsiveContainer {...CONTAINER}>
            <BarChart data={series}>
              <CartesianGrid {...GRID} />
              <XAxis dataKey="label" {...TICK} />
              <YAxis allowDecimals={false} {...TICK} />
              <Tooltip />
              <Legend content={ChartLegendContent} wrapperStyle={{ fontSize: 12 }} />
              <Bar
                stackId="s"
                dataKey="actionSuccess"
                name={t('monitoring.legendActionSuccess')}
                fill="#10b981"
              />
              <Bar
                stackId="s"
                dataKey="actionError"
                name={t('monitoring.legendActionError')}
                fill="#ef4444"
              />
              <Bar
                stackId="s"
                dataKey="workflowSuccess"
                name={t('monitoring.legendWorkflowSuccess')}
                fill="#6366f1"
              />
              <Bar
                stackId="s"
                dataKey="workflowError"
                name={t('monitoring.legendWorkflowError')}
                fill="#f59e0b"
              />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <ChartCard title={t('monitoring.chartActionStatus')}>
        {statusPie.length === 0 ? (
          <p className="flex h-full items-center justify-center text-sm text-content-faint">
            {t('monitoring.noData')}
          </p>
        ) : (
          <ResponsiveContainer {...CONTAINER}>
            <PieChart>
              <Pie
                data={statusPie}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                outerRadius={90}
                label={(p: { name?: string; value?: number }) => `${p.name ?? ''}: ${p.value ?? 0}`}
              >
                {statusPie.map((entry) => (
                  <Cell key={entry.name} fill={STATUS_COLORS[entry.name] ?? '#9ca3af'} />
                ))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        )}
      </ChartCard>

      <ChartCard title={t('monitoring.chartByApp')}>
        {data.byApp.length === 0 ? (
          <p className="flex h-full items-center justify-center text-sm text-content-faint">
            {t('monitoring.noData')}
          </p>
        ) : (
          <ResponsiveContainer {...CONTAINER}>
            <BarChart data={data.byApp} layout="vertical">
              <CartesianGrid {...GRID} />
              <XAxis type="number" allowDecimals={false} {...TICK} />
              <YAxis type="category" dataKey="appName" width={110} {...TICK} />
              <Tooltip />
              <Legend content={ChartLegendContent} wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="total" name={t('monitoring.colTotal')} fill="#6366f1" />
              <Bar dataKey="errors" name={t('monitoring.colErrors')} fill="#ef4444" />
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartCard>
    </div>
  );
}
