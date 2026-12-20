// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import i18n from '../lib/i18n.js';
import { line, stepName } from '../features/admin/waiting-runs.js';

/**
 * The follow-up question on saving (ADR 0309) names the step the way the editor shows it, and
 * the identifier behind it. Before, only the identifier was there — `n1` for the assistant's workflows.
 */
describe('Rückfrage zu wartenden Läufen', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('de');
  });
  const t = i18n.t.bind(i18n);

  it('nennt die Beschriftung des Schritts und die Kennung', () => {
    expect(stepName(t, { nodeId: 'n1', nodeType: 'approval' })).toBe('„Genehmigung“ (n1)');
    expect(line(t, { runId: 2, nodeId: 'freigabe', nodeType: 'approval', grund: 'entfernt' })).toBe(
      'Lauf 2: Schritt „Genehmigung“ (freigabe) entfernt'
    );
  });

  it('übersetzt auch die Typen eines Typwechsels', () => {
    expect(
      line(t, {
        runId: 3,
        nodeId: 'n2',
        nodeType: 'approval',
        grund: 'typ_geaendert',
        vorher: 'approval',
        jetzt: 'set_variable',
      })
    ).toBe('Lauf 3: Schritt „Genehmigung“ (n2) ist jetzt „Variable setzen“ statt „Genehmigung“');
  });

  it('fällt ohne Typ auf die Kennung zurück (älterer Server)', () => {
    expect(
      line(t, { runId: 4, nodeId: 'n3', grund: 'ausgang_entfernt', ausgang: 'approved' })
    ).toBe('Lauf 4: Ausgang „approved“ von Schritt „n3“ entfernt');
  });
});
