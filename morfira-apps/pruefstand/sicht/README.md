<!-- translated from README.de.md, sha256:3cf02dbe780d -->
**English** · [Deutsch](README.de.md)

# Visual channel of the test bench

Otherwise the test bench only measures **whether** a build works. The visual channel also measures **how it
looks** (ADR 0481). It is **off by default** because every image costs three
model calls.

For each app it photographs every page (up to the cap) in the two formats of the Blick, desktop 1440 × 900
and tablet 820 × 1180. This yields four partial scores. None of them counts toward “passed”; all of them
appear in the report next to the functional points:

| Partial score | Source | Cost |
|---|---|---|
| **Visual score** | Each image is rated three times against the checklist, then the median per item and per total is taken. | 3 model calls per image |
| **Metrics** | The export bundle, counted (`kennzahlen` in `scripts/pruefstand-sicht.mjs`): pages without a header, columns without a format, tiles without a target … — plus two of its own (ADR 0487, below) | nothing |
| **Linter** | The number of findings from `collectDesignProblems`, i.e. the same rule as the Problems panel and `check_app`. | nothing |
| **Geometry** | The Blick's measuring code (`rohMessung`, `bewerteBlick`) in the same page load as the photo. It finds empty space, double scrolling, and clipped content. | nothing |

Whitespace is **not** an item of the image rating. In spike V3 the model overlooked it in three of four
places (condition 3), which is why the geometry measures it.

## Invocation

Credentials as with the test bench: `pruefstand/.env` or the environment, never on the command line.

```bash
# after each build case, look at the throwaway app that was built (before cleanup)
node scripts/pruefstand.mjs --fall O1-formate-aus-datenmodell --sicht

# existing apps without a build run, e.g. for a baseline (only image ratings cost anything)
node scripts/pruefstand.mjs --sicht-nur --app dach,laden,arch,elektro,physio

# dry run: everything except the model call. The ratings come from a recording, otherwise
# the stand-in answers (it measures nothing, and the report says so)
node scripts/pruefstand.mjs --sicht-nur --app laden,dach --trocken --sicht-pruefliste 1

# pair comparison: images with the same name from two folders, two calls per pair in swapped order
node scripts/pruefstand.mjs --sicht-paar <ordner-vorher> <ordner-nachher>

# compare two visual reports of the same state (no login, no model)
node scripts/pruefstand.mjs --sicht-vergleich <a.json> <b.json>
```

| Switch | Default | Meaning |
|---|---|---|
| `--sicht-laeufe` | 3 | Ratings per image (median) |
| `--sicht-deckel` | 15 | At most this many pages per app; the rest appears as “not photographed” in the report |
| `--sicht-ansichten` | `desktop,tablet` | Formats |
| `--sicht-pruefliste` | highest | Version of the checklist |
| `--sicht-modell` | default model of the build assistant | Model reference, e.g. `@anthropic/claude-sonnet-5-5` |
| `--sicht-urteile` | `pruefstand/sicht/aufzeichnung-v3` | Recording for `--trocken` |
| `--sicht-fortsetzen` | — | Folder `pruefstand/berichte/sicht-<zeit>` of an aborted `--sicht-nur` run: the ratings already paid for come from its journal (ADR 0499) |
| `PRUEFSTAND_SICHT_PAUSE_MS` | 2500 | Minimum interval between two page loads (rate limit 120/min) |

Prerequisites: `pnpm install`. The linter number additionally needs `pnpm build`, because it comes from
`packages/builder-shared/dist`. If the build is missing, the test bench says so and only omits the linter
number. The report and raw data end up in `pruefstand/berichte/` (ignored), the photos in `…/sicht-<zeit>/`.

**Estimate the calls beforehand:** pages × views × runs. The five demo apps have 56 pages. With both
views and three runs that makes 336 calls.

## Safeguards

- **No AI key in the test bench.** It sends every image to `POST /api/admin/pruefstand/sicht-urteil`
  (admins only). The server calls the model through the LLM facade, i.e. with quota, approval and a
  usage row (`ai_usage`, kind `sicht`). Costs and tokens appear in the report.
- **PII protection on ⇒ no image** (E4). Before the first rating the test bench asks
  `GET /api/admin/pruefstand/sicht`. An image is only sent out if the connection does not handle
  personal-data patterns (local or explicitly `off`) **and** accepts files. Otherwise the report skips the
  ratings and states the reason. The server checks the same thing again
  (`422 AI_FILES_BLOCKED`).
