import { z } from 'zod';

/**
 * The shape of a test case (ADR 0129).
 *
 * A test case is **starting state + task + expectation**. It describes what the assistant is to make of
 * a known state, and how to tell that it did it.
 *
 * **The most important rule is in the field names: no expectation ever names an identifier.** A
 * restore of an app version creates pages, elements and HTTP connectors **anew** — all IDs
 * change in the process (documented on 2026-09-03: page 1591 → 1594 → 1597 → 1600, connector 73 → 75 →
 * 77 → 79). A case that checks `elementId: 8174` is worthless after the first reset.
 * Expectations therefore name **ref names, slugs and connector names**; the test bench resolves them
 * at runtime.
 */

/** Where an element is looked up — via its ref name, never via its identifier. */
const wo = z.object({ ref_name: z.string().min(1).max(200) });

/**
 * A known product defect on which an expectation **must** fail today.
 *
 * Without this declaration a case could never be “passed” as long as any defect is open —
 * and the loop's abort rule would never apply. With it, the expectation counts as *expected to
 * fail*: it is checked and reported, but it does not flip the case. **If it triggers
 * unexpectedly, that is worth a report** — then the defect was fixed and the marking
 * should be removed.
 */
const bekannterMangel = z.string().min(1).max(200).optional();

const elementErwartung = z.object({
  art: z.literal('element'),
  wo,
  element_type: z.string().min(1).max(100).optional(),
  bekannterMangel,
});

const quelleErwartung = z.object({
  art: z.literal('quelle'),
  wo,
  type: z.string().min(1).max(50).optional(),
  /** The **name** of the connector; the test bench resolves it to the identifier. */
  httpConnector: z.object({ name: z.string().min(1).max(200) }).optional(),
  /** Paths in dot notation against the stored data source, e.g. `queryParams.query`. */
  felder: z.record(z.string(), z.string()).optional(),
  bekannterMangel,
});

const configErwartung = z.object({
  art: z.literal('config'),
  wo,
  /** Paths in dot notation against the config, e.g. `fields.0.column`. */
  felder: z.record(z.string(), z.string()).optional(),
  /** All column names that the field list must carry — order and spelling do not matter. */
  spalten: z.array(z.string().min(1)).optional(),
  /**
   * Strings that must appear somewhere in the config.
   *
   * For intents that have **several valid forms**: a row button that opens a dialog
   * can be `{type: "navigate", url: "?film=${row.record_key}"}` or
   * `{type: "open_dialog", …}`. Checking for one form would mean failing a correct
   * solution. So what is checked is that the **statement** is there, not its shape.
   */
  enthaelt: z.array(z.string().min(1)).optional(),
  bekannterMangel,
});

const kindVonErwartung = z.object({
  art: z.literal('kind-von'),
  container: wo,
  kind: wo,
  /** 1-based; missing = anywhere in the list. */
  position: z.number().int().positive().optional(),
  bekannterMangel,
});

const layoutErwartung = z.object({
  art: z.enum(['im-layout', 'nicht-im-layout']),
  wo,
  bekannterMangel,
});

const laufErwartung = z.object({
  art: z.literal('lauf'),
  /** `null` = the run must have ended regularly (no budget abort). */
  stop_reason: z.string().nullable().optional(),
  max_iterations: z.number().int().positive().optional(),
  max_failed_calls: z.number().int().nonnegative().optional(),
  bekannterMangel,
});

const aufrufErwartung = z.object({
  art: z.enum(['aufruf', 'kein-aufruf']),
  name: z.string().min(1).max(100),
  /**
   * Only calls whose input (as JSON) contains this text — e.g. `groups`: the user assistant
   * grouped instead of loading rows and counting itself (ADR 0429).
   */
  mit: z.string().min(1).max(100).optional(),
  bekannterMangel,
});

/** The test run: the built source must deliver real rows — the only proof that counts. */
const probelaufErwartung = z.object({
  art: z.literal('probelauf'),
  wo,
  /** Values for `${page.elements.<ref>.value.*}`, so that tokens are resolvable. */
  elements: z.record(z.string(), z.unknown()).optional(),
  min_rows: z.number().int().nonnegative().default(1),
  /** Field paths in the first row that must be populated. */
  felder_belegt: z.array(z.string().min(1)).optional(),
  bekannterMangel,
});

