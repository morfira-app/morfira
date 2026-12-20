/**
 * Factory template “Rechnungen (Handwerk)” (invoices, trades) (ADR 0321) — included by
 * seed-templates.mjs. Own file because, with four tables, six actions and a
 * report, it is larger than any other template.
 *
 * What it assembles are building blocks of phases 0–4: gapless numbers per year (ADR 0259),
 * locking (“Festschreiben”) and retention (ADR 0320), generating and validating e-invoices (ADR 0315–0318), filing
 * with a deadline and sending with proof (ADR 0312/0313/0320), reading incoming invoices (ADR 0319).
 *
 * Domain questions that the business settles with its tax advisor are **settings**,
 * not fixed choices: the invoice type (BT-3) per invoice kind is in app variables.
 *
 * All queries name tables without a schema — they run in the schema of the app that arises from the
 * template (the name is not known until then).
 */

const lay = (items, gridCols = 12) => ({
  default: { version: 3, gridCols, rowHeight: 40, gap: 8, items },
});
const it = (elementId, x, y, w, h) => ({ elementId, x, y, w, h });
const md = (...lines) => lines.join('\n');

/** Linear flow with optional branches: `[id, step, { true?, false?, next? }]`. */
function flow(nodes) {
  const out = [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }];
  const edges = [];
  let y = 0;
  nodes.forEach(([id, step], i) => {
    y += 110;
    out.push({ id, onError: 'abort', position: { x: 0, y }, ...step });
    if (i === 0)
      edges.push({ id: `e-start-${id}`, source: 'start', target: id, sourceHandle: 'out' });
  });
  for (const [id, , links] of nodes) {
    for (const [handle, target] of Object.entries(links ?? {})) {
      edges.push({ id: `e-${id}-${handle}-${target}`, source: id, target, sourceHandle: handle });
    }
  }
  return { nodes: out, edges };
}

// ── Gemeinsame SQL-Bausteine ──────────────────────────────────────────────────────────────────

/** UN/ECE unit codes (BT-130) for the template's units. */
const EINHEIT_CODE = `CASE p.einheit WHEN 'Std' THEN 'HUR' WHEN 'Stk' THEN 'H87' WHEN 'm²' THEN 'MTK'
  WHEN 'm' THEN 'MTR' WHEN 'lfm' THEN 'MTR' WHEN 'kg' THEN 'KGM' WHEN 't' THEN 'TNE' ELSE 'LS' END`;

/** Earlier partial invoices for the same construction site (final invoice: BT-113 and BG-3). */
const ABSCHLAEGE = `FROM rechnungen a
  WHERE r.typ = 'Schlussrechnung' AND a.typ = 'Abschlagsrechnung' AND a.kunde = r.kunde
    AND coalesce(a.bauvorhaben, '') = coalesce(r.bauvorhaben, '')
    AND a.status IN ('Festgeschrieben', 'Versendet', 'Bezahlt') AND a.record_key <> r.record_key`;

/**
 * The contract by BT numbers (ADR 0315) from invoice, customer, line items and the company data of the
 * app variables. `jsonb_strip_nulls` omits empty entries — the contract knows no `null`.
 * The step computes totals itself.
 */
const BT_SQL = `SELECT jsonb_strip_nulls(
  jsonb_build_object(
    'BT-1', r.rechnung_nr,
    'BT-2', to_char(coalesce(r.rechnungsdatum, current_date), 'YYYY-MM-DD'),
    'BT-3', CASE r.typ WHEN 'Abschlagsrechnung' THEN \${app.TYP_ABSCHLAG|}::text
                       WHEN 'Schlussrechnung' THEN \${app.TYP_SCHLUSS|}::text
                       WHEN 'Stornorechnung' THEN \${app.TYP_STORNO|}::text
                       ELSE \${app.TYP_RECHNUNG|}::text END,
    'BT-5', 'EUR',
    'BT-9', to_char(coalesce(r.faellig_am, coalesce(r.rechnungsdatum, current_date) + coalesce(k.zahlungsziel_tage, 14)::int), 'YYYY-MM-DD'),
    'BT-10', coalesce(nullif(k.leitweg_id, ''), nullif(r.bestellnummer, '')),
    'BT-11', nullif(r.bauvorhaben, ''),
    'BT-13', nullif(r.bestellnummer, ''),
    'BT-20', 'Zahlbar ohne Abzug bis ' || to_char(coalesce(r.faellig_am, coalesce(r.rechnungsdatum, current_date) + coalesce(k.zahlungsziel_tage, 14)::int), 'DD.MM.YYYY'),
    'BG-1', CASE WHEN nullif(r.text_oben, '') IS NULL THEN NULL ELSE jsonb_build_array(jsonb_build_object('BT-22', r.text_oben)) END,
    'BG-3', CASE
      WHEN b.record_key IS NOT NULL THEN jsonb_build_array(jsonb_build_object('BT-25', b.rechnung_nr, 'BT-26', to_char(b.rechnungsdatum, 'YYYY-MM-DD')))
      ELSE (SELECT jsonb_agg(jsonb_build_object('BT-25', a.rechnung_nr, 'BT-26', to_char(a.rechnungsdatum, 'YYYY-MM-DD')) ORDER BY a.rechnungsdatum, a.rechnung_nr) ${ABSCHLAEGE})
    END,
    'BT-27', \${app.FIRMA_NAME|}::text,
    'BT-31', nullif(\${app.FIRMA_UST_ID|}::text, ''),
    'BT-32', nullif(\${app.FIRMA_STEUERNUMMER|}::text, ''),
    'BT-34', nullif(\${app.FIRMA_EMAIL|}::text, ''),
    'BT-35', nullif(\${app.FIRMA_STRASSE|}::text, ''),
    'BT-37', nullif(\${app.FIRMA_ORT|}::text, ''),
    'BT-38', nullif(\${app.FIRMA_PLZ|}::text, ''),
    'BT-40', coalesce(nullif(\${app.FIRMA_LAND|}::text, ''), 'DE'),
    'BT-41', nullif(\${app.FIRMA_KONTAKT|}::text, ''),
    'BT-42', nullif(\${app.FIRMA_TELEFON|}::text, ''),
    'BT-43', nullif(\${app.FIRMA_EMAIL|}::text, '')
  ) || jsonb_build_object(
    'BT-44', k.name,
    'BT-46', k.kunden_nr,
    'BT-48', nullif(k.ust_id, ''),
    'BT-49', nullif(k.email, ''),
    'BT-50', nullif(k.strasse, ''),
    'BT-52', nullif(k.ort, ''),
    'BT-53', nullif(k.plz, ''),
    'BT-55', coalesce(nullif(k.land, ''), 'DE'),
    'BT-72', CASE WHEN r.leistung_von IS NOT NULL AND r.leistung_bis IS NOT NULL AND r.leistung_von <> r.leistung_bis THEN NULL
                  ELSE to_char(coalesce(r.leistung_bis, r.leistung_von, r.rechnungsdatum, current_date), 'YYYY-MM-DD') END,
    'BT-73', CASE WHEN r.leistung_von IS NOT NULL AND r.leistung_bis IS NOT NULL AND r.leistung_von <> r.leistung_bis THEN to_char(r.leistung_von, 'YYYY-MM-DD') END,
    'BT-74', CASE WHEN r.leistung_von IS NOT NULL AND r.leistung_bis IS NOT NULL AND r.leistung_von <> r.leistung_bis THEN to_char(r.leistung_bis, 'YYYY-MM-DD') END,
    'BT-81', '58',
    'BG-17', jsonb_build_array(jsonb_build_object('BT-84', replace(\${app.FIRMA_IBAN|}::text, ' ', ''), 'BT-86', nullif(\${app.FIRMA_BIC|}::text, ''))),
    'BT-113', (SELECT nullif(sum(a.brutto), 0) ${ABSCHLAEGE}),
    'BG-25', (SELECT jsonb_agg(jsonb_build_object(
        'BT-126', coalesce(p.pos::text, left(p.record_key, 8)),
        'BT-153', p.bezeichnung,
        'BT-129', p.menge,
        'BT-130', ${EINHEIT_CODE},
        'BT-146', p.einzelpreis,
        'BT-151', CASE WHEN r.steuerschuldnerschaft_13b THEN 'AE' WHEN coalesce(p.ust_satz, 19) = 0 THEN 'Z' ELSE 'S' END,
        'BT-152', CASE WHEN r.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(p.ust_satz, 19) END
      ) ORDER BY p.pos) FROM positionen p WHERE p.rechnung = r.record_key)
  )
) AS bt,
  r.status, r.typ, k.art AS kunde_art, k.rechnungsformat, k.email AS kunde_email,
  CASE WHEN k.art = 'Öffentlich' OR k.rechnungsformat = 'XRechnung' THEN 'ja' ELSE 'nein' END AS xrechnung,
  (SELECT count(*) FROM positionen p WHERE p.rechnung = r.record_key) AS positionen
FROM rechnungen r
JOIN kunden k ON k.record_key = r.kunde
LEFT JOIN rechnungen b ON b.record_key = r.bezug
WHERE r.record_key = \${params.rechnung}`;

