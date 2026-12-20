import { createRoute, type AnyRoute } from '@tanstack/react-router';
import { BESTANDTEIL_EINTRAEGE, bestandteilEintragPfad } from '@morfira/zod-schemas';

import BestandteilEintragSeite from './BestandteilEintragSeite.js';

/**
 * The routes of the entries of the Core administration (ADR 0452): for each entry from
 * `BESTANDTEIL_EINTRAEGE` an app-less instance address `/admin-global/<eintrag>` under the login
 * (`_auth`), like every other instance page (ADR 0434). Built from the list instead of copied seven
 * times — a new entry there gets its route automatically; `admin-nav-structure.test.ts` checks that
 * `router.tsx` mounts it.
 */
export function bestandteilEintragRouten<Eltern extends AnyRoute>(eltern: Eltern) {
  return BESTANDTEIL_EINTRAEGE.map((e) =>
    createRoute({
      getParentRoute: () => eltern,
      path: bestandteilEintragPfad(e.key),
      component: function Eintrag() {
        return <BestandteilEintragSeite eintragKey={e.key} />;
      },
    })
  );
}
