/**
 * The Sicht (visual) channel of the test bench (ADR 0481) — the computing core, without
 * browser and without network.
 *
 * **Why it exists:** the linter and the Blick check geometry, never impression (gap A5). Whether a
 * change to the prompt or platform makes pages *look better* was not measurable. Spike V3 showed
 * that an image judgment against a checklist is stable enough (spread ≤ 1 per scale over
 * three runs) — with two conditions: the list must separate “ordentlich” (tidy) from “gestaltet” (designed), and
 * the model does not see empty space; the geometry measures that.
 *
 * Everything that **can be wrong without anyone noticing** is here: how an answer is read
 * (an invalid one counts as “nicht bewertet” (not rated), never as 0 or full), how three runs become one value
 * (median per item and per sum), when a pair comparison is decided (it must withstand the
 * swap), the surface metrics of the export bundles
 * and the summary of linter and geometry. Tested in `pruefstand-sicht.test.ts` against the
 * twelve recorded judgments from spike V3 and the five demo bundles.
 *
 * **The judge is a seam.** `sichtKanal` never calls a model itself; it is given a
 * judge: the server's (`serverUrteiler`, the same path and the same usage recording as
 * every model call of the platform), recorded answers (`aufgezeichneterUrteiler`) or
 * a stand-in that measures nothing. Only the server judge sends images out — and only
 * when the connection's PII protection is off (E4).
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = dirname(fileURLToPath(import.meta.url));
export const SICHT_DIR = resolve(HIER, '../pruefstand/sicht');

/** The two formats of the Blick (`apps/blick`) — the same dimensions, so that geometry and image match. */
export const ANSICHTEN = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180 },
};

/** Three runs per image, median (spike V3). */
export const LAEUFE_VORGABE = 3;
/** At most this many pages per app — the cap against an expensive run over a large app. */
export const DECKEL_VORGABE = 15;

/** What a mandatory answer counts. `n/a` and “nicht bewertet” (not rated) do not count at all (neither 0 nor full). */
const PUNKT_WERT = { ja: 1, teilweise: 0.5, nein: 0 };

// ── Checklist ───────────────────────────────────────────────────────────────────────────────────

/** All versions of the checklist in the repo, by version. */
export function prueflisten(dir = SICHT_DIR) {
  const liste = new Map();
  for (const datei of readdirSync(dir).filter((f) => /^pruefliste-v\d+\.json$/.test(f))) {
    const p = JSON.parse(readFileSync(join(dir, datei), 'utf8'));
    liste.set(p.version, p);
  }
  return liste;
}

/** One version — the most recent if none is given. */
export function ladePruefliste(version, dir = SICHT_DIR) {
  const alle = prueflisten(dir);
  const v = version ?? Math.max(...alle.keys());
  const p = alle.get(Number(v));
  if (!p)
    throw new Error(
      `Prüfliste Version ${v} gibt es nicht (vorhanden: ${[...alle.keys()].join(', ')})`
    );
  return p;
}

/**
 * Form errors of a checklist — empty means usable. The guard in the test runs this over every version;
 * a list with a duplicate identifier or weight 0 would otherwise silently compute wrong.
 */
export function pruefeForm(p) {
  const fehler = [];
  if (!Number.isInteger(p.version) || p.version < 1) fehler.push('version: ganze Zahl ≥ 1');
  const werte = new Set(p.werte ?? []);
  for (const w of ['ja', 'nein', 'n/a']) if (!werte.has(w)) fehler.push(`werte: „${w}“ fehlt`);
  for (const w of werte)
    if (w !== 'n/a' && !(w in PUNKT_WERT)) fehler.push(`werte: „${w}“ unbekannt`);
  const ids = new Set();
  for (const pt of p.pflicht ?? []) {
    if (!/^[A-Z]\d$/.test(pt.id ?? '')) fehler.push(`pflicht: Kennung „${pt.id}“`);
    if (ids.has(pt.id)) fehler.push(`pflicht: ${pt.id} doppelt`);
    ids.add(pt.id);
    if (!(Number.isInteger(pt.gewicht) && pt.gewicht >= 1))
      fehler.push(`pflicht ${pt.id}: gewicht`);
    if (!pt.text || pt.text.length < 20) fehler.push(`pflicht ${pt.id}: text`);
  }
  if (ids.size === 0) fehler.push('pflicht: leer');
  const skalen = new Set();
  for (const s of p.skalen ?? []) {
    if (!/^[a-z_]+$/.test(s.id ?? '') || skalen.has(s.id)) fehler.push(`skalen: Kennung „${s.id}“`);
    skalen.add(s.id);
  }
  if (!(p.befund_codes ?? []).includes('sonstiges')) fehler.push('befund_codes: „sonstiges“ fehlt');
  return fehler;
}

/** The answer schema as the model sees it — generated from the list, never maintained by hand. */
function schemaText(p) {
  const werte = p.werte.join('|');
  const pflicht = p.pflicht
    .map((pt) => `    "${pt.id}": { "wert": "${werte}", "beleg": "string" }`)
    .join(',\n');
  const skalen = p.skalen.map((s) => `    "${s.id}": { "wert": 1, "beleg": "string" }`).join(',\n');
  return [
    '```json',
    '{',
    ...(p.version >= 2 ? [`  "pruefliste": ${p.version},`] : []),
    '  "pflicht": {',
    pflicht,
    '  },',
    '  "skalen": {',
    skalen,
    '  },',
    `  "befunde": [ { "code": "${p.befund_codes[0]}", "ort": "string", "text": "string" } ]`,
    '}',
    '```',
    ...(p.version >= 2 ? ['', ZITAT_HINWEIS] : []),
  ].join('\n');
}

/**
 * How quotes belong in the strings (ADR 0499, F2). A citation quotes what is in the image — also
 * an error message such as `syntax error at or near "$"`. A straight quotation mark in it ended the
 * JSON string, the judgment was unreadable, and precisely the page with the error band dropped out of
 * the scoring. A shape of the answer, not content of the checklist — hence in the code, not in the file.
 */
export const ZITAT_HINWEIS =
  'Zitierst du Text aus dem Bild, setze ihn in „…“. Ein gerades Anführungszeichen (") innerhalb ' +
  'eines Werts schreibst du als \\" — sonst endet dort die Zeichenkette, und das Urteil ist unlesbar.';

/** The instruction to the model for **one** image. */
export function anweisungAus(p) {
  return [
    p.einleitung,
    '',
    `**Pflichtpunkte** (${p.werte_erklaerung}):`,
    '',
    ...p.pflicht.map((pt) => `- \`${pt.id}\` ${pt.text}`),
    '',
    `**Skalen 1–5** (${p.skalen_erklaerung}):`,
    '',
    ...p.skalen.map((s) => `- \`${s.id}\` — ${s.text}`),
    '',
    `**Befunde:** ${p.befunde_erklaerung}:`,
    p.befund_codes.map((c) => `\`${c}\``).join(' · '),
    '',
    '**Schema:**',
    '',
    schemaText(p),
  ].join('\n');
}

/** The instruction for the pair comparison (condition 2 from V3) — the same items as the yardstick. */
export function paarAnweisungAus(p) {
  const pv = p.paarvergleich;
  if (!pv) throw new Error(`Prüfliste Version ${p.version} kennt keinen Paarvergleich`);
  return [
    pv.einleitung,
    '',
    '**Punkte:**',
    '',
    ...p.pflicht.map((pt) => `- \`${pt.id}\` ${pt.text}`),
    '',
    '**Schema:**',
    '',
    '```json',
    pv.schema,
    '```',
  ].join('\n');
}

// ── Reading answers ─────────────────────────────────────────────────────────────────────────────

/** The JSON object of a model answer — also in a code block or with text around it. */
function jsonAus(text) {
  return leseJson(text).wert;
}

const alsObjekt = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/**
 * Like `jsonAus`, stating whether the answer was readable only after masking literally quoted straight
 * quotation marks (`repariert`, ADR 0499 F2). Only this one case is read — every other
 * form error remains an unreadable judgment.
 */