/** Totals as the step computes them: rounded per line, tax per rate. */
const SUMMEN_SQL = `UPDATE rechnungen r SET
  netto = s.netto,
  umsatzsteuer = s.ust,
  brutto = s.netto + s.ust,
  abschlaege = coalesce(s.abschlaege, 0),
  zahlbetrag = s.netto + s.ust - coalesce(s.abschlaege, 0),
  arbeitskosten_35a = s.arbeit,
  rechnungsdatum = coalesce(r.rechnungsdatum, current_date),
  faellig_am = coalesce(r.faellig_am, coalesce(r.rechnungsdatum, current_date) + s.ziel),
  pruefung = \${vars.pruefung.status}::text,
  status = 'Festgeschrieben'
FROM (
  SELECT
    coalesce(sum(round(p.menge * p.einzelpreis, 2)), 0) AS netto,
    coalesce((SELECT sum(round(n.netto * n.satz / 100, 2)) FROM (
      SELECT CASE WHEN r2.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(q.ust_satz, 19) END AS satz,
             sum(round(q.menge * q.einzelpreis, 2)) AS netto
        FROM positionen q JOIN rechnungen r2 ON r2.record_key = q.rechnung
       WHERE q.rechnung = \${params.rechnung} GROUP BY 1) n), 0) AS ust,
    (SELECT sum(a.brutto) FROM rechnungen r4 JOIN rechnungen a ON a.kunde = r4.kunde
      WHERE r4.record_key = \${params.rechnung} AND r4.typ = 'Schlussrechnung' AND a.typ = 'Abschlagsrechnung'
        AND coalesce(a.bauvorhaben, '') = coalesce(r4.bauvorhaben, '')
        AND a.status IN ('Festgeschrieben', 'Versendet', 'Bezahlt') AND a.record_key <> r4.record_key) AS abschlaege,
    coalesce(sum(round(p.menge * p.einzelpreis * (1 + CASE WHEN rr.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(p.ust_satz, 19) END / 100.0), 2))
      FILTER (WHERE p.art = 'Arbeit'), 0) AS arbeit,
    (SELECT coalesce(k.zahlungsziel_tage, 14)::int FROM rechnungen r3 JOIN kunden k ON k.record_key = r3.kunde WHERE r3.record_key = \${params.rechnung}) AS ziel
  FROM rechnungen rr LEFT JOIN positionen p ON p.rechnung = rr.record_key
  WHERE rr.record_key = \${params.rechnung}
  GROUP BY rr.record_key
) s
WHERE r.record_key = \${params.rechnung} AND r.status = 'Entwurf'`;

/** Header for report and mail — amounts already formatted the German way. */
const KOPF_SQL = `SELECT r.rechnung_nr, r.typ, r.status, k.name AS kunde_name, k.kunden_nr, k.email AS kunde_email,
  coalesce(k.strasse, '') AS kunde_strasse, trim(coalesce(k.plz, '') || ' ' || coalesce(k.ort, '')) AS kunde_plz_ort,
  k.rechnungsformat, k.art AS kunde_art,
  to_char(coalesce(r.rechnungsdatum, current_date), 'DD.MM.YYYY') AS datum,
  to_char(coalesce(r.faellig_am, coalesce(r.rechnungsdatum, current_date) + coalesce(k.zahlungsziel_tage, 14)::int), 'DD.MM.YYYY') AS faellig,
  CASE WHEN r.leistung_von IS NOT NULL AND r.leistung_bis IS NOT NULL AND r.leistung_von <> r.leistung_bis
       THEN to_char(r.leistung_von, 'DD.MM.YYYY') || ' – ' || to_char(r.leistung_bis, 'DD.MM.YYYY')
       ELSE to_char(coalesce(r.leistung_bis, r.leistung_von, r.rechnungsdatum, current_date), 'DD.MM.YYYY') END AS leistung,
  coalesce(nullif(r.bauvorhaben, ''), '–') AS bauvorhaben,
  coalesce(nullif(r.text_oben, ''), '') AS text_oben,
  translate(to_char(s.netto, 'FM999G999G990D00'), ',.', '.,') AS netto_t,
  translate(to_char(s.ust, 'FM999G999G990D00'), ',.', '.,') AS ust_t,
  translate(to_char(s.netto + s.ust, 'FM999G999G990D00'), ',.', '.,') AS brutto_t,
  translate(to_char(s.netto + s.ust - coalesce(s.abschlaege, 0), 'FM999G999G990D00'), ',.', '.,') AS zahlbetrag_t,
  CASE WHEN coalesce(s.abschlaege, 0) > 0 THEN 'abzüglich geleisteter Abschläge: ' || translate(to_char(s.abschlaege, 'FM999G999G990D00'), ',.', '.,') || ' €' ELSE '' END AS abschlaege_t,
  CASE WHEN r.steuerschuldnerschaft_13b THEN 'Steuerschuldnerschaft des Leistungsempfängers (§ 13b UStG). Die Umsatzsteuer schuldet der Leistungsempfänger.' ELSE '' END AS hinweis_13b,
  CASE WHEN k.art = 'Privat' AND s.arbeit > 0 THEN 'Im Rechnungsbetrag enthaltene Arbeitskosten (§ 35a EStG): ' || translate(to_char(s.arbeit, 'FM999G999G990D00'), ',.', '.,') || ' €' ELSE '' END AS hinweis_35a,
  CASE WHEN k.art = 'Privat' THEN 'Bitte bewahren Sie diese Rechnung zwei Jahre auf (§ 14 Abs. 4 Nr. 9 UStG).' ELSE '' END AS hinweis_aufbewahrung,
  CASE WHEN b.record_key IS NOT NULL THEN 'Bezieht sich auf Rechnung ' || b.rechnung_nr || ' vom ' || to_char(b.rechnungsdatum, 'DD.MM.YYYY') || '.' ELSE '' END AS hinweis_bezug,
  CASE r.typ WHEN 'Stornorechnung' THEN 'Stornorechnung' WHEN 'Abschlagsrechnung' THEN 'Abschlagsrechnung' WHEN 'Schlussrechnung' THEN 'Schlussrechnung' ELSE 'Rechnung' END AS titel
FROM rechnungen r
JOIN kunden k ON k.record_key = r.kunde
LEFT JOIN rechnungen b ON b.record_key = r.bezug
CROSS JOIN LATERAL (
  SELECT
    coalesce((SELECT sum(round(p.menge * p.einzelpreis, 2)) FROM positionen p WHERE p.rechnung = r.record_key), 0) AS netto,
    coalesce((SELECT sum(round(n.netto * n.satz / 100, 2)) FROM (
      SELECT CASE WHEN r.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(q.ust_satz, 19) END AS satz,
             sum(round(q.menge * q.einzelpreis, 2)) AS netto
        FROM positionen q WHERE q.rechnung = r.record_key GROUP BY 1) n), 0) AS ust,
    (SELECT sum(a.brutto) ${ABSCHLAEGE}) AS abschlaege,
    coalesce((SELECT sum(round(p.menge * p.einzelpreis * (1 + CASE WHEN r.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(p.ust_satz, 19) END / 100.0), 2))
      FROM positionen p WHERE p.rechnung = r.record_key AND p.art = 'Arbeit'), 0) AS arbeit
) s
WHERE r.record_key = \${params.rechnung}`;

const POSITIONEN_SQL = `SELECT coalesce(p.pos::text, '') AS pos, p.bezeichnung, p.menge, p.einheit,
  p.einzelpreis, round(p.menge * p.einzelpreis, 2) AS gesamt,
  CASE WHEN r.steuerschuldnerschaft_13b THEN '0' ELSE coalesce(p.ust_satz, 19)::text END || ' %' AS ust
FROM positionen p JOIN rechnungen r ON r.record_key = p.rechnung
WHERE p.rechnung = \${params.rechnung}
ORDER BY p.pos`;

const RECHNUNG_PARAM = [{ key: 'rechnung', type: 'text', label: 'Rechnung', required: true }];

const hinweis = (title, body) => ({ type: 'notify', level: 'warning', title, body });

// ── Aktionen ────────────────────────────────────────────────────────────────────────────────

const aktionVorschau = {
  name: 'Rechnung als PDF',
  description:
    'Erzeugt die Rechnung als PDF (Bericht „Rechnung") — für jeden Stand, auch den Entwurf. Schreibt nichts.',
  config: {
    params: RECHNUNG_PARAM,
    ...flow([
      [
        'kopf',
        { name: 'Kopf lesen', type: 'query', query: KOPF_SQL, resultKey: 'kopf' },
        { out: 'pos' },
      ],
      [
        'pos',
        { name: 'Positionen lesen', type: 'query', query: POSITIONEN_SQL, resultKey: 'positionen' },
        { out: 'pdf' },
      ],
      [
        'pdf',
        {
          name: 'PDF erzeugen',
          type: 'render_report',
          _reportName: 'Rechnung',
          filename: '${vars.kopf.0.rechnung_nr}.pdf',
        },
      ],
    ]),
  },
};

