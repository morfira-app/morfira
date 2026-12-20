import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { api } from '../../lib/api-client.js';
import type { CorePrivacyResult } from './ai-usage/types.js';

interface Verbindungen {
  connections: { slug: string; config: Record<string, unknown> }[];
  defaultSlug: string | null;
}

/** What the header row needs from the three queries — `undefined` while one is loading. */
export interface KopfDaten {
  verbindungen: Verbindungen | undefined;
  /** The instance's default model (`@verbindung/modell`) — `null` = not set. */
  standard: string | null | undefined;
  core: CorePrivacyResult | undefined;
}

/**
 * The default as “connection / model”: the instance's set default model, otherwise the
 * default connection with its own default model (this is how the server chooses, `llm-client.ts`).
 * `null` if none applies.
 */
export function standardText(
  standard: string | null,
  verbindungen: Verbindungen
): { verbindung: string; modell: string } | null {
  if (standard && standard.startsWith('@')) {
    const schnitt = standard.indexOf('/');
    if (schnitt > 1) {
      return { verbindung: standard.slice(1, schnitt), modell: standard.slice(schnitt + 1) };
    }
  }
  if (standard) return { verbindung: verbindungen.defaultSlug ?? '—', modell: standard };
  const slug = verbindungen.defaultSlug;
  if (!slug) return null;
  const conn = verbindungen.connections.find((c) => c.slug === slug);
  const modell = conn?.config['defaultModel'];
  return { verbindung: slug, modell: typeof modell === 'string' && modell ? modell : '—' };
}

/**
 * The parts of the row, in order — pure, so that the guard checks them without a network. A part whose
 * query is still loading is missing; a Core that does not answer is **one** calm part instead of
 * the count — the apps part next to it stays.
 */
export function kopfTeile(
  d: KopfDaten,
  t: TFunction
): { key: string; text: string; ruhig?: true }[] {
  const teile: { key: string; text: string; ruhig?: true }[] = [];
  if (d.verbindungen) {
    teile.push({
      key: 'verbindungen',
      text: t('kiModelle.kopf.verbindungen', { count: d.verbindungen.connections.length }),
    });
  }
  const core = d.core;
  if (core?.kind === 'ok' && Array.isArray(core.models) && Array.isArray(core.setups)) {
    const ausserHaus = core.models.filter((m) => m.dataLocation === 'external').length;
    teile.push({
      key: 'modelle',
      text:
        t('kiModelle.kopf.modelle', { count: core.models.length }) +
        (ausserHaus > 0 ? ` (${t('kiModelle.kopf.ausserHaus', { count: ausserHaus })})` : ''),
    });
    teile.push({
      key: 'assistenten',
      text: t('kiModelle.kopf.assistenten', { count: core.setups.length }),
    });
  } else if (core?.kind === 'unreachable') {
    teile.push({ key: 'core', text: t('kiModelle.kopf.coreNichtErreichbar'), ruhig: true });
  } else if (core?.kind === 'outdated') {
    teile.push({ key: 'core', text: t('kiModelle.kopf.coreVeraltet'), ruhig: true });
  } else if (core?.kind === 'no-core') {
    teile.push({ key: 'core', text: t('kiModelle.kopf.ohneCore'), ruhig: true });
  }
  if (d.verbindungen && d.standard !== undefined) {
    const s = standardText(d.standard, d.verbindungen);
    teile.push({
      key: 'standard',
      text: s ? t('kiModelle.kopf.standard', s) : t('kiModelle.kopf.keinStandard'),
    });
  }
  return teile;
}

/**
 * **The overview of “KI-Modelle” across both worlds** (ADR 0462): a row in the frame above the
 * tab bar — “4 Verbindungen in Morfira · 1 Modell im Core · 2 Assistenten · Standard:
 * anthropic-api / claude-sonnet-5-5”.
 *
 * Only existing endpoints: the instance's connections (`/api/admin/global/llm-connections`, the same
 * cache entry as the “Verbindungen” tab), the default model (`/api/admin/ai/default-model`) and
 * for Core the privacy situation from `GET /v1/morfira/setup-status` (`…/ai-usage/core-privacy`,
 * Core ADR-052) — it names models **with** classification and the setups; “außer Haus” (outside the house) comes from that.
 * If Core does not answer, a calm sentence stands in its place; the apps' connections stay
 * usable (instances without Core must work fully).
 */
export default function KiModelleKopf() {
  const { t } = useTranslation();
  const { data: verbindungen } = useQuery({
    queryKey: ['admin-llm-connections', 'global'],
    queryFn: () => api.get<{ data: Verbindungen }>('/api/admin/global/llm-connections'),
    select: (r) => r.data,
  });
  const { data: standard } = useQuery({
    queryKey: ['ai-default-model'],
    queryFn: () =>
      api.get<{ data: { model: string | null; models: unknown[] } }>('/api/admin/ai/default-model'),
    select: (r) => r.data.model,
  });
  const { data: core } = useQuery({
    queryKey: ['admin-ai-usage-core-privacy'],
    queryFn: () =>
      api.get<{ data: CorePrivacyResult }>('/api/admin/operations/ai-usage/core-privacy'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const teile = kopfTeile({ verbindungen, standard, core }, t);
  if (teile.length === 0) return null;
  // A list instead of running text (ADR 0463): narrow, each part stands on its own line, without
  // separator dot; wide, they flow, and the dot **closes** a part instead of opening the next —
  // so on wrapping a line never begins with “·” (at 390 px it did).
  return (
    <ul
      data-testid="ki-modelle-kopf"
      className="flex flex-col gap-y-0.5 sm:flex-row sm:flex-wrap sm:gap-x-2"
    >
      {teile.map((teil, i) => (
        <li key={teil.key} data-teil={teil.key} className="sm:flex sm:gap-x-2">
          <span
            {...(teil.ruhig ? { role: 'status' } : {})}
            className={teil.ruhig ? 'text-amber-700 dark:text-amber-300' : undefined}
          >
            {teil.text}
          </span>
          {i < teile.length - 1 && (
            <span aria-hidden="true" data-trenner className="hidden sm:inline">
              ·
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