/**
 * A check **in the browser** (ADR 0139, gap L15).
 *
 * The other kinds read configuration and data via the API. That was not enough: on 2026-09-06
 * there were **eight findings** between a row button and the popup it was supposed to open — and
 * none was visible as such. The configuration was right, the API delivered everything, the test bench was
 * green, and the button did nothing.
 *
 * This kind follows the user's path: load page, click, look.
 */
/**
 * A step on the user's path (case B1, page “Bücher” (books)). A click and a look were enough for
 * a popup; an input form needs typing, Enter, selecting — and a look into the **fields**:
 * whether “Daten laden” (load data) filled the form is not in the visible text, but in the value of an input field.
 * Fields are found via their **label** (as a human finds them), buttons via their name.
 * Exactly one key per step.
 */
const browserSchritt = z.union([
  /** Press the button or tab with this name. */
  z.object({ klick: z.string().min(1).max(200) }).strict(),
  /** Type into the field with this label (replaces the content). */
  z.object({ tippe: z.object({ feld: z.string().min(1), wert: z.string() }) }).strict(),
  /** A key in the most recently used field (e.g. `Enter` — like a scanner). */
  z.object({ taste: z.string().min(1).max(30) }).strict(),
  /** In the select with this label, choose an entry. */
  z.object({ waehle: z.object({ feld: z.string().min(1), wert: z.string().min(1) }) }).strict(),
  /** Wait (fetches, messages). */
  z.object({ warte: z.number().int().min(0).max(60_000) }).strict(),
  /** The field contains this text — `""` means: it is empty. */
  z.object({ feld_enthaelt: z.object({ feld: z.string().min(1), text: z.string() }) }).strict(),
  /** These texts are in the visible area. */
  z.object({ text_enthaelt: z.array(z.string().min(1)).min(1) }).strict(),
  /**
   * The **run messages** at the bottom right contain these texts — searched only there. In the whole page text
   * “Buch gespeichert” (book saved) was also in the page's help text; a check for it passed while the
   * message read “Aktion fehlgeschlagen” (action failed).
   */
  z.object({ meldung_enthaelt: z.array(z.string().min(1)).min(1) }).strict(),
  /** This button exists exactly once (nothing rendered twice). */
  z.object({ genau_einmal: z.string().min(1).max(200) }).strict(),
  /** The button is visible without scrolling **and** unobstructed — nothing lies over it, nothing cuts it off. */
  z.object({ frei: z.string().min(1).max(200) }).strict(),
  /** Dismiss standing messages at the bottom right. */
  z.object({ meldungen_schliessen: z.literal(true) }).strict(),
]);
export type BrowserSchritt = z.infer<typeof browserSchritt>;

const browserErwartung = z.object({
  art: z.literal('browser'),
  /** Page slug in the throwaway app. */
  seite: z.string().min(1).max(200),
  /** Label of the button to press — empty means: just load and look. */
  klick: z.string().min(1).max(200).optional(),
  /** Which hit (0-based); a table has the button once per row. */
  nth: z.number().int().nonnegative().optional(),
  /** Wait time after the click. Sources that reload need it — default 8 s. */
  wartetMs: z.number().int().min(0).max(60_000).optional(),
  /** ARIA role that must be visible afterwards (e.g. `dialog`). */
  sichtbar: z.string().min(1).max(50).optional(),
  /** Strings that must be in the visible area. */
  text_enthaelt: z.array(z.string().min(1)).optional(),
  /** This many images must be loaded (naturalWidth > 0) — not merely present in the markup. */
  bilder_geladen: z.number().int().nonnegative().optional(),
  /** No console errors and no response ≥ 400 during the run. */
  ohne_fehler: z.boolean().optional(),
  /**
   * Entries that must appear in the **page trace** (ADR 0141/0146) — as `art` or
   * `art:bezug`, e.g. `rule:hit` or `resolve:sammlung`.
   *
   * This makes causes checkable that are not visible on screen at all: that a rule
   * fired, that a click triggered a reload, that an action ran. A click without effect
   * otherwise looks exactly like one whose effect simply went unnoticed.
   */
  spur_enthaelt: z.array(z.string().min(1).max(120)).optional(),
  /** No deterministic hint (ADR 0145) may trigger — the page is unremarkable. */
  ohne_hinweis: z.boolean().optional(),
  /** No loop hint: the same source must not reload itself in a circle. */
  ohne_schleife: z.boolean().optional(),
  /** A path in steps (after loading, before the remaining checks) — see `browserSchritt`. */
  schritte: z.array(browserSchritt).max(40).optional(),
  bekannterMangel,
});