const aktionFestschreiben = {
  name: 'Rechnung festschreiben',
  description:
    'Prüft die Rechnung als E-Rechnung (Pflichtangaben und Prüfdienst) und schreibt sie danach fest: Summen werden eingetragen, Kopf und Positionen sind ab dann unveränderlich und acht Jahre aufzubewahren. Korrektur nur noch per Storno.',
  config: {
    params: RECHNUNG_PARAM,
    ...flow([
      [
        'lesen',
        { name: 'Rechnung lesen', type: 'query', query: BT_SQL, resultKey: 'rechnung' },
        { out: 'entwurf' },
      ],
      [
        'entwurf',
        {
          name: 'Nur Entwürfe',
          type: 'condition',
          left: '${vars.rechnung.0.status}',
          operator: '==',
          right: 'Entwurf',
          onFalse: 'continue',
        },
        { true: 'positionen', false: 'kein-entwurf' },
      ],
      [
        'positionen',
        {
          name: 'Mindestens eine Position',
          type: 'condition',
          left: '${vars.rechnung.0.positionen}',
          operator: '>',
          right: '0',
          onFalse: 'continue',
        },
        { true: 'format', false: 'leer' },
      ],
      [
        'format',
        {
          name: 'XRechnung oder EN 16931?',
          type: 'condition',
          left: '${vars.rechnung.0.xrechnung}',
          operator: '==',
          right: 'ja',
          onFalse: 'continue',
        },
        { true: 'pruefen-xr', false: 'pruefen-en' },
      ],
      [
        'pruefen-xr',
        {
          name: 'Prüfen (XRechnung)',
          type: 'e_invoice',
          sourceKey: 'rechnung.0.bt',
          format: 'xrechnung-cii',
          resultKey: 'pruefung',
        },
        { out: 'sperren' },
      ],
      [
        'pruefen-en',
        {
          name: 'Prüfen (EN 16931)',
          type: 'e_invoice',
          sourceKey: 'rechnung.0.bt',
          format: 'cii',
          resultKey: 'pruefung',
        },
        { out: 'sperren' },
      ],
      [
        'sperren',
        {
          name: 'Positionen festschreiben',
          type: 'write',
          query: `UPDATE positionen SET gesperrt = true WHERE rechnung = \${params.rechnung}`,
        },
        { out: 'kopf' },
      ],
      [
        'kopf',
        { name: 'Rechnung festschreiben', type: 'write', query: SUMMEN_SQL },
        { out: 'fertig' },
      ],
      [
        'fertig',
        {
          type: 'notify',
          level: 'success',
          title: 'Rechnung ${vars.rechnung.0.bt.BT-1} festgeschrieben',
          body: 'Geprüft (${vars.pruefung.status}). Kopf und Positionen sind jetzt unveränderlich.',
        },
      ],
      [
        'kein-entwurf',
        hinweis(
          'Nicht festgeschrieben',
          'Die Rechnung ist kein Entwurf mehr (Status: ${vars.rechnung.0.status}).'
        ),
      ],
      ['leer', hinweis('Nicht festgeschrieben', 'Die Rechnung hat noch keine Positionen.')],
    ]),
  },
};

const aktionVersenden = {
  name: 'Rechnung versenden',
  description:
    'Erzeugt die Rechnung im Format des Kunden (ZUGFeRD, XRechnung oder PDF), legt sie mit acht Jahren Aufbewahrungsfrist ab, schickt sie per E-Mail und trägt den Versandnachweis ein. Nur für festgeschriebene Rechnungen.',
  config: {
    params: RECHNUNG_PARAM,
    ...flow([
      [
        'lesen',
        { name: 'Rechnung lesen', type: 'query', query: BT_SQL, resultKey: 'rechnung' },
        { out: 'fest' },
      ],
      [
        'fest',
        {
          name: 'Nur Festgeschriebene',
          type: 'condition',
          left: '${vars.rechnung.0.status}',
          operator: '==',
          right: 'Festgeschrieben',
          onFalse: 'continue',
        },
        { true: 'mail', false: 'nicht-fest' },
      ],
      [
        'mail',
        {
          name: 'E-Mail-Adresse vorhanden',
          type: 'condition',
          left: '${vars.rechnung.0.kunde_email}',
          operator: 'not_empty',
          onFalse: 'continue',
        },
        { true: 'kopf', false: 'ohne-mail' },
      ],
      [
        'kopf',
        { name: 'Kopf lesen', type: 'query', query: KOPF_SQL, resultKey: 'kopf' },
        { out: 'pos' },
      ],
      [
        'pos',
        { name: 'Positionen lesen', type: 'query', query: POSITIONEN_SQL, resultKey: 'positionen' },
        { out: 'pdf' },
      ],
      [
        'pdf',
        {
          name: 'Rechnung als PDF',
          type: 'render_report',
          _reportName: 'Rechnung',
          filename: '${vars.kopf.0.rechnung_nr}.pdf',
        },
        { out: 'format' },
      ],
      [
        'format',
        {
          name: 'Format des Kunden',
          type: 'switch',
          field: '${vars.kopf.0.rechnungsformat}',
          cases: [
            { value: 'XRechnung', handle: 'xrechnung' },
            { value: 'PDF', handle: 'pdf' },
          ],
          defaultHandle: 'zugferd',
        },
        { zugferd: 'zugferd', xrechnung: 'xrechnung', pdf: 'ablegen' },
      ],
      [
        'zugferd',
        {
          name: 'ZUGFeRD erzeugen',
          type: 'e_invoice',
          sourceKey: 'rechnung.0.bt',
          format: 'zugferd',
          pdf: { source: 'artifact' },
          resultKey: 'erechnung',
        },
        { out: 'ablegen' },
      ],
      [
        'xrechnung',
        {
          name: 'XRechnung erzeugen',
          type: 'e_invoice',
          sourceKey: 'rechnung.0.bt',
          format: 'xrechnung-cii',
          resultKey: 'erechnung',
        },
        { out: 'ablegen' },
      ],
      [
        'ablegen',
        {
          name: 'Beleg ablegen (8 Jahre)',
          type: 'save_resource',
          retainYears: 8,
          resultKey: 'beleg',
        },
        { out: 'senden' },
      ],
      [
        'senden',
        {
          name: 'Per E-Mail senden',
          type: 'send_email',
          to: '${vars.kopf.0.kunde_email}',
          subject: '${vars.kopf.0.titel} ${vars.kopf.0.rechnung_nr} — ${app.FIRMA_NAME}',
          body: md(
            'Guten Tag,',
            '',
            'anbei erhalten Sie unsere ${vars.kopf.0.titel} ${vars.kopf.0.rechnung_nr} vom ${vars.kopf.0.datum} über ${vars.kopf.0.zahlbetrag_t} €, zahlbar bis ${vars.kopf.0.faellig}.',
            '',
            'Mit freundlichen Grüßen',
            '${app.FIRMA_NAME}'
          ),
          attachments: [{ source: 'artifact' }],
          resultKey: 'versand',
        },
        { out: 'nachweis' },
      ],
      [
        'nachweis',
        {
          name: 'Versandnachweis eintragen',
          type: 'write',
          query: `UPDATE rechnungen SET status = 'Versendet', versendet_am = now(),
  versendet_an = \${vars.versand.to}::text, nachricht_id = \${vars.versand.messageId}::text, beleg_url = \${vars.beleg.url}::text
WHERE record_key = \${params.rechnung} AND status = 'Festgeschrieben'`,
        },
        { out: 'fertig' },
      ],
      [
        'fertig',
        {
          type: 'notify',
          level: 'success',
          title: 'Rechnung ${vars.kopf.0.rechnung_nr} versendet',
          body: 'An ${vars.versand.to}; abgelegt bis ${vars.beleg.retainUntil}.',
        },
      ],
      [
        'nicht-fest',
        hinweis(
          'Nicht versendet',
          'Versendet wird nur eine festgeschriebene Rechnung (Status: ${vars.rechnung.0.status}).'
        ),
      ],
      ['ohne-mail', hinweis('Nicht versendet', 'Beim Kunden ist keine E-Mail-Adresse hinterlegt.')],
    ]),
  },
};

const aktionStornieren = {
  name: 'Rechnung stornieren',
  description:
    'Legt zu einer festgeschriebenen Rechnung eine Stornorechnung als Entwurf an (alle Positionen mit umgekehrtem Vorzeichen, Verweis auf die Rechnung) und setzt die Rechnung auf „Storniert". Die Stornorechnung wird danach wie jede Rechnung festgeschrieben und versendet.',
  config: {
    params: RECHNUNG_PARAM,
    ...flow([
      [
        'lesen',
        {
          name: 'Rechnung lesen',
          type: 'query',
          query: `SELECT status, typ, rechnung_nr FROM rechnungen WHERE record_key = \${params.rechnung}`,
          resultKey: 'rechnung',
        },
        { out: 'art' },
      ],
      [
        'art',
        {
          name: 'Keine Stornorechnung',
          type: 'condition',
          left: '${vars.rechnung.0.typ}',
          operator: '!=',
          right: 'Stornorechnung',
          onFalse: 'continue',
        },
        { true: 'stand', false: 'storno-von-storno' },
      ],
      [
        'stand',
        {
          name: 'Nur Festgeschriebene, Versendete, Bezahlte',
          type: 'condition',
          left: '${vars.rechnung.0.status}',
          operator: '!=',
          right: 'Entwurf',
          onFalse: 'continue',
        },
        { true: 'stand2', false: 'entwurf' },
      ],
      [
        'stand2',
        {
          name: 'Nicht schon storniert',
          type: 'condition',
          left: '${vars.rechnung.0.status}',
          operator: '!=',
          right: 'Storniert',
          onFalse: 'continue',
        },
        { true: 'anlegen', false: 'schon' },
      ],
      [
        'anlegen',
        {
          name: 'Stornorechnung anlegen',
          type: 'write',
          query: `WITH neu AS (
  INSERT INTO rechnungen (typ, status, kunde, rechnungsdatum, leistung_von, leistung_bis, bauvorhaben,
                          bestellnummer, steuerschuldnerschaft_13b, bezug, text_oben)
  SELECT 'Stornorechnung', 'Entwurf', kunde, current_date, leistung_von, leistung_bis, bauvorhaben,
         bestellnummer, steuerschuldnerschaft_13b, record_key, 'Storno zu Rechnung ' || rechnung_nr
    FROM rechnungen WHERE record_key = \${params.rechnung} AND status NOT IN ('Entwurf', 'Storniert', 'Verworfen')
  RETURNING record_key
)
INSERT INTO positionen (rechnung, pos, art, bezeichnung, menge, einheit, einzelpreis, ust_satz)
SELECT neu.record_key, p.pos, p.art, p.bezeichnung, -p.menge, p.einheit, p.einzelpreis, p.ust_satz
  FROM positionen p, neu WHERE p.rechnung = \${params.rechnung}`,
        },
        { out: 'markieren' },
      ],
      [
        'markieren',
        {
          name: 'Rechnung auf Storniert',
          type: 'write',
          query: `UPDATE rechnungen SET status = 'Storniert' WHERE record_key = \${params.rechnung}
  AND status IN ('Festgeschrieben', 'Versendet', 'Bezahlt')`,
        },
        { out: 'fertig' },
      ],
      [
        'fertig',
        {
          type: 'notify',
          level: 'success',
          title: 'Stornorechnung angelegt',
          body: 'Zu ${vars.rechnung.0.rechnung_nr} steht eine Stornorechnung als Entwurf bereit — bitte festschreiben und versenden.',
        },
      ],
      [
        'storno-von-storno',
        hinweis('Nicht storniert', 'Eine Stornorechnung wird nicht storniert.'),
      ],
      [
        'entwurf',
        hinweis(
          'Nicht storniert',
          'Ein Entwurf wird nicht storniert, sondern geändert oder verworfen.'
        ),
      ],
      ['schon', hinweis('Nicht storniert', 'Die Rechnung ist schon storniert.')],
    ]),
  },
};

