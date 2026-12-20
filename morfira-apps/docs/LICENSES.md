<!-- translated from LICENSES.de.md, sha256:890cc2603eef -->
**English** · [Deutsch](LICENSES.de.md)

# Library licenses — log of reviews

> Moved here from `CLAUDE.md` (2026-07-02). The **rule** is in `CONTRIBUTING.md` at the root
> (basic rule “Dependencies”); this log records the review result for each dependency added.
> **Required:** Every new dependency gets a row in this table when it is added.

## Rule

The license rule lives in one place: [`CONTRIBUTING.md`](../../CONTRIBUTING.md), basic rule “Dependencies”. It applies to all
subprojects. In short: free for commercial use (permissive, MPL-2.0 unmodified); BSL/SSPL/Commons
Clause and GPL/AGPL are excluded. Check before adding; when in doubt, name the conflict and resolve it. No unchecked
dependency.

## Baseline survey

**2026-06-18** (`pnpm licenses list`): all direct and nearly all transitive
prod dependencies are permissive (MIT/ISC/BSD/Apache-2.0/Unlicense; dual licenses such as
jszip `MIT OR GPL` via the MIT option). No pure GPL/AGPL/BSL/SSPL/Commons Clause packages.

**Former exception, resolved 2026-12-19:** `buffers@0.1.1` declared no license (no field, no file, the source
repository no longer exists) and came in via `exceljs → unzipper@0.10 → binary → buffers`. Since the images are
published, the project would have passed it on. The override `exceljs>unzipper` to `^0.12.3` in
`pnpm-workspace.yaml` removes `binary` and `buffers` (ADR 0633); `unzipper` 0.12 brings only MIT, BSD-3-Clause and
ISC packages. `exceljs` reads workbooks via JSZip; it needs `unzipper` only for the streaming reader, which Morfira
does not use.

**Note on brand icons:** The `boxicons` font (frontend) contains 155 logos of third-party brands (`bxl-*`: Adobe,
Apple, Microsoft, Visa …). Its license (CC BY 4.0 / SIL OFL 1.1 / MIT) covers only the drawing; the trademark
belongs to its owner, and boxicons cannot grant it. The logos are trademarks of their owners; they may only stand
for that provider or its product (for example to point to a connection), not as a sign of your own. No template
and no bundle uses a `bxl-*` icon.

**License notices in the shipped frontend (2026-12-19):** When building, both frontends write
`third-party-licenses.txt` next to the bundle (Apps at `/third-party-licenses.txt`, Core at
`/core/third-party-licenses.txt`): for every bundled package its name, version, license and the text of its license
and NOTICE files (ADR 0633). Minified bundles lose the comments through which most packages ship their notice.

**Documented exception (2026-12-02):** The third-party image of the dictation service
`ghcr.io/speaches-ai/speaches:0.8.3-cpu` (overlay `diktat`, ADR 0522) contains, besides MIT code, also
**GPL-3.0** components, namely `libespeak-ng` (built into `piper_phonemize` and `espeakng_loader`)
and `phonemizer_fork` 3.3.1 (GPL-3.0+); checked on the deployed image. Permitted only under these conditions: as an
unmodified image from the vendor, in its own container, addressed only over HTTP, pulled by
`scripts/enable-diktat.sh` on the operator's side from the vendor's registry — never linked, never
bundled into our code, never built or distributed by us. This is an aggregation
(“aggregate” in the sense of the GPL FAQ) and not a library in the sense of the rule above. For
speech output (spike V10, decision E35), espeak-ng would not just be shipped
but used; the conditions remain the same.

## Additions (one row per new dependency)

