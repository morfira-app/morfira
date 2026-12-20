/**
 * The record reference of a start (ADR 0417): table and key, the key as a template resolved with
 * the page context (like `defaultValue`, ADR 0185). If a token remains or anything is empty, there
 * is no reference — a run bound to "${params.id}" would be worse than one without.
 */
export function startBezug(
  collection: string | undefined,
  keyTemplate: string | undefined,
  resolve: (template: string) => string
): { subject?: { collection: string; recordKey: string } } {
  const tabelle = (collection ?? '').trim();
  if (!tabelle || !keyTemplate) return {};
  const recordKey = resolve(keyTemplate).trim();
  if (!recordKey || recordKey.includes('${')) return {};
  return { subject: { collection: tabelle, recordKey } };
}

/**
 * The default value of a start field, as the field shows it and as it travels unchanged (ADR
 * 0185): resolved with the page context. If a token remains — say because no row is selected yet
 * —, the field is empty: the field used to show the raw template `${page.elements.liste.value…}`,
 * and a start without a selection sent it along as the value (demo finding EA1, electrician app).
 */
export function vorgabeWert(
  vorlage: string | undefined,
  resolve: (template: string) => string
): string {
  if (vorlage === undefined) return '';
  const wert = resolve(vorlage);
  return wert.includes('${') ? '' : wert;
}
