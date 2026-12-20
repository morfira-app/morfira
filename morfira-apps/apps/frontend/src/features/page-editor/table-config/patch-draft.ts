/**
 * Changes a configuration draft: `remove` removes keys, `patch` sets new values.
 *
 * Removal happens **before** setting. The caller can therefore say "clear this group, then set this"
 * in one go, e.g. when switching the action target:
 * `patchDraft(cfg, { builtin }, ['actionId', 'builtin'])`. In the reverse order
 * `remove` would delete the value just set again. This is exactly how the choice under "Aktion für neue
 * Zeile" (action for new row) got lost: the picker jumped back, an entry without a target was saved.
 *
 * Remove instead of assigning `undefined`, because `exactOptionalPropertyTypes` applies and a
 * stored `undefined` would remain in the JSON as an empty key.
 */
export function patchDraft<T extends object>(
  base: T | undefined,
  patch: Partial<T>,
  remove: readonly (keyof T)[] = []
): T {
  const next = { ...base } as T;
  for (const key of remove) delete next[key];
  return Object.assign(next, patch);
}