const aktionVerwerfen = {
  name: 'Entwurf verwerfen',
  description:
    'Setzt einen Entwurf auf „Verworfen", statt ihn zu löschen — seine Nummer bleibt belegt, die Nummernfolge lückenlos.',
  config: {
    params: RECHNUNG_PARAM,
    ...flow([
      [
        'verwerfen',
        {
          name: 'Verwerfen',
          type: 'write',
          query: `UPDATE rechnungen SET status = 'Verworfen' WHERE record_key = \${params.rechnung} AND status = 'Entwurf'`,
          resultKey: 'anzahl',
        },
      ],
    ]),
  },
};

const aktionEingang = {
  name: 'Eingangsrechnung lesen',
  description:
    'Liest eine hochgeladene Rechnung: Ist es eine E-Rechnung (XRechnung oder ZUGFeRD), werden Lieferant, Nummer, Datum und Beträge übernommen und vom Prüfdienst geprüft; sonst entsteht ein Eintrag zum Erfassen von Hand. Das Original wird mit acht Jahren Aufbewahrungsfrist abgelegt.',
  config: {
    params: [{ key: 'datei', type: 'text', label: 'Datei (Ressource)', required: true }],
    ...flow([
      [
        'lesen',
        {
          name: 'Rechnung lesen',
          type: 'e_invoice_read',
          file: { source: 'resource', resourceId: '${params.datei}' },
          validation: 'auto',
          render: true,
          resultKey: 'eingang',
        },
        { out: 'laden' },
      ],
      [
        'laden',
        {
          name: 'Original laden',
          type: 'load_resource',
          resourceId: '${params.datei}',
          resultKey: 'original',
        },
        { out: 'ablegen' },
      ],
      [
        'ablegen',
        {
          name: 'Original ablegen (8 Jahre)',
          type: 'save_resource',
          sourceKey: 'original',
          retainYears: 8,
          resultKey: 'beleg',
        },
        { out: 'art' },
      ],
      [
        'art',
        {
          name: 'E-Rechnung?',
          type: 'condition',
          left: '${vars.eingang.kind}',
          operator: '==',
          right: 'e-invoice',
          onFalse: 'continue',
        },
        { true: 'ansicht', false: 'von-hand' },
      ],
      [
        'ansicht',
        {
          name: 'Ansicht ablegen',
          type: 'save_resource',
          sourceKey: 'eingang.view',
          retainYears: 8,
          resultKey: 'ansicht',
        },
        { out: 'eintragen' },
      ],
      [
        'eintragen',
        {
          name: 'Eingangsrechnung eintragen',
          type: 'write',
          query: `INSERT INTO eingangsrechnungen (lieferant, rechnungsnummer, rechnungsdatum, faellig_am, netto, brutto,
  zahlbetrag, waehrung, pruefung, status, datei, ansicht, pruefsumme)
VALUES (\${vars.eingang.seller|}::text, \${vars.eingang.invoiceNumber|}::text, nullif(\${vars.eingang.invoice.BT-2|}::text, '')::date,
  nullif(\${vars.eingang.dueDate|}::text, '')::date, nullif(\${vars.eingang.invoice.BT-109|}::text, '')::numeric,
  nullif(\${vars.eingang.invoice.BT-112|}::text, '')::numeric, nullif(\${vars.eingang.payable|}::text, '')::numeric,
  \${vars.eingang.currency|}::text,
  CASE \${vars.eingang.status|}::text WHEN 'valid' THEN 'gültig' WHEN 'invalid' THEN 'abgelehnt' ELSE 'nicht geprüft' END,
  'Neu', \${vars.beleg.url|}::text, \${vars.ansicht.url|}::text, \${vars.eingang.sha256|}::text)`,
        },
        { out: 'fertig' },
      ],
      [
        'fertig',
        {
          type: 'notify',
          level: 'success',
          title: 'Eingangsrechnung ${vars.eingang.invoiceNumber} übernommen',
          body: '${vars.eingang.seller} — Prüfung: ${vars.eingang.status}.',
        },
      ],
      [
        'von-hand',
        {
          name: 'Zum Erfassen eintragen',
          type: 'write',
          query: `INSERT INTO eingangsrechnungen (lieferant, pruefung, status, datei, pruefsumme, notiz)
VALUES ('(bitte erfassen)', 'keine E-Rechnung', 'Neu', \${vars.beleg.url|}::text, \${vars.eingang.sha256|}::text, \${vars.eingang.reason|}::text)`,
        },
        { out: 'von-hand-hinweis' },
      ],
      [
        'von-hand-hinweis',
        hinweis(
          'Keine E-Rechnung erkannt',
          'Die Datei ist abgelegt; bitte Lieferant, Nummer und Beträge von Hand erfassen. (${vars.eingang.reason})'
        ),
      ],
    ]),
  },
};

// ── Bericht ──────────────────────────────────────────────────────────────────────────────────

const text = (id, content, extra = {}) => ({
  id,
  type: 'text',
  align: 'left',
  color: '#111827',
  bold: false,
  italic: false,
  fontSize: 9,
  content,
  ...extra,
});

const bericht = {
  name: 'Rechnung',
  description:
    'Druckbare Rechnung — auch der lesbare Teil der ZUGFeRD-Rechnung. Daten aus den Aktionen (vars.kopf, vars.positionen), Firmendaten aus den App-Variablen.',
  config: {
    page: {
      size: 'A4',
      orientation: 'portrait',
      margin: { top: 40, left: 48, right: 40, bottom: 40 },
    },
    blocks: [
      {
        id: 'firma',
        type: 'heading',
        level: 1,
        align: 'left',
        color: '#111827',
        content: '${app.FIRMA_NAME}',
      },
      text(
        'absender',
        '${app.FIRMA_NAME} · ${app.FIRMA_STRASSE} · ${app.FIRMA_PLZ} ${app.FIRMA_ORT}',
        { color: '#6b7280', fontSize: 7 }
      ),
      text(
        'empfaenger',
        '${vars.kopf.0.kunde_name}\n${vars.kopf.0.kunde_strasse}\n${vars.kopf.0.kunde_plz_ort}',
        {
          fontSize: 11,
        }
      ),
      {
        id: 'titel',
        type: 'heading',
        level: 2,
        align: 'left',
        color: '#111827',
        content: '${vars.kopf.0.titel} ${vars.kopf.0.rechnung_nr}',
      },
      {
        id: 'daten',
        type: 'keyValue',
        color: '#111827',
        fontSize: 9,
        labelWidth: 120,
        rows: [
          { label: 'Rechnungsdatum', value: '${vars.kopf.0.datum}' },
          { label: 'Leistung', value: '${vars.kopf.0.leistung}' },
          { label: 'Kundennummer', value: '${vars.kopf.0.kunden_nr}' },
          { label: 'Bauvorhaben', value: '${vars.kopf.0.bauvorhaben}' },
          { label: 'Fällig am', value: '${vars.kopf.0.faellig}' },
        ],
      },
      text('einleitung', '${vars.kopf.0.text_oben}'),
      {
        id: 'positionen',
        type: 'table',
        sourceKey: 'positionen',
        striped: true,
        fontSize: 8,
        showSummary: true,
        columns: [
          {
            field: 'pos',
            header: 'Pos.',
            width: 30,
            align: 'right',
            format: 'text',
            summary: 'none',
          },
          {
            field: 'bezeichnung',
            header: 'Leistung',
            width: 220,
            align: 'left',
            format: 'text',
            summary: 'none',
          },
          {
            field: 'menge',
            header: 'Menge',
            width: 45,
            align: 'right',
            format: 'number',
            summary: 'none',
          },
          {
            field: 'einheit',
            header: 'Einh.',
            width: 35,
            align: 'left',
            format: 'text',
            summary: 'none',
          },
          {
            field: 'einzelpreis',
            header: 'Einzelpreis',
            width: 60,
            align: 'right',
            format: 'currency',
            summary: 'none',
          },
          {
            field: 'ust',
            header: 'USt',
            width: 35,
            align: 'right',
            format: 'text',
            summary: 'none',
          },
          {
            field: 'gesamt',
            header: 'Gesamt',
            width: 65,
            align: 'right',
            format: 'currency',
            summary: 'sum',
          },
        ],
      },
      {
        id: 'summen',
        type: 'keyValue',
        color: '#111827',
        fontSize: 10,
        labelWidth: 330,
        rows: [
          { label: 'Summe netto', value: '${vars.kopf.0.netto_t} €' },
          { label: 'Umsatzsteuer', value: '${vars.kopf.0.ust_t} €' },
          { label: 'Rechnungsbetrag', value: '${vars.kopf.0.brutto_t} €' },
        ],
      },
      text('abschlaege', '${vars.kopf.0.abschlaege_t}', { align: 'right' }),
      text('zahlbetrag', 'Zahlbetrag: ${vars.kopf.0.zahlbetrag_t} €', {
        align: 'right',
        bold: true,
        fontSize: 10,
      }),
      text('bezug', '${vars.kopf.0.hinweis_bezug}'),
      text('p13b', '${vars.kopf.0.hinweis_13b}', { bold: true }),
      text('p35a', '${vars.kopf.0.hinweis_35a}'),
      text('aufbewahren', '${vars.kopf.0.hinweis_aufbewahrung}'),
      text(
        'zahlung',
        'Bitte überweisen Sie den Zahlbetrag bis zum ${vars.kopf.0.faellig} unter Angabe der Rechnungsnummer ${vars.kopf.0.rechnung_nr} auf unser Konto IBAN ${app.FIRMA_IBAN} (${app.FIRMA_BANK}).'
      ),
      { id: 'linie', type: 'divider', color: '#d1d5db' },
      text(
        'fuss',
        '${app.FIRMA_NAME} · ${app.FIRMA_STRASSE} · ${app.FIRMA_PLZ} ${app.FIRMA_ORT} · Telefon ${app.FIRMA_TELEFON} · ${app.FIRMA_EMAIL}\nSteuernummer ${app.FIRMA_STEUERNUMMER} · USt-IdNr. ${app.FIRMA_UST_ID} · ${app.FIRMA_REGISTER}',
        { align: 'center', color: '#6b7280', fontSize: 7 }
      ),
    ],
  },
};