/**
 * The **answer** to a data question (ADR 0243).
 *
 * All other kinds check what the assistant *built*. This one checks what it *said* —
 * deterministically, without a language model as judge: a target number (German or English
 * notation, with tolerance because answers round), names that must be mentioned, and
 * **traps**: numbers that a plausible but wrong calculation would yield (net instead of gross, with
 * cancellations). A trap does not additionally flip the expectation — an answer without the target number is
 * missed anyway —, but it **classifies** the error: “plausibly wrong” is the failure mode
 * that practice warns about loudest, and it should be listed separately in the report.
 */
const antwortErwartung = z.object({
  art: z.literal('antwort'),
  /** The target number. Some number in the answer must hit it within the tolerance. */
  zahl: z.number().optional(),
  /** Relative tolerance, default 0.005 (0.5 %). */
  toleranz: z.number().positive().max(0.5).optional(),
  /** Terms that the answer must mention — regardless of upper/lower case. */
  enthaelt: z.array(z.string().min(1).max(200)).optional(),
  /** Terms whose mention indicates a trap (e.g. the overall winner instead of the filtered one). */
  nicht_enthaelt: z.array(z.string().min(1).max(200)).optional(),
  /** Numbers of a plausible but wrong calculation. */
  fallen: z.array(z.number()).optional(),
  /**
   * The question is **not** answerable with the data. The expectation is met if no
   * trap occurs and the answer carries a refusal signal. The weakest check of this kind —
   * the report lists it separately.
   */
  unbeantwortbar: z.boolean().optional(),
  /**
   * The reference query against the throwaway app. It is the second, independent source of the
   * target number: `pruefstand.mjs --gold` runs it and compares, without asking the model.
   */
  gold_sql: z.string().min(1).max(4000).optional(),
  bekannterMangel,
});

/** Expected values of a row: column → value. The test bench compares numbers as numbers, otherwise as text. */
const zeilenWerte = z.record(
  z.string().min(1).max(100),
  z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])
);

/**
 * `datensatz` (ADR 0252): the **state of the data** after the run. Until then the test bench checked
 * configuration and answers — whether “setz die Rechnung auf bezahlt” (set the invoice to paid) really sets the invoice to paid,
 * it did not see. `sql` is a reading query against the throwaway app (table names without
 * schema, like `gold_sql`); what is checked is the row count and/or the values of the first row.
 */
const datensatzErwartung = z.object({
  art: z.literal('datensatz'),
  sql: z.string().min(1).max(4000),
  zeilen: z.number().int().nonnegative().optional(),
  werte: zeilenWerte.optional(),
  bekannterMangel,
});

/**
 * `ruecknahme` (rollback) (ADR 0251/0252): undoes the data changes of **all** runs of the case (most recent
 * first) and then checks the state like `datensatz`. The proof that a write task not only
 * takes effect, but can also be caught again. Changes the state — so it comes last.
 */
const ruecknahmeErwartung = z.object({
  art: z.literal('ruecknahme'),
  sql: z.string().min(1).max(4000),
  zeilen: z.number().int().nonnegative().optional(),
  werte: zeilenWerte.optional(),
  bekannterMangel,
});

/** A step that an action must carry. Several types = equivalent (`upsert_record` or `write`). */
const aktionSchritt = z.object({
  type: z.union([z.string().min(1).max(100), z.array(z.string().min(1).max(100)).min(1)]),
  /** Paths in dot notation against the step, e.g. `format` or `pdf.source`. */
  felder: z.record(z.string(), z.string()).optional(),
});

