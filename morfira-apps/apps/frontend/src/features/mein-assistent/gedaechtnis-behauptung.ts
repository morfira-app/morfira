/**
 * **Does the assistant claim to have remembered something without having done so?** (ADR 0561; spike
 * V4, finding N4)
 *
 * Measured: in one of four runs the local model wrote "Ich habe mir gemerkt, dass du kurze
 * Antworten bevorzugst" (I have remembered that you prefer short answers) — without calling the
 * memory. Whether something was stored is settled, though: in the tool calls of the answer. This
 * check needs no model.
 *
 * Only the first person is counted ("ich habe … notiert", "habe ich mir … gemerkt", "ich merke
 * mir"), so that "die Zahlung ist vermerkt" (the payment is noted) from a record triggers no hint.
 */

const BEHAUPTUNG = [
  /\b(?:ich|habe|hab)\b[^.!?\n]{0,60}\b(?:gemerkt|notiert|vorgemerkt|vermerkt|gespeichert|eingespeichert)\b/i,
  /\b(?:ich merke mir|merke ich mir|ich werde mir\b[^.!?\n]{0,40}\bmerken)\b/i,
];

/** An answer together with the tools its run called. */
export interface AntwortMitAufrufen {
  content: string;
  calls?: ReadonlyArray<{ tool: string; error: boolean }>;
}

/** Pure: the answer says it has remembered something — but no call of the memory succeeded. */
export function behauptetGemerkt(antwort: AntwortMitAufrufen): boolean {
  if (!BEHAUPTUNG.some((re) => re.test(antwort.content))) return false;
  return !(antwort.calls ?? []).some((c) => c.tool === 'memory' && !c.error);
}
