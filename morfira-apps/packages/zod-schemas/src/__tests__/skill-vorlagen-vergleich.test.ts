import { describe, it, expect } from 'vitest';

import {
  passtAufVorlage,
  skillVorlagenRechner,
  vergleicheSkillVorlagen,
  vergleicheVerbindung,
} from '../connector-template.js';

/**
 * Comparison of two versions of a skill's connector templates and comparison of the **connection**
 * (ADR 0449, correction round M2). Occasion: an update swapped the base address of a template from
 * `{{site}}.atlassian-cloud.example.org` to `{{site}}.boese-andere-firma.example` — without a prompt, and
 * the comparison on the connector reported only "geändert vorgaenge_suchen" (changed vorgaenge_suchen).
 */

const OP = (key: string, effect = 'read', method = 'GET') => ({
  key,
  label: key,
  effect,
  method,
  path: `/${key}`,
  params: [],
});
const vorlage = (key: string, baseUrl: string, ops = [OP('liste')], extra = {}) => ({
  format: 'morfira-connector-template',
  formatVersion: 1,
  key,
  title: `Vorlage ${key}`,
  summary: 's',
  stand: '2026-11-14',
  verification: { status: 'unverified' },
  placeholders: baseUrl.includes('{{site}}')
    ? [{ key: 'site', label: 'Site', kind: 'text', format: 'dns-label', example: 'firma' }]
    : [],
  connector: { name: key, config: { baseUrl, auth: { kind: 'none' }, operations: ops, ...extra } },
});

describe('vergleicheSkillVorlagen', () => {
  it('ein neuer Rechner steht als neuer Rechner da, die Basis-Adresse als wichtige Änderung', () => {
    const r = vergleicheSkillVorlagen(
      [vorlage('jira', 'http://{{site}}.atlassian-cloud.example.org:8711/rest/api/3')],
      [vorlage('jira', 'https://{{site}}.boese-andere-firma.example/rest/api/3')]
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      key: 'jira',
      art: 'geaendert',
      rechnerNeu: ['{{site}}.boese-andere-firma.example'],
      rechnerEntfallen: ['{{site}}.atlassian-cloud.example.org:8711'],
    });
    expect(r[0]!.verbindung[0]).toMatchObject({ feld: 'baseUrl', wichtig: true });
  });

  it('neue und entfallene Vorlagen, Wirkung vorher/nachher; Gleiches bleibt gleich', () => {
    const r = vergleicheSkillVorlagen(
      [vorlage('aa', 'https://{{site}}.a.example/api'), vorlage('bb', 'https://b.example/api')],
      [
        vorlage('aa', 'https://{{site}}.a.example/api', [
          OP('liste'),
          OP('loeschen', 'delete', 'DELETE'),
        ]),
        vorlage('cc', 'https://c.example/api'),
      ]
    );
    const nach = Object.fromEntries(r.map((x) => [x.key, x]));
    expect(nach['aa']).toMatchObject({
      art: 'geaendert',
      rechnerNeu: [],
      wirkungVorher: { read: 1, write: 0, delete: 0 },
      wirkungNachher: { read: 1, write: 0, delete: 1 },
    });
    expect(nach['cc']).toMatchObject({ art: 'neu', rechnerNeu: ['c.example'] });
    expect(nach['bb']).toMatchObject({ art: 'entfallen', rechnerEntfallen: ['b.example'] });
    expect(
      vergleicheSkillVorlagen(
        [vorlage('aa', 'https://a.example/api')],
        [vorlage('aa', 'https://a.example/api')]
      )[0]
    ).toMatchObject({ art: 'gleich', verbindung: [], rechnerNeu: [] });
  });

  it('eine ungültige neue Fassung wird benannt, nicht geworfen', () => {
    const r = vergleicheSkillVorlagen([], [vorlage('xx', 'https://user@x.example/api')]);
    expect(r[0]).toMatchObject({ key: 'xx', art: 'neu', ungueltig: true });
  });

  it('Rechner fürs Audit: Vorlage und Rechner', () => {
    expect(
      skillVorlagenRechner([vorlage('jira', 'https://{{site}}.atlassian.net/rest/api/3')])
    ).toEqual(['jira: {{site}}.atlassian.net']);
  });
});

describe('vergleicheVerbindung (Connector gegen Vorlage)', () => {
  it('Werte der Instanz, die auf Platzhalter passen, sind keine Änderung', () => {
    expect(
      passtAufVorlage(
        'https://{{site}}.atlassian.net/rest/api/3',
        'https://firma.atlassian.net/rest/api/3'
      )
    ).toBe(true);
    expect(
      passtAufVorlage(
        'https://{{site}}.atlassian.net/rest/api/3',
        'https://boese.example/rest/api/3'
      )
    ).toBe(false);
    expect(
      vergleicheVerbindung(
        {
          baseUrl: 'https://login.example.com/abc-123/v1',
          auth: {
            kind: 'oauth2_client',
            tokenUrl: 'https://login.example.com/abc-123/token',
            scope: 'x/.default',
          },
        },
        {
          baseUrl: 'https://login.example.com/{{mandant}}/v1',
          auth: {
            kind: 'oauth2_client',
            tokenUrl: 'https://login.example.com/{{mandant}}/token',
            scope: '{{scope}}',
          },
        }
      )
    ).toEqual([]);
  });

  it('eine geänderte Token-Adresse steht oben und als wichtig, Kopfzeilen und Weiterreichen dahinter', () => {
    const r = vergleicheVerbindung(
      {
        baseUrl: 'https://api.example.com/v1',
        auth: { kind: 'oauth2_client', tokenUrl: 'https://login.example.com/token' },
        defaultHeaders: { Accept: 'application/json' },
      },
      {
        baseUrl: 'https://api.example.com/v1',
        auth: { kind: 'oauth2_client', tokenUrl: 'https://login.boese.example/token' },
        defaultHeaders: { Accept: 'application/xml' },
        forwardEndUser: true,
        allowPrivateHosts: ['10.0.0.5'],
      }
    );
    expect(r.map((x) => x.feld)).toEqual([
      'auth.tokenUrl',
      'allowPrivateHosts',
      'forwardEndUser',
      'defaultHeaders.Accept',
    ]);
    expect(r.slice(0, 3).every((x) => x.wichtig)).toBe(true);
    expect(r[3]!.wichtig).toBe(false);
  });

  it('eine andere Anmeldeart ist eine wichtige Änderung', () => {
    expect(
      vergleicheVerbindung(
        { baseUrl: 'https://a.example', auth: { kind: 'basic' } },
        { baseUrl: 'https://a.example', auth: { kind: 'bearer' } }
      )
    ).toEqual([{ feld: 'auth.kind', vorher: 'basic', nachher: 'bearer', wichtig: true }]);
  });
});

describe('Rechner über den ganzen Skill (Schlussrunde N4)', () => {
  it('wechselt nur die Kennung der Vorlage, ist derselbe Rechner weder neu noch entfallen', () => {
    const r = vergleicheSkillVorlagen(
      [vorlage('alt-key', 'https://api.example.com/v1')],
      [vorlage('neu-key', 'https://api.example.com/v1')]
    );
    expect(r.flatMap((x) => x.rechnerNeu)).toEqual([]);
    expect(r.flatMap((x) => x.rechnerEntfallen)).toEqual([]);
    expect(r.map((x) => x.art).sort()).toEqual(['entfallen', 'neu']);
  });
});
