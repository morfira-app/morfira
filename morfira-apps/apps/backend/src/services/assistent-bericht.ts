import { ASSISTENT_SCOPES } from '@morfira/zod-schemas';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { buildAppsMcpServer } from '../mcp/server.js';
import type { McpClient } from '../mcp/client.js';
import { coreAgenten } from './ai/core-agenten.js';
import { TABELLEN_DER_PERSON } from './assistent-auskunft.js';
import { VORLAGE } from './assistent.js';
import { emailDomains } from './heute/einstellungen.js';
import { obergrenze } from './heute/routinen.js';
import { HEUTE_MODELL_EXTERN_KEY, HEUTE_MODELL_KEY } from './heute/text.js';
import { assistentErlaubt, getInstanceSetting } from './instance-settings.js';
import { PUSH_KONTAKT_VORGABE, PUSH_KONTAKT_KEY, pushErlaubt } from './push/push.js';

/**
 * **Report for the works council** (ADR 0583): generated from the **running** setup, not from the
 * manual. The compliance document describes the product; co-determination wants to know what is
 * switched on in this business.
 *
 * It names only settings and numbers **without names** — no conversation, no memory, no person.
 * `berichtMarkdown` is pure (testable), `berichtFakten` reads the instance.
 */

export interface Werkzeug {
  name: string;
  wirkung: 'liest' | 'legt vor' | 'schreibt';
  beschreibung: string;
}

export interface BerichtFakten {
  erstelltAm: string;
  version: string;
  erlaubt: boolean;
  modell: string | null;
  vorlageAktiv: boolean | null;
  routinenMax: number;
  push: { erlaubt: boolean; kontakt: string };
  heuteModell: { modell: string | null; externErlaubt: boolean };
  emailDomains: string[];
  werkzeuge: Werkzeug[];
  kontingente: Array<{
    bereich: string;
    ziel: string | null;
    jeTraeger: boolean;
    tokens: number;
    durchgesetzt: boolean;
  }>;
  zahlen: {
    assistenten: number;
    routinenAn: number;
    erinnerungenOffen: number;
    pushGeraete: number;
    vorlagen30Tage: number;
  };
}

const ja = (b: boolean) => (b ? 'ja' : 'nein');