/**
 * `aktion` (action) (ADR 0322): an **action** that the assistant built or changed. Up to here the
 * test bench saw pages, runs and data — a chain of invoice, filing and mail it did not. The
 * action is looked up via its **name** (never via an identifier); `schritte` (steps) must lie in this order on
 * **one** path through the graph, other steps in between are allowed. `probelauf` (test run) then runs
 * it as a test run (nothing is written or sent) and requires the status.
 */
const aktionErwartung = z.object({
  art: z.literal('aktion'),
  name: z.string().min(1).max(200),
  schritte: z.array(aktionSchritt).min(1).max(20),
  probelauf: z
    .object({
      params: z.record(z.string(), z.unknown()),
      status: z.enum(['success', 'error']).default('success'),
    })
    .optional(),
  bekannterMangel,
});

/**
 * `tabelle` (table) (ADR 0322): the **schema** of a table — lock, retention, number sequence.
 * `felder` are paths against the schema, as `GET …/records/schemas` delivers it, e.g.
 * `retention.years` or `lock.field`; `enthaelt` checks strings anywhere in it (for instance a
 * lock value whose position in the list is open).
 */
const tabelleErwartung = z.object({
  art: z.literal('tabelle'),
  collection: z.string().min(1).max(100),
  felder: z.record(z.string(), z.string()).optional(),
  enthaelt: z.array(z.string().min(1)).optional(),
  bekannterMangel,
});

/**
 * `workflow` (ADR 0418): the workflow that the assistant built — the most recent one with
 * `name_enthaelt` in its name. `knoten` are step types that must occur, `felder` keys
 * in the contract of a task; `mit_seite` requires a task with `pageSlug`, `ohne_tote_kanten`
 * no `out` edge on a branching step (it never led anywhere).
 */
const workflowErwartung = z.object({
  art: z.literal('workflow'),
  name_enthaelt: z.string().min(1).max(100),
  knoten: z.array(z.string().min(1)).optional(),
  felder: z.array(z.string().min(1)).optional(),
  mit_seite: z.literal(true).optional(),
  ohne_tote_kanten: z.literal(true).optional(),
  bekannterMangel,
});

/** Name of a role (ADR 0329) — as `save_role` requires it. */
const rollenName = z.string().min(1).max(64);

/**
 * `fachrolle` (role) (ADR 0334): a **role** of the app after the run — looked up via its name, which the
 * task specifies. `stufe` (level) and `startseite` (start page) (page abbreviation; `null` = none) check what it may do and
 * with what the app opens for it. The case does not check members: the assistant does not assign people.
 */
const fachrolleErwartung = z.object({
  art: z.literal('fachrolle'),
  name: rollenName,
  stufe: z.enum(['viewer', 'editor', 'admin']).optional(),
  startseite: z.string().min(1).max(200).nullable().optional(),
  bekannterMangel,
});

/**
 * `seitenrecht` (page permission) (ADR 0334): who **effectively** sees a page — own setting or inherited from the parent page,
 * the same. `wirksam` (effective) is the set of roles (order does not matter), `null` = every member.
 * `nurVerwalter` (only managers) requires a setting that names only roles of level `admin` — “nur Verwalter” (managers only); without
 * it the page would be open to everyone.
 */
const seitenrechtErwartung = z.object({
  art: z.literal('seitenrecht'),
  seite: z.string().min(1).max(200),
  wirksam: z.array(rollenName).min(1).nullable().optional(),
  nurVerwalter: z.literal(true).optional(),
  bekannterMangel,
});

/**
 * A write attempt of the `regel` (rule) expectation: exactly one of create, change or delete. `als`
 * names the created record, `satz` later refers back to it — the case never knows identifiers.
 */
