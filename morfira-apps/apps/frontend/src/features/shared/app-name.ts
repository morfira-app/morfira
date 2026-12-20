import type { TFunction } from 'i18next';
import type { BestandteilSchluessel } from '@morfira/zod-schemas';

/**
 * **The name under which an app appears in the interface** (ADR 0454). For a customer's app that
 * is its name from the database — operator input. A built-in part of Morfira (ADR 0450), by
 * contrast, is called what the product calls it: its name is **product text** and follows the
 * language of the interface. Before, the English interface showed the entry “Knowledge” next to the
 * header “Wissen”, and “KI-Verwaltung” stayed German in every list — the name came from the
 * database, the label next to it from the translation.
 *
 * The German text is the same one the bundle carries as the app name (guard `app-name.test.ts`):
 * server, export and audit log, which know no interface language, keep calling it that.
 */
export const BESTANDTEIL_NAME_KEY: Record<BestandteilSchluessel, string> = {
  'core-verwaltung': 'bestandteil.name.coreVerwaltung',
  wissen: 'bestandteil.name.wissen',
};

export function appAnzeigeName(
  app: { name: string; systemKey?: string | null | undefined },
  t: TFunction
): string {
  const key = app.systemKey
    ? BESTANDTEIL_NAME_KEY[app.systemKey as BestandteilSchluessel]
    : undefined;
  return key ? t(key) : app.name;
}
