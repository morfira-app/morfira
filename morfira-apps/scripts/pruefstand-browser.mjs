/**
 * The browser layer of the test bench (ADR 0139, gap L15).
 *
 * **Why it exists:** on 2026-09-06 eight findings lay between a row button and the
 * popup it was supposed to open (ADR 0131–0138). None was visible via the API — the
 * configuration was right, the data arrived, the test bench was green, and the button did nothing.
 * Five of them rested on the same assumption: that a navigation rebuilds the page.
 *
 * This layer walks the user's path: log in, load the page, click, look. It is
 * deliberately **narrow** — it checks whether something happens, not what it looks like.
 */

/** The logged-in state as the frontend's auth store expects it (`e2e/global-setup.ts`). */
function authEintrag(token) {
  const teil = token.split('.')[1];
  const user = teil ? JSON.parse(Buffer.from(teil, 'base64url').toString('utf-8')) : null;
  return JSON.stringify({ state: { token, user }, version: 0 });
}

/**
 * Runs **one** browser expectation and returns the result in the same form as the
 * API checks. Starts its own browser per expectation: a case rarely has more than one,
 * and shared state between two checks would be one more source of error.
 */
export async function pruefeImBrowser(e, ctx) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch();
  const fehler = [];
  let seiteOffen = null;
  /** The field operated last — a `taste` (key press) goes there. */
  const zustand = { feld: null };

  try {
    const kontext = await browser.newContext({
      ignoreHTTPSErrors: true,
      locale: 'de-DE',
      storageState: {
        cookies: [],
        origins: [
          { origin: ctx.basis, localStorage: [{ name: 'morfira-auth', value: authEintrag(ctx.token) }] },
        ],
      },
    });
    const page = await kontext.newPage();
    seiteOffen = page;
    page.on('pageerror', (err) => fehler.push(`Skriptfehler: ${String(err).slice(0, 120)}`));
    page.on('response', (r) => {
      if (r.status() >= 400) fehler.push(`${r.status()} ${r.url().slice(-60)}`);
    });

    await page.goto(`${ctx.basis}/${ctx.appSlug}/${e.seite}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    for (const [i, schritt] of (e.schritte ?? []).entries()) {
      const befund = await fuehreSchrittAus(page, schritt, zustand);
      if (befund) return misslungen(e, `Schritt ${i + 1} (${Object.keys(schritt)[0]}): ${befund}`);
    }

    if (e.klick) {
      const knoepfe = page.getByRole('button', { name: e.klick });
      const anzahl = await knoepfe.count();
      if (anzahl === 0) return misslungen(e, `kein Knopf „${e.klick}" auf der Seite`);
      await knoepfe.nth(e.nth ?? 0).click();
      await page.waitForTimeout(e.wartetMs ?? 8000);
    }

    if (e.sichtbar) {
      const treffer = page.getByRole(e.sichtbar);
      if ((await treffer.count()) === 0) return misslungen(e, `nichts mit der Rolle „${e.sichtbar}"`);
    }

    // The search is in the visible area — the markup also contains what nobody sees.
    const bereich = e.sichtbar ? page.getByRole(e.sichtbar).first() : page.locator('body');
    const text = await bereich.innerText();

    for (const gesucht of e.text_enthaelt ?? []) {
      if (!text.includes(gesucht)) {
        return misslungen(e, `„${gesucht}" steht nicht da (gesehen: ${text.slice(0, 150).replace(/\n+/g, ' · ')})`);
      }
    }

    if (e.bilder_geladen !== undefined) {
      const bilder = bereich.locator('img');
      const gesamt = await bilder.count();
      let geladen = 0;
      for (let i = 0; i < gesamt; i++) {
        // `naturalWidth > 0` means: the bytes are there. An `<img>` in the markup says nothing about that.
        if (await bilder.nth(i).evaluate((el) => el.naturalWidth > 0)) geladen++;
      }
      if (geladen < e.bilder_geladen) {
        return misslungen(e, `${geladen} von ${gesamt} Bildern geladen, erwartet ≥ ${e.bilder_geladen}`);
      }
    }

    if (e.ohne_fehler && fehler.length > 0) {
      return misslungen(e, `Fehler im Durchlauf: ${fehler.slice(0, 3).join(' | ')}`);
    }

    /**
     * The **trace** (ADR 0146): what cannot be seen on the screen — which rule fired,
     * which click triggered which reload —, the test bench reads via the reading handle that
     * the shell lays out for admins. If it is missing, that is a finding and not a crash: then the
     * page did not run as admin or the trace is not connected.
     */
    if (e.spur_enthaelt?.length || e.ohne_hinweis || e.ohne_schleife) {
      const spur = await page.evaluate(() => window.__morfiraTrace?.() ?? null);
      if (!spur) return misslungen(e, 'keine Seiten-Spur lesbar (kein Admin oder Griff fehlt)');

      for (const gesucht of e.spur_enthaelt ?? []) {
        const [art, bezug] = gesucht.split(':').length > 2 || !gesucht.includes(':')
          ? [gesucht, undefined]
          : [gesucht.slice(0, gesucht.lastIndexOf(':')), gesucht.slice(gesucht.lastIndexOf(':') + 1)];
        const treffer = spur.some(
          (x) => x.kind === (bezug === undefined ? gesucht : art) && (bezug === undefined || x.ref === bezug)
        );
        if (!treffer) {
          const arten = [...new Set(spur.map((x) => x.kind))].join(', ');
          return misslungen(e, `„${gesucht}" steht nicht in der Spur (gesehen: ${arten || 'nichts'})`);
        }
      }

      if (e.ohne_hinweis || e.ohne_schleife) {
        const hinweise = await page.evaluate(() => window.__morfiraHinweise?.() ?? []);
        const relevant = e.ohne_hinweis
          ? hinweise
          : hinweise.filter((h) => h.code === 'reload-schleife');
        if (relevant.length > 0) {
          return misslungen(e, `Hinweise: ${relevant.map((h) => `${h.code}${h.ref ? ` (${h.ref})` : ''}`).join(', ')}`);
        }
      }
    }

    return {
      art: e.art,
      erfuellt: true,
      text: `${e.klick ? `„${e.klick}" gedrückt, ` : ''}Seite verhält sich wie erwartet`,
      ...(e.bekannterMangel ? { bekannterMangel: e.bekannterMangel } : {}),
    };
  } catch (err) {
    return misslungen(e, `Browser-Lauf abgebrochen: ${err.message.slice(0, 200)}`);
  } finally {
    if (seiteOffen) {
      await seiteOffen
        .screenshot({ path: ctx.bildPfad, fullPage: true })
        .catch(() => undefined);
    }
    await browser.close();
  }
}