// ── Datenmodell ──────────────────────────────────────────────────────────────────────────────

const STATUS = ['Entwurf', 'Festgeschrieben', 'Versendet', 'Bezahlt', 'Storniert', 'Verworfen'];
const GESPERRT = ['Festgeschrieben', 'Versendet', 'Bezahlt', 'Storniert', 'Verworfen'];

const schemas = [
  {
    collection: 'kunden',
    keyField: 'kunden_nr',
    description:
      'Eine Zeile je Kunde — Geschäftskunde, Privatkunde oder öffentlicher Auftraggeber.',
    fields: [
      {
        name: 'kunden_nr',
        label: 'Kundennummer',
        type: 'text',
        auto: { kind: 'sequence', format: 'K-{0000}' },
      },
      { name: 'name', label: 'Name', type: 'text', required: true },
      {
        name: 'art',
        label: 'Kundenart',
        type: 'select',
        options: ['Gewerbe', 'Privat', 'Öffentlich'],
        default: 'Gewerbe',
        description:
          'Gewerbe: E-Rechnung ist Pflicht (ab 2027/2028). Privat: PDF genügt, mit Hinweisen nach § 14 UStG und § 35a EStG. Öffentlich: XRechnung mit Leitweg-ID.',
      },
      { name: 'ansprechpartner', label: 'Ansprechpartner', type: 'text' },
      { name: 'strasse', label: 'Straße', type: 'text' },
      { name: 'plz', label: 'PLZ', type: 'text' },
      { name: 'ort', label: 'Ort', type: 'text' },
      {
        name: 'land',
        label: 'Land',
        type: 'text',
        default: 'DE',
        description: 'Zweistelliger Ländercode (DE, AT, …).',
      },
      {
        name: 'email',
        label: 'E-Mail (Rechnungen)',
        type: 'text',
        description:
          'An diese Adresse geht die Rechnung. Bund: die Einreichungs-Adresse aus Ihrem Konto bei der OZG-RE (einmal registrieren, Kanal E-Mail freischalten). Länder und Kommunen: Vorgabe ihres Rechnungseingangs.',
      },
      { name: 'telefon', label: 'Telefon', type: 'text' },
      { name: 'ust_id', label: 'USt-IdNr.', type: 'text' },
      {
        name: 'leitweg_id',
        label: 'Leitweg-ID',
        type: 'text',
        description:
          'Nur öffentliche Auftraggeber: Adresse der Rechnung im Rechnungseingang der Behörde, steht im Auftrag. Die letzten zwei Ziffern sind eine Prüfziffer — eine vertippte ID meldet die Rechnungsprüfung als MORFIRA-LEITWEG-ID.',
      },
      {
        name: 'rechnungsformat',
        label: 'Rechnungsformat',
        type: 'select',
        options: ['ZUGFeRD', 'XRechnung', 'PDF'],
        default: 'ZUGFeRD',
        description:
          'ZUGFeRD: PDF mit eingebetteter E-Rechnung (Regelfall). XRechnung: reine XML. PDF: ohne E-Rechnung (Privatkunden).',
      },
      {
        name: 'zahlungsziel_tage',
        label: 'Zahlungsziel (Tage)',
        type: 'number',
        default: 14,
        min: 0,
        max: 120,
      },
    ],
  },
  {
    collection: 'rechnungen',
    keyField: 'rechnung_nr',
    description:
      'Eine Zeile je Ausgangsrechnung. Die Nummer vergibt die Datenbank lückenlos je Jahr. Ab „Festgeschrieben" ist die Rechnung unveränderlich und acht Jahre aufzubewahren.',
    lock: {
      field: 'status',
      values: GESPERRT,
      editable: ['versendet_am', 'versendet_an', 'nachricht_id', 'bezahlt_am', 'beleg_url'],
    },
    retention: { years: 8 },
    fields: [
      {
        name: 'rechnung_nr',
        label: 'Rechnungsnummer',
        type: 'text',
        auto: { kind: 'sequence', format: 'R-{YYYY}-{0000}', reset: 'yearly', gapless: true },
      },
      {
        name: 'typ',
        label: 'Rechnungstyp',
        type: 'select',
        options: ['Rechnung', 'Abschlagsrechnung', 'Schlussrechnung', 'Stornorechnung'],
        default: 'Rechnung',
      },
      { name: 'status', label: 'Status', type: 'select', options: STATUS, default: 'Entwurf' },
      {
        name: 'kunde',
        label: 'Kunde',
        type: 'reference',
        required: true,
        reference: { collection: 'kunden', display: 'name' },
      },
      { name: 'rechnungsdatum', label: 'Rechnungsdatum', type: 'date' },
      { name: 'leistung_von', label: 'Leistung von', type: 'date' },
      { name: 'leistung_bis', label: 'Leistung bis', type: 'date' },
      { name: 'faellig_am', label: 'Fällig am', type: 'date' },
      {
        name: 'bauvorhaben',
        label: 'Bauvorhaben',
        type: 'text',
        description: 'Schlussrechnungen ziehen die Abschläge desselben Bauvorhabens ab.',
      },
      { name: 'bestellnummer', label: 'Bestellnummer / Ihr Zeichen', type: 'text' },
      {
        name: 'steuerschuldnerschaft_13b',
        label: '§ 13b (Steuerschuldnerschaft des Empfängers)',
        type: 'boolean',
        default: false,
      },
      {
        name: 'bezug',
        label: 'Bezieht sich auf',
        type: 'reference',
        reference: { collection: 'rechnungen', display: 'rechnung_nr' },
      },
      { name: 'text_oben', label: 'Text zur Rechnung', type: 'text' },
      { name: 'netto', label: 'Netto', type: 'number', unit: 'EUR' },
      { name: 'umsatzsteuer', label: 'Umsatzsteuer', type: 'number', unit: 'EUR' },
      { name: 'brutto', label: 'Brutto', type: 'number', unit: 'EUR' },
      { name: 'abschlaege', label: 'Abzüglich Abschläge', type: 'number', unit: 'EUR' },
      { name: 'zahlbetrag', label: 'Zahlbetrag', type: 'number', unit: 'EUR' },
      { name: 'arbeitskosten_35a', label: 'Arbeitskosten § 35a', type: 'number', unit: 'EUR' },
      {
        name: 'pruefung',
        label: 'Prüfung',
        type: 'text',
        description:
          'Urteil des Prüfdienstes beim Festschreiben: valid, released oder not_checked.',
      },
      { name: 'versendet_am', label: 'Versendet am', type: 'datetime' },
      { name: 'versendet_an', label: 'Versendet an', type: 'text' },
      { name: 'nachricht_id', label: 'Nachrichten-ID', type: 'text' },
      { name: 'beleg_url', label: 'Beleg', type: 'text' },
      { name: 'bezahlt_am', label: 'Bezahlt am', type: 'date' },
    ],
  },
  {
    collection: 'positionen',
    description: 'Eine Zeile je Rechnungsposition. Mit der Rechnung festgeschrieben.',
    lock: { field: 'gesperrt', values: ['true'] },
    retention: { years: 8 },
    fields: [
      {
        name: 'rechnung',
        label: 'Rechnung',
        type: 'reference',
        required: true,
        reference: { collection: 'rechnungen', display: 'rechnung_nr', onDelete: 'cascade' },
      },
      { name: 'pos', label: 'Pos.', type: 'number' },
      {
        name: 'art',
        label: 'Art',
        type: 'select',
        options: ['Arbeit', 'Material', 'Fremdleistung', 'Pauschale'],
        default: 'Arbeit',
        description: 'Arbeit zählt für den Ausweis der Arbeitskosten nach § 35a EStG.',
      },
      { name: 'bezeichnung', label: 'Bezeichnung', type: 'text', required: true },
      { name: 'menge', label: 'Menge', type: 'number', default: 1 },
      {
        name: 'einheit',
        label: 'Einheit',
        type: 'select',
        options: ['Std', 'Stk', 'm²', 'm', 'lfm', 'kg', 't', 'psch'],
        default: 'Std',
      },
      { name: 'einzelpreis', label: 'Einzelpreis netto', type: 'number', unit: 'EUR' },
      { name: 'ust_satz', label: 'USt %', type: 'number', default: 19, min: 0, max: 100 },
      { name: 'gesperrt', label: 'Festgeschrieben', type: 'boolean', default: false },
    ],
  },
  {
    collection: 'eingangsrechnungen',
    keyField: 'beleg_nr',
    description:
      'Eine Zeile je eingegangener Rechnung — Original und Ansicht liegen acht Jahre in der Ablage.',
    retention: { years: 8 },
    fields: [
      {
        name: 'beleg_nr',
        label: 'Belegnummer',
        type: 'text',
        auto: { kind: 'sequence', format: 'E-{YYYY}-{0000}', reset: 'yearly' },
      },
      { name: 'lieferant', label: 'Lieferant', type: 'text' },
      { name: 'rechnungsnummer', label: 'Rechnungsnummer', type: 'text' },
      { name: 'rechnungsdatum', label: 'Rechnungsdatum', type: 'date' },
      { name: 'faellig_am', label: 'Fällig am', type: 'date' },
      { name: 'netto', label: 'Netto', type: 'number', unit: 'EUR' },
      { name: 'brutto', label: 'Brutto', type: 'number', unit: 'EUR' },
      { name: 'zahlbetrag', label: 'Zahlbetrag', type: 'number', unit: 'EUR' },
      { name: 'waehrung', label: 'Währung', type: 'text', default: 'EUR' },
      {
        name: 'pruefung',
        label: 'Prüfung',
        type: 'select',
        options: ['gültig', 'abgelehnt', 'nicht geprüft', 'keine E-Rechnung'],
      },
      {
        name: 'status',
        label: 'Status',
        type: 'select',
        options: ['Neu', 'Geprüft', 'Freigegeben', 'Bezahlt'],
        default: 'Neu',
      },
      { name: 'datei', label: 'Original', type: 'text' },
      { name: 'ansicht', label: 'Ansicht', type: 'text' },
      { name: 'pruefsumme', label: 'Prüfsumme (SHA-256)', type: 'text' },
      { name: 'notiz', label: 'Notiz', type: 'text' },
    ],
  },
];

