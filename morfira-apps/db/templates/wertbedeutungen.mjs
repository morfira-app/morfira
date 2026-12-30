/**
 * Labels of select values: from the table columns onto the field of the data model (ADR 0634).
 *
 * The example apps carry their labels (`in_arbeit` → "In Arbeit") in the badge of each table column. A form
 * knows only the field, so it showed the stored code. This interprets nothing: it takes over a wording the
 * app already shows. A field is left alone when
 * - it carries `valueMeanings` already,
 * - two columns label the same value differently, or
 * - a value would remain without a label although it does not read as one (`erledigt` next to "Offen").
 *
 * The map is always complete: the assistant's view of a field lists `valueMeanings` instead of the options, so a
 * partial map would hide values.
 */

/** Every `labels` map of a badge column, with the field it shows. */
function spaltenBeschriftungen(knoten, aus = []) {
  if (Array.isArray(knoten)) for (const x of knoten) spaltenBeschriftungen(x, aus);
  else if (knoten && typeof knoten === 'object') {
    const labels = knoten.formatter?.type === 'badge' ? knoten.formatter.params?.labels : undefined;
    const feld = knoten.field ?? knoten.key ?? knoten.name;
    if (labels && typeof labels === 'object' && typeof feld === 'string') aus.push({ feld, labels });
    for (const v of Object.values(knoten)) spaltenBeschriftungen(v, aus);
  }
  return aus;
}

/** Reads as a label on its own: starts with a capital letter and is no identifier. */
const lesbar = (wert) => /^\p{Lu}/u.test(wert) && !wert.includes('_');

/** Adds the missing `valueMeanings` in place; returns the fields filled (`auftraege.status`). */
export function ergaenzeWertbedeutungen(bundle) {
  const spalten = spaltenBeschriftungen(bundle.pages);
  const gefuellt = [];
  for (const schema of bundle.recordSchemas ?? []) {
    for (const feld of schema.fields) {
      if (feld.type !== 'select' || feld.valueMeanings || !feld.options?.length) continue;
      // `status` exists in several tables: only a map that names nothing but this field's values is about it.
      const passend = spalten.filter(
        (s) => s.feld === feld.name && Object.keys(s.labels).every((w) => feld.options.includes(w))
      );
      const karte = {};
      const eindeutig = feld.options.every((wert) => {
        const texte = new Set(passend.map((s) => s.labels[wert]).filter((t) => typeof t === 'string' && t));
        if (texte.size === 0 && lesbar(wert)) texte.add(wert);
        [karte[wert]] = texte;
        return texte.size === 1;
      });
      if (!eindeutig || feld.options.every((w) => karte[w] === w)) continue;
      feld.valueMeanings = karte;
      gefuellt.push(`${schema.collection}.${feld.name}`);
    }
  }
  return gefuellt;
}