export function leseJson(text) {
  if (text && typeof text === 'object') return { wert: alsObjekt(text), repariert: false };
  const s = String(text ?? '');
  const block = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
  const roh = block ? block[1] : s;
  const a = roh.indexOf('{');
  const b = roh.lastIndexOf('}');
  if (a < 0 || b <= a) return { wert: null, repariert: false };
  const kern = roh.slice(a, b + 1);
  try {
    return { wert: alsObjekt(JSON.parse(kern)), repariert: false };
  } catch {
    const maskiert = zitateMaskieren(kern);
    if (maskiert === kern) return { wert: null, repariert: false };
    try {
      const wert = alsObjekt(JSON.parse(maskiert));
      return { wert, repariert: wert !== null };
    } catch {
      return { wert: null, repariert: false };
    }
  }
}

/**
 * Masks straight quotation marks that stand **inside** a JSON string: a `"` ends
 * a string only if, after it (after whitespace), `,` `}` `]` `:` or the end follows — the grammar requires
 * that. Every other `"` in a string can only be a literal quote
 * (`near "$"“.`). That is no guessing about values: if a quote happens to stand before a comma, the
 * JSON stays broken and the judgment unreadable.
 */
export function zitateMaskieren(s) {
  let aus = '';
  let inZeichenkette = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (!inZeichenkette) {
      if (c === '"') inZeichenkette = true;
      aus += c;
      continue;
    }
    if (c === '\\') {
      aus += c + (s[i + 1] ?? '');
      i++;
      continue;
    }
    if (c !== '"') {
      aus += c;
      continue;
    }
    let j = i + 1;
    while (j < s.length && /\s/.test(s[j])) j++;
    if (j >= s.length || ',}]:'.includes(s[j])) {
      inZeichenkette = false;
      aus += c;
    } else {
      aus += '\\"';
    }
  }
  return aus;
}

/**
 * Reads **one** judgment against the checklist. What does not fit becomes “nicht bewertet” (not rated) — an item without a
 * valid value counts **neither as 0 nor as full**, it drops out of numerator and denominator. Otherwise an
 * incomplete answer would make a page worse (0) or better (full) than anyone has seen it.
 *
 * Ergebnis: `{ gueltig, grund?, pflicht: {id: {wert|null, beleg}}, skalen: {id: zahl|null},
 * befunde: [{code, ort, text}], nichtBewertet: [ids] }`.
 */
export function leseUrteil(antwort, p) {
  const { wert: roh, repariert } = leseJson(antwort);
  const leer = () => ({
    pflicht: Object.fromEntries(p.pflicht.map((pt) => [pt.id, { wert: null, beleg: '' }])),
    skalen: Object.fromEntries(p.skalen.map((s) => [s.id, null])),
    befunde: [],
    nichtBewertet: [...p.pflicht.map((pt) => pt.id), ...p.skalen.map((s) => s.id)],
  });
  if (!roh || typeof roh.pflicht !== 'object' || roh.pflicht === null) {
    return { gueltig: false, grund: roh ? 'kein Feld „pflicht“' : 'kein JSON-Objekt', ...leer() };
  }
  // An answer that names another version answers other questions — none of its items counts.
  if (roh.pruefliste !== undefined && Number(roh.pruefliste) !== p.version) {
    return {
      gueltig: false,
      grund: `Antwort nennt Prüfliste ${roh.pruefliste}, erwartet ${p.version}`,
      ...leer(),
    };
  }
  const erlaubt = new Set(p.werte);
  const nichtBewertet = [];
  const pflicht = {};
  for (const pt of p.pflicht) {
    const e = roh.pflicht[pt.id];
    const wert = typeof e === 'object' && e !== null ? e.wert : e;
    const ok = typeof wert === 'string' && erlaubt.has(wert.trim());
    if (!ok) nichtBewertet.push(pt.id);
    pflicht[pt.id] = {
      wert: ok ? wert.trim() : null,
      beleg: typeof e?.beleg === 'string' ? e.beleg.slice(0, 400) : '',
    };
  }
  const skalen = {};
  for (const s of p.skalen) {
    const e = roh.skalen?.[s.id];
    const w = typeof e === 'object' && e !== null ? e.wert : e;
    const ok = Number.isInteger(w) && w >= 1 && w <= 5;
    if (!ok) nichtBewertet.push(s.id);
    skalen[s.id] = ok ? w : null;
  }
  const codes = new Set(p.befund_codes);
  const befunde = (Array.isArray(roh.befunde) ? roh.befunde : [])
    .filter((b) => b && typeof b.code === 'string')
    .map((b) => ({
      // An invented code does not become valid — it stays as `sonstiges` with a note.
      code: codes.has(b.code) ? b.code : 'sonstiges',
      ...(codes.has(b.code) ? {} : { unbekannt: b.code.slice(0, 60) }),
      ort: String(b.ort ?? '').slice(0, 200),
      text: String(b.text ?? '').slice(0, 300),
    }));
  return {
    gueltig: true,
    pflicht,
    skalen,
    befunde,
    nichtBewertet,
    ...(repariert ? { repariert: true } : {}),
  };
}

/**
 * The value of **one** judgment: weighted mandatory items (yes = 1, partly = ½, no = 0) over all
 * rated items. `prozent` is `null` if no item was ratable (everything `n/a` or invalid).
 */
export function wertEinesUrteils(u, p) {
  let punkte = 0;
  let moeglich = 0;
  let ja = 0;
  let gezaehlt = 0;
  let na = 0;
  let nichtBewertet = 0;
  for (const pt of p.pflicht) {
    const w = u.pflicht[pt.id]?.wert ?? null;
    if (w === null) {
      nichtBewertet++;
      continue;
    }
    if (w === 'n/a') {
      na++;
      continue;
    }
    punkte += pt.gewicht * PUNKT_WERT[w];
    moeglich += pt.gewicht;
    gezaehlt++;
    if (w === 'ja') ja++;
  }
  const skalen = p.skalen.map((s) => u.skalen[s.id]);
  const gesamt = p.pflicht.reduce((n, pt) => n + pt.gewicht, 0);
  return {
    punkte,
    moeglich,
    prozent: moeglich > 0 ? Math.round((1000 * punkte) / moeglich) / 10 : null,
    // What share of the weight was rated at all (ADR 0499 F5) — `n/a` drops out of the
    // denominator, and an almost empty page thereby reaches 97 %. The coverage (there 55 %) stands beside it.
    abdeckung: gesamt > 0 ? Math.round((1000 * moeglich) / gesamt) / 10 : null,
    ja,
    gezaehlt,
    na,
    nichtBewertet,
    // A sum over fewer scales is comparable with no other — then none.
    skalenSumme: skalen.every((w) => w !== null) ? skalen.reduce((a, b) => a + b, 0) : null,
  };
}

/**
 * An invalid judgment into one of three kinds: output limit, call failed, unreadable.
 *
 * “Ausgabegrenze” (output limit), not “abgeschnitten” (cut off) (ADR 0496): `abgeschnitten` is a **finding code** of the
 * checklist (content cut off in the image) — in the report both stood under the same word.
 */
export function grundArt(grund) {
  const g = String(grund ?? '');
  if (g.startsWith(AUSGABEGRENZE)) return 'ausgabegrenze';
  if (g.startsWith('Aufruf gescheitert')) return 'gescheitert';
  return 'unlesbar';
}

/** The reason of a run whose answer ended at the output limit (Anthropic `max_tokens`). */
export const AUSGABEGRENZE = 'Antwort an der Ausgabegrenze unvollständig';

export function median(werte) {
  const xs = werte.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const m = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
}

const spannweite = (werte) => {
  const xs = werte.filter((x) => typeof x === 'number');
  return xs.length ? Math.round(10 * (Math.max(...xs) - Math.min(...xs))) / 10 : null;
};