/** The report as Markdown (pure). */
export function berichtMarkdown(f: BerichtFakten): string {
  const z: string[] = [];
  const zeile = (...s: string[]) => z.push(...s);
  zeile(
    '# Persönlicher KI-Assistent in Morfira — Bericht für die Mitbestimmung',
    '',
    `Erzeugt am ${f.erstelltAm.slice(0, 10)} aus der laufenden Einrichtung (Version ${f.version}). ` +
      'Er nennt Einstellungen und Zahlen ohne Namen; Gespräche, Gedächtnis und Daten einzelner ' +
      'Beschäftigter stehen nicht darin.',
    '',
    '## 1. Was eingeschaltet ist',
    '',
    '| Einstellung | Stand |',
    '|---|---|',
    `| Persönlicher Assistent für Beschäftigte freigeschaltet | ${ja(f.erlaubt)} |`,
    `| Sprachmodell des Assistenten | ${f.modell ?? 'nicht gesetzt'} |`,
    `| Höchstzahl Routinen je Person | ${f.routinenMax} |`,
    `| Web-Push aufs Handy (Prototyp) | ${ja(f.push.erlaubt)}${f.push.erlaubt ? ` (Kontakt im Schlüssel: ${f.push.kontakt})` : ''} |`,
    `| Modell für die Zusammenfassung „Heute“ | ${f.heuteModell.modell ?? 'keins (ohne Text)'}; externe Modelle ${f.heuteModell.externErlaubt ? 'erlaubt' : 'nicht erlaubt'} |`,
    `| E-Mail-Zustellung „Heute“ an Domains | ${f.emailDomains.length ? f.emailDomains.join(', ') : 'keine'} |`,
    '',
    'Jede Person richtet ihren Assistenten selbst ein, kann ihn pausieren und entfernen. Ohne ' +
      'Einrichtung durch die Person geschieht nichts.',
    '',
    '## 2. Was der Assistent kann',
    '',
    'Er sieht nur, was die Person selbst sehen darf (dieselben Seiten und Rechte). Er ändert nichts ' +
      'selbst: Was Daten ändert, legt er zur Freigabe vor; die Person gibt frei.',
    '',
    '| Werkzeug | Wirkung | Wofür |',
    '|---|---|---|',
    ...f.werkzeuge.map(
      (w) =>
        `| \`${w.name}\` | ${w.wirkung} | ${w.beschreibung.replace(/\|/g, '/').slice(0, 160)} |`
    ),
    '',
    '## 3. Was je Person gespeichert wird',
    '',
    '- Gespräche mit dem Assistenten (nur die Person sieht sie).',
    '- Gedächtnis: Vorlieben und Arbeitsweise, die die Person ausdrücklich nennt oder bestätigt — ' +
      'keine Bestandsdaten, keine Aussagen über andere Menschen (vom Server geprüft).',
    `- Weitere Tabellen: ${TABELLEN_DER_PERSON.map((t) => `\`${t}\``).join(', ')}.`,
    '- Der Wortlaut ihrer Aufträge an vorgelegten Aktionen (bis zur Entscheidung; danach bleibt der ' +
      'Nachweis ohne Wortlaut).',
    '',
    'Die Person kann alles selbst herunterladen und löschen („Meine Daten beim Assistenten“). ' +
      'Verlässt sie den Betrieb, löscht die Kontolöschung dieselbe Liste.',
    '',
    '## 4. Fristen und Protokolle',
    '',
    '- Vorgelegte Aktionen verfallen ohne Entscheidung nach 72 Stunden.',
    '- Die Spur der Abfragen eines Laufs und Rückfragen mit Auswahl: nach einem Tag gelöscht.',
    '- Ein persönlicher Agent erlischt ohne Nutzung nach 90 Tagen.',
    '- KI-Verbrauch wird je Aufruf gezählt (Tokens, Modell, Dauer) — **ohne Wortlaut**.',
    '- Freigaben, Auskünfte und Löschungen stehen im Audit-Log, ohne Inhalte.',
    '',
    '## 5. Kontingente',
    '',
    ...(f.kontingente.length
      ? [
          '| Bereich | Ziel | je Person | Tokens/Tag | durchgesetzt |',
          '|---|---|---|---|---|',
          ...f.kontingente.map(
            (k) =>
              `| ${k.bereich} | ${k.ziel ?? '—'} | ${ja(k.jeTraeger)} | ${k.tokens} | ${ja(k.durchgesetzt)} |`
          ),
        ]
      : ['Keine Kontingent-Regeln gesetzt.']),
    '',
    '## 6. Was es nicht gibt',
    '',
    '- **Keine Auswertung über Beschäftigte.** Der Assistent beobachtet die Vorgänge seiner Person, ' +
      'nicht die Arbeit anderer; Kennzahlen über Personen-Felder sind gesperrt.',
    '- **Kein Einblick der Verwaltung in Gespräche oder Gedächtnis.** Admins sehen den Umfang ' +
      '(Anzahl Einträge), nicht den Inhalt.',
    '- **Kein unbeaufsichtigter Lauf als Person.** Persönliche Agenten haben keinen Herzschlag und ' +
      'keine Ereignis-Regeln; Routinen fragen ohne Modell nach und melden nur der Person selbst.',
    '- **Keine Handlung ohne Freigabe.** Was Daten ändert, gibt die Person frei.',
    '',
    '## 7. Zahlen (ohne Namen)',
    '',
    `- Eingerichtete Assistenten: ${f.zahlen.assistenten}`,
    `- Eingeschaltete Routinen: ${f.zahlen.routinenAn}`,
    `- Offene Erinnerungen: ${f.zahlen.erinnerungenOffen}`,
    `- Angemeldete Push-Geräte: ${f.zahlen.pushGeraete}`,
    `- Vorgelegte Aktionen der letzten 30 Tage: ${f.zahlen.vorlagen30Tage}`,
    ''
  );
  return z.join('\n');
}

/** The assistant's tools, read from the MCP server for an access on behalf of. */
export function werkzeugeImAuftrag(): Werkzeug[] {
  const client: McpClient = {
    id: 0,
    name: 'bericht',
    scopes: [...ASSISTENT_SCOPES],
    appIds: [],
    fachrolle: null,
    verantwortlich: 'bericht',
    person: 'bericht',
    imAuftrag: true,
  };
  const tools = (
    buildAppsMcpServer(client) as unknown as {
      _registeredTools: Record<
        string,
        {
          description?: string;
          annotations?: { readOnlyHint?: boolean };
          _meta?: Record<string, unknown>;
        }
      >;
    }
  )._registeredTools;
  return Object.entries(tools)
    .map(([name, t]) => ({
      name,
      wirkung: (t.annotations?.readOnlyHint
        ? 'liest'
        : t._meta?.['morfira/vorlage']
          ? 'legt vor'
          : 'schreibt') as Werkzeug['wirkung'],
      beschreibung: (t.description ?? '').split(/(?<=[.!?])\s/)[0] ?? '',
    }))
    .sort((a, b) => a.wirkung.localeCompare(b.wirkung) || a.name.localeCompare(b.name));
}

export async function berichtFakten(): Promise<BerichtFakten> {
  let modell: string | null = null;
  let vorlageAktiv: boolean | null = null;
  try {
    const v = await coreAgenten<{
      model?: string | null;
      model_name?: string | null;
      is_active?: boolean;
    }>(`/agents/${encodeURIComponent(VORLAGE)}`);
    modell = v.model ?? v.model_name ?? null;
    vorlageAktiv = v.is_active ?? null;
  } catch (err) {
    logger.warn({ err }, 'bericht: Vorlage im Core nicht lesbar');
  }
  const zahl = async (sql: string): Promise<number> =>
    Number((await pool.query<{ n: string }>(sql)).rows[0]?.n ?? 0);
  const kontingente = await pool.query<{
    scope: string;
    scope_ref: string | null;
    per_bearer: boolean | null;
    limit_tokens: string;
    enforce: boolean;
  }>(
    `SELECT scope, scope_ref, per_bearer, limit_tokens, enforce FROM app.ai_budget
      WHERE active AND (scope = 'instance' OR (scope = 'function' AND scope_ref = 'persoenlich'))
      ORDER BY scope, id`
  );
  return {
    erstelltAm: new Date().toISOString(),
    version: config.suiteVersion,
    erlaubt: await assistentErlaubt(),
    modell,
    vorlageAktiv,
    routinenMax: await obergrenze(),
    push: {
      erlaubt: await pushErlaubt(),
      kontakt: (await getInstanceSetting(PUSH_KONTAKT_KEY)) || PUSH_KONTAKT_VORGABE,
    },
    heuteModell: {
      modell: (await getInstanceSetting(HEUTE_MODELL_KEY)) || null,
      externErlaubt: (await getInstanceSetting(HEUTE_MODELL_EXTERN_KEY)) === 'true',
    },
    emailDomains: await emailDomains(),
    werkzeuge: werkzeugeImAuftrag(),
    kontingente: kontingente.rows.map((k) => ({
      bereich: k.scope === 'instance' ? 'ganze Instanz' : 'Funktion „persönlicher Assistent“',
      ziel: k.scope_ref,
      jeTraeger: k.per_bearer === true,
      tokens: Number(k.limit_tokens),
      durchgesetzt: k.enforce,
    })),
    zahlen: {
      assistenten: await zahl('SELECT count(*) AS n FROM app.assistent'),
      routinenAn: await zahl(`SELECT count(*) AS n FROM app.routine WHERE stand = 'an'`),
      erinnerungenOffen: await zahl(
        'SELECT count(*) AS n FROM app.erinnerung WHERE erledigt_am IS NULL'
      ),
      pushGeraete: await zahl('SELECT count(*) AS n FROM app.push_abo'),
      vorlagen30Tage: await zahl(
        `SELECT count(*) AS n FROM app.aktion_vorlage
          WHERE fuer_person IS NOT NULL AND erstellt_am > now() - interval '30 days'`
      ),
    },
  };
}