// ── Seiten ───────────────────────────────────────────────────────────────────────────────────

/**
 * Form fields from the data model: an explicit field list needs type, choice and reference
 * per field — otherwise the form shows everything as a text field. Derived instead of copied.
 */
/** Choice values of a column — from the data model, not copied. */
const optionsOf = (collection, name) =>
  schemas.find((x) => x.collection === collection).fields.find((f) => f.name === name).options;

function formFields(collection, names) {
  const fields = schemas.find((x) => x.collection === collection).fields;
  return names.map((n) => {
    const f = fields.find((x) => x.name === n);
    if (!f) throw new Error(`Feld ${collection}.${n} fehlt im Datenmodell`);
    return {
      name: f.name,
      label: f.label,
      type: f.type,
      ...(f.required ? { required: true } : {}),
      ...(f.options ? { options: f.options } : {}),
      ...(f.reference
        ? { reference: { collection: f.reference.collection, display: f.reference.display } }
        : {}),
      ...(f.default !== undefined ? { default: f.default } : {}),
      ...(f.description ? { helpText: f.description } : {}),
    };
  });
}

// Pure icon buttons (ADR 0266): the label remains hint and name for screen readers,
// so the customer and construction-project columns keep their width.
const runAction = (label, icon, actionName, extra = {}) => ({
  type: 'run_action',
  label,
  icon: `boxicons:${icon}`,
  iconOnly: true,
  _actionName: actionName,
  params: { rechnung: '${row.record_key}' },
  reloadRefs: ['liste', 'kopf', 'positionen', 'summen'],
  ...extra,
});

const seiteRechnungen = {
  slug: 'rechnungen',
  sortOrder: 0,
  meta: {
    title: 'Rechnungen',
    icon: 'boxicons:bx-receipt',
    pageType: 'standard',
    help: md(
      '## Ablauf',
      '',
      '1. **Neue Rechnung:** ohne Auswahl in der Liste das Formular „Rechnung" ausfüllen und speichern — die Nummer vergibt die Datenbank.',
      '2. **Positionen:** Rechnung in der Liste wählen, unten „Neue Zeile" — Arbeit, Material, Pauschalen.',
      '3. **Festschreiben:** prüft die Rechnung als E-Rechnung und macht sie unveränderlich. Fehlt eine Pflichtangabe, sagt die Meldung welche.',
      '4. **Versenden:** im Format des Kunden (ZUGFeRD, XRechnung oder PDF), mit Ablage für acht Jahre und Versandnachweis.',
      '5. **Korrigieren:** nie ändern, sondern **stornieren** — es entsteht eine Stornorechnung als Entwurf, die festgeschrieben und versendet wird.',
      '',
      'Ein Entwurf wird **verworfen**, nicht gelöscht: So bleibt die Nummernfolge lückenlos.',
      '',
      '## Firmendaten',
      '',
      'Name, Anschrift, USt-IdNr., Bankverbindung und die Rechnungsarten stehen unter **Verwaltung → Variablen** dieser App. Die Rechnungsarten für Abschlags-, Schluss- und Stornorechnungen (`TYP_*`) mit dem Steuerberater abstimmen.'
    ),
  },
  elements: [
    {
      element_type: 'text',
      ref_name: 'intro',
      config: {
        renderMode: 'markdown',
        content: md(
          '## Rechnungen',
          'Liste wählen → Kopf und Positionen bearbeiten → **Festschreiben** → **Versenden**. Korrekturen nur per **Stornieren**. Firmendaten unter *Verwaltung → Variablen*.'
        ),
      },
      sort_order: 0,
    },
    {
      element_type: 'table',
      ref_name: 'liste',
      config: {
        title: 'Rechnungen',
        columns: [
          { field: 'record_key', title: 'Schlüssel', visible: false },
          { field: 'rechnung_nr', title: 'Nummer', width: 120, filter: { type: 'text' } },
          { field: 'typ', title: 'Typ', width: 160, filter: { type: 'select' } },
          {
            field: 'rechnungsdatum',
            title: 'Datum',
            width: 110,
            formatter: { type: 'datetime', params: { dateStyle: 'medium' } },
          },
          { field: 'kunde_name', title: 'Kunde', filter: { type: 'text' } },
          { field: 'bauvorhaben', title: 'Bauvorhaben', filter: { type: 'text' } },
          {
            field: 'betrag',
            title: 'Betrag',
            width: 110,
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
          },
          {
            field: 'status',
            title: 'Status',
            width: 130,
            filter: { type: 'select' },
            formatter: {
              type: 'badge',
              params: {
                colors: {
                  Entwurf: 'gray',
                  Festgeschrieben: 'blue',
                  Versendet: 'yellow',
                  Bezahlt: 'green',
                  Storniert: 'red',
                  Verworfen: 'gray',
                },
              },
            },
          },
          {
            field: 'beleg',
            title: 'Beleg',
            width: 70,
            formatter: { type: 'link', params: { urlField: 'beleg_url' } },
          },
          { field: 'beleg_url', title: 'Beleg-Adresse', visible: false },
        ],
        options: {
          layoutMode: 'fitColumns',
          selectable: true,
          pageSize: 15,
          emptyText: 'Noch keine Rechnungen — Formular rechts ausfüllen.',
          rowActions: [
            runAction('PDF ansehen', 'bxs-file-pdf', 'Rechnung als PDF'),
            runAction('Festschreiben', 'bx-lock-alt', 'Rechnung festschreiben', {
              visibleIf: [{ field: 'status', op: '==', value: 'Entwurf' }],
              confirm: {
                title: 'Rechnung ${row.rechnung_nr} festschreiben?',
                text: 'Danach lassen sich Kopf und Positionen nicht mehr ändern; Korrektur nur per Storno.',
              },
            }),
            runAction('Versenden', 'bx-paper-plane', 'Rechnung versenden', {
              visibleIf: [{ field: 'status', op: '==', value: 'Festgeschrieben' }],
              confirm: {
                title: 'Rechnung ${row.rechnung_nr} versenden?',
                text: 'An die E-Mail-Adresse des Kunden.',
              },
            }),
            runAction('Stornieren', 'bx-undo', 'Rechnung stornieren', {
              visibleIf: [
                { field: 'status', op: 'in', value: 'Festgeschrieben,Versendet,Bezahlt' },
                { field: 'typ', op: '!=', value: 'Stornorechnung' },
              ],
              variant: 'danger',
              confirm: {
                title: 'Rechnung ${row.rechnung_nr} stornieren?',
                text: 'Es entsteht eine Stornorechnung als Entwurf; diese Rechnung steht danach auf „Storniert".',
              },
            }),
            runAction('Entwurf verwerfen', 'bx-trash', 'Entwurf verwerfen', {
              visibleIf: [{ field: 'status', op: '==', value: 'Entwurf' }],
              variant: 'danger',
              confirm: {
                title: 'Entwurf ${row.rechnung_nr} verwerfen?',
                text: 'Die Nummer bleibt belegt.',
              },
            }),
          ],
        },
      },
      data_source: {
        type: 'sql',
        query: `SELECT r.record_key, r.rechnung_nr, r.typ, r.rechnungsdatum, k.name AS kunde_name, r.bauvorhaben,
  coalesce(r.zahlbetrag, (SELECT sum(round(p.menge * p.einzelpreis * (1 + CASE WHEN r.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(p.ust_satz, 19) END / 100.0), 2)) FROM positionen p WHERE p.rechnung = r.record_key)) AS betrag,
  r.status, r.beleg_url, CASE WHEN r.beleg_url IS NOT NULL THEN 'öffnen' END AS beleg
FROM rechnungen r LEFT JOIN kunden k ON k.record_key = r.kunde
ORDER BY r.rechnung_nr DESC`,
      },
      sort_order: 1,
    },
    {
      element_type: 'record-form',
      ref_name: 'kopf',
      config: {
        title: 'Rechnung',
        collection: 'rechnungen',
        layout: 'grid',
        gridCols: 2,
        reloadRefs: ['liste'],
        clearOnSuccess: true,
        // Without status, totals and dispatch — the actions set those, not the form.
        fields: formFields('rechnungen', [
          'typ',
          'kunde',
          'rechnungsdatum',
          'faellig_am',
          'leistung_von',
          'leistung_bis',
          'bauvorhaben',
          'bestellnummer',
          'steuerschuldnerschaft_13b',
          'text_oben',
          'bezahlt_am',
        ]),
      },
      data_source: {
        type: 'record',
        collection: 'rechnungen',
        where: [
          { op: 'eq', field: 'record_key', value: '${page.elements.liste.value.record_key}' },
        ],
      },
      sort_order: 2,
    },
    {
      element_type: 'table',
      ref_name: 'positionen',
      config: {
        title: 'Positionen',
        columns: [
          { field: 'record_key', title: 'Schlüssel', visible: false },
          {
            field: 'rechnung',
            title: 'Rechnung',
            visible: false,
            edit: {
              editable: true,
              scope: 'preset',
              defaultValue: '${page.elements.liste.value.record_key}',
            },
          },
          {
            field: 'pos',
            title: 'Pos.',
            width: 50,
            align: 'right',
            edit: { editable: true, inputType: 'number' },
          },
          {
            field: 'art',
            title: 'Art',
            width: 100,
            edit: { editable: true, inputType: 'select', options: optionsOf('positionen', 'art') },
          },
          { field: 'bezeichnung', title: 'Leistung', edit: { editable: true, required: true } },
          {
            field: 'menge',
            title: 'Menge',
            width: 70,
            align: 'right',
            edit: { editable: true, inputType: 'number' },
          },
          {
            field: 'einheit',
            title: 'Einheit',
            width: 80,
            edit: {
              editable: true,
              inputType: 'select',
              options: optionsOf('positionen', 'einheit'),
            },
          },
          {
            field: 'einzelpreis',
            title: 'Einzelpreis',
            width: 100,
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
            edit: { editable: true, inputType: 'number' },
          },
          {
            field: 'ust_satz',
            title: 'USt %',
            width: 60,
            align: 'right',
            edit: { editable: true, inputType: 'number' },
          },
        ],
        options: {
          pagination: false,
          emptyText: 'Noch keine Positionen — „Neue Zeile".',
          pendingParams: ['page.elements.liste.value.record_key'],
          pendingParamsMessage: 'Oben eine Rechnung wählen.',
          editing: {
            saveBuiltin: 'record_save_cell',
            addRow: { builtin: 'record_create', mode: 'inline', label: 'Neue Zeile' },
          },
          rowActions: [
            {
              type: 'run_action',
              builtin: 'record_delete',
              iconOnly: true,
              visibleIf: [{ field: 'gesperrt', op: '!=', value: true }],
            },
          ],
        },
      },
      data_source: {
        type: 'record',
        collection: 'positionen',
        where: [{ op: 'eq', field: 'rechnung', value: '${page.elements.liste.value.record_key}' }],
        orderBy: 'pos',
        orderDir: 'asc',
      },
      sort_order: 3,
    },
    {
      element_type: 'table',
      ref_name: 'summen',
      config: {
        title: 'Summen',
        columns: [
          {
            field: 'netto',
            title: 'Netto',
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
          },
          {
            field: 'ust',
            title: 'Umsatzsteuer',
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
          },
          {
            field: 'brutto',
            title: 'Brutto',
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
          },
          {
            field: 'arbeit',
            title: 'davon Arbeit (§ 35a)',
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
          },
        ],
        options: {
          pagination: false,
          pendingParams: ['page.elements.liste.value.record_key'],
          pendingParamsMessage: 'Oben eine Rechnung wählen.',
        },
      },
      data_source: {
        type: 'sql',
        query: `SELECT s.netto, s.ust, s.netto + s.ust AS brutto, s.arbeit FROM rechnungen r CROSS JOIN LATERAL (
  SELECT coalesce((SELECT sum(round(p.menge * p.einzelpreis, 2)) FROM positionen p WHERE p.rechnung = r.record_key), 0) AS netto,
    coalesce((SELECT sum(round(n.netto * n.satz / 100, 2)) FROM (
      SELECT CASE WHEN r.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(q.ust_satz, 19) END AS satz, sum(round(q.menge * q.einzelpreis, 2)) AS netto
        FROM positionen q WHERE q.rechnung = r.record_key GROUP BY 1) n), 0) AS ust,
    coalesce((SELECT sum(round(p.menge * p.einzelpreis * (1 + CASE WHEN r.steuerschuldnerschaft_13b THEN 0 ELSE coalesce(p.ust_satz, 19) END / 100.0), 2))
      FROM positionen p WHERE p.rechnung = r.record_key AND p.art = 'Arbeit'), 0) AS arbeit) s
WHERE r.record_key = \${page.elements.liste.value.record_key}`,
      },
      sort_order: 4,
    },
  ],
  layouts: lay([
    it(0, 0, 0, 12, 2),
    it(1, 0, 2, 12, 9),
    it(2, 0, 11, 4, 16),
    it(3, 4, 11, 8, 12),
    it(4, 4, 23, 8, 4),
  ]),
};