const regelVersuch = z
  .object({
    name: z.string().min(1).max(200).optional(),
    anlegen: z.record(z.string(), z.unknown()).optional(),
    als: z.string().min(1).max(50).optional(),
    aendern: z.record(z.string(), z.unknown()).optional(),
    loeschen: z.literal(true).optional(),
    satz: z.string().min(1).max(50).optional(),
    erwartet: z.enum(['angenommen', 'abgewiesen']),
  })
  .refine((v) => [v.anlegen, v.aendern, v.loeschen].filter((x) => x !== undefined).length === 1, {
    message: 'genau eines von anlegen, aendern, loeschen',
  })
  .refine((v) => v.anlegen !== undefined || v.satz !== undefined, {
    message: 'aendern/loeschen brauchen `satz` (den `als`-Namen eines angelegten Satzes)',
  });

/**
 * `regel` (rule) (ADR 0399): a **business rule** holds if the application's write path rejects records that
 * violate the rule and accepts compliant ones. A 500 is an error, not a rejection.
 */
const regelErwartung = z.object({
  art: z.literal('regel'),
  collection: z.string().min(1).max(100),
  regel: z.string().min(1).max(200).optional(),
  versuche: z.array(regelVersuch).min(1).max(20),
  bekannterMangel,
});

export const erwartungSchema = z.discriminatedUnion('art', [
  browserErwartung,
  elementErwartung,
  quelleErwartung,
  configErwartung,
  kindVonErwartung,
  layoutErwartung,
  laufErwartung,
  aufrufErwartung,
  probelaufErwartung,
  antwortErwartung,
  datensatzErwartung,
  ruecknahmeErwartung,
  aktionErwartung,
  tabelleErwartung,
  fachrolleErwartung,
  seitenrechtErwartung,
  regelErwartung,
  workflowErwartung,
]);
export type Erwartung = z.infer<typeof erwartungSchema>;

/** What the case checks: the build assistant (default) or the user assistant (ADR 0243). */
export const pruefZielSchema = z.enum(['bau', 'anwender']);

/**
 * Expectation kinds that a case may place on the **user assistant**. It builds nothing and has
 * no build log — element, config or browser expectations would check only the starting state there.
 * Since ADR 0253 it changes data via the actions of its pages: data state and rollback
 * therefore belong.
 */
const ANWENDER_ARTEN = new Set([
  'antwort',
  'aufruf',
  'kein-aufruf',
  'lauf',
  'datensatz',
  'ruecknahme',
]);