| Date | Package(s) | License | Use / reason | Notes |
| ---------- | --- | --- | --- | --- |
| 2026-06-18 | `tesseract.js` | Apache-2.0 | OCR (document processing, ADR 0033) | needs `allowBuilds: tesseract.js: true` in `pnpm-workspace.yaml` |
| 2026-12-04 | `@tesseract.js-data/deu`, `@tesseract.js-data/eng` | MIT (package); the included `traineddata` come from Google's `tessdata` (Apache-2.0) | Text recognition language data is shipped with the package instead of coming from the CDN on the first run (release review 2026-12, B9) | only the `4.0.0_best_int` version is read |
| 2026-06-18 | `pdf-parse` (pulls in `pdfjs-dist`) | Apache-2.0 | PDF text layer (ADR 0033) | — |
| 2026-06-24 | `qrcode` (transitively `dijkstrajs`/`pngjs`/`yargs`) | MIT | QR block in `@morfira/report-renderer` (ADR 0015) | only the pure `QRCode.create` matrix (no PNG/canvas path), rendered as an `@react-pdf` `<Rect>` grid; no build scripts |
| 2026-06-25 | `minio` | Apache-2.0 | S3-compatible client for the `s3` storage provider (ADR 0035) | lazy loaded; no build scripts |
| 2026-06-25 | `ldapts` | MIT | LDAP client for the `ldap` auth provider (G3) | lazy loaded; no build scripts |
| 2026-06-25 | `@playwright/test` | Apache-2.0 | E2E smoke tests (dev dependency, workspace root) | never in the prod bundle; browsers explicitly via `pnpm exec playwright install chromium` (no `allowBuilds`) |
| 2026-06-26 | `@tanstack/react-virtual` | MIT | Row virtualization in `DataTable` (T6) | opt-in via `options.virtualized`; no build scripts |
| 2026-06-30 | `remark-gfm` | MIT | GFM parameter tables in the help renderer (`features/help/help-markdown.tsx`) | no build scripts |
| 2026-07-01 | `imapflow`, `mailparser` (+ dev `@types/mailparser`) | MIT | `imap` intake provider (ADR 0038) | both lazy (no import cost without an active mailbox); no build scripts |
| 2026-07-01 | `webdav` | MIT | `webdav` intake provider (ADR 0040) | lazy; no build scripts |
| 2026-07-01 | `@hyzyla/pdfium` | Apache-2.0/BSD | WASM PDF rasterization (`services/ai/pdf-raster.ts`, ADR 0033) | deliberately **instead of** the AGPL `mupdf`; lazy |
| 2026-07-01 | `pngjs` (+ dev `@types/pngjs`) | MIT | PNG encoding of the rasterized pages (ADR 0033) | lazy; no build scripts |
| 2026-07-28 | `@codemirror/lang-markdown`, `@codemirror/view` | MIT | Markdown mode + keyboard shortcuts of the `note-editor` element | complements the existing CodeMirror packages (`lang-json`, `lang-sql`, `autocomplete`); `view` was already installed transitively, now explicitly; only in the lazy-loaded element |
| 2026-08-12 | `quickjs-emscripten` | MIT | JS sandbox of the `js_transform` step (ADR 0068) — QuickJS as a WASM module (0.48 MB), runs in the worker thread | deliberately **instead of** Node's `vm` (explicitly not a security boundary) and instead of `isolated-vm` (native compilation in the container); the engine is loaded only on the first run |
| 2026-08-27 | `node-html-parser` (pulls in `css-select`, `entities`) | MIT (transitively BSD-2-Clause/ISC) | HTML extraction in the `html_extract` step (ADR 0108) | Deliberately instead of `cheerio`: that one pulls in `undici`, a **second** HTTP client next to the SSRF-protected `performHttpRequest`, which is exactly a way around the guardrail |
| 2026-09-07 | `pino` | MIT | Structured logger: one line per request with request ID, in **every** environment (ADR 0140/0144) | replaces `morgan` (removed); was already in the tree as a transitive dependency of `nodemailer` |
| 2026-09-09 | `highspy` | MIT | LP/MILP in the Morfira Solver (ADR 0151) | Python binding to HiGHS; runs **not** in apps but in the separate Solver container |
| 2026-10-02 | `style-mod` | MIT | Directly instead of only transitively: `lib/codemirror-csp.ts` attaches the styles of the CodeMirror editors as a constructed stylesheet, because the CSP (`style-src 'self'`, ADR 0096) blocks the library's `<style>` element | the same version that `@codemirror/view` pulls in anyway — one copy in the JavaScript bundle, otherwise the redirection would have no effect |
| 2026-09-09 | `ortools` | Apache-2.0 | CP-SAT in the Morfira Solver (ADR 0151) | Google OR-Tools; a large wheel (~100 MB) — which is exactly why it is a separate service and not a Core plugin |
| 2026-09-09 | `fastapi`, `uvicorn`, `httpx` | MIT / BSD-3-Clause | HTTP layer of the Solver service | the same choice as Morfira Core |
| 2026-10-02 | `node-sql-parser` | Apache-2.0 | SQL text → syntax tree for the graphical SQL draft (round trip text ↔ graphic, ADR 0206) | only the dialect-specific builds (`build/postgresql` etc.), loaded dynamically in the frontend; no build scripts |
| 2026-10-06 | `node-sql-parser` (backend) | Apache-2.0 | Provably rewrite table names in SQL (syntax tree comparison, ADR 0235) | only `build/postgresql`, pinned to 5.4.0 as in the frontend; no build scripts |
| 2026-10-06 | `fflate` | MIT | App with data as a ZIP package (ADR 0241): export and import as a stream in the backend, preview of the package header in the browser | was already in the tree transitively (same version 0.8.3), now direct in backend and frontend; no build scripts, no dependencies |
| 2026-10-15 | `@node-rs/argon2` | MIT | Password hash of the local user accounts (Argon2id, ADR 0280) | 2.0.2; precompiled per platform as an optional dependency (among others `linux-x64-musl`, `linux-arm64-musl` for Alpine) — no node-gyp, no build scripts, no `allowBuilds` entry |
| 2026-10-21 | `nodemailer` 10 (previously 8), without `@types/nodemailer` | MIT-0 | Sending email (`services/email.ts`); major jump because of security findings | MIT-0 = MIT without the attribution requirement, permissive and free for commercial use; ships its own types |
| 2026-10-23 | `@pdf-lib/fontkit` 1.1.1 (pulls in `pako`) | MIT | Embedded font in `pdf_export` (ADR 0314): Unicode instead of “?” | `pako` is under MIT and Zlib (both permissive) and is in the tree anyway via `pdf-lib`; a 2021 version, well above the minimum age |
| 2026-10-23 | Font **Liberation Sans 2.1.5** (file, not a package) | SIL OFL 1.1 | `packages/report-renderer/fonts/LiberationSans-Regular.ttf` (until ADR 0318 under `apps/backend/assets/fonts/`), embedded in `pdf_export` (ADR 0314) | Font license: embedding and distributing with software is allowed, just not selling it on its own; the license text sits next to the file. **Not** the copy from `pdfjs-dist` (version 1.07.4 from the time before the OFL) |
| 2026-10-24 | Font **Liberation Sans 2.1.5**, styles Bold, Italic, BoldItalic (files, not a package) | SIL OFL 1.1 | `packages/report-renderer/fonts/`, embedded in every report and thus in the visual part of a ZUGFeRD invoice (ADR 0318) | The same release as the regular style (checksum of the Regular identical to the `fonts-liberation` 2.1.5 package); the license text sits next to the files |
| 2026-10-24 | **veraPDF 1.30.3** (image `verapdf/cli`, by digest) and **Mustang CLI 2.26.0** (Maven Central, by SHA-256) — CI only, not shipped | MPL-2.0/GPL-3.0+ (veraPDF), Apache-2.0 (Mustang) | `scripts/check-zugferd-pdfa.sh`, CI job `zugferd` (ADR 0318) | Verification tools that run only in the throwaway CI container; none of it ends up in a Suite image |
| 2026-10-24 | `fast-xml-parser` 5.11.2 (direct; was already in the tree via `minio`/`webdav`) | MIT | Reader for incoming e-invoices (`services/e-invoice/read/xml.ts`, ADR 0319) | Permissive; version from 2026-09-29, above the minimum age; no new resolution in the lockfile |
| 2026-10-24 | Test files from the **KoSIT XRechnung test suite** and the **Mustang project** (six files, tests only) | Apache-2.0 | `apps/backend/src/__tests__/helpers/eingang/` (origin in `HERKUNFT.md`, ADR 0319) | Taken over unmodified, source named; not shipped |
| 2026-10-23 | `@e-invoice-eu/core` 3.4.0 (pulls in `@cantoo/pdf-lib`, `xmlbuilder2`, `ajv`, `jsonpath-plus`, `@e965/xlsx`, `@esgettext/runtime`, `tmp-promise`, among others) | WTFPL | Generator of the e-invoice in the `e_invoice` step (ADR 0315) | WTFPL is unrestricted; sub-packages MIT, Apache-2.0 (`@e965/xlsx`), BSD-3, ISC, 0BSD, Python-2.0 (`argparse`) — all permissive, `pnpm audit` without findings. Exactly 3.4.0, sub-packages resolved with `minimumReleaseAge` (14 days); 3.4.2 from 2026-11-05. Loads only on demand; the spreadsheet input (LibreOffice) is never used |
| 2026-10-23 | **KoSIT validator 1.6.3** and **XRechnung configuration 2026-08-31** (in the image `morfira-einvoice-validator`, not an npm package) | Apache-2.0 | Validation service for e-invoices (ADR 0316), only in the overlay `docker-compose.morfira.einvoice.yml` | Loaded with a checksum during the build, not in the repo; base image `eclipse-temurin` (GPLv2 with Classpath Exception, like any JRE) |
| 2026-11-26 | **speaches 0.8.3** (image `ghcr.io/speaches-ai/speaches:0.8.3-cpu`, by digest; contains faster-whisper/CTranslate2) and the model **`Systran/faster-whisper-small`** (Whisper weights from OpenAI) — not an npm package | MIT (speaches, faster-whisper, CTranslate2, model); the image additionally contains GPL-3.0 (espeak-ng, phonemizer) — see exception above, corrected 2026-12-02 | Dictation in the notebook (ADR 0522), only in the overlay `docker-compose.morfira.diktat.yml` | Third-party image, not built; `scripts/enable-diktat.sh` downloads the model once from the model hub into a volume, it is not in the repo. Another model (`--model`) has its own license — check before switching |
| 2026-11-02 | `@codemirror/language` | MIT | Directly instead of only transitively: the notebook's live preview (ADR 0381) reads the syntax tree (`syntaxTree`) to hide Markdown characters outside the cursor line | the same version (6.12.3) that `@codemirror/lang-markdown` pulls in anyway — no second copy; only in the lazy-loaded editor |
| 2026-11-10 | `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/node` 2.1.2 (pull in `@modelcontextprotocol/core`), `zod4` = `zod` 4.6.7 as an alias; dev: `@modelcontextprotocol/client` 2.4.0 | Apache-2.0 (MCP), MIT (zod) | MCP endpoint with revision 2026-07-28 alongside 2025 (ADR 0431, finding B14); `zod4` only for the tool schemas in `src/mcp/` | `@modelcontextprotocol/sdk` 1.x stays as a dev dependency: tests and `scripts/mcp-probe.mjs` use it to check the 2025 path with a real 2025 client |
| 2026-11-12 | `js-yaml` 4.3.2 (pulls in `argparse` 2.0.1) | MIT (`argparse`: Python-2.0, already reviewed 2026-10-23) | Directly instead of only transitively: read YAML descriptions (OpenAPI) in the scaffolder's index, in the worker thread with limits (ADR 0444) | the same version that was already in the lockfile via `@e-invoice-eu/core → xmlbuilder2` — no new download, minimum age met; types as a local declaration instead of `@types/js-yaml` |
| 2026-12-02 | `sax` 1.6.0 (transitive: `minio` → `xml2js` 0.6.2 → `sax`; added retroactively) | BlueOak-1.0.0 | Not a new package: noticed during the license review for spike PV1 that it was missing | BlueOak-1.0.0 is a permissive license (use, modification, distribution, also commercial, with a patent grant), no copyleft — compatible with the rule |
| 2026-12-03 | Voice **`Thorsten-Voice/Piper-Thorsten-CC0`** (`de_DE-thorsten_cc0-medium.onnx` + `.onnx.json`, version `9beb8542`, SHA-256 verified) — not an npm package, a model | CC0-1.0 | Read aloud in the bar (ADR 0575), in the dictation service | Trained only on the speaker's own CC0 recordings, no lessac checkpoint in its provenance (the lessac data is released for research only; that rules out most other Piper voices). `scripts/lib/vorlesen_stimme.py` downloads it once from the model hub into the volume, it is not in the repo. Speech is produced via espeak-ng in the third-party image — see exception above |
| 2026-12-09 | Voice **`rhasspy/piper-voices` · `en_US-ljspeech-medium`** (`en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx` + `.onnx.json`, version `3aa81dc9`, SHA-256 verified, 64 MB) — not an npm package, a model | Public domain (dataset and voice); repo metadata MIT | Read aloud in English in the bar (ADR 0575, multilingual AP9), in the dictation service | Dataset LJ Speech: LibriVox recordings, public domain per https://keithito.com/LJ-Speech-Dataset/, “no restrictions on its use”. The voice was trained from scratch by Bryce Beattie, without a lessac or any other checkpoint (MODEL_CARD in the repo; https://brycebeattie.com/files/tts/: “public domain”, “Feel free to use these for any legal and ethical purpose”). Rejected: lessac and every voice fine-tuned from it (research only), ryan and hfc_* (CC BY-NC), alan (Mycroft, all rights reserved). `scripts/lib/vorlesen_stimme.py` downloads it once from the model hub into the volume, it is not in the repo. Speech is produced via espeak-ng in the third-party image — see exception above |
| 2026-12-19 | `unzipper` 0.12.5 via the override `exceljs>unzipper` (transitively `bluebird`, `fs-extra`, `duplexer2`, `node-int64`, `graceful-fs`) | MIT; `duplexer2` BSD-3-Clause; `graceful-fs` ISC | Replaces `unzipper` 0.10.14 under `exceljs` (ADR 0633) | Removes `binary` and the license-less `buffers@0.1.1` from the lockfile and the backend image |