- The browser loads only the origin of the instance, like the Blick.
- **Approval:** The image rating needs no app approval for the AI connection (admin measuring instrument,
  ADR 0492). Status and rating check the same thing — if the status says “allowed”, the rating runs.
- **Loud instead of silent (ADR 0492):** Every 4xx except 429 aborts the channel after the first call
  (⚠️ line in the report, exit code 1). On 429 the test bench waits for `Retry-After` and asks again.
  A response that is incomplete at the output limit does not count and appears as “output limit” in the
  report (ADR 0496 — `abgeschnitten` is the finding code for content that is clipped in the image).
  The rating runs without the model's own reasoning (Sonnet 5.5: `between_tools`); visual scores from
  earlier runs are therefore not comparable.
- **No rating is lost silently (ADR 0499).** `--sicht-nur` writes every model response immediately to
  `sicht-<zeit>/urteile.jsonl` and the report/JSON after each app as an **interim result**. After an
  abort, `--sicht-fortsetzen <ordner>` resumes the run; ratings from the journal cost no new call
  (only with the same checklist and the same `--sicht-modell` choice, and only for the same state of the
  apps). An **unreadable** response is asked for again once per run; if it stays unreadable, it appears as
  “no rating” in the report. If a piece of evidence quotes quotation marks literally (`near "$"`), exactly
  those characters are masked and the response is read — every other format error stays unreadable. A
  **crashed tab** (“Page crashed”) is photographed once more in a new context; if that fails too, the
  report names the image (“not produced”).

## The checklist

`pruefliste-v<N>.json` is versioned. **A score is only comparable within the same version and the same
model**, which is why the report names both.

- **Version 1** is the list from spike V3, word for word. The twelve recordings in `aufzeichnung-v3/`
  were made against it. It measures defects, not design: the merely configured page scored 20 of 25 and
  all mandatory items, the target image 20–22 (spike §5a).
- **Version 2** is the list from measurements M1–M5: 20 mandatory items with weights (total 33), answers
  `ja`/`teilweise`/`nein`/`n/a` and four scales. `dichte` is dropped; the geometry measures whitespace.
- **Version 3** (ADR 0501, GaLaBau demo GL17) is version 2 with one more sentence in `L3` and in the
  finding explanation: The waiting state of a list (“Waiting for a value”, gray hourglass, ADR 0498) is
  not an error band. In M5 it dragged down `angebote@tablet` and `stunden-auftrag@tablet`. It is now the
  default; to compare with M1–M5, measure with `--sicht-pruefliste 2`.

**Visual score** means: weighted mandatory items over all rated items, in percent. `ja` counts 1,
`teilweise` ½, `nein` 0. `n/a` and “not rated” count neither in the numerator nor in the denominator. A
response that is not JSON or names a different version is an invalid run and drops out of the median. A
single item with an unknown value only drops out itself.

**Coverage** (ADR 0499) appears alongside: the share of the weight (33) that was rated. Because `n/a`
drops out of the denominator, an almost empty page reaches a high visual score on few items — in M1
`/aw-elektro/meine-aufgaben` 97.2% at 54.5% coverage (mean of the pages: 75–81%). A different scoring
(`n/a` as ½, minimum denominator, smoothing) was recalculated on the 153 stored M1 ratings and **not**
adopted: none separates the baseline from the reference better relative to the spread (figures in
ADR 0499). The scoring stays, old scores remain comparable.

### Why version 2 is meant to separate “tidy” from “designed” — and how much of that is proven

It is **not** proven, because that takes runs with a model. What exists is an argument and a manual
estimate of the V3 images.

17 of the 33 weighted points (`gestaltung: true` in the file) depend on building blocks that plain
configuration cannot provide today: main action on the right of the page header, a surface canon with a
card header, tile with subline, tone and target, status colored by meaning, accent on every button, one
filled button per card. These are exactly the gaps that spike V1 found as “does not work today”
(P1–P4). A merely configured page therefore loses them, the target image does not.

Manual estimate of the same images on which version 1 did not separate (own look, **not a
measurement**):