/** Median over the runs of an item: `n/a` if the majority of the valid runs say `n/a`. */
function punktMedian(werte) {
  const gueltig = werte.filter((w) => w !== null);
  if (gueltig.length === 0) return null;
  const na = gueltig.filter((w) => w === 'n/a').length;
  if (na * 2 > gueltig.length) return 'n/a';
  const m = median(gueltig.filter((w) => w !== 'n/a').map((w) => PUNKT_WERT[w]));
  return m === null ? 'n/a' : m;
}

/**
 * Three (or more) judgments about **one** image into one value: median per item, median of the sum, and the
 * spread — per scale and for the Sicht value. An invalid judgment does not count (it is not a run
 * with a result); the number of valid ones stands beside it.
 */
export function werteBildAus(urteile, p) {
  const gueltige = urteile.filter((u) => u.gueltig);
  const je = gueltige.map((u) => wertEinesUrteils(u, p));
  const punkte = Object.fromEntries(
    p.pflicht.map((pt) => {
      const werte = gueltige.map((u) => u.pflicht[pt.id]?.wert ?? null);
      return [pt.id, { median: punktMedian(werte), werte }];
    })
  );
  const skalen = Object.fromEntries(
    p.skalen.map((s) => {
      const werte = gueltige.map((u) => u.skalen[s.id]);
      return [s.id, { median: median(werte), spannweite: spannweite(werte), werte }];
    })
  );
  const spannweiten = Object.values(skalen)
    .map((s) => s.spannweite)
    .filter((x) => x !== null);
  // Finding if the majority of runs name it (V3: “in at least two of three runs”).
  const zaehlung = new Map();
  for (const u of gueltige) {
    for (const c of new Set(u.befunde.map((b) => b.code)))
      zaehlung.set(c, (zaehlung.get(c) ?? 0) + 1);
  }
  const befunde = [...zaehlung.entries()]
    .filter(([, n]) => n * 2 > gueltige.length)
    .map(([c]) => c)
    .sort();
  // Why a run has no judgment (ADR 0492) — “Ausgabegrenze” (output limit) is a reason of its own, not an “n. b. 0” (not rated, 0).
  const ungueltig = {};
  for (const u of urteile) {
    if (u.gueltig) continue;
    const art = grundArt(u.grund);
    ungueltig[art] = (ungueltig[art] ?? 0) + 1;
  }
  return {
    laeufe: urteile.length,
    gueltig: gueltige.length,
    ungueltig,
    sichtWert: {
      je: je.map((w) => w.prozent),
      median: median(je.map((w) => w.prozent)),
      spannweite: spannweite(je.map((w) => w.prozent)),
    },
    abdeckung: { je: je.map((w) => w.abdeckung), median: median(je.map((w) => w.abdeckung)) },
    pflichtPunkte: {
      je: je.map((w) => w.punkte),
      moeglich: je.map((w) => w.moeglich),
      median: median(je.map((w) => w.punkte)),
    },
    pflichtJa: { je: je.map((w) => w.ja), von: je.map((w) => w.gezaehlt) },
    skalenSumme: {
      je: je.map((w) => w.skalenSumme),
      median: median(je.map((w) => w.skalenSumme)),
      spannweite: spannweite(je.map((w) => w.skalenSumme)),
    },
    maxSpannweiteSkala: spannweiten.length ? Math.max(...spannweiten) : null,
    nichtBewertet: je.reduce((n, w) => n + w.nichtBewertet, 0),
    punkte,
    skalen,
    befunde,
  };
}

// ── Pair comparison (condition 2) ───────────────────────────────────────────────────────────────────

/** `A`, `B`, `gleich` — or `null` if the answer carries none of them. */
export function lesePaarUrteil(antwort) {
  // An answer incomplete at the output limit (ADR 0492) is none — even if its beginning already
  // names “besser” (better).
  if (antwort && typeof antwort === 'object' && 'ausgabegrenze' in antwort) {
    if (antwort.ausgabegrenze) return null;
    antwort = antwort.text;
  }
  const roh = jsonAus(antwort);
  const b = typeof roh?.besser === 'string' ? roh.besser.trim() : null;
  const kurz = typeof roh?.kurz === 'string' ? { kurz: roh.kurz.trim().slice(0, 300) } : {};
  if (b === 'A' || b === 'B') return { besser: b, ...kurz, gruende: gruendeAus(roh) };
  if (b && b.toLowerCase() === 'gleich')
    return { besser: 'gleich', ...kurz, gruende: gruendeAus(roh) };
  return null;
}

const gruendeAus = (roh) =>
  (Array.isArray(roh?.gruende) ? roh.gruende : []).map((g) => String(g).slice(0, 300)).slice(0, 8);

/**
 * Decides a pair comparison from two judgments with **swapped** order: in the first,
 * `erstes` stands as A, in the second as B. A judgment counts only if it withstands the swap —
 * the same image in both orders. Otherwise “unentschieden” (undecided): a model that always picks the first (or
 * second) image has not judged a page but a position.
 */
export function paarErgebnis(urteilErstesAlsA, urteilErstesAlsB) {
  const a = urteilErstesAlsA ? lesePaarUrteil(urteilErstesAlsA) : null;
  const b = urteilErstesAlsB ? lesePaarUrteil(urteilErstesAlsB) : null;
  // The short justification per order (one sentence, ADR 0492) — also with “nicht bewertet” (not rated) the readable one.
  const kurz = [a?.kurz ?? null, b?.kurz ?? null];
  const mitKurz = kurz.some((k) => k) ? { kurz } : {};
  if (!a || !b) {
    const ausgabegrenze = [urteilErstesAlsA, urteilErstesAlsB].filter(
      (u) => u && typeof u === 'object' && u.ausgabegrenze
    ).length;
    return {
      ergebnis: 'nicht bewertet',
      urteile: [a?.besser ?? null, b?.besser ?? null],
      ...mitKurz,
      ...(ausgabegrenze ? { ausgabegrenze } : {}),
    };
  }
  const sieger1 = a.besser === 'A' ? 'erstes' : a.besser === 'B' ? 'zweites' : 'gleich';
  const sieger2 = b.besser === 'B' ? 'erstes' : b.besser === 'A' ? 'zweites' : 'gleich';
  const ergebnis = sieger1 === sieger2 ? sieger1 : 'unentschieden';
  return {
    ergebnis,
    urteile: [a.besser, b.besser],
    ...mitKurz,
    gruende: [...a.gruende, ...b.gruende],
  };
}

// ── Metrics (port of `werkzeuge/app-optik/zaehlen.py`) ───────────────────────────────────────

const KERN = ['table', 'kpi', 'text', 'record-form'];

/** What counts as the header of a page — like `zaehlen.py` for `seiten_ohne_kopf`. */
const KOPF_ARTEN = ['text', 'markdown', 'page-header'];

