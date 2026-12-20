import { Router } from 'express';
import { collectMetrics, type Metric } from '../services/metrics-service.js';

/**
 * Prometheus metrics endpoint (ROADMAP block 3 — operations). Unauthenticated like the Core counterpart: the
 * backend is not published to the outside (it sits behind the frontend proxy, scraped internally).
 * Hand-rolled text exposition format → no additional dependency.
 *
 * Deliberate exception to the `res.json({ data })` convention: Prometheus expects the text format.
 * `collectMetrics` never throws (DB error → `morfira_database_up 0`), hence no `AppError` path.
 */
export const metricsRouter = Router();

function renderLabels(metric: Metric): string {
  if (!metric.labels) return '';
  const inner = Object.entries(metric.labels)
    .map(([key, value]) => `${key}="${value}"`)
    .join(',');
  return `{${inner}}`;
}

function render(metrics: Metric[]): string {
  const lines: string[] = [
    '# HELP morfira_up Backend-Prozess antwortet (1).',
    '# TYPE morfira_up gauge',
    'morfira_up 1',
  ];
  for (const metric of metrics) {
    lines.push(`# HELP ${metric.name} ${metric.help}`);
    lines.push(`# TYPE ${metric.name} gauge`);
    lines.push(`${metric.name}${renderLabels(metric)} ${metric.value}`);
  }
  return lines.join('\n') + '\n';
}

metricsRouter.get('/', async (_req, res) => {
  const { metrics } = await collectMetrics();
  res.type('text/plain; version=0.0.4; charset=utf-8').send(render(metrics));
});
