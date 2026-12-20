/**
 * What a knowledge action created — pure, for `knowledge` and `ai-chat`.
 *
 * It is searched in the `vars` of the action run, regardless of under which `resultKey` the
 * action stores the answer — and on both levels: An `http_request` stores the core's answer as
 * `{ status, ok, body }`, so the fields are in `body`. Until M2 only the top level was
 * read, and “Merk dir das” also reported “Als Entwurf im Eingang” for a proposal.
 */
function answersOf(response: unknown): Record<string, unknown>[] {
  const vars = (response as { data?: { vars?: unknown } } | null)?.data?.vars;
  if (!vars || typeof vars !== 'object') return [];
  const found: Record<string, unknown>[] = [];
  for (const value of Object.values(vars as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    found.push(value as Record<string, unknown>);
    const body = (value as { body?: unknown }).body;
    if (body && typeof body === 'object') found.push(body as Record<string, unknown>);
  }
  return found;
}

/**
 * Did “Merk dir das” (remember that) create a proposal instead of a draft (knowledge expansion M1, Core
 * ADR-057)? If a note already carries the title, the core creates a **change proposal** on it
 * (`proposed_for`). The message “Als Entwurf im Eingang” (as draft in the inbox) would then be wrong: The person looks in the
 * inbox and finds nothing.
 */
export function harvestedAsProposal(response: unknown): boolean {
  return answersOf(response).some((answer) => typeof answer['proposed_for'] === 'string');
}

/**
 * Has feedback on an answer turned into a proposal on the evidence note (M2, Core
 * ADR-058)? Without a correction the core books only the feedback (`proposal: null`).
 */
export function feedbackBecameProposal(response: unknown): boolean {
  return answersOf(response).some((answer) => {
    const proposal = answer['proposal'];
    return (
      !!proposal &&
      typeof proposal === 'object' &&
      typeof (proposal as { id?: unknown }).id === 'string'
    );
  });
}
