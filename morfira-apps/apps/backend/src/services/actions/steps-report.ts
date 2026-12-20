import { resolveTokens } from '@morfira/token-resolver';

import { registerStep } from './registry.js';
import type { StepContext } from './types.js';
import type { RenderReportStep } from './step-types.js';
import { renderReport } from '../report-service.js';

/**
 * `render_report` step (report editor). Renders a report template of the app to a PDF and stores
 * it as an artifact (`ctx.artifacts`) — the same download/email path as the phase 17 export steps,
 * no new special path. Table blocks draw their data from the run `vars` (`sourceKey`) or from a
 * read-only `dataSource` of their own; texts are token-resolved with the run context.
 */
registerStep<RenderReportStep>('render_report', async (step, ctx: StepContext) => {
  ctx.context.vars = ctx.vars;
  const filename = resolveTokens(step.filename, ctx.context, ctx.isAdmin);
  // Also in a test run (ADR 0322): the report only reads and stores nothing — only `save_resource`
  // would write. Without it every later step would lack the PDF: a ZUGFeRD invoice and
  // every mail with an attachment would fail in the test run with "no export", although the real run would work.
  const artifact = await renderReport({
    appId: ctx.context.app.APP_ID,
    reportId: step.reportId,
    context: ctx.context,
    vars: ctx.vars,
    filename,
  });
  ctx.artifacts.push(artifact);
  return { output: { filename: artifact.filename } };
});