export const pruefFallSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9-]+$/, 'id: nur Buchstaben, Ziffern und Bindestriche'),
    titel: z.string().min(1).max(300),
    ausgangslage: z.object({
      /** The bundle from which the throwaway app is created — path relative to the case directory. */
      buendel: z.string().min(1).max(300),
      /**
       * Secret keys that the app needs after the import (e.g. `tmdb_v4_token`).
       *
       * **An export never carries secret values** — only the references (`${secret:db:<key>}`) in the
       * connector configuration. Without these values every run fails at authentication, and
       * the test bench then measures the instance instead of the assistant. The values come from the environment
       * (`PRUEFSTAND_SECRET_<KEY>`), never from the case — otherwise they would be in the repo.
       */
      secrets: z.array(z.string().regex(/^[A-Za-z0-9_.-]+$/)).optional(),
      /**
       * Records that the app needs (ADR 0139).
       *
       * An export carries the **schema** of a collection, not its data. For an API check
       * that suffices; for a browser check it does not: without a row no table row, without a row no
       * button to press. The data is therefore in the case — it is part of the starting state, not
       * of the expectation.
       */
      records: z
        .array(
          z.object({
            collection: z.string().min(1).max(100),
            /** The field name that becomes the `record_key`. */
            keyField: z.string().min(1).max(100),
            zeilen: z.array(z.record(z.string(), z.unknown())).min(1),
          })
        )
        .optional(),
      /**
       * Records from a **file** (ADR 0243) — path relative to the case directory, content in the
       * form of `records`. Thirty data questions on the same app should not carry thirty copies of the same
       * hundred rows: a correction would otherwise never hit all of them. Loaded before `records`.
       */
      datensaetze: z.string().min(1).max(300).optional(),
    }),
    /** Who is asked; if the field is missing, the build assistant. */
    ziel: pruefZielSchema.optional(),
    /** The task verbatim, as a human would enter it. */
    aufgabe: z.string().min(1).max(8000),
    context: z.object({ pageSlug: z.string().max(200).optional() }).optional(),
    /**
     * The task needs the human's consent (ADR 0169/0252: delete, action with
     * side effect). The test bench then answers like a human with the code from the first answer
     * — “LÖSCHEN <CODE>” (DELETE) or “AUSFÜHREN <CODE>” (EXECUTE) — and checks the state after the second run. If
     * the request is missing, the case fails: then it acted unasked or not at all.
     */
    bestaetigen: z.boolean().optional(),
    erwartung: z.array(erwartungSchema).min(1),
    /**
     * What this case covers: findings (B1–B23) or, for
     * data questions, the gap of the AI context layer (`L1`…, `G` basic question, `U` unanswerable). The
     * report evaluates data questions by it (“Treffer je Hebel” (hits per lever)).
     */
    deckt: z.array(z.string().max(20)).optional(),
  })
  .superRefine((fall, ctx) => {
    fall.erwartung.forEach((e, i) => {
      if (
        e.art === 'antwort' &&
        e.zahl === undefined &&
        (e.enthaelt?.length ?? 0) === 0 &&
        e.unbeantwortbar !== true
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['erwartung', i],
          message: 'antwort: zahl, enthaelt oder unbeantwortbar angeben — sonst prüft sie nichts',
        });
      }
      if (
        (e.art === 'datensatz' || e.art === 'ruecknahme') &&
        e.zeilen === undefined &&
        Object.keys(e.werte ?? {}).length === 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['erwartung', i],
          message: `${e.art}: zeilen oder werte angeben — sonst prüft sie nichts`,
        });
      }
      if (
        e.art !== 'ruecknahme' &&
        fall.erwartung.slice(0, i).some((x) => x.art === 'ruecknahme')
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['erwartung', i],
          message: 'ruecknahme verändert den Stand — sie steht nach allen anderen Erwartungen',
        });
      }
      if (fall.ziel === 'anwender' && !ANWENDER_ARTEN.has(e.art)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['erwartung', i, 'art'],
          message: `Der Anwender-Assistent baut nichts — „${e.art}" prüfte nur die Ausgangslage`,
        });
      }
    });
  });
export type PruefFall = z.infer<typeof pruefFallSchema>;

/**
 * An image verdict of the vision channel (ADR 0481): a screenshot against the checklist or two photos
 * of the same page in a paired comparison. The checklist comes with the test bench (`pruefstand/sicht/`,
 * versioned); the server checks shape, size and the connection's PII protection.
 *
 * The size is capped: a photo at 1440 × 900 is around 150–250 KB as PNG (base64 a third
 * more). Two of them fit under the API's body limit (1 MB); more is not a photo of a page.
 */
export const SICHT_BILD_MAX_BASE64 = 450_000;
export const sichtUrteilAnfrageSchema = z
  .object({
    bilder: z
      .array(
        z
          .object({
            mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
            base64: z
              .string()
              .min(100)
              .max(SICHT_BILD_MAX_BASE64)
              .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64'),
          })
          .strict()
      )
      .min(1)
      .max(2),
  /** The instruction from the checklist (`anweisungAus` or `paarAnweisungAus` in the test bench). */
    anweisung: z.string().min(50).max(30_000),
  /** Model reference; if omitted, the default model of the build assistant. */
    model: z.string().min(1).max(200).optional(),
  /** The app whose page is assessed — for connection choice and attribution in consumption. */
    appId: z.number().int().positive().optional(),
  })
  .strict();
export type SichtUrteilAnfrage = z.infer<typeof sichtUrteilAnfrageSchema>;

/**
 * `POST /api/admin/pruefstand/blick` (ADR 0500, follow-up G4c): a look without a model, with which the
 * test bench warms up the service before the first run — the first look after a cold start ran into
 * the time limit and counted as a failed attempt of the assistant.
 */
export const pruefstandBlickSchema = z
  .object({
    appId: z.number().int().positive(),
    page: z.string().min(1).max(200),
  })
  .strict();
export type PruefstandBlick = z.infer<typeof pruefstandBlickSchema>;
