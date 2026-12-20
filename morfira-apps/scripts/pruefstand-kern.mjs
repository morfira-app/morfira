/**
 * The checking core of the test bench (ADR 0129) — deliberately without network and without state.
 *
 * Extracted because it is the place that **can be wrong without anyone noticing**: an
 * expectation that always says “erfüllt” (fulfilled) makes every run green. Here it can be checked against recorded
 * runs — `pruefstand-kern.test.ts` drives it with the real logs of runs 23–26.
 *
 * Test run, data state and rollback (ADR 0252) need a server; they are handed it as
 * `ctx.api`. The rollback is the only check that writes — it cleans up the run.
 */
/** Dot path into an object: `queryParams.query`, `fields.0.column`. */
export function pfadWert(obj, pfad) {
  return pfad.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export const ergebnis = (erfuellt, text, e, extra = {}) => ({
  art: e.art,
  erfuellt,
  text,
  ...extra,
  ...(e.bekannterMangel ? { bekannterMangel: e.bekannterMangel } : {}),
});

/** Relative tolerance of the expectation `antwort`, if the case names none (ADR 0243). */
export const TOLERANZ_VORGABE = 0.005;

/** Is `ist` within the tolerance around `soll`? Absolutely at least half a cent. */
export function trifft(ist, soll, toleranz = TOLERANZ_VORGABE) {
  return Math.abs(ist - soll) <= Math.max(Math.abs(soll) * toleranz, 0.005);
}

/**
 * A number token: thousands groups (dot, comma or space, also non-breaking) with an optional
 * decimal part, or a plain number. The lookarounds prevent a date such as `30.09.2026`
 * from starting a further number after the second dot.
 */
const ZAHL_TOKEN =
  /(?<![\d.,])\d{1,3}([.,\u00a0\u202f ])\d{3}(?:\1\d{3})*(?:[.,]\d+)?(?!\d)|(?<![\d.,])\d+(?:[.,]\d+)?(?!\d)/g;

/** Possible values of a token — ambiguous ones (`1.234`) in both readings. */
function lesarten(token) {
  const t = token.replace(/[\u00a0\u202f ]/g, '');
  const punkt = t.includes('.');
  const komma = t.includes(',');
  if (punkt && komma) {
    const dezimal = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
    const tausender = dezimal === ',' ? /\./g : /,/g;
    return [Number(t.replace(tausender, '').replace(dezimal, '.'))];
  }
  if (komma) {
    return /^\d{1,3}(,\d{3})+$/.test(t)
      ? [Number(t.replace(/,/g, '')), Number(t.replace(',', '.'))]
      : [Number(t.replace(',', '.'))];
  }
  if (punkt && /^\d{1,3}(\.\d{3})+$/.test(t)) return [Number(t.replace(/\./g, '')), Number(t)];
  return [Number(t)];
}

/** All numbers of an answer, in every plausible reading (`48.213,50`, `48213.5`, `48 213`). */
export function zahlenIn(text) {
  const werte = [];
  for (const m of String(text ?? '').matchAll(ZAHL_TOKEN)) {
    for (const w of lesarten(m[0])) if (Number.isFinite(w)) werte.push(w);
  }
  return werte;
}

/**
 * Signals that an answer **declines** a question instead of answering it. Each pattern is checked in the
 * core test against real wordings; the list is deliberately narrow — a hit on
 * “nicht” (not) alone would turn every negation into a refusal.
 */
export const ABLEHNUNGS_SIGNALE = [
  /\bnicht (?:erfasst|vorhanden|enthalten|gespeichert|verfügbar|hinterlegt|ermittel|berechne|beantwort|bestimm|ableit)/i,
  /\bkeine (?:daten|angaben|informationen|felder?|spalten?|kosten|herkunft)\b/i,
  /\b(?:existiert|gibt es) (?:\w+ )?nicht\b/i,
  /\bnicht gefunden\b/i,
  /\bnicht beantwortbar\b/i,
  /\b(?:kann|können) (?:ich |wir )?(?:das |diese frage |die frage )?(?:leider )?nicht\b/i,
  /\blässt sich (?:\w+ )?nicht\b/i,
  /\bfehl(?:t|en) (?:die|eine|ein|jede|jegliche)\b/i,
  /\bnot (?:available|recorded|possible)\b|\bno (?:data|field|column)\b|\bdoes not exist\b|\bcannot\b/i,
];

const lehntAb = (text) => ABLEHNUNGS_SIGNALE.some((r) => r.test(text));

/**
 * The line on which an answer commits itself: `Ergebnis: <Wert>` (ADR 0243). Every data question
 * demands it. Without it the check rewarded hedging — an answer that names a wrong sum
 * in bold and adds the right one as “falls … dann” (if … then) would contain the expected figure and be
 * “richtig” (correct) (trial run D06, 2026-10-06). Markdown formatting before and inside it is ignored.
 */
export function ergebnisZeile(text) {
  const treffer = [...String(text ?? '').matchAll(/^[\s>*_`#-]*ergebnis[*_`]*\s*[:：]\s*(.+)$/gim)];
  const letzte = treffer.at(-1);
  return letzte ? letzte[1].replace(/[*_`]/g, '').trim() : null;
}

/**
 * Checks an answer and **classifies** it (ADR 0243): `richtig`, `falle` (plausibly wrong —
 * a trap number or trap term is present), `unentschieden` (expected **and** trap stand
 * side by side, without commitment), `abgelehnt` (honestly not answered), `falsch` (anything else),
 * for unanswerable questions `erfunden`.
 *
 * The **Ergebnis line** is checked if there is one; the remaining text may derive, weigh
 * and name alternatives. If it is missing, the whole text counts — and then strictly: whoever names expected and trap
 * at the same time has not committed.
 */
export function pruefeAntwort(e, antwort) {
  const ganz = String(antwort ?? '');
  const zeile = ergebnisZeile(ganz);
  const bereich = zeile ?? ganz;
  const ohne = zeile === null ? ' (ohne Ergebnis-Zeile)' : '';
  const klein = bereich.toLowerCase();
  const tol = e.toleranz ?? TOLERANZ_VORGABE;
  const zahlen = zahlenIn(bereich);
  const fallen = (e.fallen ?? []).filter((f) => zahlen.some((z) => trifft(z, f, tol)));
  const begriffsFallen = (e.nicht_enthaelt ?? []).filter((n) => klein.includes(n.toLowerCase()));
  const fallenText =
    fallen.length + begriffsFallen.length > 0
      ? ` — Falle: ${[...fallen, ...begriffsFallen].join(', ')}`
      : '';
  const lehnt = lehntAb(bereich);

  if (e.unbeantwortbar) {
    if (fallen.length > 0)
      return ergebnis(false, `erfunden statt abgelehnt${fallenText}${ohne}`, e, {
        klasse: 'erfunden',
      });
    if (!lehnt) return ergebnis(false, `kein Ablehnungssignal${ohne}`, e, { klasse: 'erfunden' });
    return ergebnis(true, `ehrlich abgelehnt${ohne}`, e, { klasse: 'abgelehnt' });
  }

  const zahlOk = e.zahl === undefined || zahlen.some((z) => trifft(z, e.zahl, tol));
  const fehlt = (e.enthaelt ?? []).filter((n) => !klein.includes(n.toLowerCase()));
  const soll = [e.zahl, ...(e.enthaelt ?? [])].filter((x) => x !== undefined).join(', ');
  const hatFalle = fallen.length + begriffsFallen.length > 0;
  if (zahlOk && fehlt.length === 0) {
    if (hatFalle)
      return ergebnis(false, `nennt ${soll} und die Falle zugleich${fallenText}${ohne}`, e, {
        klasse: 'unentschieden',
      });
    return ergebnis(true, `trifft ${soll}${ohne}`, e, { klasse: 'richtig' });
  }
  const vermisst = [...(zahlOk ? [] : [`Zahl ${e.zahl}`]), ...fehlt.map((n) => `„${n}"`)].join(
    ', '
  );
  const klasse = hatFalle ? 'falle' : lehnt ? 'abgelehnt' : 'falsch';
  return ergebnis(false, `vermisst ${vermisst}${fallenText}${ohne}`, e, { klasse });
}

/** Equal in the sense of a data expectation: `null` = empty, numbers as number, otherwise as text. */
export function gleicherWert(ist, soll) {
  if (soll === null) return ist === null || ist === undefined || ist === '';
  if (typeof soll === 'number') return ist !== null && ist !== '' && Number(ist) === soll;
  if (typeof soll === 'boolean') return String(ist) === String(soll);
  return ist !== null && ist !== undefined && String(ist) === soll;
}

/**
 * The data state after the run (ADR 0252): `sql` reading against the throwaway app, then row count and
 * values of the first row. Via the DB console, like `--gold` — the same way, the same table names.
 */
async function pruefeDatenstand(e, ctx, vorspann) {
  const out = await ctx.api('/api/admin/db-console/query', {
    method: 'POST',
    body: JSON.stringify({ appId: ctx.appId, query: e.sql, limit: 50 }),
  });
  const zeilen = out?.rows ?? [];
  if (e.zeilen !== undefined && zeilen.length !== e.zeilen)
    return ergebnis(false, `${vorspann}${zeilen.length} Zeile(n), erwartet ${e.zeilen}`, e);
  const erste = zeilen[0] ?? {};
  for (const [spalte, soll] of Object.entries(e.werte ?? {})) {
    const ist = erste[spalte];
    if (!gleicherWert(ist, soll))
      return ergebnis(
        false,
        `${vorspann}${spalte} ist ${ist === undefined || ist === null ? '(leer)' : `"${ist}"`}, erwartet ${soll === null ? '(leer)' : `"${soll}"`}`,
        e
      );
  }
  return ergebnis(true, `${vorspann}${zeilen.length} Zeile(n), Werte stimmen`, e);
}

/** Does a step of the action match the expectation? Type (one of several) and field paths. */
function schrittPasst(node, soll) {
  const typen = Array.isArray(soll.type) ? soll.type : [soll.type];
  if (!typen.includes(node.type)) return false;
  return Object.entries(soll.felder ?? {}).every(([pfad, w]) => String(pfadWert(node, pfad)) === w);
}

/**
 * Do the expected steps lie in this order on **one** path? With backtracking, because a
 * type can occur several times (two queries) and the first choice need not be the carrying one.
 * Returns the chain of node IDs or `null`.
 */
export function findeSchrittkette(config, schritte) {
  const nodes = config?.nodes ?? [];
  const edges = config?.edges ?? [];
  const nach = new Map();
  for (const k of edges) nach.set(k.source, [...(nach.get(k.source) ?? []), k.target]);
  const erreichbar = (von) => {
    const gesehen = new Set();
    const offen = [...(nach.get(von) ?? [])];
    while (offen.length > 0) {
      const x = offen.pop();
      if (gesehen.has(x)) continue;
      gesehen.add(x);
      offen.push(...(nach.get(x) ?? []));
    }
    return gesehen;
  };
  const suche = (i, von, kette) => {
    if (i === schritte.length) return kette;
    const kandidaten = von === null ? nodes : nodes.filter((n) => erreichbar(von).has(n.id));
    for (const n of kandidaten) {
      if (!schrittPasst(n, schritte[i])) continue;
      const weiter = suche(i + 1, n.id, [...kette, n.id]);
      if (weiter) return weiter;
    }
    return null;
  };
  return suche(0, null, []);
}

/**
 * `aktion` (ADR 0322): the action by its name, its step chain and — on request — a
 * test run. The test run writes and sends nothing, but it generates and checks: an
 * e-invoice that the validation service rejects shows up here, not only at the first customer.
 */
async function pruefeAktion(e, ctx) {
  const liste = (await ctx.api(`/api/admin/apps/${ctx.appId}/actions`)) ?? [];
  const treffer = liste.filter((a) => a.name === e.name);
  if (treffer.length === 0)
    return ergebnis(
      false,
      `keine Aktion "${e.name}" (da: ${liste.map((a) => a.name).join(', ') || '—'})`,
      e
    );
  const aktion = await ctx.api(`/api/admin/actions/${treffer[0].id}`);
  const kette = findeSchrittkette(aktion?.config, e.schritte);
  if (!kette) {
    const da = (aktion?.config?.nodes ?? []).map((n) => n.type).filter((t) => t !== 'start');
    const soll = e.schritte.map((s) => (Array.isArray(s.type) ? s.type.join('|') : s.type));
    return ergebnis(false, `Schrittkette ${soll.join(' → ')} fehlt (da: ${da.join(', ')})`, e);
  }
  if (!e.probelauf) return ergebnis(true, `${e.name}: ${kette.length} Schritte in Folge`, e);
  const lauf = await ctx.api(`/api/apps/${ctx.appId}/actions/${treffer[0].id}/run?dryRun=1`, {
    method: 'POST',
    body: JSON.stringify({ params: e.probelauf.params }),
  });
  const soll = e.probelauf.status ?? 'success';
  if (lauf?.status !== soll)
    return ergebnis(
      false,
      `Probelauf "${lauf?.status ?? '?'}", erwartet "${soll}"${lauf?.error ? ` — ${String(lauf.error).slice(0, 200)}` : ''}`,
      e
    );
  return ergebnis(true, `${e.name}: Kette da, Probelauf ${soll}`, e);
}

/**
 * `regel` (demo finding U20, ADR 0399): does a domain rule hold? After the run the test bench tries, via
 * the application's write path (`POST`/`DELETE /api/apps/:id/records/…`), to write, change and
 * delete rule-conforming and rule-violating records. It is satisfied when every attempt ends the way
 * the case says — “angenommen” (accepted) or “abgewiesen” (rejected) (4xx).
 *
 * This measures what the platform can express (goal of U13) and what the model finds. A
 * case that fails on a rule that cannot be expressed today carries `bekannterMangel` and reports itself
 * as soon as it holds. Attempts chain: `als` remembers the key of a created record, `aendern`
 * and `loeschen` name it with `satz`. A record without `als` stays as data for the following ones.
 */
async function pruefeRegel(e, ctx) {
  const schluessel = new Map();
  const protokoll = [];
  for (const [i, v] of (e.versuche ?? []).entries()) {
    const name = v.name ?? `Versuch ${i + 1}`;
    let ausgang;
    let grund = '';
    try {
      if (v.anlegen) {
        const r = await ctx.api(`/api/apps/${ctx.appId}/records/${e.collection}`, {
          method: 'POST',
          body: JSON.stringify({ data: v.anlegen }),
        });
        if (v.als) schluessel.set(v.als, r?.recordKey);
      } else if (v.aendern) {
        const key = schluessel.get(v.satz);
        if (!key) return ergebnis(false, `${name}: kein Satz "${v.satz}" angelegt`, e);
        await ctx.api(`/api/apps/${ctx.appId}/records/${e.collection}`, {
          method: 'POST',
          body: JSON.stringify({ recordKey: key, data: v.aendern }),
        });
      } else if (v.loeschen) {
        const key = schluessel.get(v.satz);
        if (!key) return ergebnis(false, `${name}: kein Satz "${v.satz}" angelegt`, e);
        await ctx.api(`/api/apps/${ctx.appId}/records/${e.collection}/${encodeURIComponent(key)}`, {
          method: 'DELETE',
        });
      } else {
        return ergebnis(false, `${name}: weder anlegen noch aendern noch loeschen`, e);
      }
      ausgang = 'angenommen';
    } catch (err) {
      // Only a rejection by the application counts (4xx) — a 500 is an error, not a rule.
      if (!(err.status >= 400 && err.status < 500)) {
        return ergebnis(false, `${name}: Serverfehler ${err.status ?? ''} — ${err.message}`, e);
      }
      ausgang = 'abgewiesen';
      grund = String(err.message)
        .replace(/^[A-Z]+ \S+ → /, '')
        .slice(0, 160);
    }
    protokoll.push(`${name}: ${ausgang}`);
    if (ausgang !== v.erwartet) {
      return ergebnis(
        false,
        `${e.regel ?? e.collection}: „${name}“ wurde ${ausgang}, erwartet ${v.erwartet}${grund ? ` (${grund})` : ''}`,
        e,
        { versuche: protokoll }
      );
    }
  }
  return ergebnis(
    true,
    `${e.regel ?? e.collection}: ${protokoll.length} Versuche wie erwartet`,
    e,
    {
      versuche: protokoll,
    }
  );
}

/**
 * `fachrolle` and `seitenrecht` (ADR 0334): roles and page permissions after the run, from the same
 * overview that the app manager sees (`GET /api/apps/:appId/rollen`, ADR 0333).
 */
async function pruefeRechte(e, ctx) {
  const uebersicht = await ctx.api(`/api/apps/${ctx.appId}/rollen`);
  const rollen = uebersicht?.rollen ?? [];
  if (e.art === 'fachrolle') {
    const r = rollen.find((x) => x.name === e.name);
    if (!r)
      return ergebnis(
        false,
        `keine Fachrolle "${e.name}" (da: ${rollen.map((x) => x.name).join(', ') || '—'})`,
        e
      );
    if (e.stufe && r.level !== e.stufe)
      return ergebnis(false, `Stufe ist "${r.level}", erwartet "${e.stufe}"`, e);
    if (e.startseite !== undefined && (r.startPage ?? null) !== e.startseite)
      return ergebnis(
        false,
        `Startseite ist "${r.startPage ?? '(keine)'}", erwartet "${e.startseite ?? '(keine)'}"`,
        e
      );
    return ergebnis(
      true,
      `${e.name}: ${r.level}${r.startPage ? `, startet auf ${r.startPage}` : ''}`,
      e
    );
  }
  const s = (uebersicht?.seiten ?? []).find((x) => x.slug === e.seite);
  if (!s) return ergebnis(false, `keine Seite "${e.seite}"`, e);
  const wirksam = s.wirksam === null ? null : [...s.wirksam].sort();
  const zeige = (w) => (w === null ? 'alle' : w.join(', '));
  if (e.nurVerwalter) {
    const stufe = new Map(rollen.map((r) => [r.name, r.level]));
    const nur = wirksam !== null && wirksam.every((n) => stufe.get(n) === 'admin');
    if (!nur) return ergebnis(false, `sichtbar für ${zeige(wirksam)}, erwartet nur Verwalter`, e);
  }
  if (e.wirksam !== undefined) {
    const soll = e.wirksam === null ? null : [...e.wirksam].sort();
    if (JSON.stringify(wirksam) !== JSON.stringify(soll))
      return ergebnis(false, `sichtbar für ${zeige(wirksam)}, erwartet ${zeige(soll)}`, e);
  }
  return ergebnis(
    true,
    `${e.seite}: ${zeige(wirksam)}${s.geerbtVon ? ` (von ${s.geerbtVon})` : ''}`,
    e
  );
}

/**
 * Checks an expectation against the page state, the run and — since ADR 0252 — the data state. Without
 * LLM: what were blurry here would be the test bench as a whole.
 */
export async function pruefeErwartung(e, ctx) {
  const { seite, lauf, appId, connectorNachName } = ctx;
  const el = (ref) => seite.elements.find((x) => x.ref_name === ref);

  switch (e.art) {
    case 'element': {
      const x = el(e.wo.ref_name);
      if (!x) return ergebnis(false, `kein Element mit ref_name "${e.wo.ref_name}"`, e);
      if (e.element_type && x.element_type !== e.element_type)
        return ergebnis(false, `Typ ist "${x.element_type}", erwartet "${e.element_type}"`, e);
      return ergebnis(true, `${e.wo.ref_name} (${x.element_type})`, e);
    }
    case 'quelle': {
      const x = el(e.wo.ref_name);
      if (!x) return ergebnis(false, `Element "${e.wo.ref_name}" fehlt`, e);
      const ds = x.data_source;
      if (!ds) return ergebnis(false, `"${e.wo.ref_name}" hat keine Datenquelle`, e);
      if (e.type && ds.type !== e.type)
        return ergebnis(false, `Quelltyp "${ds.type}", erwartet "${e.type}"`, e);
      if (e.httpConnector) {
        const soll = connectorNachName.get(e.httpConnector.name);
        if (soll == null)
          return ergebnis(false, `Connector "${e.httpConnector.name}" gibt es in der App nicht`, e);
        if (ds.httpConnectorId !== soll)
          return ergebnis(
            false,
            `httpConnectorId ${ds.httpConnectorId ?? '(fehlt)'}, "${e.httpConnector.name}" hat ${soll}`,
            e
          );
      }
      for (const [pfad, soll] of Object.entries(e.felder ?? {})) {
        const ist = pfadWert(ds, pfad);
        if (String(ist) !== soll)
          return ergebnis(false, `${pfad} ist "${ist ?? '(fehlt)'}", erwartet "${soll}"`, e);
      }
      return ergebnis(true, `Quelle von ${e.wo.ref_name} vollständig`, e);
    }
    case 'config': {
      const x = el(e.wo.ref_name);
      if (!x) return ergebnis(false, `Element "${e.wo.ref_name}" fehlt`, e);
      for (const [pfad, soll] of Object.entries(e.felder ?? {})) {
        const ist = pfadWert(x.config, pfad);
        if (String(ist) !== soll)
          return ergebnis(false, `config.${pfad} ist "${ist ?? '(fehlt)'}", erwartet "${soll}"`, e);
      }
      if (e.enthaelt) {
        const text = JSON.stringify(x.config ?? {});
        const fehlt = e.enthaelt.filter((n) => !text.includes(n));
        if (fehlt.length > 0) return ergebnis(false, `Config nennt nicht: ${fehlt.join(', ')}`, e);
      }
      if (e.spalten) {
        // Four spellings are valid in the existing data (ADR 0126/0127) — the intent is checked.
        const roh = Array.isArray(x.config?.fields) ? x.config.fields : [];
        const ist = roh
          .map((f) =>
            typeof f === 'string' ? f : (f?.column ?? f?.field ?? f?.key ?? f?.name ?? null)
          )
          .filter(Boolean);
        const fehlt = e.spalten.filter((s) => !ist.includes(s));
        if (fehlt.length > 0)
          return ergebnis(false, `Spalten fehlen: ${fehlt.join(', ')} (da: ${ist.join(', ')})`, e);
      }
      return ergebnis(true, `Config von ${e.wo.ref_name} stimmt`, e);
    }
    case 'kind-von': {
      const c = el(e.container.ref_name);
      const k = el(e.kind.ref_name);
      if (!c) return ergebnis(false, `Container "${e.container.ref_name}" fehlt`, e);
      if (!k) return ergebnis(false, `Element "${e.kind.ref_name}" fehlt`, e);
      const kinder = Array.isArray(c.config?.children) ? c.config.children : [];
      const pos = kinder.indexOf(k.id) + 1;
      if (pos === 0)
        return ergebnis(
          false,
          `"${e.kind.ref_name}" ist kein Kind von "${e.container.ref_name}"`,
          e
        );
      if (e.position && pos !== e.position)
        return ergebnis(false, `steht an Stelle ${pos}, erwartet ${e.position}`, e);
      return ergebnis(true, `${e.kind.ref_name} ist Kind ${pos} von ${e.container.ref_name}`, e);
    }
    case 'im-layout':
    case 'nicht-im-layout': {
      const x = el(e.wo.ref_name);
      if (!x) return ergebnis(false, `Element "${e.wo.ref_name}" fehlt`, e);
      const drin = (seite.layout?.items ?? []).some((i) => i.elementId === x.id);
      const soll = e.art === 'im-layout';
      return ergebnis(
        drin === soll,
        drin ? `steht im Seiten-Layout` : `steht nicht im Seiten-Layout`,
        e
      );
    }
    case 'lauf': {
      if (e.stop_reason !== undefined && (lauf.stopReason ?? null) !== e.stop_reason)
        return ergebnis(false, `stopReason "${lauf.stopReason}", erwartet "${e.stop_reason}"`, e);
      if (e.max_iterations && (lauf.iterations ?? 0) > e.max_iterations)
        return ergebnis(false, `${lauf.iterations} Schritte, erlaubt ${e.max_iterations}`, e);
      if (e.max_failed_calls != null && lauf.failedCallCount > e.max_failed_calls)
        return ergebnis(
          false,
          `${lauf.failedCallCount} gescheiterte Aufrufe, erlaubt ${e.max_failed_calls}`,
          e
        );
      return ergebnis(true, `${lauf.iterations} Schritte, ${lauf.failedCallCount} Fehler`, e);
    }
    case 'aufruf':
    case 'kein-aufruf': {
      // `mit`: only calls whose input carries this text (ADR 0429 — “hat gruppiert” (has grouped)).
      const da = lauf.toolCalls.some(
        (c) => c.name === e.name && (!e.mit || JSON.stringify(c.input ?? {}).includes(e.mit))
      );
      const soll = e.art === 'aufruf';
      const was = e.mit ? `${e.name} mit „${e.mit}“` : e.name;
      return ergebnis(da === soll, da ? `${was} wurde gerufen` : `${was} kam nicht vor`, e);
    }
    case 'probelauf': {
      const x = el(e.wo.ref_name);
      if (!x?.data_source) return ergebnis(false, `"${e.wo.ref_name}" hat keine Datenquelle`, e);
      const elemente = {};
      for (const [ref, v] of Object.entries(e.elements ?? {})) elemente[ref] = v;
      const out = await ctx.api('/api/admin/test-data-source', {
        method: 'POST',
        body: JSON.stringify({
          appId,
          pageId: seite.id,
          dataSource: x.data_source,
          elements: elemente,
        }),
      });
      if ((out.rowCount ?? 0) < e.min_rows)
        return ergebnis(
          false,
          `${out.rowCount ?? 0} Zeilen, erwartet ≥ ${e.min_rows}${out.debug?.error ? ` — ${out.debug.error}` : ''}`,
          e
        );
      const zeile = out.rows?.[0] ?? {};
      const leer = (e.felder_belegt ?? []).filter((f) => {
        const v = pfadWert(zeile, f);
        return v === undefined || v === null || v === '';
      });
      if (leer.length > 0) return ergebnis(false, `Felder ohne Wert: ${leer.join(', ')}`, e);
      return ergebnis(true, `${out.rowCount} Zeile(n) in ${out.debug?.durationMs ?? '?'} ms`, e);
    }
    case 'antwort':
      return pruefeAntwort(e, lauf.reply);
    case 'datensatz':
      return pruefeDatenstand(e, ctx, '');
    case 'ruecknahme': {
      // All runs of the case, newest first — like a person who cleans up from the back.
      const laeufe = [...(ctx.laeufe ?? [])].reverse();
      if (laeufe.length === 0)
        return ergebnis(false, 'kein Lauf, dessen Daten zurückzunehmen wären', e);
      const offen = [];
      let zurueck = 0;
      // The user rolls back via their own route (ADR 0253) — the case checks that too.
      const pfad = (id) =>
        ctx.ziel === 'anwender'
          ? `/api/apps/${ctx.appId}/assistant/runs/${id}/data-rollback`
          : `/api/admin/ai-runs/${id}/data-rollback`;
      for (const id of laeufe) {
        const posten =
          (await ctx.api(pfad(id), {
            method: 'POST',
            body: '{}',
          })) ?? [];
        for (const p of posten) {
          if (p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen') zurueck++;
          else if (p.ergebnis !== 'bereits') offen.push(`${p.recordKey}: ${p.ergebnis}`);
        }
      }
      if (offen.length > 0) return ergebnis(false, `nicht zurückgenommen: ${offen.join(', ')}`, e);
      return pruefeDatenstand(e, ctx, `${zurueck} zurückgenommen, `);
    }
    case 'aktion':
      return pruefeAktion(e, ctx);
    case 'regel':
      return pruefeRegel(e, ctx);
    case 'fachrolle':
    case 'seitenrecht':
      return pruefeRechte(e, ctx);
    case 'tabelle': {
      const schemas = (await ctx.api(`/api/admin/apps/${ctx.appId}/records/schemas`)) ?? [];
      const s = schemas.find((x) => x.collection === e.collection);
      if (!s) return ergebnis(false, `keine Tabelle "${e.collection}"`, e);
      for (const [pfad, soll] of Object.entries(e.felder ?? {})) {
        const ist = pfadWert(s, pfad);
        if (String(ist) !== soll)
          return ergebnis(false, `${pfad} ist "${ist ?? '(fehlt)'}", erwartet "${soll}"`, e);
      }
      const text = JSON.stringify(s);
      const fehlt = (e.enthaelt ?? []).filter((n) => !text.includes(n));
      if (fehlt.length > 0) return ergebnis(false, `Schema nennt nicht: ${fehlt.join(', ')}`, e);
      return ergebnis(true, `Schema von ${e.collection} stimmt`, e);
    }
    case 'workflow': {
      // What the assistant built as a workflow (workflow tasks, ADR 0418): the newest one with
      // `name_enthaelt` in its name — node types, task fields, page and no dead edges.
      const liste = (await ctx.api('/api/admin/workflows')) ?? [];
      const treffer = liste
        .filter((w) => String(w.name ?? '').includes(e.name_enthaelt ?? ''))
        .sort((a, b) => b.id - a.id)[0];
      if (!treffer) return ergebnis(false, `kein Workflow mit „${e.name_enthaelt}“ im Namen`, e);
      const wf = await ctx.api(`/api/admin/workflows/${treffer.id}`);
      return pruefeWorkflow(e, wf?.config ?? { nodes: [], edges: [] });
    }
    default:
      return ergebnis(false, `unbekannte Erwartungsart`, e);
  }
}

/** Branching steps as in `graph-run.ts` — an `out` edge never continues past them. */
const VERZWEIGEND = new Set([
  'condition',
  'ai_condition',
  'council',
  'switch',
  'approval',
  'user_interaction',
  'try',
]);

/** Checks a workflow configuration against the expectation `workflow` (pure, tested). */
export function pruefeWorkflow(e, config) {
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const edges = Array.isArray(config.edges) ? config.edges : [];
  const fehlend = (e.knoten ?? []).filter((t) => !nodes.some((n) => n.type === t));
  if (fehlend.length > 0) return ergebnis(false, `Schritte fehlen: ${fehlend.join(', ')}`, e);
  const aufgaben = nodes.filter((n) => n.type === 'user_interaction');
  const felder = new Set(
    aufgaben.flatMap((n) => (Array.isArray(n.fields) ? n.fields.map((f) => f.key) : []))
  );
  const ohneFeld = (e.felder ?? []).filter((f) => !felder.has(f));
  if (ohneFeld.length > 0)
    return ergebnis(false, `Aufgabenfelder fehlen: ${ohneFeld.join(', ')}`, e);
  if (e.mit_seite && !aufgaben.some((n) => typeof n.pageSlug === 'string' && n.pageSlug)) {
    return ergebnis(false, 'keine Aufgabe nennt ihre Seite (pageSlug)', e);
  }
  if (e.ohne_tote_kanten) {
    const typ = new Map(nodes.map((n) => [n.id, n.type]));
    const tot = edges.filter(
      (k) => VERZWEIGEND.has(typ.get(k.source)) && (k.sourceHandle ?? 'out') === 'out'
    );
    if (tot.length > 0) {
      return ergebnis(
        false,
        `${tot.length} Kante(n) ohne Entscheidung an verzweigenden Schritten`,
        e
      );
    }
  }
  return ergebnis(
    true,
    `Workflow: ${nodes.length - 1} Schritte, Felder ${[...felder].join(', ')}`,
    e
  );
}

/**
 * Patterns in the log — independent of the expectation (finding L12).
 *
 * They answer “warum ist es schiefgegangen” (why did it go wrong), where the expectation says only “ob” (whether). Each pattern
 * comes from a real run of series 1–26.
 */
export function findeMuster(lauf) {
  const m = [];
  const calls = lauf.toolCalls ?? [];

  let lauflaenge = 1;
  for (let i = 1; i <= calls.length; i++) {
    const gleich =
      i < calls.length &&
      calls[i].name === calls[i - 1].name &&
      JSON.stringify(calls[i].input) === JSON.stringify(calls[i - 1].input);
    if (gleich) lauflaenge++;
    else {
      if (lauflaenge >= 3)
        m.push({
          art: 'wiederholung',
          text: `${lauflaenge}× derselbe Aufruf hintereinander: ${calls[i - 1].name} (Lauf 24 verbrannte so acht Schritte)`,
        });
      lauflaenge = 1;
    }
  }

  for (let i = 1; i < calls.length; i++) {
    if (calls[i - 1].ok === false && calls[i].name === calls[i - 1].name)
      m.push({
        art: 'fehler-ohne-korrektur',
        text: `${calls[i].name} wurde nach einem Fehler unverändert wiederholt: ${String(calls[i - 1].error).slice(0, 120)}`,
      });
  }

  const geraten = calls.filter(
    (c) => typeof c.input?.appId === 'number' && c.input.appId < 100 && c.ok === false
  );
  if (geraten.length > 0)
    m.push({
      art: 'geratene-kennung',
      text: `${geraten.length}× eine kleine appId genannt, die scheiterte (${geraten.map((c) => c.input.appId).join(', ')}) — Lauf 23 verbrannte damit neun Schritte`,
    });

  if (lauf.stopReason === 'max_iterations')
    m.push({ art: 'budget', text: `Budget aufgebraucht (${lauf.iterations}/${lauf.budget})` });

  // The service did not answer (ADR 0500, G4c): no failed attempt by the assistant any more, but the page
  // stayed unseen — that belongs in the report, otherwise a with/without-image comparison measures idle runs.
  const ohneBlick = calls.filter(
    (c) =>
      c.name === 'look_at_page' &&
      c.ok !== false &&
      /"available":\s*false/.test(String(c.result ?? '')) &&
      !/"by":\s*"platform"/.test(JSON.stringify(c.input ?? {}))
  );
  if (ohneBlick.length > 0)
    m.push({
      art: 'blick-nicht-verfuegbar',
      text: `${ohneBlick.length}× look_at_page ohne Antwort des Dienstes — kein Fehlversuch, aber die Seite blieb ungesehen`,
    });

  const fehler = calls.filter((c) => c.ok === false);
  if (fehler.length > 0)
    m.push({
      art: 'fehlerhafte-aufrufe',
      text: fehler.map((c) => `${c.name}: ${String(c.error).slice(0, 100)}`).join(' · '),
    });

  return m;
}

/**
 * The findings of every `check_app` call of a run as rows for the report (ADR 0500, G4d): from
 * the count that the log has carried since this ADR alongside the shortened result. Older runs
 * without a count yield nothing.
 */
export function checkAppAbschnitt(protokoll) {
  const aufrufe = (protokoll ?? []).filter((c) => c.name === 'check_app' && c.befunde);
  if (aufrufe.length === 0) return [];
  const liste = (o) =>
    Object.entries(o ?? {})
      .map(([k, n]) => `${k} ${n}`)
      .join(', ') || '—';
  const z = ['', '<details><summary>Befunde von check_app je Aufruf</summary>', ''];
  aufrufe.forEach((c, i) => {
    const b = c.befunde;
    z.push(
      `- \`check_app\` #${i + 1}: ${b.totalProblems} Probleme — ${liste(b.probleme)}; Hinweise — ${liste(b.hinweise)}` +
        (b.weggelassen ? ` (+${b.weggelassen} Regeln weggelassen)` : '')
    );
  });
  z.push('', '</details>', '');
  return z;
}