| Image | v1 (spike, measured) | v2 (estimated by hand) | lost on |
|---|---|---|---|
| `/arch/start` after V1 (configuration only) | scales 20 · mandatory 13/13 | ≈ 26/33 ≈ 79% | tiles without subline and target, only the number colored; table titles as a loose line; two filled buttons in the header |
| “Sachlich” mockup (target image) | scales 20–22 · mandatory 12–13/13 | ≈ 32/33 ≈ 97% | one value twice in a tile (the V3 finding) |
| `/elektro/materialstamm` after V1 | scales 14–17 · mandatory 7/11 | ≈ 16.5/26 ≈ 63% | button blue instead of accent, not in the header; menu mixed; filter row, delete per row, column header clipped |
| “Weich” Materialstamm mockup | scales 20–21 · mandatory 11/11 | ≈ 24.5/26 ≈ 94% | main action in the card instead of the page header |

Whether a model reads the list this way is shown only by run (b) below.

## What only works with a real model

The commands are ready to run. They cost model calls and therefore run only on explicit instruction.

- **(a) Baseline** across the five demo apps: `--sicht-nur --app dach,laden,arch,elektro,physio`
  against the instance, once it carries this state. That is 56 pages × 2 views × 3 runs = **336 calls**.
- **(b) Stability:** the same command twice, then `--sicht-vergleich <erster>.json <zweiter>.json`.
  The comparison itself checks the acceptance criterion (at most one point difference per image). Cost:
  twice (a).
- **(c) Pair comparison** before/after on the V1 images: `--sicht-paar <vorher> <nachher>` with the
  pages from spike V1 (`/arch/start`, `/elektro/materialstamm`), each on desktop and tablet. That is 4
  pairs × 2 orders = **8 calls**. In every pair the “second” is expected to be better.
- **(d) Page kinds before/after** (ADR 0487): the build case `S1-seitenarten`
  (small app with a data model, task: start, order and customer page) three times against a backend at
  the state **before** ADR 0487 and three times against one **after** it — the case and this test bench
  stay the new ones in both passes, only the backend (prompt, tool description, help) changes:

  ```bash
  node scripts/pruefstand.mjs --fall S1-seitenarten --wiederholungen 3 --erzwingen \
    --sicht --trocken --sicht-ansichten desktop
  ```

  `--trocken` omits the image rating (it does not measure the page shape); metrics, linter and geometry
  run anyway. To compare: `seiten_rezept_jeder_kopf` and `kpi_ohne_ziel` (should fall),
  `elementtypen_benutzt` (should rise), `seiten_ohne_kopf` (may rise — a page without a header gets the
  page title from generation 2 on) and the functional points (stay green). `--erzwingen` updates
  `pruefstand/stand.json`.

- **(e) With and without an image for the build assistant** (ADR 0490): the same
  build case once over a connection that receives images, and once over an otherwise identical one that
  receives none. No switch of its own (E4) — the difference is the file rule of the connection. Beforehand,
  create two connections with the same key under “AI & Knowledge › AI models › Connections”, both with PII
  action `off`: `<mit-bild>` with files `allow`, `<ohne-bild>` with files `block`. In both runs the rating is
  done over `<mit-bild>`; the instance needs the “Blick” service (`scripts/enable-blick.sh`).

  ```bash
  node scripts/pruefstand.mjs --fall S1-seitenarten --wiederholungen 3 --erzwingen \
    --modell @<mit-bild>/claude-sonnet-5-5 --sicht --sicht-modell @<mit-bild>/claude-sonnet-5-5
  node scripts/pruefstand.mjs --fall S1-seitenarten --wiederholungen 3 --erzwingen \
    --modell @<ohne-bild>/claude-sonnet-5-5 --sicht --sicht-modell @<mit-bild>/claude-sonnet-5-5
  node scripts/pruefstand.mjs --sicht-vergleich <mit>.json <ohne>.json
  ```

  Expected: visual score higher with image, functional points equal; the cost per run appears in the
  report. In the run log every `look_at_page` entry with an image carries `bilder: n` — if that is missing
  in the “with image” run, the model did not look or the connection received no images (reason in the
  result).

**Two metrics beyond `zaehlen.py` (ADR 0487).** `seiten_rezept` counts only pages that begin with a
**text** and carry tiles. If the assistant merely swaps the text header for the page header, it would
fall without the page changing. `seiten_rezept_jeder_kopf` counts the same shape with any header
(`text`, `markdown`, `page-header`), `kpi_ohne_ziel` the tiles without a click target. Since ADR 0484,
`url` also counts as a target (`zaehlen.py` only knows `href`/`link`). Across the five demo bundles this
changes nothing: 16 and 16 recipe pages, 53 of 53 tiles without a target.
