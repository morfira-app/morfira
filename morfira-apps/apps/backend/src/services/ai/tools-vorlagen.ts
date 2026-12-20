import { AppError } from '../../middleware/error-handler.js';
import {
  connectorAusVorlage,
  vorlagenVorschau,
  werksVorlagen,
} from '../http-connectors/vorlagen/index.js';
import { reqAppId } from './tools-helfer.js';
import type { AgentTool } from './tools.js';

/**
 * **Connector templates for the build assistant** (ADR 0447): list factory templates and create a
 * connector from one. Factory templates only — a file comes via the administration, where a human
 * sees the preview. It is created **inactive** and without confirmation; a human switches it live
 * (administration or `set_http_connector_active` with code, ADR 0353). The assistant names secrets
 * only by **name** — the value is stored by a human under Connections › Secrets.
 */

const text = (input: Record<string, unknown>, key: string): string | undefined =>
  typeof input[key] === 'string' && (input[key] as string).trim()
    ? (input[key] as string).trim()
    : undefined;

export const VORLAGEN_TOOLS: AgentTool[] = [
  {
    definition: {
      name: 'list_connector_templates',
      description:
        'List the shipped connector templates (Jira Cloud, Microsoft Graph …): key, title, summary, verification (unverified against the real service!), auth variants, the placeholders a human must supply, operation keys. Read-only.',
      input_schema: { type: 'object', properties: {} },
    },
    handler: async () =>
      JSON.stringify(
        werksVorlagen().map((t) => ({
          key: t.key,
          title: t.title,
          summary: t.summary,
          stand: t.stand,
          verification: t.verification.status,
          variants: (t.authVariants ?? []).map((v) => ({ key: v.key, label: v.label })),
          placeholders: t.placeholders.map((p) => ({
            key: p.key,
            label: p.label,
            kind: p.kind,
            example: p.example,
          })),
          operations: (t.connector.config['operations'] as Array<{ key: string }>).map(
            (o) => o.key
          ),
          limits: t.limits,
        }))
      ),
  },
  {
    definition: {
      name: 'create_connector_from_template',
      description:
        'Create an HTTP connector from a shipped template — always INACTIVE, without read confirmations. Values: text placeholders as given by the human; secret placeholders take the NAME of a secret (never its value — ask the human to store it under Connections › Secrets (German UI: Verbindungen › Geheimnisse)). Missing values: the reply lists them; ask the human. A human activates it afterwards.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          template: { type: 'string', description: 'Template key.' },
          variant: { type: 'string', description: 'Auth variant key, if the template has some.' },
          values: { type: 'object', description: 'Placeholder key → value.' },
          name: { type: 'string', description: 'Connector name (default: the template’s).' },
        },
        required: ['template'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const werk = text(input, 'template');
      if (!werk) throw new AppError(400, 'BAD_REQUEST', 'template (string) is required');
      const values: Record<string, string> = {};
      if (input['values'] && typeof input['values'] === 'object')
        for (const [k, v] of Object.entries(input['values'] as Record<string, unknown>))
          if (typeof v === 'string' || typeof v === 'number') values[k] = String(v);
      const variant = text(input, 'variant');
      const name = text(input, 'name');
      const eingabe = {
        values,
        ...(variant ? { variant } : {}),
        ...(name ? { name } : {}),
      };
      // First check what is missing — the answer names it with a label, so that the model asks specifically.
      const v = await vorlagenVorschau({ werk }, eingabe, { appId });
      if (!v.fill.ok) {
        const ph = new Map(v.template.placeholders.map((p) => [p.key, p]));
        return JSON.stringify({
          created: false,
          ask: 'Ask the human for these values; do not invent them.',
          ...(v.template.authVariants.length > 0 && !variant
            ? { variants: v.template.authVariants.map((x) => ({ key: x.key, label: x.label })) }
            : {}),
          missing: v.fill.missing.map((k) => ({
            key: k,
            label: ph.get(k)?.label,
            kind: ph.get(k)?.kind,
            example: ph.get(k)?.example,
          })),
          rejected: v.fill.befunde.map((b) => ({ field: b.path.join('.'), code: b.code })),
        });
      }
      if (v.nameTaken)
        throw new AppError(
          409,
          'CONFLICT',
          `A connector named "${v.fill.name}" already exists — pass another name`
        );
      const r = await connectorAusVorlage({ werk }, eingabe, {
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        via: 'assistant',
      });
      return JSON.stringify({
        created: true,
        id: r.id,
        name: r.name,
        isActive: false,
        verification: v.template.verification.status,
        ...(r.fehlendeGeheimnisse.length > 0
          ? {
              missingSecrets: r.fehlendeGeheimnisse,
              secretsHint:
                'These secret names do not exist yet — the human creates them under Connections › Secrets (German UI: Verbindungen › Geheimnisse) (never ask for the value).',
            }
          : {}),
        next: 'Inactive. A human checks it (Connections → REST API, German UI: Verbindungen → REST-API: test, secrets) and activates it; for an oauth2_user variant a human must also connect the account. Tell the human the template is unverified against the real service.',
      });
    },
  },
];
