import {
  httpConnectorSkillContentSchema,
  type HttpConnectorSkillContent,
} from '@morfira/zod-schemas';
import { skillVorlagenPruefen } from '../../http-connectors/vorlagen/skill-vorlagen.js';
import { registerSkillSeam } from '../seam-registry.js';

/**
 * Skill seam `http-connector` (ADR 0449). A skill delivers a
 * **connector template** — the same file as "Aus Vorlage" (from template) › file and the export (ADR 0447).
 *
 * The seam creates **nothing**: no connector, no row. The template lives in the manifest; as long as the
 * skill is active, it is offered in "Aus Vorlage" (`skillVorlagenAktiv`) — as **foreign** with
 * its own origin "aus Skill …" (from skill …). Only a human creates a connector from it, via the same path as
 * any template (`connectorAusVorlage`: switched off, without confirmations). That is why `apply` is only
 * the proof for the audit and `remove` is empty: deactivating or removing takes the template out of the selection
 * (it is no longer read), created connectors stay — they belong to the operator.
 *
 * Capability: only `seam:register:http-connector` (generic from `manifestUsedCapabilities`). Delivering
 * a file is no network access; only the connector that a human creates and switches
 * on goes onto the network — and there the Administration asks for every host and every operation (ADR 0444/0446).
 */
registerSkillSeam<HttpConnectorSkillContent>('http-connector', {
  schema: httpConnectorSkillContentSchema,
  pruefen: (contents) =>
    skillVorlagenPruefen(contents).flatMap((r, index) =>
      r.befunde.length === 0
        ? []
        : [
            {
              index,
              message: `connector template rejected: ${r.befunde
                .slice(0, 3)
                .map((b) => `${b.path.join('.') || '(root)'}: ${b.message}`)
                .join('; ')}`,
              details: { vorlageFehler: r.befunde },
            },
          ]
    ),
  apply: async (_db, content) => `http-connector:${String(content['key'])}`,
  remove: async () => undefined,
});