/** Truth value as in Python: empty objects, lists and strings are false. */
function py(v) {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

/** Python's `round`: to the even number at exactly .5. */
function pyRound(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (Math.abs(d - 0.5) < 1e-12) return f % 2 === 0 ? f : f + 1;
  return Math.round(x);
}

/**
 * The surface metrics over one or more export bundles. Takes bundles with or without the
 * `{ data }` envelope.
 */
export function kennzahlen(buendelListe) {
  const typen = new Map();
  const zaehle = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
  const looks = new Map();
  const breiten = new Map();
  const k = new Map();
  const plus = (n, w = 1) => k.set(n, (k.get(n) ?? 0) + w);
  const jeApp = {};

  for (const huelle of buendelListe) {
    const d = huelle?.data?.application ? huelle.data : huelle;
    const app = d.application;
    const thema = app?.meta?.theme ?? {};
    jeApp[app.slug] = {
      seiten: d.pages.length,
      preset: thema.preset ?? null,
      neutral: thema.neutral ?? null,
      tabellenstil: py(thema.table),
    };
    for (const seite of d.pages) {
      plus('seiten');
      const elemente = seite.elements ?? [];
      const arten = elemente.map((e) => e.element_type);
      // Order as on the screen: in the bundle `elementId` is the index of the element.
      const plaetze = seite.layouts?.default?.items ?? [];
      let sicht = [...plaetze]
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .filter((i) => i.elementId < arten.length)
        .map((i) => arten[i.elementId]);
      if (sicht.length === 0) sicht = arten;
      for (const t of arten) zaehle(typen, t);
      plus('elemente', elemente.length);
      if (sicht.length === 0 || !KOPF_ARTEN.includes(sicht[0])) {
        plus('seiten_ohne_kopf');
      }
      if (arten.length === 1) plus('seiten_ein_element');
      if (sicht.length && sicht[0] === 'text' && sicht.includes('kpi')) plus('seiten_rezept');
      // Beyond `zaehlen.py` (ADR 0487): the recipe with **every** header. `seiten_rezept` counts only
      // the text header; if the assistant builds the same page with the page header it would drop out there,
      // and “seiten_rezept sinkt” (seiten_rezept decreases) would be a deception. For the five demo bundles both are the same.
      if (sicht.length && KOPF_ARTEN.includes(sicht[0]) && sicht.includes('kpi')) {
        plus('seiten_rezept_jeder_kopf');
      }
      if (!py(seite.meta?.icon)) plus('seiten_ohne_icon');
      for (const e of elemente) {
        const cfg = py(e.config) ? e.config : {};
        if (e.element_type === 'kpi') {
          plus('kpi');
          // `url` has been the tile's click target since ADR 0484; `zaehlen.py` knows only `href`/`link`
          // (in the five demo bundles no tile carries one of the three fields).
          const ziel = py(cfg.url) || py(cfg.href) || py(cfg.link);
          if (py(cfg.icon) || ziel) plus('kpi_mit_icon_oder_ziel');
          if (!ziel) plus('kpi_ohne_ziel');
        }
        if (e.element_type !== 'table') continue;
        plus('tabellen');
        const opt = py(cfg.options) ? cfg.options : {};
        zaehle(looks, 'look' in opt ? String(opt.look) : '(nicht gesetzt)');
        zaehle(breiten, 'layoutMode' in opt ? String(opt.layoutMode) : '(nicht gesetzt)');
        if (!py(opt.emptyText)) plus('tabellen_ohne_leertext');
        let plakette = false;
        let sichtbar = 0;
        for (const spalte of py(cfg.columns) ? cfg.columns : []) {
          if (spalte.visible === false) continue;
          sichtbar++;
          plus('spalten');
          let f = py(spalte.formatter) ? spalte.formatter : spalte.format;
          if (f && typeof f === 'object' && !Array.isArray(f)) f = f.type;
          if (!py(f)) plus('spalten_ohne_format');
          if (f === 'badge') plakette = true;
          if (py(spalte.filter)) plus('spalten_mit_filter');
        }
        if (plakette) plus('tabellen_mit_plakette');
        if (sichtbar > 8) plus('tabellen_ueber_8_spalten');
      }
    }
  }
  const z = (n) => k.get(n) ?? 0;
  const kern = KERN.reduce((s, t) => s + (typen.get(t) ?? 0), 0);
  // `Counter.most_common`: descending, on a tie in the order of first occurrence.
  const typenSortiert = [...typen.entries()].sort((a, b) => b[1] - a[1]);
  return {
    apps: jeApp,
    seiten: z('seiten'),
    elemente: z('elemente'),
    elementtypen_benutzt: typen.size,
    anteil_kern_prozent: pyRound((100 * kern) / Math.max(1, z('elemente'))),
    seiten_rezept: z('seiten_rezept'),
    seiten_rezept_jeder_kopf: z('seiten_rezept_jeder_kopf'),
    seiten_ohne_kopf: z('seiten_ohne_kopf'),
    seiten_ein_element: z('seiten_ein_element'),
    seiten_ohne_icon: z('seiten_ohne_icon'),
    tabellen: z('tabellen'),
    sichtbare_spalten: z('spalten'),
    spalten_ohne_format: z('spalten_ohne_format'),
    spalten_ohne_format_prozent: pyRound(
      (100 * z('spalten_ohne_format')) / Math.max(1, z('spalten'))
    ),
    spalten_mit_filter: z('spalten_mit_filter'),
    tabellen_mit_plakette: z('tabellen_mit_plakette'),
    tabellen_ohne_leertext: z('tabellen_ohne_leertext'),
    tabellen_ueber_8_spalten: z('tabellen_ueber_8_spalten'),
    tabellen_optik: Object.fromEntries(looks),
    tabellen_breite: Object.fromEntries(breiten),
    kpi: z('kpi'),
    kpi_mit_icon_oder_ziel: z('kpi_mit_icon_oder_ziel'),
    kpi_ohne_ziel: z('kpi_ohne_ziel'),
    typen: Object.fromEntries(typenSortiert),
  };
}

// ── Linter and geometry ────────────────────────────────────────────────────────────────────────

/**
 * Findings of the design linter (`collectDesignProblems`, `@morfira/builder-shared`) over all pages
 * of a bundle — the same rule as problems panel, self-repair and `check_app`. The function
 * is passed in: the core stays without a package import (it runs as `.mjs` next to the test bench).
 */
export function linterZahl(huelle, collectDesignProblems) {
  const d = huelle?.data?.application ? huelle.data : huelle;
  const appearance = d.application?.meta?.theme ?? undefined;
  const jeSeite = {};
  const nachStufe = {};
  const nachRegel = {};
  let gesamt = 0;
  for (const seite of d.pages) {
    // In the bundle `elementId` is the index — the linter only needs element and position to match.
    const elemente = (seite.elements ?? []).map((e, i) => ({
      id: i,
      type: e.element_type,
      ref: e.ref_name ?? null,
      config: e.config ?? {},
    }));
    // Like `check_app` (ADR 0486/0492): with the app's look generation and the page header — from
    // generation 2 the shell sets the platform's title above a page without a header. Until ADR 0492 the
    // linter ran here without both and reported e.g. 4× `designNoHeader` where `check_app` reports 0. The
    // theme goes in only so that the generation follows from it (the same function `optikGeneration`);
    // the contrast rule applies app-wide and runs once below — here it is filtered out.
    const probleme = collectDesignProblems(elemente, seite.layouts ?? {}, appearance, {
      seitenMeta: seite.meta ?? {},
    });
    const seitig = probleme.filter((pr) => !String(pr.id).startsWith('design-contrast:'));
    jeSeite[seite.slug] = seitig.length;
    gesamt += seitig.length;
    for (const pr of seitig) {
      nachStufe[pr.severity] = (nachStufe[pr.severity] ?? 0) + 1;
      const regel = String(pr.messageKey ?? pr.id).replace(/^problems\./, '');
      nachRegel[regel] = (nachRegel[regel] ?? 0) + 1;
    }
  }
  const kontrast = collectDesignProblems([], {}, appearance).length;
  return { gesamt, kontrast, jeSeite, nachStufe, nachRegel };
}

/**
 * The Blick's geometry as a **separate partial value** (condition 3: the model does not see empty space).
 * Input is the findings per image (`bewerteBlick` from `blick-befunde.ts`); counted per kind, and
 * how many images are entirely without findings. `nicht_fertig` is not a finding of the page but one of the
 * measurement — it stands separately so that a slow page does not count as ugly.
 */
export const GEOMETRIE_ARTEN = [
  'leerflaeche',
  'doppeltes_scrollen',
  'innen_verdeckt',
  'angeschnitten',
];

export function geometrieTeilwert(bilder) {
  const jeArt = {};
  let ohneBefund = 0;
  let gemessen = 0;
  let nichtFertig = 0;
  for (const b of bilder) {
    const befunde = b.geometrie?.befunde;
    if (!Array.isArray(befunde)) continue;
    gemessen++;
    if (befunde.some((x) => x.art === 'nicht_fertig')) nichtFertig++;
    const echte = befunde.filter((x) => x.art !== 'nicht_fertig');
    if (echte.length === 0) ohneBefund++;
    for (const x of echte) jeArt[x.art] = (jeArt[x.art] ?? 0) + 1;
  }
  const kern = GEOMETRIE_ARTEN.reduce((n, a) => n + (jeArt[a] ?? 0), 0);
  return {
    gemessen,
    ohneBefund,
    nichtFertig,
    kern,
    gesamt: Object.values(jeArt).reduce((a, b) => a + b, 0),
    jeArt,
  };
}

// ── Judge (the seam) ─────────────────────────────────────────────────────────────────────────

/**
 * The stand-in measures nothing: every item `n/a`, every scale 3, in the pair comparison “gleich” (equal). It
 * keeps the dry run going where no recording fits — and its result appears in the report
 * as “Stellvertreter, keine Messung” (stand-in, no measurement).
 */
export function stellvertreterUrteiler() {
  return {
    art: 'stellvertreter',
    sendetBilder: false,
    async einzel({ pruefliste }) {
      const antwort = {
        ...(pruefliste.version >= 2 ? { pruefliste: pruefliste.version } : {}),
        pflicht: Object.fromEntries(
          pruefliste.pflicht.map((pt) => [
            pt.id,
            { wert: 'n/a', beleg: 'Stellvertreter — kein Modell' },
          ])
        ),
        skalen: Object.fromEntries(
          pruefliste.skalen.map((s) => [s.id, { wert: 3, beleg: 'Stellvertreter' }])
        ),
        befunde: [],
      };
      return { text: JSON.stringify(antwort), quelle: 'stellvertreter' };
    },
    async paar() {
      return {
        text: '{"besser":"gleich","gruende":["Stellvertreter — kein Modell"]}',
        quelle: 'stellvertreter',
      };
    },
  };
}

/**
 * Recorded answers (spike V3 or an earlier run): per image key `app/seite@ansicht`
 * the answers of the runs in order. If a recording is missing — or belongs to another
 * version of the checklist —, the fallback answers (stand-in).
 */
export function aufgezeichneterUrteiler(aufzeichnung, rueckfall = stellvertreterUrteiler()) {
  return {
    art: 'aufgezeichnet',
    sendetBilder: false,
    async einzel(auftrag) {
      const liste = aufzeichnung.get(auftrag.schluessel);
      const treffer =
        liste && liste.version === auftrag.pruefliste.version
          ? liste.antworten[auftrag.lauf - 1]
          : null;
      if (treffer) return { text: JSON.stringify(treffer), quelle: 'aufgezeichnet' };
      return rueckfall.einzel(auftrag);
    },
    async paar(auftrag) {
      return rueckfall.paar(auftrag);
    },
  };
}

/**
 * Reads a recording in the format of spike V3 (`zuordnung.json` + `ergebnis-<gruppe>-<lauf>.json`,
 * per file the judgments of a group of images) into a map `schlüssel → {version, antworten}`.
 * Images with `rolle` (before/after pairs from V1) do not count as the current state of a page.
 */
export function leseAufzeichnung(ordner) {
  const karte = new Map();
  const zuordnungPfad = join(ordner, 'zuordnung.json');
  if (!existsSync(zuordnungPfad)) return karte;
  const z = JSON.parse(readFileSync(zuordnungPfad, 'utf8'));
  const jeBild = new Map();
  const dateien = readdirSync(ordner)
    .filter((f) => /^ergebnis-[a-z0-9]+-\d+\.json$/.test(f))
    .sort((a, b) => Number(/-(\d+)\.json$/.exec(a)[1]) - Number(/-(\d+)\.json$/.exec(b)[1]));
  for (const datei of dateien) {
    const lauf = Number(/-(\d+)\.json$/.exec(datei)[1]);
    for (const urteil of JSON.parse(readFileSync(join(ordner, datei), 'utf8'))) {
      const liste = jeBild.get(urteil.bild) ?? [];
      liste[lauf - 1] = urteil;
      jeBild.set(urteil.bild, liste);
    }
  }
  for (const [bild, info] of Object.entries(z.bilder ?? {})) {
    if (info.rolle) continue;
    const schluessel = `${info.app}/${info.seite}@${info.ansicht}`;
    if (karte.has(schluessel)) continue;
    karte.set(schluessel, { version: z.pruefliste, antworten: jeBild.get(bild) ?? [], bild });
  }
  return karte;
}

/** The judgments of a recording per image file — for tests and the comparison with spike §5a. */
export function urteileJeBild(ordner) {
  const jeBild = new Map();
  for (const datei of readdirSync(ordner).filter((f) => /^ergebnis-[a-z0-9]+-\d+\.json$/.test(f))) {
    const lauf = Number(/-(\d+)\.json$/.exec(datei)[1]);
    for (const urteil of JSON.parse(readFileSync(join(ordner, datei), 'utf8'))) {
      const liste = jeBild.get(urteil.bild) ?? [];
      liste[lauf - 1] = urteil;
      jeBild.set(urteil.bild, liste);
    }
  }
  return jeBild;
}

/**
 * The server's judge: `POST /api/admin/pruefstand/sicht-urteil` — via the LLM facade, so
 * with quota, approval, PII protection and usage row (`ai_usage`, kind `sicht`), like every
 * model call of the platform. The test bench holds **no** AI key.
 */
export function serverUrteiler(api, { modell, appId, warte = schlafe, versuche = 6 } = {}) {
  const schicke = async (bilder, anweisung) => {
    const koerper = JSON.stringify({
      bilder: bilder.map((b) => ({ mediaType: b.mediaType, base64: b.bytes.toString('base64') })),
      anweisung,
      ...(modell ? { model: modell } : {}),
      ...(appId ? { appId } : {}),
    });
    for (let versuch = 1; ; versuch++) {
      try {
        const r = await api('/api/admin/pruefstand/sicht-urteil', {
          method: 'POST',
          body: koerper,
        });
        return {
          text: r.text,
          quelle: 'modell',
          modell: r.modell,
          verbindung: r.verbindung,
          usage: r.usage,
          kosten: r.kosten,
          ausgabegrenze: r.ausgabegrenze === true,
        };
      } catch (err) {
        // 429 (throttle `aiLimiter`, 20/min): wait as long as the server says, then once more.
        // Before, every throttled request fizzled out as “Aufruf gescheitert” (call failed) (64× in one series).
        if (err?.status === 429 && versuch < versuche) {
          await warte(wartezeitMs(err.retryAfter, versuch));
          continue;
        }
        // Every other 4xx is no coincidence but hits every further image the same way (403 without
        // approval, 422 image rule, 400): abort loudly instead of silently reporting “0 calls”.
        if (err?.status >= 400 && err?.status < 500) {
          throw Object.assign(new Error(String(err.message ?? err)), {
            status: err.status,
            abbruch: true,
          });
        }
        throw err;
      }
    }
  };
  return {
    art: 'modell',
    sendetBilder: true,
    async einzel({ bild, anweisung }) {
      return schicke([bild], anweisung);
    },
    async paar({ bilder, anweisung }) {
      return schicke(bilder, anweisung);
    },
  };
}

/**
 * A judge with a **journal** (ADR 0499, F3): every answer of the model is recorded immediately
 * (`schreibe`, one line per answer), and an already recorded one comes from the journal when resuming an
 * aborted run — without a new call. Until then `--sicht-nur` wrote only after
 * the last app; an abort lost all paid judgments (M1: 0.71 USD).
 *
 * An entry applies only to the same place (image, run, retry), the same version of the checklist
 * and the same model choice (`--sicht-modell`) — otherwise it is asked again. Whether the page looks different since
 * then, the journal does not know: resuming applies to the same state.
 */
export function journalUrteiler(urteiler, { eintraege = [], schreibe, modellWahl = null }) {
  const stelle = (a) =>
    `${a.schluessel}#${a.lauf}${a.wiederholung ? `+${a.wiederholung}` : ''}@v${a.pruefliste.version}`;
  const karte = new Map();
  for (const e of eintraege) if ((e.modellWahl ?? null) === modellWahl) karte.set(e.stelle, e);
  return {
    art: urteiler.art,
    sendetBilder: urteiler.sendetBilder,
    vorhanden: karte.size,
    async einzel(auftrag) {
      const e = karte.get(stelle(auftrag));
      if (e) {
        return {
          text: e.text,
          quelle: 'journal',
          ...(e.modell ? { modell: e.modell } : {}),
          ...(e.usage ? { usage: e.usage } : {}),
          ...(e.kosten ? { kosten: e.kosten } : {}),
          // `abgeschnitten` was the field's name until ADR 0496 — older journals remain readable.
          ausgabegrenze: e.ausgabegrenze === true || e.abgeschnitten === true,
        };
      }
      const a = await urteiler.einzel(auftrag);
      if (a.quelle === 'modell') {
        const eintrag = {
          stelle: stelle(auftrag),
          modellWahl,
          text: a.text,
          modell: a.modell ?? null,
          ausgabegrenze: a.ausgabegrenze === true,
          usage: a.usage ?? null,
          kosten: a.kosten ?? null,
          zeit: new Date().toISOString(),
        };
        karte.set(eintrag.stelle, eintrag);
        schreibe(eintrag);
      }
      return a;
    },
    paar: (auftrag) => urteiler.paar(auftrag),
  };
}

/**
 * Reads a journal (JSON lines). A half-written last line — the process died while
 * writing — is skipped and counted, not silently swallowed.
 */
export function leseJournal(text) {
  const eintraege = [];
  let kaputt = 0;
  for (const zeile of String(text ?? '').split('\n')) {
    if (!zeile.trim()) continue;
    try {
      const e = JSON.parse(zeile);
      if (e && typeof e.stelle === 'string' && typeof e.text === 'string') eintraege.push(e);
      else kaputt++;
    } catch {
      kaputt++;
    }
  }
  return { eintraege, kaputt };
}

/** Wait time after a 429: `Retry-After` (seconds) of the server, otherwise growing; at most 2 min. */
export function wartezeitMs(retryAfter, versuch = 1) {
  const s =
    retryAfter === null || retryAfter === undefined || retryAfter === '' ? NaN : Number(retryAfter);
  const sekunden = Number.isFinite(s) && s >= 0 ? s + 1 : 15 * versuch;
  return Math.min(sekunden, 120) * 1000;
}

const schlafe = (ms) => new Promise((r) => setTimeout(r, ms));

// ── The channel ───────────────────────────────────────────────────────────────────────────────────

/** The pages of a bundle that are photographed: in bundle order, up to the cap. */
export function seitenZumFotografieren(huelle, deckel = DECKEL_VORGABE) {
  const d = huelle?.data?.application ? huelle.data : huelle;
  const alle = d.pages.filter((s) => s.is_active !== false).map((s) => s.slug);
  return { seiten: alle.slice(0, deckel), ausgelassen: alle.slice(deckel) };
}

/**
 * One pass of the Sicht channel over **one** app. Everything external comes in: the bundle, the
 * photographer (browser), the judge, the protection query and the linter rule. If the channel is off,
 * nothing happens — no photo, no call.
 *
 * The protection query (`status`) applies only to a judge that sends images out: if the
 * connection's PII protection is on, **no** judgment is requested, and the report says why (E4).
 */
export async function sichtKanal(opt) {
  if (!opt?.an) return { an: false };
  const begonnen = Date.now();
  const p = opt.pruefliste;
  const laeufe = opt.laeufe ?? LAEUFE_VORGABE;
  const ansichten = opt.ansichten ?? ['desktop', 'tablet'];
  const buendel = await opt.holeBuendel();
  const d = buendel?.data?.application ? buendel.data : buendel;
  const appSlug = d.application.slug;
  const { seiten, ausgelassen } = seitenZumFotografieren(d, opt.deckel ?? DECKEL_VORGABE);

  const ergebnis = {
    an: true,
    app: opt.appName ?? appSlug,
    appSlug,
    pruefliste: p.version,
    urteiler: opt.urteiler.art,
    laeufe,
    ansichten,
    ausgelassen,
    kennzahlen: kennzahlen([d]),
    linter: opt.collectDesignProblems ? linterZahl(d, opt.collectDesignProblems) : null,
    bilder: [],
    aufrufe: 0,
    tokens: { ein: 0, aus: 0, cacheGelesen: 0, cacheGeschrieben: 0 },
    kosten: {},
    modelle: [],
    urteileAusgesetzt: null,
    urteileAbgebrochen: null,
    /** Unreadable answers (ADR 0499 F2): how many, how many remained after a retry, and
     *  how many were readable only with masked quotes. */
    unlesbar: { erst: 0, bleibt: 0, zitateGelesen: 0 },
  };

  for (const seite of seiten) {
    for (const ansicht of ansichten) {
      const foto = await opt.fotograf({ appSlug, seite, ansicht });
      ergebnis.bilder.push({ seite, ansicht, ...foto, urteile: [], quellen: [] });
    }
  }
  ergebnis.geometrie = geometrieTeilwert(ergebnis.bilder);

  if (opt.urteiler.sendetBilder) {
    const status = await opt.status();
    ergebnis.status = status;
    if (!status?.bilderErlaubt) {
      ergebnis.urteileAusgesetzt = status?.grund ?? 'Schutzabfrage ohne Antwort';
    }
  }
  if (!ergebnis.urteileAusgesetzt) {
    const anweisung = anweisungAus(p);
    const modelle = new Set();
    for (const bild of ergebnis.bilder) {
      if (!bild.bytes || ergebnis.urteileAbgebrochen) continue;
      const roh = [];
      for (let lauf = 1; lauf <= laeufe; lauf++) {
        try {
          const frage = async (wiederholung) => {
            const a = await opt.urteiler.einzel({
              schluessel: `${appSlug}/${bild.seite}@${bild.ansicht}`,
              bild: { bytes: bild.bytes, mediaType: bild.mediaType },
              anweisung,
              pruefliste: p,
              lauf,
              ...(wiederholung ? { wiederholung } : {}),
            });
            if (a.quelle === 'modell') ergebnis.aufrufe++;
            zaehleVerbrauch(ergebnis, a);
            if (a.modell) modelle.add(a.modell);
            return a;
          };
          let a = await frage(0);
          let u = a.ausgabegrenze ? null : leseUrteil(a.text, p);
          // Unreadable (no JSON, wrong shape) is often a coincidence of the one answer — ask
          // again once, and both appear in the report (ADR 0499 F2). Only with a real judge: a
          // recording or the stand-in would answer the same again.
          if (u && !u.gueltig && WIEDERHOLBARE_QUELLEN.has(a.quelle)) {
            ergebnis.unlesbar.erst++;
            bild.wiederholt = (bild.wiederholt ?? 0) + 1;
            try {
              a = await frage(1);
            } catch (err) {
              ergebnis.unlesbar.bleibt++;
              throw err;
            }
            u = a.ausgabegrenze ? null : leseUrteil(a.text, p);
            if (!u?.gueltig) ergebnis.unlesbar.bleibt++;
            if (u && !u.gueltig) u = { ...u, grund: `${u.grund} (auch nach einer Wiederholung)` };
          }
          if (!u) {
            // Truncated JSON is no judgment — and the report says why (ADR 0492).
            bild.quellen.push('ausgabegrenze');
            roh.push({ ...leseUrteil(null, p), grund: AUSGABEGRENZE });
            continue;
          }
          if (u.repariert) ergebnis.unlesbar.zitateGelesen++;
          bild.quellen.push(a.quelle);
          roh.push(u);
        } catch (err) {
          if (err?.abbruch) {
            // An error that would hit every further image the same way: no further call (ADR 0492).
            ergebnis.urteileAbgebrochen = String(err.message ?? err).slice(0, 400);
            break;
          }
          bild.quellen.push('fehler');
          roh.push({
            ...leseUrteil(null, p),
            grund: `Aufruf gescheitert: ${String(err.message ?? err).slice(0, 200)}`,
          });
        }
      }
      if (roh.length === 0) continue;
      bild.urteile = roh.map((u) => ({
        gueltig: u.gueltig,
        ...(u.grund ? { grund: u.grund } : {}),
        pflicht: u.pflicht,
        skalen: u.skalen,
        befunde: u.befunde,
      }));
      // Stand-in answers only: read (the path is checked), but no value — otherwise their
      // invented mediocrity would appear in the report and in the app's mean beside real judgments.
      if (bild.quellen.length && bild.quellen.every((q) => q === 'stellvertreter')) {
        bild.stellvertreter = true;
        bild.auswertung = null;
      } else {
        bild.auswertung = werteBildAus(roh, p);
      }
    }
    ergebnis.modelle = [...modelle];
  }
  for (const b of ergebnis.bilder) delete b.bytes;
  ergebnis.zusammenfassung = fasseZusammen(ergebnis);
  ergebnis.dauerMs = Date.now() - begonnen;
  return ergebnis;
}

/** Sources where a second question can bring a different answer (ADR 0499 F2). */
const WIEDERHOLBARE_QUELLEN = new Set(['modell', 'journal']);

function zaehleVerbrauch(ergebnis, a) {
  ergebnis.tokens.ein += a.usage?.inputTokens ?? 0;
  ergebnis.tokens.aus += a.usage?.outputTokens ?? 0;
  // Included in `ein`, but priced differently (ADR 0492): separate, so that the cap can weight them.
  ergebnis.tokens.cacheGelesen += a.usage?.cachedInputTokens ?? 0;
  ergebnis.tokens.cacheGeschrieben += a.usage?.cacheWriteTokens ?? 0;
  if (a.kosten?.cost != null && a.kosten.currency) {
    ergebnis.kosten[a.kosten.currency] = (ergebnis.kosten[a.kosten.currency] ?? 0) + a.kosten.cost;
  }
}

/** The app in numbers: Sicht value per view (mean of the image medians) and the spread. */
export function fasseZusammen(ergebnis) {
  const jeAnsicht = {};
  for (const ansicht of ergebnis.ansichten) {
    const bilder = ergebnis.bilder.filter((b) => b.ansicht === ansicht && b.auswertung);
    const werte = bilder.map((b) => b.auswertung.sichtWert.median).filter((x) => x !== null);
    const skalen = bilder.map((b) => b.auswertung.skalenSumme.median).filter((x) => x !== null);
    const abdeckung = bilder
      .map((b) => b.auswertung.abdeckung?.median ?? null)
      .filter((x) => x !== null);
    const mittel = (xs) =>
      xs.length ? Math.round((10 * xs.reduce((a, b) => a + b, 0)) / xs.length) / 10 : null;
    jeAnsicht[ansicht] = {
      bilder: bilder.length,
      bewertet: werte.length,
      // A photo that did not come into being (ADR 0499 F4) has no judgment — it counts visibly, not silently.
      ohneFoto: ergebnis.bilder.filter((b) => b.ansicht === ansicht && b.fehler).length,
      sichtWert: mittel(werte),
      abdeckung: mittel(abdeckung),
      skalenSumme: skalen.length
        ? Math.round((10 * skalen.reduce((a, b) => a + b, 0)) / skalen.length) / 10
        : null,
      maxSpannweiteSichtWert: maxOf(bilder.map((b) => b.auswertung.sichtWert.spannweite)),
      maxSpannweiteSkala: maxOf(bilder.map((b) => b.auswertung.maxSpannweiteSkala)),
    };
  }
  const quellen = {};
  for (const b of ergebnis.bilder) for (const q of b.quellen) quellen[q] = (quellen[q] ?? 0) + 1;
  return {
    jeAnsicht,
    quellen,
    fotos: ergebnis.bilder.filter((b) => b.datei).length,
    fotoFehler: ergebnis.bilder.filter((b) => b.fehler).map((b) => `${b.seite}@${b.ansicht}`),
    ausgabegrenze: quellen.ausgabegrenze ?? 0,
    unlesbar: ergebnis.unlesbar ?? { erst: 0, bleibt: 0, zitateGelesen: 0 },
  };
}

const maxOf = (xs) => {
  const ys = xs.filter((x) => typeof x === 'number');
  return ys.length ? Math.max(...ys) : null;
};

// ── Report ─────────────────────────────────────────────────────────────────────────────────────

const zahl = (x, nach = 1) =>
  x === null || x === undefined
    ? '—'
    : Number(x).toLocaleString('de-DE', { maximumFractionDigits: nach });

/** The “Sicht” section in the report — **beside** the function points, never computed into them. */
export function sichtAbschnitt(s, ebene = '##') {
  if (!s?.an) return [];
  const z = [];
  z.push('', `${ebene} Sicht — ${s.app} (Prüfliste v${s.pruefliste})`, '');
  const quellen = Object.entries(s.zusammenfassung.quellen)
    .map(([q, n]) => `${q} ${n}`)
    .join(' · ');
  const ausJournal = s.zusammenfassung.quellen.journal ?? 0;
  z.push(
    `Urteiler **${s.urteiler}**${s.modelle.length ? ` (${s.modelle.join(', ')})` : ''} · ${s.laeufe} Läufe je Bild, Median · ` +
      `${s.zusammenfassung.fotos} Fotos · ${s.aufrufe} Modellaufrufe` +
      (ausJournal
        ? ` + ${ausJournal} Urteil(e) aus dem Journal des abgebrochenen Laufs (ohne neuen Aufruf; Tokens und Kosten enthalten)`
        : '') +
      ` · Tokens ${zahl(s.tokens.ein, 0)} ein / ${zahl(s.tokens.aus, 0)} aus · ` +
      `Kosten ${
        Object.entries(s.kosten)
          .map(([w, k]) => `${zahl(k, 4)} ${w}`)
          .join(' + ') || '—'
      } · ${zahl(s.dauerMs / 1000, 0)} s`,
    ''
  );
  if (quellen)
    z.push(
      `Antworten: ${quellen}${s.zusammenfassung.quellen.stellvertreter ? ' — **Stellvertreter-Antworten messen nichts**' : ''}`,
      ''
    );
  if (s.urteileAusgesetzt) z.push(`> **Bild-Urteile ausgesetzt:** ${s.urteileAusgesetzt}`, '');
  if (s.urteileAbgebrochen)
    z.push(
      `> ⚠️ **Bild-Urteile abgebrochen** (der Fehler träfe jedes weitere Bild): ${s.urteileAbgebrochen}`,
      ''
    );
  if (s.zusammenfassung.ausgabegrenze)
    z.push(
      `> ⚠️ **${s.zusammenfassung.ausgabegrenze} Antwort(en) an der Ausgabegrenze unvollständig** — diese Läufe zählen nicht (weder 0 noch voll).`,
      ''
    );
  if (s.ausgelassen.length)
    z.push(
      `Deckel: ${s.ausgelassen.length} Seite(n) nicht fotografiert (${s.ausgelassen.join(', ')}).`,
      ''
    );
  const fotoFehler = s.zusammenfassung.fotoFehler ?? [];
  if (fotoFehler.length)
    z.push(
      `> ⚠️ **${fotoFehler.length} Foto(s) nicht entstanden** (auch nach einer Wiederholung) — ohne Urteil: ${fotoFehler.join(', ')}.`,
      ''
    );
  const ul = s.zusammenfassung.unlesbar;
  if (ul?.erst)
    z.push(
      `> ⚠️ **${ul.erst} Antwort(en) unlesbar**, je einmal neu gefragt: ${ul.erst - ul.bleibt} danach gelesen, ` +
        `**${ul.bleibt} ohne Urteil** (zählen weder 0 noch voll).`,
      ''
    );
  if (ul?.zitateGelesen)
    z.push(
      `${ul.zitateGelesen} Antwort(en) zitierten gerade Anführungszeichen wörtlich — gelesen nach Maskieren genau dieser Zeichen.`,
      ''
    );

  z.push(
    '| Ansicht | Sicht-Wert (Mittel der Mediane) | Abdeckung | Skalen-Summe | größte Spannweite Sicht-Wert / Skala | bewertet |',
    '|---|---|---|---|---|---|'
  );
  for (const [a, w] of Object.entries(s.zusammenfassung.jeAnsicht)) {
    z.push(
      `| ${a} | ${w.sichtWert === null ? '—' : `${zahl(w.sichtWert)} %`} | ${w.abdeckung == null ? '—' : `${zahl(w.abdeckung)} %`} | ${zahl(w.skalenSumme)} | ${zahl(w.maxSpannweiteSichtWert)} / ${zahl(w.maxSpannweiteSkala)} | ${w.bewertet}/${w.bilder}${w.ohneFoto ? ` · **${w.ohneFoto} ohne Foto**` : ''} |`
    );
  }
  const k = s.kennzahlen;
  z.push(
    '',
    `**Kennzahlen** (Logik von \`zaehlen.py\`): ${k.seiten} Seiten · ${k.seiten_ohne_kopf} ohne Kopf · ${k.seiten_ohne_icon} ohne Icon · ` +
      `${k.tabellen} Tabellen · ${k.spalten_ohne_format} von ${k.sichtbare_spalten} Spalten ohne Format · ${k.tabellen_ohne_leertext} Tabellen ohne Leertext · ` +
      `KPI ${k.kpi_mit_icon_oder_ziel}/${k.kpi} mit Icon oder Ziel · ${k.kpi_ohne_ziel} ohne Ziel · ` +
      `Rezept-Seiten ${k.seiten_rezept} (Text-Kopf) / ${k.seiten_rezept_jeder_kopf} (jeder Kopf) · ${k.elementtypen_benutzt} Elementtypen`
  );
  if (s.linter) {
    z.push(
      `**Linter** (Design, \`collectDesignProblems\`): ${s.linter.gesamt} Befunde` +
        (Object.keys(s.linter.nachRegel).length
          ? ` — ${Object.entries(s.linter.nachRegel)
              .map(([r, n]) => `${r} ${n}`)
              .join(', ')}`
          : '') +
        (s.linter.kontrast ? ` · Kontrast app-weit ${s.linter.kontrast}` : '')
    );
  }
  const g = s.geometrie;
  z.push(
    `**Geometrie** (Blick, Teilwert): ${g.kern} Befunde der Kernarten in ${g.gemessen} Bildern, ${g.ohneBefund} ohne jeden Befund` +
      (Object.keys(g.jeArt).length
        ? ` — ${Object.entries(g.jeArt)
            .map(([a, n]) => `${a} ${n}`)
            .join(', ')}`
        : '') +
      (g.nichtFertig ? ` · ${g.nichtFertig} nicht fertig geladen` : ''),
    ''
  );
  z.push(
    '| Seite | Ansicht | KB | Geometrie | Sicht-Wert je Lauf → Median | Abdeckung | Skalen je Lauf → Median | n. b. (Punkte · Läufe ohne Urteil) | Befunde (Mehrheit) |',
    '|---|---|---|---|---|---|---|---|---|'
  );
  for (const b of s.bilder) {
    const a = b.auswertung;
    const geo = b.fehler
      ? `Fehler: ${b.fehler}`
      : (b.geometrie?.befunde ?? []).map((x) => x.art).join(', ') || '—';
    if (b.stellvertreter) {
      z.push(
        `| ${b.seite} | ${b.ansicht} | ${b.kb ?? '—'} | ${geo} | _Stellvertreter_ | — | _Stellvertreter_ | — | — |`
      );
      continue;
    }
    z.push(
      `| ${b.seite} | ${b.ansicht} | ${b.kb ?? '—'} | ${geo} | ${a ? `${a.sichtWert.je.map((x) => zahl(x)).join(' · ')} → **${zahl(a.sichtWert.median)}**` : '—'} | ` +
        `${a?.abdeckung?.median == null ? '—' : `${zahl(a.abdeckung.median)} %`} | ` +
        `${a ? `${a.skalenSumme.je.map((x) => zahl(x)).join(' · ')} → ${zahl(a.skalenSumme.median)}` : '—'} | ${nichtBewertetZelle(a)} | ${a?.befunde.join(', ') || '—'} |`
    );
  }
  z.push(
    '',
    '_Ein Sicht-Wert ist nur innerhalb derselben Prüfliste-Version und desselben Modells vergleichbar. Er geht nicht in „bestanden“ ein. ' +
      '**Abdeckung** = Anteil des Gewichts der Pflichtpunkte, der bewertet wurde (`n/a` fällt aus dem Nenner) — ein hoher Sicht-Wert bei niedriger Abdeckung beruht auf wenigen Punkten._'
  );
  return z;
}

/**
 * “Nicht bewertet” (not rated) in a cell: the items without a valid value in the valid runs, and the runs
 * without a judgment with reason. Until ADR 0492 only the first number was here — three incomplete runs
 * read as “n. b. 0” (not rated, 0).
 */
export function nichtBewertetZelle(a) {
  if (!a) return '—';
  const ohne = a.laeufe - a.gueltig;
  if (ohne === 0) return String(a.nichtBewertet);
  const gruende = Object.entries(a.ungueltig ?? {})
    .map(([g, n]) => `${g} ${n}`)
    .join(', ');
  return `${a.nichtBewertet} · **${ohne}/${a.laeufe} ohne Urteil** (${gruende})`;
}

/** The section for pair comparisons. */
export function paarAbschnitt(paare) {
  if (!paare?.length) return [];
  const z = [
    '',
    '## Paarvergleich (vertauschte Reihenfolge als Gegenprobe)',
    '',
    '| Bild | Urteil (erstes als A / als B) | Ergebnis | Kurz (je Reihenfolge) |',
    '|---|---|---|---|',
  ];
  const zelle = (t) => String(t).replace(/\|/g, '/').replace(/\s+/g, ' ');
  for (const p of paare) {
    const kurz = (p.kurz ?? []).filter(Boolean).map(zelle).join(' / ');
    const grund = p.ausgabegrenze ? ` (${p.ausgabegrenze}× an der Ausgabegrenze)` : '';
    z.push(
      `| ${p.name} | ${p.urteile.map((u) => u ?? 'n. b.').join(' / ')} | **${p.ergebnis}**${grund} | ${kurz || '—'} |`
    );
  }
  const n = (e) => paare.filter((p) => p.ergebnis === e).length;
  z.push(
    '',
    `zweites besser ${n('zweites')} · erstes besser ${n('erstes')} · gleich ${n('gleich')} · unentschieden ${n('unentschieden')} · nicht bewertet ${n('nicht bewertet')}`
  );
  return z;
}

/**
 * Compare two Sicht results of the same state (acceptance AP 4.2: “two runs differ
 * by at most one point”) — per image the difference of the median mandatory items and of the scale sum.
 */
export function vergleicheSicht(a, b) {
  const schluessel = (x) => `${x.seite}@${x.ansicht}`;
  const karte = new Map(b.bilder.map((x) => [schluessel(x), x]));
  const zeilen = [];
  for (const x of a.bilder) {
    const y = karte.get(schluessel(x));
    if (!y?.auswertung || !x.auswertung) continue;
    const d = (u, v) => (u === null || v === null ? null : Math.abs(u - v));
    zeilen.push({
      bild: schluessel(x),
      pflichtPunkte: d(x.auswertung.pflichtPunkte.median, y.auswertung.pflichtPunkte.median),
      skalenSumme: d(x.auswertung.skalenSumme.median, y.auswertung.skalenSumme.median),
      sichtWert: d(x.auswertung.sichtWert.median, y.auswertung.sichtWert.median),
    });
  }
  const max = (k) => maxOf(zeilen.map((z) => z[k]));
  return {
    vergleichbar: a.pruefliste === b.pruefliste,
    bilder: zeilen.length,
    maxPflichtPunkte: max('pflichtPunkte'),
    maxSkalenSumme: max('skalenSumme'),
    maxSichtWert: max('sichtWert'),
    zeilen,
  };
}