const seiteKunden = {
  slug: 'kunden',
  sortOrder: 1,
  meta: {
    title: 'Kunden',
    icon: 'boxicons:bx-group',
    pageType: 'standard',
    help: md(
      '## Kunden',
      '',
      'Die **Kundenart** steuert, was eine Rechnung braucht: Geschäftskunden bekommen eine E-Rechnung (ZUGFeRD), öffentliche Auftraggeber eine XRechnung mit **Leitweg-ID**, Privatkunden ein PDF mit den Hinweisen nach § 14 UStG und § 35a EStG.',
      '',
      'Ohne **E-Mail** lässt sich eine Rechnung nicht versenden.',
      '',
      '**Öffentliche Auftraggeber:** Die Leitweg-ID steht im Auftrag (`99…` = Bund, `01…`–`16…` = ein Land oder eine Kommune). Rechnungen an den Bund gehen an die OZG-RE: dort einmal kostenlos registrieren, den Kanal E-Mail freischalten und dessen Einreichungs-Adresse beim Kunden als E-Mail eintragen — oder die abgelegte XRechnung im Portal hochladen. Länder und Kommunen nennen ihren eigenen Rechnungseingang.'
    ),
  },
  elements: [
    {
      element_type: 'table',
      ref_name: 'kundenliste',
      config: {
        title: 'Kunden',
        columns: [
          { field: 'kunden_nr', title: 'Nr.', width: 90 },
          { field: 'name', title: 'Name', filter: { type: 'text' } },
          { field: 'art', title: 'Art', filter: { type: 'select' } },
          { field: 'ort', title: 'Ort', filter: { type: 'text' } },
          { field: 'email', title: 'E-Mail' },
          { field: 'rechnungsformat', title: 'Format', filter: { type: 'select' } },
        ],
        options: { selectable: true, pageSize: 20, emptyText: 'Noch keine Kunden.' },
      },
      data_source: { type: 'record', collection: 'kunden', orderBy: 'name', orderDir: 'asc' },
      sort_order: 0,
    },
    {
      element_type: 'record-form',
      ref_name: 'kunde',
      config: {
        title: 'Kunde',
        collection: 'kunden',
        layout: 'grid',
        gridCols: 2,
        reloadRefs: ['kundenliste'],
        clearOnSuccess: true,
      },
      data_source: {
        type: 'record',
        collection: 'kunden',
        where: [
          { op: 'eq', field: 'record_key', value: '${page.elements.kundenliste.value.record_key}' },
        ],
      },
      sort_order: 1,
    },
  ],
  layouts: lay([it(0, 0, 0, 7, 14), it(1, 7, 0, 5, 14)]),
};

const seiteEingang = {
  slug: 'eingang',
  sortOrder: 2,
  meta: {
    title: 'Rechnungseingang',
    icon: 'boxicons:bx-download',
    pageType: 'standard',
    help: md(
      '## Rechnungseingang',
      '',
      'Datei wählen (XRechnung als XML, ZUGFeRD-PDF oder ein beliebiges PDF) und **Lesen**. Eine E-Rechnung wird gelesen und vom Prüfdienst geprüft; Lieferant, Nummer, Datum und Beträge stehen danach in der Liste. Bei jeder anderen Datei entsteht ein Eintrag zum Erfassen von Hand.',
      '',
      'Das Original liegt acht Jahre unveränderlich in der Ablage (mit Prüfsumme) und ist nur angemeldet abrufbar.',
      '',
      'Automatisch geht es auch: Ein Eingangskanal (E-Mail-Postfach) legt jede Datei ab — ein Workflow auf `resource:uploaded` ruft dann diese Aktion.'
    ),
  },
  elements: [
    {
      element_type: 'file-upload',
      ref_name: 'datei',
      config: {
        label: 'Rechnung (XML oder PDF)',
        accept: '.xml,.pdf',
        maxSizeMb: 10,
        storage: 'server',
      },
      sort_order: 0,
    },
    {
      element_type: 'button',
      ref_name: 'lesen',
      config: {
        label: 'Lesen',
        variant: 'primary',
        action: {
          type: 'run_action',
          _actionName: 'Eingangsrechnung lesen',
          params: { datei: '${page.elements.datei.meta.id}' },
        },
        reloadRefs: ['eingangsliste'],
        clearRefs: ['datei'],
      },
      sort_order: 1,
    },
    {
      element_type: 'table',
      ref_name: 'eingangsliste',
      config: {
        title: 'Eingangsrechnungen',
        columns: [
          { field: 'record_key', title: 'Schlüssel', visible: false },
          { field: 'beleg_nr', title: 'Beleg', width: 120 },
          {
            field: 'lieferant',
            title: 'Lieferant',
            filter: { type: 'text' },
            edit: { editable: true },
          },
          { field: 'rechnungsnummer', title: 'Rechnungsnr.', edit: { editable: true } },
          {
            field: 'rechnungsdatum',
            title: 'Datum',
            formatter: { type: 'datetime', params: { dateStyle: 'medium' } },
            edit: { editable: true, inputType: 'date' },
          },
          {
            field: 'zahlbetrag',
            title: 'Zahlbetrag',
            align: 'right',
            formatter: { type: 'money', params: { currency: 'EUR' } },
            edit: { editable: true, inputType: 'number' },
          },
          {
            field: 'faellig_am',
            title: 'Fällig',
            formatter: { type: 'datetime', params: { dateStyle: 'medium' } },
            edit: { editable: true, inputType: 'date' },
          },
          {
            field: 'pruefung',
            title: 'Prüfung',
            formatter: {
              type: 'badge',
              params: {
                colors: {
                  gültig: 'green',
                  abgelehnt: 'red',
                  'nicht geprüft': 'yellow',
                  'keine E-Rechnung': 'gray',
                },
              },
            },
          },
          {
            field: 'status',
            title: 'Status',
            filter: { type: 'select' },
            edit: {
              editable: true,
              inputType: 'select',
              options: optionsOf('eingangsrechnungen', 'status'),
            },
          },
          {
            field: 'original',
            title: 'Original',
            formatter: { type: 'link', params: { urlField: 'datei' } },
          },
          {
            field: 'lesbar',
            title: 'Ansicht',
            formatter: { type: 'link', params: { urlField: 'ansicht' } },
          },
          { field: 'datei', title: 'Original-Adresse', visible: false },
          { field: 'ansicht', title: 'Ansicht-Adresse', visible: false },
        ],
        options: {
          pageSize: 20,
          emptyText: 'Noch keine Eingangsrechnungen.',
          // Read via SQL (link texts), written into the table (ADR 0228).
          editing: { saveBuiltin: 'record_save_cell', targetCollection: 'eingangsrechnungen' },
          rowFormat: [{ field: 'pruefung', op: '==', value: 'abgelehnt', style: 'red' }],
        },
      },
      data_source: {
        type: 'sql',
        query: `SELECT record_key, beleg_nr, lieferant, rechnungsnummer, rechnungsdatum, zahlbetrag, faellig_am, pruefung, status,
  datei, ansicht, CASE WHEN datei IS NOT NULL THEN 'öffnen' END AS original, CASE WHEN ansicht IS NOT NULL THEN 'öffnen' END AS lesbar
FROM eingangsrechnungen ORDER BY beleg_nr DESC`,
      },
      sort_order: 2,
    },
  ],
  layouts: lay([it(0, 0, 0, 6, 3), it(1, 6, 0, 2, 3), it(2, 0, 3, 12, 14)]),
};

