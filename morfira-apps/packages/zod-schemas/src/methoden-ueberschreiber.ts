/**
 * **One** list and **one** helper for everything that makes the receiver turn one method into another
 * (ADR 0444, correction M1 and second round N2): with `X-HTTP-Method-Override: DELETE` a
 * `GET` that “reads” becomes a delete at the service — binding the effect to the method would come to nothing.
 * Blocked everywhere that headers or parameters of a request are declared: operation,
 * default headers of the connector, free `api` source, `http_request`.
 *
 * Also the characters that can falsify a follow-up question to a human (control and
 * bidi characters: `/x/‮etirw/` reads as `/x/write/`): rejected in path and header values,
 * never passed through verbatim in follow-up question texts.
 */

/** Headers with which common servers execute a different method than the one sent. */
export const METHOD_OVERRIDE_HEADERS = [
  'x-http-method-override',
  'x-http-method',
  'x-method-override',
] as const;
/** The parameter name with which Rails, Laravel & co. read the method from query or form. */
export const METHOD_OVERRIDE_PARAM = '_method';

/** Is this header name a method override? */
export function istMethodenKopfzeile(name: string): boolean {
  return (METHOD_OVERRIDE_HEADERS as readonly string[]).includes(name.trim().toLowerCase());
}

/** Is this query or body name the method parameter? */
export function istMethodenParameter(name: string): boolean {
  return name.trim().toLowerCase() === METHOD_OVERRIDE_PARAM;
}

/**
 * The method overrides of a declared request: header names, query and body keys
 * (top level; a body as text is read as JSON if it is one). Empty = nothing found.
 */
export function methodenUeberschreiberIn(anfrage: {
  headers?: unknown;
  query?: unknown;
  body?: unknown;
}): string[] {
  const funde: string[] = [];
  const schluessel = (v: unknown): string[] =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v as object) : [];
  for (const k of schluessel(anfrage.headers)) if (istMethodenKopfzeile(k)) funde.push(k);
  for (const k of schluessel(anfrage.query)) if (istMethodenParameter(k)) funde.push(k);
  let body: unknown = anfrage.body;
  if (typeof body === 'string') {
    const text = body;
    try {
      body = JSON.parse(text);
    } catch {
      // A body that is not JSON can be a form: `_method=DELETE`.
      if (/(^|&)\s*_method\s*=/i.test(text)) funde.push(METHOD_OVERRIDE_PARAM);
      body = undefined;
    }
  }
  for (const k of schluessel(body)) if (istMethodenParameter(k)) funde.push(k);
  return funde;
}

/** Control characters (C0, DEL, C1) and bidi/invisible control (U+200B–U+200F, U+202A–U+202E, U+2066–U+2069, U+FEFF). */
// eslint-disable-next-line no-control-regex
export const STEUERZEICHEN_RE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;

/** Does the text carry control or bidi characters? */
export function hatSteuerzeichen(text: string): boolean {
  return STEUERZEICHEN_RE.test(text);
}

/** For follow-up question texts: every control/bidi character visibly as `⟨U+202E⟩`, never verbatim. */
export function ohneSteuerzeichen(text: string): string {
  return text.replace(
    new RegExp(STEUERZEICHEN_RE.source, 'g'),
    (z) => `⟨U+${z.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`
  );
}

/**
 * Does an address carry `_method` in its query — also encoded (`%5Fmethod`, `%5fMETHOD`)? For the
 * runtime check of the **resolved** address and the static one of the template (final round R2).
 */
export function adresseMitMethodenParameter(adresse: string): boolean {
  const q = adresse.indexOf('?');
  if (q < 0) return false;
  for (const teil of adresse
    .slice(q + 1)
    .split('#')[0]!
    .split('&')) {
    const roh = teil.split('=')[0] ?? '';
    let name = roh;
    try {
      name = decodeURIComponent(roh.replace(/\+/g, ' '));
    } catch {
      // Broken encoding: check it as it stands.
    }
    if (istMethodenParameter(name)) return true;
  }
  return false;
}
