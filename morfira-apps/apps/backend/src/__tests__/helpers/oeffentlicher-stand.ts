import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Is this a **published state**? The public mirror contains neither the
 * control file `CLAUDE.md` nor the ADRs (`docs/adr/`) — they stay in the working repo. The guards
 * that check both against the code then skip themselves instead of failing on missing files.
 *
 * Only if **both** are missing: If the working repo lacks one of the two, that is an error, and the
 * guards keep firing. Counterpart in Core: `tests/test_adr_consistency.py`.
 */
const APPS_ROOT = new URL('../../../../../', import.meta.url); // …/__tests__/helpers → morfira-apps/

export const CLAUDE_MD_PFAD = fileURLToPath(new URL('CLAUDE.md', APPS_ROOT));
export const ADR_VERZEICHNIS = fileURLToPath(new URL('docs/adr/', APPS_ROOT));

export const OEFFENTLICHER_STAND = !existsSync(CLAUDE_MD_PFAD) && !existsSync(ADR_VERZEICHNIS);

export const GRUND_OEFFENTLICH =
  'veröffentlichter Stand: CLAUDE.md und ADRs bleiben im Arbeits-Repo';