// ── Variablen ────────────────────────────────────────────────────────────────────────────────

const variable = (key, value, description, i) => ({ key, value, description, sortOrder: i });
const variablen = [
  ['FIRMA_NAME', 'Muster Bedachungen GmbH', 'Name des Betriebs (Rechnungssteller, BT-27).'],
  ['FIRMA_STRASSE', 'Handwerkerstraße 1', 'Anschrift: Straße und Hausnummer.'],
  ['FIRMA_PLZ', '30159', 'Anschrift: PLZ.'],
  ['FIRMA_ORT', 'Hannover', 'Anschrift: Ort.'],
  ['FIRMA_LAND', 'DE', 'Ländercode (zweistellig).'],
  [
    'FIRMA_UST_ID',
    'DE123456789',
    'USt-IdNr. (BT-31) — oder leer lassen und die Steuernummer pflegen.',
  ],
  ['FIRMA_STEUERNUMMER', '25/123/45678', 'Steuernummer (BT-32).'],
  ['FIRMA_KONTAKT', 'Rechnungsstelle', 'Ansprechpartner für Rückfragen (XRechnung verlangt ihn).'],
  ['FIRMA_TELEFON', '0511 000000', 'Telefon für Rückfragen.'],
  [
    'FIRMA_EMAIL',
    'rechnung@muster-bedachungen.example',
    'E-Mail für Rückfragen und als elektronische Adresse (BT-34).',
  ],
  ['FIRMA_IBAN', 'DE02120300000000202051', 'IBAN für die Überweisung (BG-17).'],
  ['FIRMA_BIC', 'BYLADEM1001', 'BIC (optional).'],
  ['FIRMA_BANK', 'Deutsche Kreditbank', 'Name der Bank (für den Text der Rechnung).'],
  [
    'FIRMA_REGISTER',
    'Handwerksrolle HWK Hannover Nr. 000000',
    'Register- oder Handwerksrollen-Eintrag (Fußzeile).',
  ],
  ['TYP_RECHNUNG', '380', 'Rechnungsart (BT-3) einer gewöhnlichen Rechnung.'],
  [
    'TYP_ABSCHLAG',
    '875',
    'Rechnungsart einer Abschlagsrechnung — 875 (Teilrechnung Bauleistung) oder 326/386: mit dem Steuerberater abstimmen.',
  ],
  [
    'TYP_SCHLUSS',
    '877',
    'Rechnungsart einer Schlussrechnung — 877 (Schlussrechnung) oder 380: mit dem Steuerberater abstimmen.',
  ],
  [
    'TYP_STORNO',
    '384',
    'Rechnungsart einer Stornorechnung — 384 (Rechnungskorrektur, mit Verweis auf die Rechnung).',
  ],
].map(([k, v, d], i) => variable(k, v, d, i));

// ── Sample data (drafts only — locked records could not be deleted for eight years) ─────────

const beispiele = [
  {
    collection: 'kunden',
    keyField: 'kunden_nr',
    rows: [
      {
        kunden_nr: 'K-0001',
        name: 'Hausverwaltung Nordstadt GmbH',
        art: 'Gewerbe',
        strasse: 'Lister Meile 12',
        plz: '30161',
        ort: 'Hannover',
        land: 'DE',
        email: 'buchhaltung@hv-nordstadt.example',
        ust_id: 'DE987654321',
        rechnungsformat: 'ZUGFeRD',
        zahlungsziel_tage: 14,
      },
      {
        kunden_nr: 'K-0002',
        name: 'Familie Krüger',
        art: 'Privat',
        strasse: 'Am Lindenhof 3',
        plz: '30559',
        ort: 'Hannover',
        land: 'DE',
        email: 'krueger@example.org',
        rechnungsformat: 'PDF',
        zahlungsziel_tage: 14,
      },
      {
        kunden_nr: 'K-0003',
        name: 'Stadt Langenhagen — Gebäudemanagement',
        art: 'Öffentlich',
        strasse: 'Marktplatz 1',
        plz: '30853',
        ort: 'Langenhagen',
        land: 'DE',
        email: 'rechnungseingang@langenhagen.example',
        leitweg_id: '03241001-12345-21',
        rechnungsformat: 'XRechnung',
        zahlungsziel_tage: 30,
      },
    ],
  },
  {
    collection: 'rechnungen',
    keyField: 'rechnung_nr',
    rows: [
      {
        rechnung_nr: 'BEISPIEL-1',
        typ: 'Rechnung',
        status: 'Entwurf',
        kunde: 'K-0001',
        leistung_von: '2026-10-05',
        leistung_bis: '2026-10-09',
        bauvorhaben: 'Lister Meile 12, Dachsanierung',
        bestellnummer: 'HV-2026-118',
        text_oben: 'Für die Neueindeckung berechnen wir:',
      },
      {
        rechnung_nr: 'BEISPIEL-2',
        typ: 'Rechnung',
        status: 'Entwurf',
        kunde: 'K-0002',
        leistung_von: '2026-10-14',
        leistung_bis: '2026-10-14',
        bauvorhaben: 'Am Lindenhof 3, Reparatur',
        text_oben: 'Für die Reparatur nach dem Sturm berechnen wir:',
      },
    ],
  },
  {
    collection: 'positionen',
    rows: [
      {
        rechnung: 'BEISPIEL-1',
        pos: 1,
        art: 'Arbeit',
        bezeichnung: 'Alte Eindeckung abnehmen und entsorgen',
        menge: 24,
        einheit: 'Std',
        einzelpreis: 58,
        ust_satz: 19,
      },
      {
        rechnung: 'BEISPIEL-1',
        pos: 2,
        art: 'Material',
        bezeichnung: 'Tondachziegel, Farbe rot',
        menge: 140,
        einheit: 'm²',
        einzelpreis: 32.5,
        ust_satz: 19,
      },
      {
        rechnung: 'BEISPIEL-1',
        pos: 3,
        art: 'Arbeit',
        bezeichnung: 'Neueindeckung',
        menge: 56,
        einheit: 'Std',
        einzelpreis: 58,
        ust_satz: 19,
      },
      {
        rechnung: 'BEISPIEL-2',
        pos: 1,
        art: 'Arbeit',
        bezeichnung: 'Firstziegel neu setzen',
        menge: 3,
        einheit: 'Std',
        einzelpreis: 58,
        ust_satz: 19,
      },
      {
        rechnung: 'BEISPIEL-2',
        pos: 2,
        art: 'Material',
        bezeichnung: 'Firstziegel',
        menge: 6,
        einheit: 'Stk',
        einzelpreis: 14.9,
        ust_satz: 19,
      },
    ],
  },
];

export const handwerkRechnungen = {
  morfiraExport: 1,
  application: {
    slug: 'rechnungen-handwerk',
    name: 'Rechnungen (Handwerk)',
    meta: {
      description:
        'Ausgangsrechnungen als E-Rechnung (ZUGFeRD, XRechnung): festschreiben, versenden, stornieren — mit Abschlägen, § 13b, § 35a und Rechnungseingang.',
      startPage: 'rechnungen',
    },
  },
  recordSchemas: schemas,
  sampleRecords: beispiele,
  variables: variablen,
  reports: [bericht],
  actions: [
    aktionVorschau,
    aktionFestschreiben,
    aktionVersenden,
    aktionStornieren,
    aktionVerwerfen,
    aktionEingang,
  ],
  pages: [seiteRechnungen, seiteKunden, seiteEingang],
};
