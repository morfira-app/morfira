import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Uncertain approvals of a core agent in Oversight (Core ADR-106, ADR 0569): Whoever granted them
 * sees them and records “Ist geschehen” (it happened) or “Ist nicht geschehen” (it did not happen) — no approving, no
 * new execution.
 */
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn().mockResolvedValue({ data: {} });
vi.mock('../../../lib/api-client.js', () => ({ api: { post: postMock } }));
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => true }));

const { default: AgentenAufsicht } = await import('../AgentenAufsicht.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
let container: HTMLDivElement;
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Ungewisse Core-Freigaben in der Aufsicht', () => {
  it('zeigt sie mit Vermerk-Knöpfen und schickt den Vermerk — nie ein Genehmigen', async () => {
    const geaendert = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(AgentenAufsicht, {
          stand: {
            verfuegbar: true,
            agentsEnabled: true,
            freigaben: [],
            laufen: [],
            ungewiss: [
              {
                id: 'u-1',
                requester: 'mahner',
                action_type: 'email_send',
                payload: { arguments: { to: 'kunde@example.test' } },
                status: 'uncertain',
                expires_at: null,
                created_at: null,
              },
            ],
          },
          isAdmin: false,
          onGeaendert: geaendert,
        })
      );
    });
    const block = document.querySelector('[data-testid="aufsicht-agenten-ungewiss"]')!;
    expect(block.textContent).toContain('aufsicht.agenten.ungewissArt');
    expect(block.textContent).not.toContain('aufsicht.agenten.genehmigen');
    const knopf = [...block.querySelectorAll('button')].find(
      (b) => b.textContent === 'aufsicht.agenten.nichtGeschehen'
    )!;
    await act(async () => {
      knopf.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-freigaben/u-1/klaeren', {
      geschehen: false,
    });
    expect(geaendert).toHaveBeenCalled();
  });
});
