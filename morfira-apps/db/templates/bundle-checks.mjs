/**
 * What must not leave the source app in a template bundle (ADR 0639) — shared by the generator
 * (`vorlage-aus-app.mjs`, aborts) and the guard `vorlagen-aus-demo-apps.test.ts` (over every template).
 * Pure functions: each returns the places it found, an empty list means clean.
 */

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every value of a tree with its path, objects and arrays included. */
function* walk(node, path) {
  yield [path, node];
  if (Array.isArray(node)) {
    for (const [i, v] of node.entries()) yield* walk(v, `${path}[${i}]`);
  } else if (isObj(node)) {
    for (const [k, v] of Object.entries(node)) yield* walk(v, path ? `${path}.${k}` : k);
  }
}

const isId = (v) => typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v));

/**
 * References to an action by its database id. The export names actions (`_actionName`) wherever it
 * knows the place; an id that is still there belongs to the source instance — in the new app the button
 * runs nothing or, worse, somebody else's action. That is how “Kolonne: 8 Std. Arbeit buchen” was lost.
 */
export function leftoverActionIds(bundle) {
  const found = [];
  for (const [path, v] of walk(bundle, '')) {
    const key = path.slice(path.lastIndexOf('.') + 1);
    if (/actionId$/i.test(key) && isId(v)) found.push(`${path} = ${v}`);
    else if (/actionIds$/i.test(key) && Array.isArray(v) && v.some(isId))
      found.push(`${path} = [${v}]`);
  }
  return found;
}

/**
 * Words somebody types to try something out. A compound with a hyphen (“Blower-Door-Test”) is a trade
 * term, not a trial.
 */
const TRIAL_WORDS =
  /(?<![\p{L}\p{N}-])(tests?|testing|testdaten|testeintrag|testkund\p{L}*|testauftrag|dummy|lorem|asdf|qwertz|qwerty|foobar|todo|fixme|xxx+)(?![\p{L}\p{N}])/iu;

/** Sample rows that read like a trial of the source app — nobody wants them as an example. */
export function trialRecords(bundle) {
  const found = [];
  for (const { collection, rows } of bundle.sampleRecords ?? []) {
    rows.forEach((row, i) => {
      for (const [path, v] of walk(row, '')) {
        if (typeof v === 'string' && TRIAL_WORDS.test(v)) {
          found.push(`${collection}[${i}].${path}: „${v.slice(0, 80)}“`);
        }
      }
    });
  }
  return found;
}
