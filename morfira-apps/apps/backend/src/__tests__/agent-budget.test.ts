import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildStoppedReply } from '../services/ai/agent.js';
import { MAX_ITERATIONS, agentBudget } from '../services/ai/agent-limits.js';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';

/**
 * ADR 0119 — finding B3 of the first test case: the agent ran into `MAX_ITERATIONS` and reported only
 * “Reached the maximum number of steps without finishing”. It neither knew beforehand that its
 * budget would not suffice, nor did the abort say what it had built.
 */
describe('Der Systemprompt nennt das Budget', () => {
  it('trägt die tatsächliche Zahl — nicht irgendeine', () => {
    // ADR 0130: this guard cemented the **wrong** number for three weeks. It checked
    // `MAX_ITERATIONS` (8), while the only caller of `runAgent` always sets `selfRepair`
    // and the loop thus runs `agentBudget(true)` times (14). An agent that was still
    // building at step 9 considered itself overdue — although it had five steps left.
    expect(SYSTEM_PROMPT).toContain(`${agentBudget(true)} model steps`);
  });

  it('nennt NICHT die kleinere Zahl — sonst kehrt der alte Fehler zurück', () => {
    expect(agentBudget(true)).toBeGreaterThan(MAX_ITERATIONS);
    expect(SYSTEM_PROMPT).not.toContain(`${MAX_ITERATIONS} model steps`);
  });

  it('zieht einen vollständigen Auftrag durch, statt Etappen zur Freigabe vorzuschlagen (BA15)', () => {
    // The stage rule made every complete order end in "say yes and I build the next part" —
    // even when the user had said not to ask in between; every extra turn cost money.
    expect(SYSTEM_PROMPT).toContain('CARRY A COMPLETE ORDER THROUGH');
    expect(SYSTEM_PROMPT).toMatch(/ASK FIRST only before deleting data/);
    expect(SYSTEM_PROMPT).not.toContain('ESTIMATE BEFORE YOU START');
    expect(SYSTEM_PROMPT).not.toMatch(/propose stages/i);
  });

  it('verlangt, dass jede Antwort sagt, was offen blieb — als Feststellung, nicht als Frage', () => {
    expect(SYSTEM_PROMPT).toContain('CLOSE EVERY REPLY WITH WHAT IS LEFT');
    expect(SYSTEM_PROMPT).toMatch(/not as a question/);
  });

  it('bleibt ein stabiler Cache-Prefix: keine Zeitstempel, keine IDs', () => {
    // The prompt may contain only the budget number that is fixed at build time — nothing that
    // changes per run, otherwise the prompt cache falls apart.
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(SYSTEM_PROMPT).not.toMatch(/appId[:=]\s*\d+/);
  });
});

describe('buildStoppedReply — der Abbruch sagt, was war', () => {
  it('nennt das Budget', () => {
    expect(buildStoppedReply([], 8)).toContain('8');
  });

  it('nennt die gebauten Dinge, ohne sie zu wiederholen', () => {
    const calls = [
      { name: 'get_app_overview', input: {} },
      { name: 'add_element', input: {} },
      { name: 'add_element', input: {} },
      { name: 'layout_page', input: {} },
    ];
    const reply = buildStoppedReply(calls, 8);
    expect(reply).toContain('add_element');
    expect(reply).toContain('layout_page');
    // Reading calls are not a build state.
    expect(reply).not.toContain('get_app_overview');
    // Named once, with a count — not listed three times.
    expect(reply.match(/add_element/g)).toHaveLength(1);
    expect(reply).toContain('3 calls');
  });

  it('sagt ausdrücklich, wenn nichts geändert wurde', () => {
    expect(buildStoppedReply([{ name: 'get_app_overview', input: {} }], 8)).toContain(
      'Nothing was changed'
    );
  });

  it('nennt den Weg weiter und den Rückweg', () => {
    const reply = buildStoppedReply([], 8);
    expect(reply).toMatch(/continue/i);
    expect(reply).toMatch(/checkpoint/i);
  });
});

describe('Die Grenze steht an einer Stelle', () => {
  const agent = readFileSync(
    fileURLToPath(new URL('../services/ai/agent.ts', import.meta.url)),
    'utf-8'
  );

  it('agent.ts definiert sie nicht ein zweites Mal', () => {
    // Otherwise the system prompt names one number and the loop keeps to another — the agent would
    // plan by a rule that does not apply.
    expect(agent).not.toMatch(/const MAX_ITERATIONS\s*=/);
    expect(agent).toContain("from './agent-limits.js'");
  });
});