/** A button (or tab) by its name — tabs are buttons without a role of their own. */
function knopf(page, name) {
  return page.getByRole('button', { name, exact: true }).or(page.getByRole('tab', { name, exact: true }));
}

/**
 * Runs **one** step (case B1, page “Bücher” (books)) and returns `null` or the finding. A
 * finding is a statement about the page (“kein Feld „Titel“” (no field “Titel” (title))), not a crash — the case should say
 * what it got stuck on.
 */
async function fuehreSchrittAus(page, schritt, zustand) {
  const feld = (name) => page.getByLabel(name, { exact: true }).first();
  const gibtEs = async (loc, was) => ((await loc.count()) === 0 ? `kein ${was}` : null);

  if (schritt.klick !== undefined) {
    const k = knopf(page, schritt.klick);
    const fehlt = await gibtEs(k, `Knopf „${schritt.klick}"`);
    if (fehlt) return fehlt;
    await k.first().click();
    return null;
  }
  if (schritt.tippe) {
    const f = feld(schritt.tippe.feld);
    const fehlt = await gibtEs(f, `Feld „${schritt.tippe.feld}"`);
    if (fehlt) return fehlt;
    await f.fill(schritt.tippe.wert);
    zustand.feld = f;
    return null;
  }
  if (schritt.taste !== undefined) {
    if (!zustand.feld) return 'kein Feld bedient, in das die Taste gehen könnte';
    await zustand.feld.press(schritt.taste);
    return null;
  }
  if (schritt.waehle) {
    const f = feld(schritt.waehle.feld);
    const fehlt = await gibtEs(f, `Auswahl „${schritt.waehle.feld}"`);
    if (fehlt) return fehlt;
    try {
      await f.selectOption(schritt.waehle.wert, { timeout: 3000 });
    } catch {
      return `„${schritt.waehle.wert}" ist in „${schritt.waehle.feld}" nicht wählbar`;
    }
    zustand.feld = f;
    return null;
  }
  if (schritt.warte !== undefined) {
    await page.waitForTimeout(schritt.warte);
    return null;
  }
  if (schritt.feld_enthaelt) {
    const { feld: name, text } = schritt.feld_enthaelt;
    const f = feld(name);
    const fehlt = await gibtEs(f, `Feld „${name}"`);
    if (fehlt) return fehlt;
    const wert = await f.inputValue();
    if (text === '' ? wert !== '' : !wert.includes(text)) {
      return `„${name}" enthält „${wert}", erwartet ${text === '' ? 'leer' : `„${text}"`}`;
    }
    return null;
  }
  if (schritt.text_enthaelt) {
    const text = await page.locator('body').innerText();
    const fehlt = schritt.text_enthaelt.find((t) => !text.includes(t));
    return fehlt ? `„${fehlt}" steht nicht da` : null;
  }
  if (schritt.meldung_enthaelt) {
    const stapel = page.getByTestId('lauf-meldungen');
    const text = (await stapel.count()) > 0 ? await stapel.innerText() : '';
    const fehlt = schritt.meldung_enthaelt.find((t) => !text.includes(t));
    return fehlt ? `Meldung „${fehlt}" fehlt (gemeldet: ${text.replace(/\s+/g, ' ').slice(0, 120) || 'nichts'})` : null;
  }
  if (schritt.genau_einmal !== undefined) {
    const n = await knopf(page, schritt.genau_einmal).count();
    return n === 1 ? null : `Knopf „${schritt.genau_einmal}" steht ${n}× auf der Seite`;
  }
  if (schritt.frei !== undefined) {
    const k = knopf(page, schritt.frei);
    const fehlt = await gibtEs(k, `Knopf „${schritt.frei}"`);
    if (fehlt) return fehlt;
    // Three points across the width: left, middle, right — a message at the bottom right covers only the
    // right end of a wide button. `elementFromPoint` sees what is really on top, and
    // nothing outside an inner scroll edge.
    // The **page** may scroll for this (a laptop window is 720 px high) — an inner
    // scroll area never: if the button lay in a clipped tab, that would be exactly the finding.
    const verdeckt = await k.first().evaluate((el) => {
      let seite = null;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) seite = p;
      }
      let r = el.getBoundingClientRect();
      if (seite && (r.bottom > innerHeight || r.top < 0)) {
        seite.scrollTop += r.top < 0 ? r.top - 8 : r.bottom - innerHeight + 8;
        r = el.getBoundingClientRect();
      }
      if (r.bottom > innerHeight || r.top < 0) return `liegt außerhalb des Fensters (unten bei ${Math.round(r.bottom)} von ${innerHeight})`;
      const pruefe = () => {
        const b = el.getBoundingClientRect();
        for (const fx of [0.1, 0.5, 0.9]) {
          const oben = document.elementFromPoint(b.left + b.width * fx, b.top + b.height / 2);
          if (!oben || !el.contains(oben)) return `bei ${Math.round(fx * 100)} % der Breite liegt etwas darüber`;
        }
        return null;
      };
      // If something lies on top, a human keeps scrolling — to the bottom of the page. If the page keeps
      // space free there (standing message, diagnostics drawer), the button is reachable; otherwise not.
      const befund = pruefe();
      if (!befund || !seite) return befund;
      seite.scrollTop = seite.scrollHeight;
      const amEnde = el.getBoundingClientRect();
      if (amEnde.top < 0 || amEnde.bottom > innerHeight) return befund;
      return pruefe();
    });
    return verdeckt ? `„${schritt.frei}" ${verdeckt}` : null;
  }
  if (schritt.meldungen_schliessen) {
    const stapel = page.getByTestId('lauf-meldungen');
    for (const b of await stapel.getByRole('button', { name: /schließen|close/i }).all()) {
      await b.click().catch(() => undefined);
    }
    return null;
  }
  return 'unbekannter Schritt';
}

function misslungen(e, text) {
  return {
    art: e.art,
    erfuellt: false,
    text,
    ...(e.bekannterMangel ? { bekannterMangel: e.bekannterMangel } : {}),
  };
}
