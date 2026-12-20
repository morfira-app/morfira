import { describe, it, expect, vi } from 'vitest';

/**
 * Approval rules in Morfira (Core ADR-087, Apps ADR 0511): a rule decides in advance the
 * responsible person's decision — only whoever otherwise makes that decision may create it.
 */

vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(), on: vi.fn() } }));

const { regelnVerwaltenVerboten, werkzeugDesAgenten } =
  await import('../services/ai/core-agenten.js');

const anna = { username: 'anna', isAdmin: false };
const admin = { username: 'root', isAdmin: true };
const agent = { responsible: 'anna', owner: null, template_of: null };

describe('Wer Freigabe-Regeln verwalten darf', () => {
  it('der Admin immer', () => {
    expect(regelnVerwaltenVerboten({ ...agent, responsible: null }, admin)).toBeNull();
  });

  it('der Verantwortliche seines Agenten', () => {
    expect(regelnVerwaltenVerboten(agent, anna)).toBeNull();
  });

  it('niemand sonst — auch nicht, wer den Agenten bearbeiten darf', () => {
    expect(regelnVerwaltenVerboten({ ...agent, responsible: 'bernd' }, anna)?.text).toMatch(
      /Only the person responsible/
    );
    expect(regelnVerwaltenVerboten({ ...agent, responsible: null }, anna)?.text).toMatch(
      /Only the person responsible/
    );
  });

  it('nie für einen persönlichen Agenten — er kann nie mehr als seine Vorlage', () => {
    expect(regelnVerwaltenVerboten({ ...agent, owner: 'anna' }, anna)?.text).toMatch(
      /Personal agents/
    );
    expect(regelnVerwaltenVerboten({ ...agent, template_of: 'vorlage' }, anna)?.text).toMatch(
      /Personal agents/
    );
  });
});

describe('Eine Regel nur für Werkzeuge des Agenten', () => {
  const a = { tools: ['email_send'], mcp_servers: ['dach'] };
  it('direkt gebunden oder über seinen MCP-Server', () => {
    expect(werkzeugDesAgenten(a, 'email_send')).toBe(true);
    expect(werkzeugDesAgenten(a, 'mcp_dach_rechnung_anlegen')).toBe(true);
  });
  it('kein fremdes Werkzeug', () => {
    expect(werkzeugDesAgenten(a, 'http_request')).toBe(false);
    expect(werkzeugDesAgenten(a, 'mcp_laden_bestellen')).toBe(false);
  });
});
