import { skillManifestSchema, type SkillManifest } from '@morfira/zod-schemas';

import beispielKonnektor from './beispiele/beispiel-konnektor.skill.json' with { type: 'json' };

/**
 * Skill catalog (level B / AL4). A searchable source of installable skills —
 * **seedable locally** (the examples built in here) and later optionally extendable by a remote
 * community source (read-only, manifest download only). Applying stays **always** local
 * + transactional via `installSkill` (no execution trigger from the catalog). Single tenant
 * remains the trust boundary: the catalog is a source, not a runtime tenant.
 */

export interface CatalogEntry {
  key: string;
  category: string;
  manifest: SkillManifest;
  /** Optional publisher signature (base64 over the canonical manifest form). */
  signature?: string;
}

/**
 * Built-in, locally seedable example skills. They demonstrate the declarative seams — `element-type`,
 * `action-step-macro` and `http-connector` (a connector template, ADR 0449; the manifest lives as a
 * file under `beispiele/`, because it is also the pattern for system integrators, `docs/CONNECTOR-VORLAGEN.md`).
 */
export const BUILTIN_CATALOG: CatalogEntry[] = [
  {
    key: 'status-badge-element',
    category: 'visualization',
    manifest: {
      meta: {
        key: 'status-badge-element',
        version: '1.0.0',
        name: 'Status-Badge Element',
        description: 'Ein vom KPI-Element abgeleiteter Status-Badge-Typ (rein deklarativ).',
        author: 'Morfira',
      },
      provides: [
        {
          seam: 'element-type',
          content: {
            typeKey: 'status-badge',
            baseType: 'kpi',
            label: 'Status-Badge',
            category: 'visualization',
            description: 'Zeigt einen Status als farbiges Badge.',
            defaultConfig: { label: 'Status', valueColumn: 'status' },
            fields: [{ fieldKey: 'label', definition: { label: 'Beschriftung', type: 'text' } }],
          },
        },
      ],
      requires: ['seam:register:element-type'],
      assets: [],
    },
  },
  {
    key: 'archive-record-step',
    category: 'data',
    manifest: {
      meta: {
        key: 'archive-record-step',
        version: '1.0.0',
        name: 'Datensatz archivieren (Step)',
        description: 'Ein Makro-Step, der einen Datensatz in die Collection „archive" schreibt.',
        author: 'Morfira',
      },
      provides: [
        {
          seam: 'action-step-macro',
          content: {
            typeKey: 'archive_record',
            label: 'Datensatz archivieren',
            description: 'Setzt archived=true für den Datensatz in der archive-Collection.',
            params: [{ key: 'id', label: 'Datensatz-Schlüssel' }],
            body: [
              {
                type: 'upsert_record',
                collection: 'archive',
                recordKey: '${vars.id}',
                data: { archived: true },
              },
            ],
          },
        },
      ],
      // Self-consistent: the manifest declares the write capability used by the body step.
      requires: ['seam:register:action-step-macro', 'data:write:archive'],
      assets: [],
    },
  },
  {
    key: 'beispiel-konnektor',
    category: 'integration',
    // Structurally checked on load; the template itself is checked by the guard connector-skill-vorlagen.test.ts.
    manifest: skillManifestSchema.parse(beispielKonnektor),
  },
];

export function listCatalog(): CatalogEntry[] {
  return BUILTIN_CATALOG;
}

export function getCatalogEntry(key: string): CatalogEntry | undefined {
  return BUILTIN_CATALOG.find((e) => e.key === key);
}
